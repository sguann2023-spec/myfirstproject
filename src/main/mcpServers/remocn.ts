import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

// pi-codemode 是纯 ESM（exports 只有 import 条件），主进程 bundle 是 CJS，静态 import 会被编译成 require() 而报 ERR_PACKAGE_PATH_NOT_EXPORTED。
type SearchCatalog = typeof import('@earendil-works/pi-codemode/discovery')['searchCatalog']
let discoveryModule: Promise<{ searchCatalog: SearchCatalog }> | undefined
const loadDiscovery = () => (discoveryModule ??= import('@earendil-works/pi-codemode/discovery'))

// pi-codemode 只把 ≤400 字符的 namespace instructions 内联进每个 api() 答案头部，超了只剩一行 describeNamespace 指针，
// 所以硬边界必须压进 400 字符；长版细节跟着入口工具 search_components，四个工具各背一份会把整个 namespace 顶出全文预算。
const namespaceInstructions = 'Remocn = motion graphics and animated text stickers, NOT speech subtitles: use caption-template for timestamped speech captions, text-animation for in/out/loop text presets. Always search first, then read get_component before choosing props; queries must be English keywords. Fully offline, no MP4: install with add_code_layer({component}) and never reimplement the animation yourself.'

const guidance = 'ROLE BOUNDARY: Remocn components are independent GIF-like motion graphics or animated stickers expressed through replaceable text, not subtitle templates (GIF-like describes their visual role, not a guaranteed GIF output format). Use them for keyword emphasis, punchlines, decorative titles, full-screen effect demonstrations, product presentations and PPT-style explanations. They may accompany speech as a separate visual accent, but must not transcribe the speaker or replace timestamped speech captions. Always use caption-template for speech-synchronized caption animation; never implement it through Remocn. For entrance/exit/loop presets applied to the text itself use text-animation. Always search first and read get_component before choosing props. BUNDLED-FIRST reuse: every component ships offline; inside the vectcut-project editing pipeline install one with add_code_layer({component:\'<name>\'}) — the project compiler resolves the registry source, its @/lib dependencies and its npm dependencies itself, renders it live in the preview tab and the export, and never writes registry files into the workspace or installs npm packages; only outside that pipeline (your own Remotion project) do you gunzip the registry JSON get_component lists, write its files to their target paths and install the listed npm dependencies. NEVER reimplement or approximate the effect animation yourself. This service only searches, plans and returns docs/previews/source; it does not install code, edit timelines or render MP4. Fully offline: the whole 798-component catalog is bundled for search, and the bundled subset (index.json) ships prebuilt 3×3 JPG contact sheets (9 sampled frames with time labels, default demo props), registry source and official docs; no network or login at call time. Offline search is BM25 over English catalog text — non-English queries are rejected with an error, so translate briefs into English keywords first, and a query that matches nothing returns no components; bundled components rank first. preview_component shows default demo props only; supplied props are not reflected offline, apply them through add_code_layer props or in your own composition using the registry source from get_component. plan_video serves cached archetype recipes, not live generation. Local font IDs from caption-template and Jianying draft font/animation/template names from draft-elements are not Remocn identifiers; the draft and direct-output pipelines keep separate catalogs. Load the selected font in the actual composition and verify Chinese layout. Use available local composition/rendering tools for independent effect production; never claim a preview sheet is a finished video.'

