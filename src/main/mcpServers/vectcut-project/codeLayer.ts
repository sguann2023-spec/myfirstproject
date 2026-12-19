import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

import { loggerService } from '@logger'
import { toAsarUnpackedPath } from '@main/utils'

import { codeGlobalName, normalizeLayerAssetPath } from './model'
import { isRegistrySpecifier, readRegistryFile, registryAssets, resolveRegistryRelative, resolveRegistrySpecifier } from './remocnRegistry'

const logger = loggerService.withContext('VectCutProject:CodeLayer')

const BRIDGE = '__vectcutProjectBridge'
const BRIDGE_NAMESPACE = 'vectcut-bridge'
const REGISTRY_NAMESPACE = 'vectcut-remocn'
const NODE_NAMESPACE = 'vectcut-node'
const FONT_NAMESPACE = 'vectcut-font'
const FONTSOURCE_NAMESPACE = 'vectcut-fontsource'
const EMPTY_NAMESPACE = 'vectcut-empty'

const ALLOWED_IMPORTS = new Set(['react', 'react/jsx-runtime', 'remotion', 'vectcut'])
// remocn 注册表声明的 npm 依赖里，装进应用的这几个可以直接打进图层产物；其余编译期就报错。
const BUNDLED_PACKAGES = [
  '@remotion/paths',
  '@remotion/transitions',
  '@remotion/captions',
  '@paper-design/shaders-react',
  'lucide-react',
  'culori',
  'date-fns',
  'swr'
]
const LOADERS: Record<string, 'js' | 'jsx' | 'ts' | 'tsx' | 'json'> = {
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'jsx',
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.json': 'json'
}
const NODE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.json', '.jsx', '.ts', '.tsx']

// 打包后 esbuild 的二进制在 asar.unpacked 里，asar 内路径无法 spawn，先指过去再加载 esbuild。
function ensureEsbuildBinary(): void {
  if (process.env.ESBUILD_BINARY_PATH) return
  try {
    const pkg = `@esbuild/${process.platform}-${process.arch}`
    process.env.ESBUILD_BINARY_PATH = toAsarUnpackedPath(require.resolve(`${pkg}/bin/esbuild`))
  } catch (error) {
    logger.warn('定位 esbuild 二进制失败，回退到 esbuild 自解析', { error: String(error) })
  }
}

function shim(moduleName: string): string {
  if (moduleName === 'react') return `module.exports = window.${BRIDGE}.react;`
  if (moduleName === 'react/jsx-runtime') {
    return `const R = window.${BRIDGE}.react;
const make = (type, props, key) => R.createElement(type, key === undefined ? props : Object.assign({}, props, { key: key }));
module.exports = { Fragment: R.Fragment, jsx: make, jsxs: make };`
  }
  if (moduleName === 'vectcut') return `module.exports = { asset: (value) => window.${BRIDGE}.asset(value) };`
  return `module.exports = window.${BRIDGE}.remotion;`
}

/**
 * Google 字体不联网：组件在模块顶层就 loadFont()，真去拉 fonts.gstatic.com 会让 delayRender 永远不落地。
 * 桥接按字体族名从离线包（resources/remocn/fonts）注册 FontFace，包里没有的族退回工程兜底字体。
 */
function fontShim(specifier: string): string {
  const name = specifier.slice('@remotion/google-fonts/'.length).replace(/[^A-Za-z0-9_]/g, '') || 'Font'
  return `const load = () => window.${BRIDGE}.googleFont(${JSON.stringify(name)});
module.exports = { loadFont: load, loadVariableFont: load, getInfo: load };`
}

/**
 * @fontsource/<包名>/<规格>.css 在图层里只剩副作用：按包名把离线包里的字体面注册成组件 CSS 里写的那一族，
 * 包里没有这个包时组件自然退回它自己写的 sans-serif/monospace 兜底。
 */
