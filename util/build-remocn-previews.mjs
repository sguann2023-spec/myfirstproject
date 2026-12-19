/**
 * 为 remocn 组件预生成离线资产：3×3 JPG 九宫格预览 + 注册表源码(gz) + 官方 docs(gz) + 全量目录。
 *
 * 源：https://remocn.dev/r/<name>.json 注册表源码、embed 页服务端渲染的官方演示 props、
 *     https://remocn.dev/llms-components.txt 全量目录、目录里的 docs markdown 链接。
 * 输出：resources/remocn/previews/<name>.jpg   720×405，9 格，每格 240×135，烘焙时间标签
 *       resources/remocn/registry/<name>.json.gz  注册表源码（get_component 离线返回）
 *       resources/remocn/docs/<name>.md.gz        官方 docs markdown
 *       resources/remocn/catalog.json             全量 825 组件目录（离线 search）
 *       resources/remocn/index.json               已预建组件索引（相对路径）
 *
 * 目标数量 --target=（默认 400）：按类别轮转取候选，失败自动跳过并从候补补齐。
 * 首次运行需联网（缓存于系统 tmp）；之后跳过已存在的 JPG，完全离线。
 *
 * 用法：
 *   node util/build-remocn-previews.mjs                  # 到 target 为止，跳过已存在
 *   node util/build-remocn-previews.mjs --force          # 重生成
 *   node util/build-remocn-previews.mjs --name=confetti,drift --limit=3
 */
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { gzipSync, gunzipSync } from 'node:zlib'
import sharp from 'sharp'
import { bundle } from '@remotion/bundler'
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer'

const nodeRequire = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))

const FORCE = process.argv.includes('--force')
// 只补齐注册表源码与官方 docs，不起浏览器、不渲染九宫格：给"全部组件都有源码"用，快且不装 npm 依赖。
const SOURCE_ONLY = process.argv.includes('--source-only')
const LIMIT = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1] || 0)
const TARGET = Number((process.argv.find((a) => a.startsWith('--target=')) || '').split('=')[1] || 400)
const NAMES = process.argv
  .filter((a) => a.startsWith('--name='))
  .flatMap((a) => a.slice('--name='.length).split(','))
  .map((s) => s.trim())
  .filter(Boolean)

const CELL_W = 240
const CELL_H = 135
const COLS = 3
const ROWS = 3
const BATCH = 40
const CONCURRENCY = Number((process.argv.find((a) => a.startsWith('--concurrency=')) || '').split('=')[1] || 3)

// 已目检通过的种子；其余按类别轮转补齐到 target。
const PICKS = [
  'agent-run', 'dolly-zoom', 'ecosystem-constellation', 'confetti', 'comic-panels', 'drift',
  'phyllotaxis', 'before-after', 'bounce-logo', 'release-teaser', 'logo-enter', 'number-wheel',
  'bracket-win', 'page-turn', 'animated-line-chart', 'inline-highlight', 'caption-active-pop',
  'vhs-filter', 'shader-caustics', 'accordion', 'caption-karaoke', 'caption-bounce-in',
  'gravity-pile', 'a-to-z', 'countdown'
]

const cacheDir = path.join(os.tmpdir(), 'remocn-preview-cache')
const regDir = path.join(cacheDir, 'registry')
const embedDir = path.join(cacheDir, 'embed')
const docsDir = path.join(cacheDir, 'docs')
const outRoot = path.join(root, 'resources/remocn')
const previewsDir = path.join(outRoot, 'previews')
const regOutDir = path.join(outRoot, 'registry')
const docsOutDir = path.join(outRoot, 'docs')
for (const d of [regDir, embedDir, docsDir, previewsDir, regOutDir, docsOutDir]) await fsp.mkdir(d, { recursive: true })

async function cachedFetch(url, file) {
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8')
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} -> ${res.status}`)
  const text = await res.text()
  await fsp.writeFile(file, text)
  return text
}

async function registry(name) {
  const text = await cachedFetch(`https://remocn.dev/r/${name}.json`, path.join(regDir, `${name}.json`))
  return JSON.parse(text)
}

// embed 页把官方演示 props 服务端渲染进 Next flight payload；取出 inputProps 与合成参数。
async function embedConfig(name) {
  const html = await cachedFetch(`https://remocn.dev/embed/${name}`, path.join(embedDir, `${name}.html`))
  let flight = ''
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    flight += JSON.parse(`"${m[1]}"`)
  }
  const re = new RegExp(`"name":"${name}","inputProps":(\\{.*?\\}),"durationInFrames":(\\d+),"fps":([\\d.]+),"compositionWidth":(\\d+),"compositionHeight":(\\d+)(?:,"previewBackdrop":(\\{[^}]*\\}))?`)
  const m = flight.match(re)
  if (!m) throw new Error(`embed props not found for ${name}`)
  return {
    props: JSON.parse(m[1]),
    durationInFrames: Number(m[2]),
    fps: Number(m[3]),
    width: Number(m[4]),
    height: Number(m[5]),
    backdrop: m[6] ? JSON.parse(m[6]) : null
  }
}

