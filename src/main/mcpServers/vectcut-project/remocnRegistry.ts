import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

import { getResourcePath } from '@main/utils'

// 离线注册表（resources/remocn/registry/*.json.gz）是 shadcn registry 格式：每个条目带 files[].path 与 content，
// 组件之间用 @remocn/<name>、@/lib/remocn/*、@/components/remocn/* 互相引用。代码图层编译时按虚拟路径解析，
// 不往工作区落任何源码文件。
type RegistryFile = { path?: string; content?: string }
type RegistryEntry = { name?: string; type?: string; files?: RegistryFile[] }

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js']
const REGISTRY_FILE_SUFFIX = '.json.gz'

type PathIndex = {
  /** 虚拟路径 → 所属条目与文件下标 */
  paths: Map<string, { entry: string; index: number }>
  entryFiles: Map<string, string[]>
  entryTypes: Map<string, string>
}

let index: PathIndex | undefined
const entryCache = new Map<string, { name: string; type: string; files: { path: string; content: string }[] }>()

function registryDirectory(): string {
  return path.join(getResourcePath(), 'remocn', 'registry')
}

function readEntryFile(name: string): { name: string; type: string; files: { path: string; content: string }[] } | undefined {
  const cached = entryCache.get(name)
  if (cached) return cached
  const file = path.join(registryDirectory(), `${name}${REGISTRY_FILE_SUFFIX}`)
  if (!fs.existsSync(file)) return undefined
  const raw = JSON.parse(gunzipSync(fs.readFileSync(file)).toString('utf8')) as RegistryEntry
  const entry = {
    name: raw.name ?? name,
    type: raw.type ?? 'registry:component',
    files: (raw.files ?? [])
      .filter((item): item is { path: string; content: string } => typeof item.path === 'string' && typeof item.content === 'string')
      .map((item) => ({ path: item.path, content: item.content }))
  }
  entryCache.set(name, entry)
  return entry
}

/** 只建路径索引，不留内容：839 个条目全量解压约几十兆，按需再读单个条目。 */
function buildIndex(): PathIndex {
  const paths = new Map<string, { entry: string; index: number }>()
  const entryFiles = new Map<string, string[]>()
  const entryTypes = new Map<string, string>()
  let files: string[] = []
  try {
    files = fs.readdirSync(registryDirectory()).filter((file) => file.endsWith(REGISTRY_FILE_SUFFIX)).sort()
  } catch {
    return { paths, entryFiles, entryTypes }
  }
  for (const file of files) {
    const name = file.slice(0, -REGISTRY_FILE_SUFFIX.length)
    const raw = JSON.parse(gunzipSync(fs.readFileSync(path.join(registryDirectory(), file))).toString('utf8')) as RegistryEntry
    const list = (raw.files ?? []).map((item) => item.path).filter((value): value is string => typeof value === 'string')
    entryFiles.set(name, list)
    entryTypes.set(name, raw.type ?? 'registry:component')
    list.forEach((virtualPath, position) => paths.set(virtualPath, { entry: name, index: position }))
  }
  return { paths, entryFiles, entryTypes }
}

function getIndex(): PathIndex {
  return (index ??= buildIndex())
}

function tryPath(base: string): string | null {
  const { paths } = getIndex()
  for (const extension of EXTENSIONS) if (paths.has(base + extension)) return base + extension
  for (const extension of EXTENSIONS) if (paths.has(base + '/index' + extension)) return base + '/index' + extension
  return null
}

/** 别名里的目录层级和注册表不完全一致（@/components/remocn/button 落在 registry/remocn-ui/button），按根目录逐个试，最后才按后缀兜底。 */
function suffixMatch(rest: string): string | null {
  const { paths } = getIndex()
  const ordered = [...paths.keys()].sort((a, b) => rootRank(a) - rootRank(b) || a.localeCompare(b))
  for (const extension of EXTENSIONS) {
    const hit = ordered.find((candidate) => candidate.endsWith(`/${rest}${extension}`))
    if (hit) return hit
  }
  for (const extension of EXTENSIONS) {
    const hit = ordered.find((candidate) => candidate.endsWith(`/${rest}/index${extension}`))
    if (hit) return hit
  }
  return null
}

// 同名文件在三个根目录里都可能出现，组件与库优先于模板，兜底匹配才不会串到模板的同名文件上。
function rootRank(candidate: string): number {
  if (candidate.startsWith('registry/remocn/')) return 0
  if (candidate.startsWith('registry/remocn-ui/')) return 1
  return 2
}

export function isRegistrySpecifier(specifier: string): boolean {
  return specifier.startsWith('@remocn/') || /^@\/(?:lib|components)\/remocn(?:-ui)?(?:\/|$)/.test(specifier)
}

const ASSET_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.svg', '.webp', '.gif', '.avif', '.mp4', '.webm', '.mov', '.mp3', '.wav', '.ttf', '.otf', '.woff', '.woff2'])

let assetIndex: Map<string, string> | undefined

/** remocn 组件 staticFile() 用到的模板图：组件里的相对路径 → 离线包内绝对路径。 */
export function registryAssets(): Map<string, string> {
  if (assetIndex) return assetIndex
  const map = new Map<string, string>()
  const walk = (directory: string, prefix: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative)
      else if (ASSET_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) map.set(relative, path.join(directory, entry.name))
    }
  }
  walk(path.join(getResourcePath(), 'remocn', 'assets'), '')
  assetIndex = map
  return map
}

export type RegistryFontFace = {
  importName: string
  family: string
  /** @fontsource/<包名> 的 CSS 导入请求的字体面：注册时用 family 这个族名，而不是桥接的 VectCutGoogleFont-*。 */
  fontsource: string | null
  file: string
  style: string
  weight: string
  stretch: string | null
  subset: string
  unicodeRange: string | null
}