// 场景标签：离线目录是英文词法文本，标签用高信号英文词组在组件文本里命中，命中数即相关度。
// 中文别名只用于把用户口语场景映射到标签 id，不参与 BM25 索引。
const SCENARIO_TAGS = [
  { id: 'talking-head', aliases: ['口播', '口播视频'], keywords: ['keyword emphasis', 'emphasis', 'caption', 'subtitle', 'speech', 'talking', 'speaker', 'lower third', 'word by word', 'punchline', 'pop in', 'sticker', 'text sticker', 'karaoke', 'hook'] },
  { id: 'montage', aliases: ['混剪'], keywords: ['transition', 'beat', 'rhythm', 'whip', 'glitch', 'zoom', 'speed ramp', 'montage', 'seamless loop', 'loop', 'match cut', 'flash cut', 'cut'] },
  { id: 'ecommerce', aliases: ['带货', '电商'], keywords: ['product', 'price', 'pricing', 'discount', 'sale', 'call to action', 'cta', 'buy', 'shop', 'offer', 'unboxing', 'badge', 'cart', 'deal', 'coupon', 'checkout', 'feature callout'] },
  { id: 'explainer', aliases: ['知识科普', '科普', '知识'], keywords: ['explainer', 'explaining', 'step', 'diagram', 'chart', 'number', 'counter', 'timeline', 'process', 'flow', 'bullet', 'tutorial', 'how it works', 'lesson', 'comparison', 'versus', 'definition'] },
  { id: 'local-store', aliases: ['线下门店引流', '门店引流', '门店'], keywords: ['storefront', 'location pin', 'map pin', 'opening hours', 'directions', 'visit us', 'qr code', 'coupon', 'foot traffic', 'nearby', 'check in', 'store locator', 'in store'] },
  { id: 'personal-ip', aliases: ['ip', '个人ip', 'ip人设'], keywords: ['logo', 'brand', 'intro', 'lower third', 'handle', 'social', 'subscribe', 'follow', 'watermark', 'signature', 'channel', 'creator', 'avatar', 'profile', 'personal brand'] },
  { id: 'promo', aliases: ['宣传', '宣传片', '推广'], keywords: ['promo', 'launch', 'announcement', 'teaser', 'banner', 'hero', 'showcase', 'reveal', 'outro', 'sting', 'bumper', 'trailer', 'campaign', 'title card'] },
  { id: 'event', aliases: ['活动', '活动预告'], keywords: ['event', 'countdown', 'ticket', 'schedule', 'lineup', 'webinar', 'conference', 'registration', 'rsvp', 'calendar', 'save the date', 'invite', 'you are invited'] },
  { id: 'data-report', aliases: ['数据报告', '数据'], keywords: ['chart', 'graph', 'stat', 'percentage', 'counter', 'ranking', 'dashboard', 'metric', 'kpi', 'table', 'bar chart', 'line chart', 'pie chart', 'heatmap', 'growth'] },
  { id: 'livestream', aliases: ['直播'], keywords: ['live stream', 'livestream', 'streamer', 'live activity', 'chat overlay', 'donation', 'gift', 'poll', 'viewer count', 'broadcast stinger'] },
  { id: 'title-hook', aliases: ['标题', '开场钩子', '钩子'], keywords: ['title', 'headline', 'hook', 'opener', 'chapter', 'title card', 'lower third', 'eyebrow'] },
  { id: 'testimonial', aliases: ['口碑', '用户证言', '证言'], keywords: ['testimonial', 'quote', 'review', 'customer', 'rating', 'stars', 'social proof'] }
] as const