const catalogText = await cachedFetch('https://remocn.dev/llms-components.txt', path.join(cacheDir, 'catalog.txt'))
const catalog = new Map()
let section = ''
for (const line of catalogText.split('\n')) {
  const h = line.match(/^## (.+)/)
  if (h) { section = h[1]; continue }
  const m = line.match(/^ *\| *`([a-z0-9-]+)` *\|([^|]*)\|([^|]*)\|([^|]*)\| *([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\| *\[docs\]\(([^)]*)\)/)
  if (m) {
    const docsSection = (m[9].match(/\/docs\/([^/]+)\//) || [])[1] || section
    const sentences = (s) => s.trim().split(/(?<=\.)\s+(?=[A-Z`])/).filter(Boolean)
    catalog.set(m[1], {
      name: m[1],
      title: m[1].split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
      section: docsSection,
      looks_like: m[2].trim(),
      use_when: sentences(m[3]),
      avoid_when: sentences(m[4]),
      length: m[5].trim(),
      length_frames: Number((m[5].match(/^(\d+)f/) || [])[1] || 0) || null,
      vibe: m[6].trim(),
      tier: m[7].trim(),
      deps: [...m[8].matchAll(/`([^`]+)`/g)].map((x) => x[1]),
      docs: m[9],
      install: `npx shadcn@latest add @remocn/${m[1]}`
    })
  }
}

// 离线跑不起来的组件（渲染时要联网拉字体或头像），以及站点给不出九宫格演示的组件，都不进离线包；重新生成时也不会被带回。
const OFFLINE_EXCLUDED = new Set([
  'glyph-anatomy',
  'outline-trace',
  'stretch-in',
  'github-sponsors',
  'github-stars',
  // 站点给不出九宫格演示：embed 页 404、headless 下 canvas 抓不到画面、演示 props 与源码版本对不上。
  'ai-prompt-flow',
  'chat-flow',
  'check-list',
  'checkout-flow',
  'displacement',
  'ember-burn',
  'field',
  'glitch-cut',
  'grid-wave',
  'imessage-chat-flow',
  'ink-arrow',
  'onboarding-stepper-flow',
  'particle-dissolve',
  'pixelate-region',
  'reel',
  'rolodex-flip',
  'settings-toggle-flow',
  'signup-flow',
  'slide-swap',
  'spring-settle',
  'telegram-chat-flow',
  'value-swap',
  ...(process.argv.find((a) => a.startsWith('--exclude=')) || '')
    .slice('--exclude='.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
])
for (const name of OFFLINE_EXCLUDED) catalog.delete(name)
for (const entry of catalog.values()) {
  if (Array.isArray(entry.avoid_when)) {
    entry.avoid_when = entry.avoid_when.filter((line) => ![...OFFLINE_EXCLUDED].some((name) => line.includes(name)))
  }
}

// canvas-presentation 的 transition 无 fallback 开关，headless 下 capture 为空 → 不候选（filters 有 fallback，保留）。
const excluded = (name) => {
  const c = catalog.get(name)
  return c && c.section === 'transitions' && c.deps.includes('@remocn/canvas-presentation')
}
const bySection = new Map()
for (const c of catalog.values()) {
  if (excluded(c.name)) continue
  if (!bySection.has(c.section)) bySection.set(c.section, [])
  bySection.get(c.section).push(c.name)
}
const attemptOrder = [...PICKS]
const queues = [...bySection.values()]
for (let round = 0; ; round++) {
  let progressed = false
  for (const q of queues) {
    if (round < q.length) { attemptOrder.push(q[round]); progressed = true }
  }
  if (!progressed) break
}
// 轮转可能因为 PICKS 里混着目录外的名字而提前凑够长度，尾部组件会被漏掉；目录里没排到的补在最后。
for (const name of catalog.keys()) if (!attemptOrder.includes(name)) attemptOrder.push(name)
const order = [...new Set(attemptOrder)].filter((name) => !OFFLINE_EXCLUDED.has(name))

function pascal(name) {
  return name.split('-').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('')
}
function camel(name) {
  const p = pascal(name)
  return p.charAt(0).toLowerCase() + p.slice(1)
}

// 静态预检 import 是否可 resolve：把 resolve 类失败挡在 prepare，避免坏组件触发整批 webpack 二分。
function existsWithExt(base) {
  return fs.existsSync(base)
    || ['.ts', '.tsx', '.js', '.jsx', '.json', '.css'].some((e) => fs.existsSync(base + e))
    || ['/index.ts', '/index.tsx', '/index.js'].some((e) => fs.existsSync(base + e))
}
function unresolvedImports(item) {
  const bad = []
  for (const file of item.files || []) {
    const rel = file.target || file.path.replace(/^registry\//, '')
    const content = file.content || ''
    const specs = [...content.matchAll(/(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]/g), ...content.matchAll(/import\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
    for (const spec of specs) {
      // 源码里的示例代码字符串会被上面的正则扫出 ","、"export const X =" 这类假模块名，不是真的 import。
      if (!/^[A-Za-z0-9@._\-/]+$/.test(spec)) continue
      const base = spec.startsWith('.')
        ? path.join(libDir, path.dirname(rel), spec)
        : spec.startsWith('@/lib/')
          ? path.join(libDir, 'lib', spec.slice('@/lib/'.length))
          : spec.startsWith('@/components/')
            ? path.join(libDir, 'components', spec.slice('@/components/'.length))
            : null
      if (base) {
        if (!existsWithExt(base)) bad.push(spec)
        continue
      }
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (!fs.existsSync(path.join(root, 'node_modules', pkg))) bad.push(spec)
    }
  }
  return bad
}

// 递归收集注册表依赖，落地为 tmp 工程：registry/<pkg>/<rest> -> lib/<pkg>/<rest>（别名 @/lib）
const projDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'remocn-previews-'))
const libDir = path.join(projDir, 'lib')
const loaded = new Map()
async function loadTree(name) {
  if (loaded.has(name)) return loaded.get(name)
  const item = await registry(name)
  loaded.set(name, item)
  for (const file of item.files || []) {
    // target 是权威安装布局（lib/… 与 components/… 扁平文件）；源码别名 @/lib、@/components 与之对应。
    const rel = file.target || file.path.replace(/^registry\//, '')
    const dest = path.join(libDir, rel)
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    // headless renderStill 下 html-in-canvas 子树布局为 0×0，captureElementImage 只能截到空图（全黑）。
    // 预览强制走库自带 CSS fallback（如 VhsFilterFallback），观感与 shader 版近似且 headless 安全。
    const content = name === 'canvas-presentation'
      ? (file.content || '').replace(
        'export const isCanvasFilterSupported = (): boolean => isHtmlInCanvasSupported();',
        'export const isCanvasFilterSupported = (): boolean => false;'
      )
      : (file.content || '')
    await fsp.writeFile(dest, content)
  }
  for (const dep of item.registryDependencies || []) await loadTree(dep.replace('@remocn/', ''))
  return item
}

// 目录式 import（如 @/lib/remocn-ui）需要 barrel；注册表只给扁平文件时按目录内容补 index.ts。
function ensureBarrel(base) {
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return
  if (fs.existsSync(path.join(base, 'index.ts')) || fs.existsSync(path.join(base, 'index.tsx'))) return
  const children = fs.readdirSync(base).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.d.ts') && !f.startsWith('index.'))
  if (!children.length) return
  fs.writeFileSync(path.join(base, 'index.ts'), children.map((f) => `export * from './${f.replace(/\.(ts|tsx)$/, '')}'`).join('\n') + '\n')
}

const DEMO_SCENE = `
function DemoScene({ variant = 0 }: { variant?: number }) {
  const a = variant === 0
  return (
    <AbsoluteFill style={{ background: a ? 'linear-gradient(135deg,#101a3a 0%,#27407c 60%,#3b5bfd 100%)' : 'linear-gradient(135deg,#0f2e1d 0%,#1d5c3a 60%,#2fbf71 100%)', padding: 72, justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ color: 'white', fontSize: 30, fontWeight: 700, letterSpacing: 2 }}>REMOCN</div>
        <div style={{ color: 'rgba(255,255,255,0.75)', fontSize: 22 }}>{a ? 'SCENE A' : 'SCENE B'}</div>
      </div>
      <div>
        <div style={{ color: 'white', fontSize: 84, fontWeight: 800, lineHeight: 1.1 }}>{a ? 'Motion preview' : 'Second scene'}</div>
        <div style={{ color: '#ffd166', fontSize: 34, marginTop: 18 }}>{a ? 'Nine sampled frames, one sheet.' : 'Wipe hand-off target.'}</div>
      </div>
      <div style={{ display: 'flex', gap: 24 }}>
        {['#ff5e3a', '#ffd166', '#4cc9f0'].map((c) => (
          <div key={c} style={{ width: 150, height: 96, borderRadius: 18, background: c, opacity: 0.92 }} />
        ))}
      </div>
    </AbsoluteFill>
  )
}
`

async function prepare(name, i) {
  const item = await loadTree(name)
  const bad = []
  const seen = new Set()
  const ensureLib = async (it) => {
    for (const file of it.files || []) {
      const rel = file.target || file.path.replace(/^registry\//, '')
      const content = file.content || ''
      const specs = [...content.matchAll(/(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]/g), ...content.matchAll(/import\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
      for (const spec of specs) {
        const base = spec.startsWith('.')
          ? path.join(libDir, path.dirname(rel), spec)
          : spec.startsWith('@/lib/')
            ? path.join(libDir, 'lib', spec.slice('@/lib/'.length))
            : spec.startsWith('@/components/')
              ? path.join(libDir, 'components', spec.slice('@/components/'.length))
              : null
        if (!base) continue
        if (fs.existsSync(base) && fs.statSync(base).isDirectory()) { ensureBarrel(base); continue }
        if (!existsWithExt(base) && !spec.startsWith('.')) {
          // 上游漏声明的兄弟组件：按注册名补拉。
          await loadTree(spec.split('/').pop()).catch(() => undefined)
        }
      }
    }
  }
  const walk = async (n) => {
    if (seen.has(n)) return
    seen.add(n)
    const it = loaded.get(n)
    if (!it) return
    await ensureLib(it)
    bad.push(...unresolvedImports(it))
    for (const dep of it.registryDependencies || []) await walk(dep.replace('@remocn/', ''))
  }
  await walk(name)
  if (bad.length) throw new Error(`${name}: unresolved imports ${[...new Set(bad)].slice(0, 3).join(', ')}`)
  const indexFile = (item.files || []).find((f) => /index\.tsx?$/.test(f.path))
  if (!indexFile) throw new Error(`${name}: no index file`)
  const src = (item.files || []).map((f) => f.content || '').join('\n')
  const exported = [...src.matchAll(/export (?:function|const) (\w+)/g)].map((m) => m[1])
  const config = await embedConfig(name)
  // embed 页给 captions 组件传纯文本字符串，站点侧转成逐词时间戳；本地按均匀语速估算。
  if (typeof config.props.captions === 'string') {
    const words = config.props.captions.split(/\s+/).filter(Boolean)
    const totalMs = config.durationInFrames / config.fps * 1000
    const start = 300
    const end = Math.max(start + words.length * 80, totalMs - 900)
    const step = (end - start) / words.length
    config.props.captions = words.map((w, k) => ({
      text: (k ? ' ' : '') + w,
      startMs: Math.round(start + k * step),
      endMs: Math.round(start + (k + 1) * step),
      timestampMs: Math.round(start + k * step),
      confidence: 1
    }))
  }
  const meta = catalog.get(name) || { section: 'unknown', looks_like: '', length: '' }
  const isTransition = /TransitionPresentation</.test(src) && exported.includes(camel(name))
  const needsChildren = /children: React\.ReactNode|children: ReactNode/.test(src) || /makeCanvasFilter/.test(src)
  const wanted = isTransition ? camel(name) : pascal(name)
  // 名字对不上时与 add_code_layer 的 resolveRemocnComponent 取同一个组件：先写子部件、最后写组合根。
  const components = exported.filter((e) => /^[A-Z]/.test(e) && !/^[A-Z0-9_$]+$/.test(e))
  const exp = exported.includes(wanted)
    ? wanted
    : exported.find((e) => e.toLowerCase() === wanted.toLowerCase()) ?? components[components.length - 1]
  if (!exp) throw new Error(`${name}: export ${wanted} not found in [${exported.join(', ')}]`)
  const entryPath = path.join(libDir, indexFile.target || indexFile.path.replace(/^registry\//, ''))
  // embed 演示 props 与注册表源码版本偶有错位（backdrop 旧版 fillType/color/gradient 对应新版 fill）。
  let demoProps = config.props
  if (name === 'backdrop' && demoProps.fillType && !demoProps.fill) {
    demoProps = { ...demoProps, fill: demoProps.fillType === 'gradient' ? { type: 'gradient', value: demoProps.gradient } : { type: 'color', value: demoProps.color } }
  }
  const propsJson = JSON.stringify(demoProps)
  let duration = config.durationInFrames
  let inner
  if (isTransition) {
    const length30 = Number((meta.length.match(/^(\d+)f/) || [])[1] || 30)
    const t = Math.max(1, Math.round(length30 * config.fps / 30))
    const pre = Math.round(1.0 * config.fps)
    const seq = pre + t
    duration = pre * 2 + t
    inner = `
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={${seq}}><DemoScene variant={0} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={M${i}.${exp}(${propsJson})} timing={linearTiming({ durationInFrames: ${t} })} />
        <TransitionSeries.Sequence durationInFrames={${seq}}><DemoScene variant={1} /></TransitionSeries.Sequence>
      </TransitionSeries>`
  } else if (needsChildren) {
    inner = `<M${i}.${exp} {...${propsJson}}><DemoScene /></M${i}.${exp}>`
  } else {
    inner = `<M${i}.${exp} {...${propsJson}} />`
  }
  // 官方 embed 的 previewBackdrop 决定演示底色（UI 组件多为白底深色 ink）；缺省时 UI 用白底、其余沿用深色舞台。
  const backdropCss = config.backdrop ? config.backdrop.value : (meta.section === 'ui' ? '#ffffff' : '#101010')
  // UI 组件固有像素尺寸小：先放进 512×288 的相对定位盒再放大 2.5 倍，九宫格里才看得清。
  const stage = meta.section === 'ui' && !isTransition && !needsChildren
    ? `<AbsoluteFill style={{ background: ${JSON.stringify(backdropCss)}, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 512, height: 288, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', transform: 'scale(2.5)' }}>${inner}</div></AbsoluteFill>`
    : `<AbsoluteFill style={{ background: ${JSON.stringify(backdropCss)} }}>${inner}</AbsoluteFill>`
  const body = `function C${i}() { return (${stage}\n    ) }`
  return {
    name,
    npmDeps: item.dependencies || [],
    importLine: `import * as M${i} from ${JSON.stringify(entryPath)}`,
    body,
    id: `p${i}`,
    meta: {
      name,
      section: meta.section,
      looks_like: meta.looks_like,
      length: meta.length,
      durationInFrames: duration,
      fps: config.fps,
      width: config.width,
      height: config.height,
      preview_image_path: path.join('previews', `${name}.jpg`),
      source_path: path.join('registry', `${name}.json.gz`),
      docs_path: path.join('docs', `${name}.md.gz`)
    }
  }
}

function browserExecutable() {
  const configured = process.env.REMOCN_PREVIEW_BROWSER_EXECUTABLE
  if (configured && fs.existsSync(configured)) return configured
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((r) => path.join(r, 'Google/Chrome/Application/chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  const found = candidates.find((c) => fs.existsSync(c))
  if (!found) throw new Error('Local Chrome/Chromium required; set REMOCN_PREVIEW_BROWSER_EXECUTABLE')
  return found
}

function binariesDirectory() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null
  const pkg = process.platform === 'darwin' ? `@remotion/compositor-darwin-${process.arch}` : '@remotion/compositor-win32-x64-msvc'
  const rendererRequire = createRequire(nodeRequire.resolve('@remotion/renderer'))
  return rendererRequire(pkg).dir
}

function labelSvg(seconds) {
  return Buffer.from(`<svg width="${CELL_W}" height="${CELL_H}"><rect x="0" y="0" width="86" height="20" fill="black" opacity="0.65"/><text x="6" y="14" font-family="monospace" font-size="12" fill="white">t=${seconds.toFixed(2)}s</text></svg>`)
}

// 注册表只给源码；staticFile() 引用的静态资产优先用离线包（resources/remocn/assets），站点上没有的再回源。
const assetCache = path.join(cacheDir, 'public')
await fsp.mkdir(assetCache, { recursive: true })
const offlineAssetsDir = path.join(root, 'resources', 'remocn', 'assets')
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
function offlineAssetFiles() {
  const files = []
  const walk = (directory, prefix) => {
    let entries = []
    try { entries = fs.readdirSync(directory, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative)
      else if (entry.name !== 'manifest.json') files.push(relative)
    }
  }
  walk(offlineAssetsDir, '')
  return files
}
const OFFLINE_ASSET_FILES = offlineAssetFiles()
// staticFile(`reel/reel-${i}.jpg`) 这类模板串：按前缀把离线包里同一组文件全部铺进 public。
const patternToRegExp = (pattern) => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\$\\\{[^}]*\\\}/g, '[^/]*')}$`)
async function stageAssets(specs, publicDir) {
  const assetNames = new Set()
  const patterns = new Set()
  const seen = new Set()
  const collect = (name) => {
    if (seen.has(name)) return
    seen.add(name)
    const item = loaded.get(name)
    if (!item) return
    for (const file of item.files || []) {
      const content = stripComments(file.content || '')
      for (const m of content.matchAll(/staticFile\(\s*([^)]*?)\s*\)/g)) {
        const arg = m[1].trim()
        const literal = arg.match(/^["'`]([^"'`]+)["'`]$/)
        if (literal) {
          if (literal[1].includes('${')) patterns.add(literal[1])
          else assetNames.add(literal[1])
          continue
        }
        const decl = content.match(new RegExp(`(?:const|let|var)\\s+${arg}\\s*=\\s*["'\`]([^"'\`]+)["'\`]`))
        if (decl) assetNames.add(decl[1])
      }
    }
    for (const dep of item.registryDependencies || []) collect(dep.replace('@remocn/', ''))
  }
  for (const s of specs) collect(s.name)
  const stage = async (asset, source) => {
    const dest = path.join(publicDir, asset)
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    await fsp.copyFile(source, dest)
  }
  // 离线包的模板图整包铺进 public：演示 props 里带来的图片路径不经过源码里的 staticFile() 字面量，扫源码抓不到。
  for (const asset of OFFLINE_ASSET_FILES) await stage(asset, path.join(offlineAssetsDir, asset))
  // 生成的入口里内联了演示 props，从中再捞一遍图片/媒体路径，站点上有而离线包没有的回源。
  const optionalNames = new Set()
  for (const s of specs) {
    for (const m of String(s.body || '').matchAll(/[A-Za-z0-9_\-./]+\.(?:jpe?g|png|svg|webp|gif|avif|mp4|webm|mov|mp3|wav)/gi)) {
      const asset = m[0].replace(/^\.?\//, '').replace(/^public\//, '')
      if (!asset || asset.includes('..')) continue
      optionalNames.add(asset)
    }
  }
  for (const pattern of patterns) {
    const matcher = patternToRegExp(pattern)
    for (const asset of OFFLINE_ASSET_FILES.filter((file) => matcher.test(file))) {
      await stage(asset, path.join(offlineAssetsDir, asset))
    }
  }
  for (const asset of assetNames) {
    const offline = path.join(offlineAssetsDir, asset)
    if (fs.existsSync(offline)) { await stage(asset, offline); continue }
    const cacheFile = path.join(assetCache, asset.replace(/\//g, '_'))
    if (!fs.existsSync(cacheFile)) {
      const res = await fetch(`https://remocn.dev/${asset}`)
      if (!res.ok) throw new Error(`asset https://remocn.dev/${asset} -> ${res.status}`)
      await fsp.writeFile(cacheFile, Buffer.from(await res.arrayBuffer()))
    }
    await stage(asset, cacheFile)
  }
  // props 里捞出来的路径只是猜测：站点上没有就跳过，不能因此把整批组件判失败。
  for (const asset of optionalNames) {
    if (assetNames.has(asset)) continue
    const offline = path.join(offlineAssetsDir, asset)
    if (fs.existsSync(offline)) { await stage(asset, offline); continue }
    const cacheFile = path.join(assetCache, asset.replace(/\//g, '_'))
    if (!fs.existsSync(cacheFile)) {
      try {
        const res = await fetch(`https://remocn.dev/${asset}`)
        if (!res.ok) continue
        await fsp.writeFile(cacheFile, Buffer.from(await res.arrayBuffer()))
      } catch { continue }
    }
    await stage(asset, cacheFile)
  }
}

function webpackOverride(libDir) {
  return (cfg) => ({
    ...cfg,
    // 注册表源码按 automatic JSX runtime 编写（不 import React），仓库 tsconfig 是 classic。
    module: {
      ...cfg.module,
      rules: (cfg.module?.rules || []).map((rule) => {
        if (!rule || typeof rule !== 'object' || !Array.isArray(rule.use)) return rule
        return {
          ...rule,
          use: rule.use.map((u) => (u && typeof u === 'object' && typeof u.loader === 'string' && u.loader.includes('esbuild-loader'))
            ? { ...u, options: { ...u.options, jsx: 'automatic' } }
            : u)
        }
      })
    },
    resolve: {
      ...cfg.resolve,
      modules: [path.join(root, 'node_modules'), ...(cfg.resolve?.modules || ['node_modules'])],
      alias: { ...(cfg.resolve?.alias || {}), '@/lib': path.join(libDir, 'lib'), '@/components': path.join(libDir, 'components') }
    }
  })
}

async function pool(items, n, fn) {
  const queue = [...items]
  const workers = Array.from({ length: Math.min(n, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await fn(item)
    }
  })
  await Promise.all(workers)
}

const browser = SOURCE_ONLY ? null : await openBrowser('chrome', { browserExecutable: browserExecutable(), logLevel: 'error' })
const binaries = binariesDirectory()
const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'remocn-stills-'))
const failures = []
const successes = []
let totalBytes = 0
let rendered = 0

async function writeSideAssets(name) {
  const regText = await cachedFetch(`https://remocn.dev/r/${name}.json`, path.join(regDir, `${name}.json`))
  await fsp.writeFile(path.join(regOutDir, `${name}.json.gz`), gzipSync(Buffer.from(regText, 'utf8'), { level: 9 }))
  const docsUrl = catalog.get(name)?.docs
  if (docsUrl) {
    const docsText = await cachedFetch(docsUrl, path.join(docsDir, `${name}.md`))
    await fsp.writeFile(path.join(docsOutDir, `${name}.md.gz`), gzipSync(Buffer.from(docsText, 'utf8'), { level: 9 }))
  }
}

async function renderSpec(spec, bundleDir) {
  const out = path.join(previewsDir, `${spec.name}.jpg`)
  if (fs.existsSync(out) && !FORCE) {
    successes.push(spec)
    await writeSideAssets(spec.name)
    return
  }
  const common = { serveUrl: bundleDir, inputProps: {}, puppeteerInstance: browser, binariesDirectory: binaries, logLevel: 'error', timeoutInMilliseconds: 60_000 }
  const composition = await selectComposition({ ...common, id: spec.id })
  const cells = []
  for (let k = 0; k < 9; k++) {
    const frame = Math.round(k * (spec.meta.durationInFrames - 1) / 8)
    const still = path.join(tmpDir, `${spec.name}-${k}.png`)
    await renderStill({ ...common, composition, output: still, imageFormat: 'png', frame })
    const cell = await sharp(still).resize(CELL_W, CELL_H, { fit: 'cover' }).toBuffer()
    cells.push({ input: cell, left: (k % COLS) * CELL_W, top: Math.floor(k / COLS) * CELL_H })
    cells.push({ input: labelSvg(frame / spec.meta.fps), left: (k % COLS) * CELL_W, top: Math.floor(k / COLS) * CELL_H })
    await fsp.unlink(still)
  }
  await sharp({ create: { width: CELL_W * COLS, height: CELL_H * ROWS, channels: 3, background: '#101010' } })
    .composite(cells)
    .jpeg({ quality: 82 })
    .toFile(out)
  const size = fs.statSync(out).size
  totalBytes += size
  rendered++
  console.log(`${spec.name}.jpg ${(size / 1024).toFixed(1)} KB`)
  successes.push(spec)
  await writeSideAssets(spec.name)
}

// bundle 失败时二分定位坏组件，避免一个坏组件拖垮整批。
async function renderBatch(specs, batchNo) {
  if (!specs.length) return
  const batchDir = path.join(projDir, `batch-${batchNo}`)
  const publicDir = path.join(batchDir, 'public')
  await fsp.mkdir(publicDir, { recursive: true })
  const entrySource = `
import React from 'react'
import { AbsoluteFill, Composition, registerRoot } from 'remotion'
import { TransitionSeries, linearTiming } from '@remotion/transitions'
${specs.map((s) => s.importLine).join('\n')}
${DEMO_SCENE}
${specs.map((s) => s.body).join('\n')}
function Root() {
  return (
    <>
${specs.map((s) => `      <Composition id="${s.id}" component={C${s.id.slice(1)}} durationInFrames={${s.meta.durationInFrames}} fps={${s.meta.fps}} width={${s.meta.width}} height={${s.meta.height}} />`).join('\n')}
    </>
  )
}
registerRoot(Root)
`
  const entryPoint = path.join(batchDir, 'index.tsx')
  await fsp.writeFile(entryPoint, entrySource)
  const bundleDir = path.join(batchDir, 'bundle')
  try {
    await stageAssets(specs, publicDir)
    console.log(`bundling batch ${batchNo}: ${specs.length} components…`)
    await bundle({ entryPoint, outDir: bundleDir, publicDir, rootDir: root, webpackOverride: webpackOverride(libDir) })
  } catch (error) {
    if (specs.length === 1) {
      failures.push({ name: specs[0].name, stage: 'bundle', error: String(error.message || error).slice(0, 300) })
      console.warn(`FAIL bundle ${specs[0].name}: ${String(error.message || error).slice(0, 200)}`)
      return
    }
    const mid = Math.floor(specs.length / 2)
    await renderBatch(specs.slice(0, mid), `${batchNo}a`)
    await renderBatch(specs.slice(mid), `${batchNo}b`)
    return
  }
  await pool(specs, CONCURRENCY, async (spec) => {
    try {
      await renderSpec(spec, bundleDir)
    } catch (error) {
      failures.push({ name: spec.name, stage: 'render', error: String(error.message || error).slice(0, 300) })
      console.warn(`FAIL render ${spec.name}: ${String(error.message || error).slice(0, 200)}`)
    }
  })
}

const oldIndex = fs.existsSync(path.join(outRoot, 'index.json'))
  ? new Map(JSON.parse(fs.readFileSync(path.join(outRoot, 'index.json'), 'utf8')).components.map((c) => [c.name, c]))
  : new Map()

let cursor = 0
let batchNo = 0
try {
  while (!SOURCE_ONLY && successes.length < TARGET && cursor < order.length) {
    if (LIMIT && rendered >= LIMIT) break
    const batchNames = []
    while (batchNames.length < BATCH && cursor < order.length) {
      const name = order[cursor++]
      if (NAMES.length && !NAMES.includes(name)) continue
      if (successes.some((s) => s.name === name)) continue
      batchNames.push(name)
    }
    if (!batchNames.length) break
    const specs = []
    const pending = []
    for (const name of batchNames) {
      const old = oldIndex.get(name)
      if (old && fs.existsSync(path.join(previewsDir, `${name}.jpg`)) && !FORCE) {
        specs.push({ name, npmDeps: [], importLine: '', body: '', id: `p0`, meta: { ...old, source_path: path.join('registry', `${name}.json.gz`), docs_path: path.join('docs', `${name}.md.gz`) } })
        continue
      }
      try {
        const item = await loadTree(name)
        pending.push({ name, npmDeps: item.dependencies || [] })
      } catch (error) {
        failures.push({ name, stage: 'prepare', error: String(error.message || error).slice(0, 300) })
        console.warn(`FAIL prepare ${name}: ${String(error.message || error).slice(0, 200)}`)
      }
    }
    // 缺失的 npm 依赖装为 devDependencies（只用于生成，不进安装包）；先装再预检/prepare。
    const missing = [...new Set(pending.flatMap((s) => s.npmDeps))].filter((d) => !fs.existsSync(path.join(root, 'node_modules', d)))
    if (missing.length) {
      console.log(`installing devDeps: ${missing.join(', ')}`)
      const res = spawnSync('pnpm', ['add', '-D', ...missing], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
      if (res.status !== 0) {
        for (const s of pending.filter((s) => s.npmDeps.some((d) => missing.includes(d)))) {
          failures.push({ name: s.name, stage: 'deps', error: 'pnpm add failed' })
          console.warn(`FAIL deps ${s.name}`)
        }
        const keep = pending.filter((s) => !s.npmDeps.some((d) => missing.includes(d)))
        pending.length = 0
        pending.push(...keep)
      }
    }
    for (const p of pending) {
      try {
        specs.push(await prepare(p.name, specs.length))
      } catch (error) {
        failures.push({ name: p.name, stage: 'prepare', error: String(error.message || error).slice(0, 300) })
        console.warn(`FAIL prepare ${p.name}: ${String(error.message || error).slice(0, 200)}`)
      }
    }
    // 复用旧索引的条目无需 bundle；其余正常渲染。
    const reused = specs.filter((s) => !s.importLine)
    for (const s of reused) { successes.push(s); await writeSideAssets(s.name) }
    await renderBatch(specs.filter((s) => s.importLine), batchNo++)
    console.log(`progress: ${successes.length}/${TARGET} successes, ${failures.length} failures`)
  }
} finally {
  await browser?.close({ silent: true }).catch(() => undefined)
  await fsp.rm(tmpDir, { recursive: true, force: true })
  if (!process.env.KEEP_TMP) await fsp.rm(projDir, { recursive: true, force: true })
  else console.log('kept project dir:', projDir)
}

const mergedIndex = new Map(oldIndex)
for (const s of successes) mergedIndex.set(s.name, s.meta)

// --source-only：把目录里每个组件的注册表源码与官方 docs 补齐进离线包。
// 已有九宫格的保留；没有的索引项 preview_image_path 记 null（与库依赖条目一致：可取源码、无预览图）。
if (SOURCE_ONLY) {
  const names = [...catalog.keys()]
  const sourceFailures = []
  let done = 0
  await pool(names, 8, async (name) => {
    try {
      await writeSideAssets(name)
      const cat = catalog.get(name)
      const old = mergedIndex.get(name)
      const hasPreview = fs.existsSync(path.join(previewsDir, `${name}.jpg`))
      const hasDocs = fs.existsSync(path.join(docsOutDir, `${name}.md.gz`))
      mergedIndex.set(name, {
        name,
        section: cat?.section || old?.section || 'unknown',
        looks_like: cat?.looks_like || old?.looks_like || '',
        length: cat?.length || old?.length || '',
        durationInFrames: old?.durationInFrames ?? null,
        fps: old?.fps ?? null,
        width: old?.width ?? null,
        height: old?.height ?? null,
        preview_image_path: hasPreview ? path.join('previews', `${name}.jpg`) : null,
        source_path: path.join('registry', `${name}.json.gz`),
        ...(hasDocs ? { docs_path: path.join('docs', `${name}.md.gz`) } : {})
      })
    } catch (error) {
      sourceFailures.push({ name, stage: 'source', error: String(error.message || error).slice(0, 300) })
      console.warn(`FAIL source ${name}: ${String(error.message || error).slice(0, 200)}`)
    }
    if (++done % 100 === 0) console.log(`source backfill: ${done}/${names.length}`)
  })
  console.log(`source backfill: ${names.length - sourceFailures.length}/${names.length} ok, ${sourceFailures.length} failures`)
  failures.push(...sourceFailures)
}

// 依赖源码补齐：registry gz 只含组件自身 files，registryDependencies 指向的库模块
// （frame-rate/timeline/glide 等，多数不在公开目录、无 embed 页）必须同样离线可用，
// 否则"原样落盘复用内置源码"不成立，AI 只能手写效果。这里只补源码 gz，不渲染预览。
const depQueue = [...mergedIndex.keys()]
const seenDeps = new Set()
const depFailures = []
while (depQueue.length) {
  const name = depQueue.shift()
  const gzPath = path.join(regOutDir, `${name}.json.gz`)
  if (!fs.existsSync(gzPath)) continue
  let item
  try { item = JSON.parse(gunzipSync(fs.readFileSync(gzPath)).toString('utf8')) } catch { continue }
  for (const raw of item.registryDependencies || []) {
    const dep = raw.replace('@remocn/', '')
    if (seenDeps.has(dep)) continue
    seenDeps.add(dep)
    try {
      const text = await cachedFetch(`https://remocn.dev/r/${dep}.json`, path.join(regDir, `${dep}.json`))
      JSON.parse(text)
      await fsp.writeFile(path.join(regOutDir, `${dep}.json.gz`), gzipSync(Buffer.from(text, 'utf8'), { level: 9 }))
      const catEntry = catalog.get(dep)
      let docsPath = null
      if (catEntry?.docs) {
        const docsText = await cachedFetch(catEntry.docs, path.join(docsDir, `${dep}.md`))
        await fsp.writeFile(path.join(docsOutDir, `${dep}.md.gz`), gzipSync(Buffer.from(docsText, 'utf8'), { level: 9 }))
        docsPath = path.join('docs', `${dep}.md.gz`)
      }
      if (!mergedIndex.has(dep)) {
        mergedIndex.set(dep, {
          name: dep,
          section: catEntry?.section || 'library',
          looks_like: catEntry?.looks_like || '',
          length: catEntry?.length || '',
          durationInFrames: null,
          fps: null,
          width: null,
          height: null,
          preview_image_path: null,
          source_path: path.join('registry', `${dep}.json.gz`),
          ...(docsPath ? { docs_path: docsPath } : {})
        })
      }
      depQueue.push(dep)
    } catch (error) {
      depFailures.push({ name: dep, error: String(error.message || error).slice(0, 200) })
      console.warn(`FAIL dep-source ${dep}: ${String(error.message || error).slice(0, 200)}`)
    }
  }
}
if (depFailures.length) console.warn(`dependency source failures: ${depFailures.length} (see /tmp/remocn-failures.json)`)

await fsp.writeFile(path.join(outRoot, 'catalog.json'), JSON.stringify({
  note: 'Full remocn component catalog (offline search source). length_frames null means sustained/transcript-driven.',
  components: [...catalog.values()]
}, null, 2))
await fsp.writeFile(path.join(outRoot, 'index.json'), JSON.stringify({
  note: 'Prebuilt offline assets for bundled remocn components: 3×3 JPG contact sheet (9 sampled frames with time labels), registry source (gz) and official docs (gz). Paths relative to this file. Entries with preview_image_path null ship registry source and docs but no contact sheet (library dependency sources, or components whose sheet the site cannot provide); they still install and render offline.',
  components: [...mergedIndex.values()].filter((entry) => !OFFLINE_EXCLUDED.has(entry.name))
}, null, 2))
await fsp.writeFile('/tmp/remocn-failures.json', JSON.stringify({ failures, depFailures }, null, 2))
console.log(`done: ${successes.length} bundled (${rendered} rendered this run), ${(totalBytes / 1024 / 1024).toFixed(2)} MB new previews, ${failures.length} failures; catalog ${catalog.size}`)