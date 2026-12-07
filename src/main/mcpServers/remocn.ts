import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const guidance = 'ROLE BOUNDARY: Remocn components are independent GIF-like motion graphics or animated stickers expressed through replaceable text, not subtitle templates (GIF-like describes their visual role, not a guaranteed GIF output format). Use them for keyword emphasis, punchlines, decorative titles, full-screen effect demonstrations, product presentations and PPT-style explanations. They may accompany speech as a separate visual accent, but must not transcribe the speaker or replace timestamped speech captions. Always use caption-template for speech-synchronized caption animation; never implement it through Remocn. Search first and read get_component before choosing props. BUNDLED-FIRST reuse: prefer bundled:true hits; get_component returns the registry source plus every dependency source. Gunzip them, write each files[].content VERBATIM to its files[].target path in your project, install the listed npm dependencies, then import the component and wire props/Sequence/fonts. NEVER reimplement or approximate the effect animation yourself. If a component is not bundled, swap to a bundled alternative from search_components instead of hand-writing the effect. This service only searches, plans and returns docs/previews; it does not install code, edit timelines or render MP4. Fully offline: the whole 825-component catalog is bundled for search, and the bundled subset (index.json) ships prebuilt 3×3 JPG contact sheets (9 sampled frames with time labels, default demo props), registry source and official docs; no network or login at call time. Offline search is lexical English keyword matching — translate non-English briefs into English keywords first; bundled components rank first. preview_component shows default demo props only; supplied props are not reflected offline, apply them in your own composition using the registry source from get_component. plan_video serves cached archetype recipes, not live generation. Local font IDs from caption-template and Jianying draft font/animation/template names from draft-elements are not Remocn identifiers; the draft and direct-output pipelines keep separate catalogs. Load the selected font in the actual composition and verify Chinese layout. Use available local composition/rendering tools for independent effect production; never claim a preview sheet is a finished video.'
const schemas = {
  search_components: z.object({
    query: z.string().max(500).optional(),
    queries: z.array(z.string().min(1).max(200)).min(1).max(5).optional(),
    vibe: z.enum(['clean', 'premium', 'tech', 'data', 'playful', 'social', 'paper']).optional(),
    maxLength: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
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
  search_components: 'Pick ready-made independent text/motion effects: keyword emphasis, 花字/字卡 stickers, punchline pops, title & logo stings, full-screen effect demos, product presentations, PPT-style explanations (独立文字动效/关键词强调/字卡/片头/产品演示/PPT 讲解; NOT speech captions). Searches the bundled 825-component catalog offline by English keywords — translate Chinese briefs into English first. Returns docs, source/install info and an inline 3×3 preview sheet image for each bundled hit (default limit 10, max 50; up to 20 images per call).',
  get_component: 'Get one component ready to reuse offline: official docs, props, npm/registry dependencies, the bundled registry source and every dependency source. Materialize the source files verbatim into your project and import them — never reimplement the effect animation.',
  plan_video: 'Plan a text-led video beat by beat (product demo, changelog, feature launch, OSS showcase, CLI demo, testimonial reel, year recap, pricing reveal, logo bumper) with component choices from cached offline recipes; planning only, no video generation.',
  preview_component: 'See a component before choosing it: local 3×3 JPG contact sheet of 9 sampled frames with time labels (default demo props; custom props are not reflected offline; no local MP4 is rendered).'
}
const tools: Tool[] = (Object.keys(schemas) as ToolName[]).map((name) => ({
  name, description: `${descriptions[name]} ${guidance}`,
  inputSchema: z.toJSONSchema(schemas[name], { target: 'draft-7' }) as Tool['inputSchema'],
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
}))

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

function searchResult(entry: CatalogEntry, hit: BundledEntry | undefined) {
  return {
    name: entry.name,
    title: entry.title,
    section: entry.section,
    docs: hit?.docs || entry.docs,
    vibe: entry.vibe,
    length: entry.length_frames ?? 0,
    tier: entry.tier,
    useWhen: entry.use_when,
    avoidWhen: entry.avoid_when,
    install: hit ? 'bundled offline — registry source included, no install needed' : entry.install,
    bundled: Boolean(hit),
    ...(hit?.preview ? { local_preview_image_path: hit.preview } : {}),
    ...(hit?.source ? { local_source_path: hit.source } : {}),
    ...(hit?.docs ? { local_docs_path: hit.docs } : {})
  }
}

function scoreEntry(entry: CatalogEntry, tokens: string[]): number {
  let score = 0
  const name = entry.name.toLowerCase()
  const title = entry.title.toLowerCase()
  const looks = entry.looks_like.toLowerCase()
  const use = entry.use_when.join(' ').toLowerCase()
  const avoid = entry.avoid_when.join(' ').toLowerCase()
  for (const token of tokens) {
    if (name.includes(token)) score += 4
    if (title.includes(token)) score += 2
    if (entry.section.includes(token)) score += 2
    if (entry.vibe === token) score += 2
    if (looks.includes(token)) score += 2
    if (use.includes(token)) score += 1.5
    if (avoid.includes(token)) score += 0.5
  }
  return score
}

function tokensOf(query: string): string[] {
  const matches: string[] = query.toLowerCase().match(/[a-z0-9]+/g) || []
  return matches.filter((t) => t.length > 1)
}

function searchGroup(entries: CatalogEntry[], args: z.infer<typeof schemas.search_components>, query: string, hits: Map<string, BundledEntry>) {
  const tokens = tokensOf(query)
  const limit = args.limit ?? 10
  return entries
    .filter((e) => (!args.vibe || e.vibe === args.vibe) && (args.maxLength === undefined || (e.length_frames !== null && e.length_frames <= args.maxLength)))
    // 离线可用的组件加权，避免词法命中把 unbundled 组件排到前面诱导手写。
    .map((e) => ({ e, score: scoreEntry(e, tokens) + (hits.has(e.name) ? 3 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.e)
}

// 注册表 gz 只含组件自身 files；复用必须连同 registryDependencies 闭包一起落盘。
function dependencyClosure(root: string, hits: Map<string, BundledEntry>) {
  const sources: { name: string, source_path: string }[] = []
  const npm = new Set<string>()
  const missing: string[] = []
  const seen = new Set<string>()
  const queue = [root]
  while (queue.length) {
    const n = queue.shift()!
    if (seen.has(n)) continue
    seen.add(n)
    const h = hits.get(n)
    if (!h?.source) {
      if (n !== root) missing.push(n)
      continue
    }
    const reg = JSON.parse(readGz(h.source)) as { registryDependencies?: string[], dependencies?: string[] }
    for (const d of reg.dependencies || []) npm.add(d)
    if (n !== root) sources.push({ name: n, source_path: h.source })
    for (const raw of reg.registryDependencies || []) queue.push(raw.replace('@remocn/', ''))
  }
  return { sources, npm: [...npm], missing }
}

function resultMarkdown(results: ReturnType<typeof searchResult>[], headline: string): string {
  const lines = results.map((r) => [
    `- \`${r.name}\` — ${r.title} (${r.section} · ${r.vibe} · ${r.length}f · ${r.tier})`,
    `  Use: ${r.useWhen[0] || ''}`,
    `  Avoid: ${r.avoidWhen[0] || ''}`,
    `  Docs: ${r.docs} · Install: \`${r.install}\``,
    r.local_preview_image_path ? `  Local offline preview: ${r.local_preview_image_path}` : '  Not in the offline preview bundle; catalog metadata only.'
  ].join('\n'))
  return `${headline}\n\n${lines.join('\n')}`
}

// 描述字段只能放文本；让模型"看见"效果，靠搜索结果内嵌每个命中组件的九宫格预览。
const MAX_SEARCH_PREVIEW_IMAGES = 20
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
    this.mcpServer = new McpServer({ name: 'remocn', version: '2.0.0' }, { capabilities: { tools: {} } })
    // 纯离线：list 与 call 均不触网、不需要登录。
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
      try {
        const name = request.params.name as ToolName
        if (!Object.prototype.hasOwnProperty.call(schemas, name)) throw new Error('Unknown Remocn tool')
        const args = schemas[name].parse(request.params.arguments || {})
        if (Buffer.byteLength(JSON.stringify(args)) > 64 * 1024) throw new Error('Remocn arguments too large')
        const entries = [...(await loadCatalog()).values()]
        if (!entries.length) throw new Error('Remocn offline catalog missing. Run `pnpm run build:remocn-previews` to generate resources/remocn.')
        const hits = await loadBundled()

        if (name === 'search_components') {
          const search = args as z.infer<typeof schemas.search_components>
          const queries = search.queries?.length ? search.queries : [search.query || '']
          const groups = queries.map((q) => ({ query: q, results: searchGroup(entries, search, q, hits).map((e) => searchResult(e, hits.get(e.name))) }))
          const flat = groups.flatMap((g) => g.results)
          const headline = search.queries?.length
            ? `${flat.length} Remocn components across ${groups.length} offline queries. Lengths are frames of motion @30fps — a floor for the Sequence, add hold on top.`
            : `${flat.length} Remocn components for "${search.query}". Lengths are frames of motion @30fps — a floor for the Sequence, add hold on top.`
          const text = resultMarkdown(flat, headline) + '\n\nOffline lexical search over the bundled catalog; each bundled hit\'s 3×3 contact sheet is embedded below as an image, labeled by component name.'
          return {
            content: [{ type: 'text', text }, ...searchPreviewContent(flat)],
            structuredContent: search.queries?.length ? { groups } : { results: flat }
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
            let closure: ReturnType<typeof dependencyClosure> | null = null
            if (hit) {
              closure = hit.source ? dependencyClosure(hit.name, hits) : null
              tail = `\n\nOffline bundle assets:\n- Preview sheet (default demo props): ${hit.preview ?? 'none (library source only)'}\n- Registry source (gzip JSON): ${hit.source}\n- Docs (gzip markdown): ${hit.docs ?? 'none'}`
              if (closure?.sources.length) tail += `\nDependency sources to materialize as well (gzip JSON):\n${closure.sources.map((s) => `- ${s.name}: ${s.source_path}`).join('\n')}`
              if (closure?.npm.length) tail += `\nnpm dependencies to install: ${closure.npm.join(', ')}`
              if (closure?.missing.length) tail += `\nMissing dependency sources offline: ${closure.missing.join(', ')} — pick another bundled component.`
              tail += '\n\nREUSE PROTOCOL: gunzip each registry JSON above, write every files[].content VERBATIM to its files[].target path inside your project (keep the @/lib and @/components alias layout), install the npm dependencies, then import the component and wire props/Sequence/fonts. NEVER reimplement or approximate the effect animation yourself.'
            } else {
              tail = '\n\nNOT in the offline bundle: no source is available offline. Do NOT hand-write or approximate this effect — pick a bundled alternative via search_components (bundled:true), or install it from the registry only when network is acceptable.'
            }
            const content: CallToolResult['content'] = [{ type: 'text', text: head + tail }]
            if (hit?.preview) content.push({ type: 'resource_link', uri: pathToFileURL(hit.preview).href, name: path.basename(hit.preview), mimeType: 'image/jpeg', description: 'Prebuilt 3×3 contact sheet (9 frames)' })
            return {
              content,
              structuredContent: { name: entry.name, section: entry.section, bundled: Boolean(hit), local_preview_image_path: hit?.preview ?? null, source_path: hit?.source ?? null, docs_path: hit?.docs ?? null, dependency_sources: closure?.sources ?? [], npm_dependencies: closure?.npm ?? [], missing_dependencies: closure?.missing ?? [] }
            }
          }

          if (!hit?.preview) throw new Error(`\`${targetName}\` has no offline contact sheet${hit ? ' (library dependency source only)' : ''}. Use search_components (bundled:true) to pick a component with a local preview.`)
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