function fontsourceShim(specifier: string): string {
  const pkg = specifier.slice('@fontsource/'.length).split('/')[0] || 'font'
  return `window.${BRIDGE}.fontsource(${JSON.stringify(pkg)});
module.exports = {};`
}

const SRC_LITERAL = /\bsrc\s*[=:]\s*\{?\s*["'`]([^"'`]*)["'`]/g
const LOOKS_LIKE_PATH = /[\\/]|\.[a-z0-9]{2,5}$/i
const STATIC_FILE_CALL = /staticFile\(\s*(["'`])([^"'`]*)\1/g
const STATIC_FILE_ANY = /\bstaticFile\s*\(/
// 注释里的 staticFile('prisma/symbol-light.svg') 之类不是运行期引用，扫之前先去掉块注释和整行注释。
const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** 写死的素材路径在渲染时会落到 bundle 目录上（404），编译期就拦下来，别等导出时白渲一遍。 */
function assertNoHardcodedAssetPaths(code: string): void {
  const problems = new Set<string>()
  for (const match of code.matchAll(SRC_LITERAL)) {
    const value = match[1].trim()
    if (!value || value.includes('${') || /^(https?:|data:|blob:)/i.test(value)) continue
    if (!LOOKS_LIKE_PATH.test(value)) continue
    problems.add(value)
  }
  if (/staticFile\s*\(/.test(code)) problems.add('staticFile(...)')
  if (!problems.size) return
  throw new Error(
    `代码图层编译失败：不能直接写素材路径 ${[...problems].join('、')}，渲染时它会落到应用 bundle 目录上变成 404。` +
    '把文件放进工作区、在 add_code_layer 的 assets 里登记，代码里 import { asset } from \'vectcut\' 后用 asset(\'<工作区相对路径>\') 取 URL。'
  )
}

function packageOf(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

const requireAnchor = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'package.json')
const resolveFromApp = createRequire(requireAnchor).resolve

/**
 * 用 Node 自己的解析与 fs 读依赖：打包后 node_modules 在 asar 里，esbuild 的二进制读不了 asar 内部文件，
 * Node 的 fs 可以（asar.unpacked 的 @remotion 也会被自动重定向）。
 */
function resolveNodeModule(specifier: string, fromDirectory: string): string | null {
  for (const base of [fromDirectory, path.dirname(requireAnchor), process.cwd()]) {
    try {
      return resolveFromApp(specifier, { paths: [base] })
    } catch {
      // 换下一个起点
    }
  }
  return null
}

function resolveNodeFile(candidate: string): string | null {
  const isFile = (value: string) => fs.existsSync(value) && fs.statSync(value).isFile()
  if (isFile(candidate)) return candidate
  for (const extension of NODE_EXTENSIONS) if (isFile(candidate + extension)) return candidate + extension
  for (const extension of NODE_EXTENSIONS) if (isFile(path.join(candidate, `index${extension}`))) return path.join(candidate, `index${extension}`)
  return null
}

/** 把 AI 写的 TSX 编译成自包含 IIFE：react/remotion 走页面桥接，保证和合成共用同一份 React 实例。 */
export async function compileCodeLayer(
  code: string,
  id: string,
  workspaceRoot: string,
  options: { sourceDir?: string; assets?: string[] } = {}
): Promise<string> {
  assertNoHardcodedAssetPaths(code)
  const sourceDir = options.sourceDir ?? workspaceRoot
  // 产物里写死了 globalName（由 material id 决定），所以缓存键必须带上 id：
  // 只按代码哈希缓存的话，同一段代码挂到第二个图层会命中第一个图层的产物，页面按自己的 id 取全局变量就取不到。
  const hash = createHash('sha1').update(`${codeGlobalName(id)}\n${sourceDir}\n${code}`).digest('hex').slice(0, 16)
  const directory = path.join(workspaceRoot, '.vectcut-code-cache')
  const file = path.join(directory, `${hash}.js`)
  try {
    await fsPromises.access(file)
    return file
  } catch {
    // 缓存未命中，继续编译
  }
  ensureEsbuildBinary()
  const esbuild = await import('esbuild')
  // remocn 源码里的 staticFile 只能指向已登记素材：组件自带的模板图不在工作区，渲染时会 404。
  const staticFiles = { literals: new Set<string>(), dynamic: false }
  const collectStaticFiles = (raw: string) => {
    const source = stripComments(raw)
    for (const match of source.matchAll(STATIC_FILE_CALL)) {
      // 模板串（reel/reel-${i}.jpg）不是写死的路径，按动态拼接处理：离线包里有这个前缀的图就能跑。
      if (match[2].includes('${')) staticFiles.dynamic = true
      else staticFiles.literals.add(match[2])
    }
    if (STATIC_FILE_ANY.test(source)) staticFiles.dynamic = true
  }
  const bridgePlugin = {
    name: 'vectcut-code-bridge',
    setup(build: any) {
      build.onResolve({ filter: /.*/ }, (args: { path: string; resolveDir: string; importer: string; namespace: string }) => {
        const specifier = args.path
        if (ALLOWED_IMPORTS.has(specifier)) return { path: specifier, namespace: BRIDGE_NAMESPACE }
        const relative = specifier.startsWith('.') || specifier.startsWith('/')
        if (args.namespace === REGISTRY_NAMESPACE && relative) {
          const resolved = resolveRegistryRelative(args.importer, specifier)
          return resolved
            ? { path: resolved, namespace: REGISTRY_NAMESPACE }
            : { errors: [{ text: `remocn 注册表里找不到相对模块：${args.importer} → ${specifier}` }] }
        }
        if (args.namespace === NODE_NAMESPACE) {
          const resolved = relative
            ? resolveNodeFile(path.resolve(args.resolveDir, specifier))
            : resolveNodeModule(specifier, args.resolveDir)
          return resolved
            ? { path: resolved, namespace: NODE_NAMESPACE }
            : { errors: [{ text: `依赖里找不到模块：${args.importer} → ${specifier}` }] }
        }
        if (isRegistrySpecifier(specifier)) {
          const resolved = resolveRegistrySpecifier(specifier)
          return resolved
            ? { path: resolved, namespace: REGISTRY_NAMESPACE }
            : { errors: [{ text: `离线 remocn 注册表里没有 ${specifier}（组件名或库名写错了）` }] }
        }
        if (specifier.startsWith('@remotion/google-fonts')) return { path: specifier, namespace: FONT_NAMESPACE }
        if (specifier.startsWith('@fontsource/')) return { path: specifier, namespace: FONTSOURCE_NAMESPACE }
        if (specifier.endsWith('.css')) return { path: specifier, namespace: EMPTY_NAMESPACE }
        if (relative) {
          const resolved = path.resolve(args.resolveDir, specifier)
          if (resolved !== workspaceRoot && !resolved.startsWith(`${workspaceRoot}${path.sep}`)) {
            return { errors: [{ text: `代码图层的相对 import 不能逃出工作区：${specifier}` }] }
          }
          return undefined
        }
        const pkg = packageOf(specifier)
        if (!BUNDLED_PACKAGES.includes(pkg)) {
          return {
            errors: [{
              text: `代码图层不支持 import ${specifier}：只能 import react、react/jsx-runtime、remotion、vectcut、@remocn/* 注册表组件（及其 @/lib/remocn 依赖），或 ${BUNDLED_PACKAGES.join('、')}`
            }]
          }
        }
        const resolved = resolveNodeModule(specifier, args.resolveDir)
        return resolved
          ? { path: resolved, namespace: NODE_NAMESPACE }
          : { errors: [{ text: `${pkg} 没有装进应用，无法编译进代码图层` }] }
      })
      build.onLoad({ filter: /.*/, namespace: BRIDGE_NAMESPACE }, (args: { path: string }) => ({ contents: shim(args.path), loader: 'js' }))
      build.onLoad({ filter: /.*/, namespace: FONT_NAMESPACE }, (args: { path: string }) => ({ contents: fontShim(args.path), loader: 'js' }))
      build.onLoad({ filter: /.*/, namespace: FONTSOURCE_NAMESPACE }, (args: { path: string }) => ({ contents: fontsourceShim(args.path), loader: 'js' }))
      build.onLoad({ filter: /.*/, namespace: EMPTY_NAMESPACE }, () => ({ contents: 'module.exports = {};', loader: 'js' }))
      build.onLoad({ filter: /.*/, namespace: REGISTRY_NAMESPACE }, (args: { path: string }) => {
        const contents = readRegistryFile(args.path)
        if (contents === null) return { errors: [{ text: `remocn 注册表文件读不出来：${args.path}` }] }
        collectStaticFiles(contents)
        return { contents, loader: LOADERS[path.extname(args.path)] ?? 'tsx' }
      })
      build.onLoad({ filter: /.*/, namespace: NODE_NAMESPACE }, (args: { path: string }) => {
        let contents: string
        try {
          contents = fs.readFileSync(args.path, 'utf8')
        } catch (error) {
          return { errors: [{ text: `读取依赖失败：${args.path}（${String(error)}）` }] }
        }
        const loader = LOADERS[path.extname(args.path)]
        return loader
          ? { contents, loader, resolveDir: path.dirname(args.path) }
          : { errors: [{ text: `依赖文件类型不支持：${args.path}` }] }
      })
    }
  }
  let output: string
  try {
    const result = await esbuild.build({
      stdin: { contents: code, resolveDir: sourceDir, sourcefile: 'code-layer.tsx', loader: 'tsx' },
      bundle: true,
      write: false,
      format: 'iife',
      globalName: codeGlobalName(id),
      platform: 'browser',
      target: 'es2020',
      jsx: 'automatic',
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      banner: { js: 'if (typeof globalThis.process === "undefined") globalThis.process = { env: { NODE_ENV: "production" } };' },
      plugins: [bridgePlugin]
    })
    output = result.outputFiles[0].text
  } catch (error) {
    const detail = (error as { errors?: { text: string }[] }).errors?.map((item) => item.text).join('；')
    throw new Error(`代码图层编译失败：${detail || String(error)}`)
  }
  if (staticFiles.literals.size || staticFiles.dynamic) {
    const registered = new Set((options.assets ?? []).map(normalizeLayerAssetPath))
    // 组件自带的模板图随离线包一起提供（resources/remocn/assets），不需要用户再往工作区放一份。
    const bundled = registryAssets()
    const available = (value: string) => registered.has(normalizeLayerAssetPath(value)) || bundled.has(normalizeLayerAssetPath(value))
    const missing = [...staticFiles.literals].filter((value) => !available(value))
    if (missing.length) {
      throw new Error(
        `代码图层编译失败：remocn 组件用 staticFile 读取 ${missing.join('、')}，这些文件既不在已登记素材里也不在离线包里，渲染时会 404。` +
        '把对应文件放进工作区并在 assets 里登记，或换一个不依赖外部图片的组件。'
      )
    }
    if (staticFiles.dynamic && !registered.size && !bundled.size) {
      throw new Error(
        '代码图层编译失败：remocn 组件用 staticFile 动态拼接路径取图，但 assets 里没有登记任何素材。' +
        '把组件用到的图片放进工作区并在 assets 里登记，或换一个不依赖外部图片的组件。'
      )
    }
  }
  await fsPromises.mkdir(directory, { recursive: true })
  const staging = `${file}.${process.pid}.tmp`
  await fsPromises.writeFile(staging, output)
  await fsPromises.rename(staging, file)
  return file
}