const TAG_PATTERNS = new Map<string, RegExp[]>(SCENARIO_TAGS.map((tag) => [
  tag.id,
  tag.keywords.map((keyword) => new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`))
]))
const TAG_ALIASES = new Map<string, string>()
for (const tag of SCENARIO_TAGS) {
  TAG_ALIASES.set(tag.id, tag.id)
  for (const alias of tag.aliases) TAG_ALIASES.set(alias.toLowerCase(), tag.id)
}
const TAG_IDS = SCENARIO_TAGS.map((tag) => tag.id).join(', ')

function resolveTag(value: string): string {
  const id = TAG_ALIASES.get(value.trim().toLowerCase().replace(/[\s_]+/g, '-'))
  if (!id) throw new Error(`Unknown tag "${value}". Valid tags: ${TAG_IDS}. Chinese aliases are accepted (for example 口播, 混剪, 带货, 知识科普, 线下门店引流, IP, 宣传); tags only filter the offline catalog, they do not replace English query keywords.`)
  return id
}

const schemas = {
  search_components: z.object({
    query: z.string().max(500).optional(),
    queries: z.array(z.string().min(1).max(200)).min(1).max(5).optional(),
    tags: z.array(z.string().min(1).max(40)).min(1).max(6).optional(),
    vibe: z.enum(['clean', 'premium', 'tech', 'data', 'playful', 'social', 'paper']).optional(),
    maxLength: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    bundledOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).optional()
  }).strict(),
  get_component: z.object({ name: z.string().max(200) }).strict(),
  plan_video: z.object({
    brief: z.string().min(1).max(2000),
    archetype: z.enum(['product-demo', 'changelog', 'feature-announcement', 'oss-showcase', 'cli-tool-demo', 'testimonial-reel', 'year-in-review', 'pricing-reveal', 'logo-bumper']).optional(),
    durationSeconds: z.number().finite().positive().max(600).optional()
  }).strict(),
  preview_component: z.object({ name: z.string().max(200), props: z.record(z.string(), z.json()).optional() }).strict()
}
type ToolName = keyof typeof schemas
const descriptions: Record<ToolName, string> = {
  search_components: 'Pick ready-made independent text/motion effects: keyword emphasis, decorative text stickers, punchline pops, title & logo stings, full-screen effect demos, product presentations, PPT-style explanations (independent text effects, keyword emphasis, text cards, title stings, product demos, PPT explainers; NOT speech captions). Searches the bundled 798-component catalog offline by English keywords. ENGLISH ONLY, ENFORCED: the catalog is English text and matching is lexical, so a non-English query matches nothing and is rejected with an error instead of returning unrelated components — translate the brief into English keywords BEFORE calling (for example "keyword emphasis", "text sticker", "title", "outline"). Pass short keyword phrases, never a sentence and never another language: 1–5 phrases via `queries` (max 5). Ranking is BM25 over the catalog text, so a query that matches nothing returns zero components instead of unrelated filler — read the miss note and re-search with other English keywords. Optional `tags` (1–6) narrows to a video scenario before ranking: ' + TAG_IDS + ' (English ids; Chinese aliases such as 口播/混剪/带货/知识科普/线下门店引流/IP/宣传 are accepted and mapped to ids). Tags alone work without a query, and every hit reports the tags it matches. Optional `bundledOnly:true` keeps only components whose registry source ships offline. Returns docs, source/install info, registry deps and an inline 3×3 preview sheet image for each bundled hit (default limit 10, max 50; up to 10 images per call).',
  get_component: 'Get one component ready to reuse offline: official docs, props, npm/registry dependencies, and the list of its source files with target paths, char counts and the gzip registry path holding them (source code is never inlined here). In the vectcut-project editing pipeline you only need the docs and props: install the component with add_code_layer({component:\'<name>\'}) and the project compiler resolves the source, its @/lib dependencies and its npm dependencies offline. Outside that pipeline: gunzip the listed registry JSON, materialize each files[].content VERBATIM to its files[].target and import it — never reimplement the effect animation.',
  plan_video: 'Plan a text-led video beat by beat (product demo, changelog, feature launch, OSS showcase, CLI demo, testimonial reel, year recap, pricing reveal, logo bumper) with component choices from cached offline recipes; planning only, no video generation.',
  preview_component: 'See a component before choosing it: local 3×3 JPG contact sheet of 9 sampled frames with time labels (default demo props; custom props are not reflected offline; no local MP4 is rendered). Find names with search_components first.'
}
const tools: Tool[] = (Object.keys(schemas) as ToolName[]).map((name) => ({
  name, description: name === 'search_components' ? `${descriptions[name]} ${guidance}` : descriptions[name],
  inputSchema: z.toJSONSchema(schemas[name], { target: 'draft-7' }) as Tool['inputSchema'],
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
}))

const MAX_SEARCH_QUERIES = 5
const MAX_SEARCH_TAGS = 6
const MAX_SEARCH_LIMIT = 50

/** 超限参数截断并回一句说明：一次 zod 报错会让整个 codemode 脚本中止，模型连一条结果都拿不到。 */
function clampSearchArguments(raw: Record<string, unknown>): { args: Record<string, unknown>; adjustments: string[] } {
  const args = { ...raw }
  const adjustments: string[] = []
  const limit = args.limit
  if (typeof limit === 'number' && Number.isInteger(limit)) {
    const clamped = Math.min(Math.max(limit, 1), MAX_SEARCH_LIMIT)
    if (clamped !== limit) {
      args.limit = clamped
      adjustments.push(`limit ${limit} → ${clamped} (max ${MAX_SEARCH_LIMIT})`)
    }
  }
  for (const [key, max] of [['queries', MAX_SEARCH_QUERIES], ['tags', MAX_SEARCH_TAGS]] as const) {
    const value = args[key]
    if (Array.isArray(value) && value.length > max) {
      args[key] = value.slice(0, max)
      adjustments.push(`${key} truncated to the first ${max} of ${value.length}`)
    }
  }
  return { args, adjustments }
}

type CatalogEntry = {
  name: string
  title: string
  section: string
  looks_like: string
  use_when: string[]
  avoid_when: string[]
  length: string
  length_frames: number | null
  vibe: string
  tier: string
  deps: string[]
  docs: string
  install: string
}
type BundledEntry = {
  name: string
  section: string
  looks_like: string
  length: string
  durationInFrames: number | null
  fps: number | null
  width: number | null
  height: number | null
  preview: string | null
  source: string | null
  docs: string | null
}
type Plan = {
  archetype: string
  variant: string | null
  defaultDuration: string
  totalFrames: number
  beats: Record<string, unknown>[]
}

let baseDir: string | undefined
let catalog: Map<string, CatalogEntry> | undefined
let bundled: Map<string, BundledEntry> | undefined
let plans: Plan[] | undefined

async function resourceBase(): Promise<string> {
  if (baseDir) return baseDir
  const { getResourcePath } = await import('@main/utils')
  baseDir = path.join(getResourcePath(), 'remocn')
  return baseDir
}

async function loadCatalog(): Promise<Map<string, CatalogEntry>> {
  if (catalog) return catalog
  catalog = new Map()
  try {
    const data = JSON.parse(fs.readFileSync(path.join(await resourceBase(), 'catalog.json'), 'utf8')) as { components: CatalogEntry[] }
    for (const entry of data.components) catalog.set(entry.name, entry)
  } catch {
    // 目录缺失时所有工具返回可读错误，提示运行生成脚本。
  }
  return catalog
}

async function loadBundled(): Promise<Map<string, BundledEntry>> {
  if (bundled) return bundled
  bundled = new Map()
  try {
    const base = await resourceBase()
    const indexPath = path.join(base, 'index.json')
    const data = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { components: (Omit<BundledEntry, 'preview' | 'source' | 'docs'> & { preview_image_path: string | null, source_path?: string, docs_path?: string })[] }
    for (const entry of data.components) {
      const preview = entry.preview_image_path ? path.resolve(path.dirname(indexPath), entry.preview_image_path) : null
      const source = entry.source_path ? path.resolve(path.dirname(indexPath), entry.source_path) : null
      const docs = entry.docs_path ? path.resolve(path.dirname(indexPath), entry.docs_path) : null
      const hasPreview = preview && fs.existsSync(preview) ? preview : null
      const hasSource = source && fs.existsSync(source) ? source : null
      // 库依赖条目只有源码没有预览图；两者皆缺才跳过。
      if (!hasPreview && !hasSource) continue
      bundled.set(entry.name, { ...entry, preview: hasPreview, source: hasSource, docs: docs && fs.existsSync(docs) ? docs : null })
    }
  } catch {
    // 预建子集缺失时仅目录可用。
  }
  return bundled
}

async function loadPlans(): Promise<Plan[]> {
  if (plans) return plans
  plans = []
  try {
    const data = JSON.parse(fs.readFileSync(path.join(await resourceBase(), 'plans.json'), 'utf8')) as { plans: Plan[] }
    plans = data.plans
  } catch {
    // recipe 缺失时 plan_video 返回可读错误。
  }
  return plans
}

function readGz(file: string): string {
  return gunzipSync(fs.readFileSync(file)).toString('utf8')
}

const tagHitCache = new Map<string, { id: string, hits: number }[]>()

function tagHitsOf(entry: CatalogEntry): { id: string, hits: number }[] {
  const cached = tagHitCache.get(entry.name)
  if (cached) return cached
  const text = [entry.name, entry.title, entry.section, entry.looks_like, ...entry.use_when].join(' ').toLowerCase()
  const matched = SCENARIO_TAGS
    .map((tag) => ({ id: tag.id, hits: TAG_PATTERNS.get(tag.id)!.filter((pattern) => pattern.test(text)).length }))
    .filter((tag) => tag.hits > 0)
  tagHitCache.set(entry.name, matched)
  return matched
}

function searchResult(entry: CatalogEntry, hit: BundledEntry | undefined) {
  return {
    name: entry.name,
    title: entry.title,
    section: entry.section,
    docs: hit?.docs || entry.docs,
    vibe: entry.vibe,
    length: entry.length_frames ?? 0,
    tier: entry.tier,
    tags: tagHitsOf(entry).map((tag) => tag.id),
    deps: entry.deps,
    useWhen: entry.use_when,
    avoidWhen: entry.avoid_when,
    install: hit ? 'bundled offline — registry source included, no install needed' : entry.install,
    bundled: Boolean(hit),
    offline_preview: Boolean(hit?.preview),
    offline_source: Boolean(hit?.source),
    offline_docs: Boolean(hit?.docs),
    ...(hit?.preview ? { local_preview_image_path: hit.preview } : {}),
    ...(hit?.source ? { local_source_path: hit.source } : {}),
    ...(hit?.docs ? { local_docs_path: hit.docs } : {})
  }
}

function tokensOf(query: string): string[] {
  const matches: string[] = query.toLowerCase().match(/[a-z0-9]+/g) || []
  return matches.filter((t) => t.length > 1)
}

const NON_ENGLISH = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

// 目录全是英文词法文本，中文抽不出 token；不拦住就会退化成按目录顺序凑数返回。
function assertEnglishQuery(query: string): void {
  if (NON_ENGLISH.test(query)) {
    throw new Error(`search_components 只接受英文关键词：离线目录是英文词法文本，中文命中不了任何组件（本次查询："${query}"）。先把需求翻成英文短词组再搜，例如 口播关键词强调 → "keyword emphasis"、字卡贴纸 → "text sticker"、标题 → "title"、描边 → "outline"；用 queries 一次给 1–5 个短词组，不要传整句。`)
  }
  if (!tokensOf(query).length) throw new Error('search_components 需要至少一个英文单词（字母或数字，长度 ≥ 2），当前查询抽不出任何关键词。')
}

function entrySearchText(entry: CatalogEntry): string {
  // 标签 id 一并入索引，场景词（montage / ecommerce …）才能被 BM25 命中。
  return [entry.title, entry.section, entry.vibe, entry.looks_like, ...entry.use_when, ...entry.avoid_when, ...tagHitsOf(entry).map((tag) => tag.id)].join(' ')
}

// BM25 命中为 0 的组件直接丢弃，不再靠 bundled 加成把无关组件凑满 limit。
function rankPool(pool: CatalogEntry[], query: string, limit: number, searchCatalog: SearchCatalog): CatalogEntry[] {
  if (!pool.length || limit <= 0) return []
  const byName = new Map(pool.map((entry) => [entry.name, entry]))
  return searchCatalog({ tools: pool.map((entry) => ({ name: entry.name, description: entrySearchText(entry) })), namespaces: [] }, query, limit)
    .map((tool) => byName.get(tool.name))
    .filter((entry): entry is CatalogEntry => entry !== undefined)
}

function tagScore(entry: CatalogEntry, tagIds: string[]): number {
  if (!tagIds.length) return 0
  return tagHitsOf(entry).filter((tag) => tagIds.includes(tag.id)).reduce((sum, tag) => sum + tag.hits, 0)
}

function searchGroup(entries: CatalogEntry[], args: z.infer<typeof schemas.search_components>, query: string, hits: Map<string, BundledEntry>, searchCatalog: SearchCatalog | null, tagIds: string[]) {
  const limit = args.limit ?? 10
  const pool = entries.filter((e) =>
    (!args.vibe || e.vibe === args.vibe) &&
    (args.maxLength === undefined || (e.length_frames !== null && e.length_frames <= args.maxLength)) &&
    (!args.bundledOnly || hits.has(e.name)) &&
    (!tagIds.length || tagScore(e, tagIds) > 0))
  // 只给标签时没有关键词可做 BM25：按标签命中强度排，同分优先离线可用，再按名字稳定排序。
  if (!query) {
    return [...pool]
      .sort((a, b) => tagScore(b, tagIds) - tagScore(a, tagIds) || Number(hits.has(b.name)) - Number(hits.has(a.name)) || a.name.localeCompare(b.name))
      .slice(0, limit)
  }
  // BUNDLED-FIRST：先在离线可用子集里排，不够再从未打包的补，避免把只能手写的组件顶到前面。
  const bundledHits = rankPool(pool.filter((e) => hits.has(e.name)), query, limit, searchCatalog!)
  const rest = limit - bundledHits.length
  return [...bundledHits, ...(rest > 0 ? rankPool(pool.filter((e) => !hits.has(e.name)), query, rest, searchCatalog!) : [])]
}

type RegistryFile = { path?: string, target?: string, content?: string }
type Registry = { files?: RegistryFile[], registryDependencies?: string[], dependencies?: string[] }

// 只登记文件清单：源码正文不外发，模型在剪辑工程里用 add_code_layer({component}) 就能装，pipeline 外再自己解压注册表。
function registrySource(root: string, hits: Map<string, BundledEntry>) {
  const files: { component: string, target: string, chars: number, source_path: string }[] = []
  const npm = new Set<string>()
  const missing: string[] = []
  const seenComponents = new Set<string>()
  const seenTargets = new Set<string>()
  const queue = [root]
  while (queue.length) {
    const n = queue.shift()!
    if (seenComponents.has(n)) continue
    seenComponents.add(n)
    const h = hits.get(n)
    if (!h?.source) {
      if (n !== root) missing.push(n)
      continue
    }
    const reg = JSON.parse(readGz(h.source)) as Registry
    for (const d of reg.dependencies || []) npm.add(d)
    for (const file of reg.files || []) {
      const target = file.target || file.path
      if (!target || typeof file.content !== 'string' || seenTargets.has(target)) continue
      seenTargets.add(target)
      files.push({ component: n, target, chars: file.content.length, source_path: h.source })
    }
    for (const raw of reg.registryDependencies || []) queue.push(raw.replace('@remocn/', ''))
  }
  return { files, npm: [...npm], missing }
}

function resultMarkdown(results: ReturnType<typeof searchResult>[], headline: string): string {
  const lines = results.map((r) => [
    `- \`${r.name}\` — ${r.title} (${r.section} · ${r.vibe} · ${r.length}f · ${r.tier})`,
    r.tags.length ? `  Scenario tags: ${r.tags.join(', ')}` : '  Scenario tags: none',
    `  Use: ${r.useWhen[0] || ''}`,
    `  Avoid: ${r.avoidWhen[0] || ''}`,
    `  Docs: ${r.docs} · Install: \`${r.install}\``,
    r.deps.length ? `  Registry deps: ${r.deps.join(', ')}` : '  Registry deps: none',
    r.local_preview_image_path
      ? `  Local offline preview: ${r.local_preview_image_path}`
      : r.bundled
        ? '  No offline contact sheet for this one; registry source and docs are bundled, so install it and judge the motion live.'
        : '  Not in the offline preview bundle; catalog metadata only.'
  ].join('\n'))
  return `${headline}\n\n${lines.join('\n')}`
}

// 描述字段只能放文本；让模型"看见"效果，靠搜索结果内嵌每个命中组件的九宫格预览。
const MAX_SEARCH_PREVIEW_IMAGES = 10
function searchPreviewContent(results: ReturnType<typeof searchResult>[]): CallToolResult['content'] {
  const seen = new Set<string>()
  const content: CallToolResult['content'] = []
  for (const r of results) {
    if (content.length >= MAX_SEARCH_PREVIEW_IMAGES * 2) break
    if (!r.local_preview_image_path || seen.has(r.name)) continue
    seen.add(r.name)
    content.push(
      { type: 'text', text: `Preview of \`${r.name}\` (3×3 contact sheet, 9 sampled frames):` },
      { type: 'image', data: fs.readFileSync(r.local_preview_image_path).toString('base64'), mimeType: 'image/jpeg' }
    )
  }
  return content
}

const archetypeKeywords: [string, string[]][] = [
  ['cli-tool-demo', ['cli', 'terminal', 'command', 'shell']],
  ['changelog', ['changelog', 'release note', 'update', 'patch']],
  ['feature-announcement', ['feature', 'announce', 'introducing', 'launch']],
  ['oss-showcase', ['open source', 'oss', 'github', 'repo', 'repository']],
  ['testimonial-reel', ['testimonial', 'review', 'quote', 'customer']],
  ['year-in-review', ['year', 'recap', 'wrapped', 'review']],
  ['pricing-reveal', ['pricing', 'price', 'plan', 'cost', 'tier']],
  ['logo-bumper', ['logo', 'bumper', 'sting', 'intro']],
  ['product-demo', ['demo', 'product', 'showcase', 'walkthrough']]
]

export default class RemocnServer {
  public readonly mcpServer: McpServer

  constructor() {
    this.mcpServer = new McpServer({ name: 'remocn', version: '2.0.0' }, { capabilities: { tools: {} }, instructions: namespaceInstructions })
    // 纯离线：list 与 call 均不触网、不需要登录。
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
      try {
        const name = request.params.name as ToolName
        if (!Object.prototype.hasOwnProperty.call(schemas, name)) throw new Error('Unknown Remocn tool')
        const raw = (request.params.arguments || {}) as Record<string, unknown>
        const { args: clamped, adjustments } = name === 'search_components'
          ? clampSearchArguments(raw)
          : { args: raw, adjustments: [] as string[] }
        const args = schemas[name].parse(clamped)
        if (Buffer.byteLength(JSON.stringify(args)) > 64 * 1024) throw new Error('Remocn arguments too large')
        const entries = [...(await loadCatalog()).values()]
        if (!entries.length) throw new Error('Remocn offline catalog missing. Run `pnpm run build:remocn-previews` to generate resources/remocn.')
        const hits = await loadBundled()

        if (name === 'search_components') {
          const search = args as z.infer<typeof schemas.search_components>
          const tagIds = (search.tags || []).map(resolveTag)
          const queries = search.queries?.length ? search.queries : search.query ? [search.query] : []
          if (!queries.length && !tagIds.length) throw new Error(`search_components 需要英文关键词（query 或 queries）或至少一个标签：${TAG_IDS}。`)
          for (const q of queries) assertEnglishQuery(q)
          const searchCatalog = queries.length ? (await loadDiscovery()).searchCatalog : null
          const groups = (queries.length ? queries : ['']).map((q) => ({
            query: q || `tags: ${tagIds.join(', ')}`,
            results: searchGroup(entries, search, q, hits, searchCatalog, tagIds).map((e) => searchResult(e, hits.get(e.name)))
          }))
          const flat = groups.flatMap((g) => g.results)
          const misses = groups.filter((g) => g.results.length === 0)
          const headline = queries.length > 1
            ? `${flat.length} Remocn components across ${groups.length} offline queries. Lengths are frames of motion @30fps — a floor for the Sequence, add hold on top.`
            : `${flat.length} Remocn components for "${groups[0].query}". Lengths are frames of motion @30fps — a floor for the Sequence, add hold on top.`
          const missNote = misses.length
            ? `\n\nNo component matched: ${misses.map((g) => `"${g.query}"`).join(', ')}. Ranking is BM25 over English catalog text, so a miss means those keywords are absent — try other English keywords or drop vibe/maxLength/tags.${tagIds.length ? ' Few components carry a tag, so a tagged search can legitimately come back empty: retry without tags or with another tag.' : ''} Never hand-write the effect: search again or pick a bundled alternative.`
            : ''
          const tagNote = tagIds.length ? ` Filtered by scenario tags: ${tagIds.join(', ')}.` : ''
          const adjustNote = adjustments.length ? `\n\nArguments adjusted to the tool limits: ${adjustments.join('; ')}. Re-run with the capped values if you need the rest.` : ''
          const text = resultMarkdown(flat, headline) + tagNote + missNote + adjustNote + '\n\nOffline BM25 search over the bundled catalog; each bundled hit\'s 3×3 contact sheet is embedded below as an image, labeled by component name.'
          return {
            content: [{ type: 'text', text }, ...searchPreviewContent(flat)],
            structuredContent: queries.length > 1
              ? { groups, ...(adjustments.length ? { adjustments } : {}) }
              : { results: flat, ...(adjustments.length ? { adjustments } : {}) }
          }
        }

        if (name === 'get_component' || name === 'preview_component') {
          const targetName = (args as { name: string }).name
          const hit = hits.get(targetName)
          // 库依赖条目（frame-rate/timeline 等）不在公开目录里，但源码已 bundled，允许按名取。
          const entry = (await loadCatalog()).get(targetName) ?? (hit ? {
            name: targetName,
            title: targetName.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
            section: hit.section,
            looks_like: hit.looks_like,
            use_when: [],
            avoid_when: [],
            length: hit.length,
            length_frames: null,
            vibe: '',
            tier: 'library',
            deps: [],
            docs: '',
            install: 'bundled offline — registry source included, no install needed'
          } satisfies CatalogEntry : undefined)
          if (!entry) throw new Error(`Unknown Remocn component: ${targetName}. Use search_components to discover bundled names.`)

          if (name === 'get_component') {
            const docs = hit?.docs ? readGz(hit.docs) : null
            const head = docs || [
              `# ${entry.title}`,
              '',
              entry.looks_like,
              '',
              `- Section: ${entry.section} · Vibe: ${entry.vibe} · Natural length: ${entry.length}`,
              `- Use: ${entry.use_when.join(' ')}`,
              `- Avoid: ${entry.avoid_when.join(' ')}`,
              `- Install: \`${entry.install}\``
            ].join('\n')
            let tail: string
            let source: ReturnType<typeof registrySource> | null = null
            if (hit) {
              source = hit.source ? registrySource(hit.name, hits) : null
              tail = `\n\nOffline bundle assets:\n- Preview sheet (default demo props): ${hit.preview ?? 'none (library source only)'}\n- Registry source (gzip JSON): ${hit.source}\n- Docs (gzip markdown): ${hit.docs ?? 'none'}`
              if (source?.files.length) {
                const total = source.files.reduce((sum, f) => sum + f.chars, 0)
                // 源码正文一律不内联：模型靠 docs 和 props 选型，装组件走 add_code_layer({component})。
                tail += `\n\nSource files in the registry JSON (${source.files.length} files, ${total} chars — the component plus its registry dependencies; content is NOT inlined here):`
                for (const file of source.files) tail += `\n- ${file.target} (${file.chars} chars, from ${file.component}): ${file.source_path}`
              }
              if (source?.npm.length) tail += `\n\nnpm dependencies to install: ${source.npm.join(', ')}`
              if (source?.missing.length) tail += `\nMissing dependency sources offline: ${source.missing.join(', ')} — pick another bundled component.`
              tail += '\n\nREUSE PROTOCOL: in the vectcut-project editing pipeline do not write any file — call add_code_layer({component:\'<name>\', props}) and the project compiler resolves this source, its @/lib dependencies and its npm dependencies offline, rendering it live in the preview tab and the export. Outside that pipeline (your own Remotion project) gunzip the listed registry JSON, write each files[].content VERBATIM to its files[].target (keep the @/lib and @/components alias layout), install the npm dependencies, then import the component and wire props/Sequence/fonts. NEVER reimplement or approximate the effect animation yourself.'
            } else {
              tail = '\n\nNOT in the offline bundle: no source is available offline. Do NOT hand-write or approximate this effect — pick a bundled alternative via search_components (bundledOnly:true), or install it from the registry only when network is acceptable.'
            }
            const content: CallToolResult['content'] = [{ type: 'text', text: head + tail }]
            if (hit?.preview) content.push({ type: 'resource_link', uri: pathToFileURL(hit.preview).href, name: path.basename(hit.preview), mimeType: 'image/jpeg', description: 'Prebuilt 3×3 contact sheet (9 frames)' })
            return {
              content,
              structuredContent: {
                name: entry.name,
                section: entry.section,
                bundled: Boolean(hit),
                tags: tagHitsOf(entry).map((tag) => tag.id),
                local_preview_image_path: hit?.preview ?? null,
                source_path: hit?.source ?? null,
                docs_path: hit?.docs ?? null,
                files: source?.files ?? [],
                npm_dependencies: source?.npm ?? [],
                missing_dependencies: source?.missing ?? []
              }
            }
          }

          if (!hit?.preview) throw new Error(`\`${targetName}\` has no offline contact sheet${hit ? ' (library dependency source only)' : ''}. Use search_components (bundledOnly:true) to pick a component with a local preview.`)
          const propsNote = (args as { props?: unknown }).props
            ? '\nSupplied props are NOT reflected in this offline sheet (default demo props shown); apply props in your own composition using the registry source from get_component.'
            : ''
          return {
            content: [
              { type: 'text', text: `Offline 3×3 JPG contact sheet of \`${hit.name}\` (${hit.durationInFrames}f @ ${hit.fps}fps, ${hit.width}×${hit.height}, default demo props): ${hit.preview}${propsNote}` },
              { type: 'resource_link', uri: pathToFileURL(hit.preview).href, name: path.basename(hit.preview), mimeType: 'image/jpeg', description: 'Prebuilt 3×3 contact sheet (9 frames)' }
            ],
            structuredContent: { kind: 'preview', name: hit.name, local_preview_image_path: hit.preview, durationInFrames: hit.durationInFrames, fps: hit.fps, width: hit.width, height: hit.height, props_reflected: false }
          }
        }

        // plan_video
        const planArgs = args as z.infer<typeof schemas.plan_video>
        const all = await loadPlans()
        if (!all.length) throw new Error('Remocn offline plan recipes missing. Run the recipe cache step of resources/remocn generation.')
        let archetype = planArgs.archetype
        let reason = 'requested'
        if (!archetype) {
          const brief = planArgs.brief.toLowerCase()
          const matched = archetypeKeywords.find(([, keys]) => keys.some((k) => brief.includes(k)))
          archetype = (matched?.[0] || 'product-demo') as typeof archetype
          reason = matched ? `keyword:${matched[1].find((k) => brief.includes(k))}` : 'default'
        }
        const candidates = all.filter((p) => p.archetype === archetype)
        if (!candidates.length) throw new Error(`No offline recipe for archetype ${archetype}`)
        const targetFrames = (planArgs.durationSeconds ?? 45) * 30
        const plan = planArgs.durationSeconds === undefined
          ? (candidates.find((p) => (p.variant || '').includes('Standard')) || candidates.reduce((a, b) => (a.totalFrames >= b.totalFrames ? a : b)))
          : candidates.reduce((a, b) => (Math.abs(a.totalFrames - targetFrames) <= Math.abs(b.totalFrames - targetFrames) ? a : b))
        const componentRef = (node: Record<string, unknown>): Record<string, unknown> => {
          const out = { ...node }
          const n = typeof out.name === 'string' ? hits.get(out.name) : undefined
          delete out.embedUrl
          if (n) {
            if (n.preview) out.local_preview_image_path = n.preview
            if (n.docs) out.docs = n.docs
            if (n.source) out.local_source_path = n.source
          } else {
            delete out.docs
            out.bundled = false
          }
          return out
        }
        const beats = plan.beats.map((b) => {
          const out = { ...b }
          if (out.preview && typeof out.preview === 'object') out.preview = componentRef(out.preview as Record<string, unknown>)
          if (Array.isArray(out.options)) out.options = out.options.map((o) => componentRef(o as Record<string, unknown>))
          return out
        })
        const text = [
          `Offline plan (${archetype}, ${plan.variant || 'single variant'}, ${plan.totalFrames}f @30fps ≈ ${Math.round(plan.totalFrames / 30)}s): ${planArgs.brief}`,
          ...beats.map((b) => `- ${b.name} [${b.startFrame}–${b.endFrame}]: ${(b.components as string[] || []).map((c) => {
            const n = hits.get(c)
            return n ? (n.preview ? `${c} (sheet: ${n.preview})` : `${c} (library source only)`) : `${c} (not bundled; search_components for an offline alternative)`
          }).join(', ')}`),
          '',
          'Cached recipe; component choices are suggestions. Bundled components carry local contact sheets (local_preview_image_path).'
        ].join('\n')
        return {
          content: [{ type: 'text', text }],
          structuredContent: { kind: 'plan', brief: planArgs.brief, archetype, archetypeReason: reason, variant: plan.variant, defaultDuration: plan.defaultDuration, totalFrames: plan.totalFrames, beats, offline: true }
        }
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
      }
    })
  }
}