let fontIndex: RegistryFontFace[] | undefined

/** 组件 loadFont()/loadVariableFont()/@fontsource 导入用到的字体面；manifest 缺失或文件没随包时返回空数组，运行时退回兜底字体。 */
export function registryFontFaces(): RegistryFontFace[] {
  if (fontIndex) return fontIndex
  let faces: RegistryFontFace[] = []
  try {
    const root = path.join(getResourcePath(), 'remocn', 'fonts')
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as { entries?: RegistryFontFace[] }
    faces = (raw.entries ?? [])
      .filter((entry) => typeof entry.importName === 'string' && typeof entry.file === 'string')
      .map((entry) => ({ ...entry, file: path.join(root, entry.file) }))
      .filter((entry) => fs.existsSync(entry.file))
  } catch {
    faces = []
  }
  fontIndex = faces
  return faces
}

/** 条目主文件：优先 index.tsx/ts，否则取第一个文件。 */
export function registryEntryMain(name: string): string | null {
  const files = getIndex().entryFiles.get(name)
  if (!files?.length) return null
  return files.find((file) => /\/index\.tsx?$/.test(file)) ?? files[0]
}

export function registryEntryType(name: string): string | null {
  return getIndex().entryTypes.get(name) ?? null
}

export function resolveRegistrySpecifier(specifier: string): string | null {
  if (specifier.startsWith('@remocn/')) return registryEntryMain(specifier.slice('@remocn/'.length))
  const match = /^@\/(?:lib|components)\/(remocn(?:-ui)?)(?:\/(.+))?$/.exec(specifier)
  if (!match) return null
  const rest = match[2]
  const roots = match[1] === 'remocn-ui'
    ? ['registry/remocn-ui', 'registry/remocn']
    : ['registry/remocn', 'registry/remocn-ui']
  if (!rest) {
    for (const root of roots) {
      const hit = tryPath(root) ?? tryPath(`${root}/core`)
      if (hit) return hit
    }
    return null
  }
  for (const root of roots) {
    const hit = tryPath(`${root}/${rest}`) ?? tryPath(`${root}/core/${rest}`)
    if (hit) return hit
  }
  return suffixMatch(rest)
}

export function resolveRegistryRelative(importer: string, specifier: string): string | null {
  return tryPath(path.posix.join(path.posix.dirname(importer), specifier))
}

export function readRegistryFile(virtualPath: string): string | null {
  const hit = getIndex().paths.get(virtualPath)
  if (!hit) return null
  return readEntryFile(hit.entry)?.files[hit.index]?.content ?? null
}

const EXPORT_DECLARATION = /export\s+(?:async\s+)?(?:function|const|class|let|var)\s+([A-Za-z0-9_$]+)/g
const EXPORT_LIST = /export\s*\{([^}]*)\}/g

/** 主文件导出的组件名：注册表组件几乎都是具名导出，没有 default。 */
export function registryExports(virtualPath: string): { names: string[]; hasDefault: boolean } {
  const content = readRegistryFile(virtualPath) ?? ''
  const names = new Set<string>()
  for (const match of content.matchAll(EXPORT_DECLARATION)) names.add(match[1])
  for (const match of content.matchAll(EXPORT_LIST)) {
    for (const part of match[1].split(',')) {
      const [rawName, alias] = part.trim().split(/\s+as\s+/)
      const name = (alias ?? rawName ?? '').trim()
      if (!name || rawName?.trim() === 'type' || name === 'type') continue
      names.add(name)
    }
  }
  return { names: [...names], hasDefault: /export\s+default\s/.test(content) }
}

const normalize = (value: string): string => value.replace(/[^a-z0-9]/gi, '').toLowerCase()

/** add_code_layer({component}) 用：把注册表条目变成一段可编译的入口代码。 */
export function resolveRemocnComponent(name: string, exportName?: string): { wrapper: string; exportName: string; mainPath: string } {
  const mainPath = registryEntryMain(name)
  if (!mainPath) {
    throw new Error(`离线注册表里没有 remocn 组件：${name}。先用 remocn 的 search_components 确认组件名（用英文关键词搜）。`)
  }
  const type = registryEntryType(name)
  if (type === 'registry:lib') {
    throw new Error(`${name} 是 remocn 的库依赖（${type}），不是可安装的组件：它只在别的组件内部被引用。`)
  }
  const { names, hasDefault } = registryExports(mainPath)
  // 排除 SLIDE_SWAP_DEFAULTS 这类全大写常量，它们不是组件。
  const components = names.filter((candidate) => /^[A-Z]/.test(candidate) && !/^[A-Z0-9_$]+$/.test(candidate))
  const prefixed = components.filter((candidate) => normalize(candidate).startsWith(normalize(name)))
  const chosen = exportName
    ?? (hasDefault ? 'default' : undefined)
    ?? names.find((candidate) => normalize(candidate) === normalize(name))
    ?? (prefixed.length === 1 ? prefixed[0] : undefined)
    ?? (components.length === 1 ? components[0] : undefined)
    // 多个候选时取最后声明的那个：注册表习惯先写子部件（Enter/Item），最后写组合根（Scenes）。
    ?? components[components.length - 1]
  if (!chosen) {
    throw new Error(`${name} 的主文件导出了多个候选组件（${names.join('、') || '无'}），用 component_export 指定要装哪一个。`)
  }
  if (chosen !== 'default' && !names.includes(chosen)) {
    throw new Error(`${name} 没有导出 ${chosen}，可选：${names.join('、') || 'default'}`)
  }
  const wrapper = chosen === 'default'
    ? `export { default } from '@remocn/${name}'`
    : `export { ${chosen} as default } from '@remocn/${name}'`
  return { wrapper, exportName: chosen, mainPath }
}
