import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
vi.mock('@main/services/CacheService', () => ({ CacheService: {} }))
vi.mock('@main/services/MCPService', () => ({ default: {} }))
vi.mock('@main/services/LoggerService', () => ({ loggerService: { withContext: () => ({ debug() {}, warn() {} }) } }))
vi.mock('@main/services/ReduxService', () => ({ reduxService: {} }))
vi.mock('@types', () => ({ DEFAULT_LOCAL_MCP_EXPOSURE_CONFIG: {}, LOCAL_MCP_EXTERNAL_AGENT_IDS: [] }))
import RemocnServer from '../remocn'
import { createExposedAggregateMcpServerForAgent, setAggregateServerEntries } from '../../apiServer/utils/mcp'

const resources = path.join(process.cwd(), 'resources', 'remocn')
const catalog = JSON.parse(fs.readFileSync(path.join(resources, 'catalog.json'), 'utf8')).components as { name: string }[]
const bundledNames = new Set((JSON.parse(fs.readFileSync(path.join(resources, 'index.json'), 'utf8')).components as { name: string }[]).map((c) => c.name))
const unbundledName = catalog.find((c) => !bundledNames.has(c.name))?.name

describe('Remocn offline service', () => {
  let client: Client
  let server: RemocnServer
  let fetchSpy: ReturnType<typeof vi.fn>
  beforeEach(async () => {
    fetchSpy = vi.fn(() => { throw new Error('network disabled in offline test') })
    vi.stubGlobal('fetch', fetchSpy)
    server = new RemocnServer()
    client = new Client({ name: 'test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(remote)
    await client.connect(local)
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    await client.close()
    await server.mcpServer.close()
  })
  it('discovers only four read-only tools without network', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual(['search_components', 'get_component', 'plan_video', 'preview_component'])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint && tool.inputSchema.additionalProperties === false)).toBe(true)
    expect(tools[0].description).toContain('PPT-style')
    expect(tools[0].description).toContain('decorative text stickers')
    expect(tools[0].description).toContain('keyword emphasis')
    expect(tools[1].description).toContain('materialize each files[].content VERBATIM')
    expect(tools[3].description).toContain('no local MP4')
    // 长版边界只跟入口工具走；共享的硬边界压进 ≤400 字符的 namespace instructions，codemode 才会内联进每个 api() 答案头部。
    expect(tools[0].description).toContain('must not transcribe the speaker')
    expect(tools[0].description).toContain('Always use caption-template for speech-synchronized caption animation')
    expect(tools[0].description).toContain('BUNDLED-FIRST reuse')
    expect(tools[0].description).toContain('Fully offline')
    for (const tool of tools.slice(1)) {
      expect(tool.description).not.toContain('BUNDLED-FIRST reuse')
      expect(tool.description).not.toContain('must not transcribe the speaker')
    }
    const instructions = client.getInstructions() ?? ''
    expect(instructions.replace(/\s+/g, ' ').trim().length).toBeLessThanOrEqual(400)
    expect(instructions).toContain('NOT speech subtitles')
    expect(instructions).toContain('caption-template')
    expect(instructions).toContain('English keywords')
    expect(instructions).toContain('never reimplement the animation yourself')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('searches the bundled catalog offline and attaches local previews', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { query: 'logo end card', limit: 5 } })
    expect(result.isError).not.toBe(true)
    const structured = result.structuredContent as { results: { name: string, bundled: boolean, docs: string, install: string, local_preview_image_path?: string, local_source_path?: string }[] }
    expect(structured.results.length).toBeGreaterThan(0)
    expect(structured.results.some((r) => r.bundled && r.local_preview_image_path)).toBe(true)
    for (const r of structured.results.filter((x) => x.bundled)) {
      // 离线包里有源码和文档即可安装；九宫格只有站点给得出演示 props 的组件才有。
      if (r.local_preview_image_path) expect(fs.existsSync(r.local_preview_image_path)).toBe(true)
      expect(fs.existsSync(r.local_source_path!)).toBe(true)
      expect(r.docs.endsWith('.md.gz')).toBe(true)
      expect(r.install).toContain('no install needed')
    }
    expect((result.content as { type: string, text: string }[])[0].text).toContain('Local offline preview')
    const content = result.content as { type: string, text?: string, mimeType?: string, data?: string }[]
    const images = content.filter((c) => c.type === 'image')
    const sheetCount = new Set(structured.results.filter((r) => r.local_preview_image_path).map((r) => r.name)).size
    expect(images.length).toBe(sheetCount)
    expect(images.length).toBeGreaterThan(0)
    expect(images.every((i) => i.mimeType === 'image/jpeg' && Buffer.from(i.data!, 'base64').length > 1000)).toBe(true)
    for (const r of structured.results.filter((x) => x.local_preview_image_path)) {
      expect(content.some((c) => c.type === 'text' && c.text!.includes(`Preview of \`${r.name}\``))).toBe(true)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('supports query groups, vibe and maxLength filters', async () => {
    const grouped = await client.callTool({ name: 'search_components', arguments: { queries: ['countdown number', 'wipe transition'], limit: 2 } })
    const groups = (grouped.structuredContent as { groups: { query: string, results: unknown[] }[] }).groups
    expect(groups).toHaveLength(2)
    expect(groups.every((g) => g.results.length > 0 && g.results.length <= 2)).toBe(true)
    const filtered = await client.callTool({ name: 'search_components', arguments: { query: 'gradient shader', vibe: 'clean', maxLength: 150, limit: 10 } })
    const results = (filtered.structuredContent as { results: { vibe: string, length: number }[] }).results
    expect(results.every((r) => r.vibe === 'clean' && r.length <= 150)).toBe(true)
  })
  it('filters by scenario tags, accepts Chinese aliases and reports decision fields', async () => {
    const tagged = await client.callTool({ name: 'search_components', arguments: { tags: ['口播'], limit: 5 } })
    expect(tagged.isError).not.toBe(true)
    const results = (tagged.structuredContent as { results: { name: string, tags: string[], deps: string[], offline_preview: boolean, offline_source: boolean, offline_docs: boolean }[] }).results
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((r) => r.tags.includes('talking-head'))).toBe(true)
    expect(results.every((r) => typeof r.offline_preview === 'boolean' && typeof r.offline_source === 'boolean' && typeof r.offline_docs === 'boolean')).toBe(true)
    expect((tagged.content as { type: string, text: string }[])[0].text).toContain('Filtered by scenario tags: talking-head')

    const englishTag = await client.callTool({ name: 'search_components', arguments: { tags: ['talking-head'], query: 'keyword emphasis', limit: 5 } })
    expect(englishTag.isError).not.toBe(true)

    const bundledOnly = await client.callTool({ name: 'search_components', arguments: { query: 'title', bundledOnly: true, limit: 10 } })
    expect(bundledOnly.isError).not.toBe(true)
    expect((bundledOnly.structuredContent as { results: { bundled: boolean }[] }).results.every((r) => r.bundled)).toBe(true)

    const unknown = await client.callTool({ name: 'search_components', arguments: { tags: ['量子力学'] } })
    expect(unknown.isError).toBe(true)
    expect((unknown.content as { type: string, text: string }[])[0].text).toContain('Unknown tag')
  })
  it('ranks bundled components first and ships font-cycle offline', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { query: 'font switch', limit: 5 } })
    const results = (result.structuredContent as { results: { name: string, bundled: boolean }[] }).results
    expect(results[0].bundled).toBe(true)
    const fontCycle = results.find((r) => r.name === 'font-cycle')
    expect(fontCycle?.bundled).toBe(true)
    const detail = await client.callTool({ name: 'get_component', arguments: { name: 'font-cycle' } })
    const structured = detail.structuredContent as { bundled: boolean, source_path: string, missing_dependencies: string[] }
    expect(structured.bundled).toBe(true)
    expect(fs.existsSync(structured.source_path)).toBe(true)
    expect(structured.missing_dependencies).toEqual([])
  })
  it('returns bundled docs, a source file manifest without code, and the reuse protocol for get_component', async () => {
    const result = await client.callTool({ name: 'get_component', arguments: { name: 'inline-highlight' } })
    expect(result.isError).not.toBe(true)
    const text = (result.content as { type: string, text: string }[]).find((c) => c.type === 'text')!.text
    expect(text).toContain('Inline Highlight')
    expect(text).toContain('Registry source (gzip JSON)')
    expect(text).toContain('REUSE PROTOCOL')
    expect(text).toContain('VERBATIM')
    expect(text).toContain('Source files in the registry JSON')
    expect(text).toContain('content is NOT inlined here')
    const structured = result.structuredContent as { bundled: boolean, source_path: string, local_preview_image_path: string, files: { component: string, target: string, chars: number, source_path: string }[], npm_dependencies: string[], missing_dependencies: string[] }
    expect(structured.bundled).toBe(true)
    expect(fs.existsSync(structured.source_path)).toBe(true)
    expect(structured.files.length).toBeGreaterThan(0)
    expect(structured.files.map((f) => f.component)).toEqual(expect.arrayContaining(['inline-highlight', 'frame-rate', 'timeline']))
    for (const f of structured.files) {
      expect(f.target.length).toBeGreaterThan(0)
      expect(f.chars).toBeGreaterThan(0)
      expect(text).toContain(`- ${f.target} (${f.chars} chars, from ${f.component}): ${f.source_path}`)
    }
    // 源码正文一个字符都不许进回包：模型靠 docs 选型，装组件走 add_code_layer({component})。
    const registry = JSON.parse(gunzipSync(fs.readFileSync(structured.source_path)).toString('utf8')) as { files: { target?: string, path?: string, content: string }[] }
    for (const file of registry.files) expect(text).not.toContain(file.content)
    expect(structured.npm_dependencies).toContain('remotion')
    expect(structured.missing_dependencies).toEqual([])
    expect((result.content as { type: string }[]).some((c) => c.type === 'resource_link')).toBe(true)
  })
  it('serves library dependency sources by name without a preview sheet', async () => {
    const result = await client.callTool({ name: 'get_component', arguments: { name: 'frame-rate' } })
    expect(result.isError).not.toBe(true)
    const structured = result.structuredContent as { bundled: boolean, source_path: string, local_preview_image_path: string | null }
    expect(structured.bundled).toBe(true)
    expect(fs.existsSync(structured.source_path)).toBe(true)
    expect(structured.local_preview_image_path).toBeNull()
    const text = (result.content as { type: string, text: string }[]).find((c) => c.type === 'text')!.text
    expect(text).toContain('library source only')
    expect(text).toContain('REUSE PROTOCOL')
    const preview = await client.callTool({ name: 'preview_component', arguments: { name: 'frame-rate' } })
    expect(preview.isError).toBe(true)
  })
  it.runIf(unbundledName)('degrades to catalog metadata for unbundled components and forbids hand-writing', async () => {
    const result = await client.callTool({ name: 'get_component', arguments: { name: unbundledName! } })
    expect(result.isError).not.toBe(true)
    const text = (result.content as { type: string, text: string }[]).find((c) => c.type === 'text')!.text
    expect(text).toContain('NOT in the offline bundle')
    expect(text).toContain('Do NOT hand-write or approximate this effect')
    expect((result.structuredContent as { bundled: boolean }).bundled).toBe(false)
  })
  it('previews bundled components offline and discloses unreflected props', async () => {
    const plain = await client.callTool({ name: 'preview_component', arguments: { name: 'inline-highlight' } })
    expect(plain.isError).not.toBe(true)
    const link = (plain.content as { type: string, uri?: string, mimeType?: string }[]).find((c) => c.type === 'resource_link')!
    expect(link.mimeType).toBe('image/jpeg')
    expect(fs.existsSync(new URL(link.uri!).pathname)).toBe(true)
    expect((plain.structuredContent as { props_reflected: boolean }).props_reflected).toBe(false)
    const withProps = await client.callTool({ name: 'preview_component', arguments: { name: 'inline-highlight', props: { sentence: '巨划算' } } })
    expect((withProps.content as { type: string, text: string }[])[0].text).toContain('NOT reflected')
  })
  it.runIf(unbundledName)('refuses to preview an unbundled component', async () => {
    const missing = await client.callTool({ name: 'preview_component', arguments: { name: unbundledName! } })
    expect(missing.isError).toBe(true)
  })
  it('plans from cached recipes with archetype and duration variant selection', async () => {
    const forced = await client.callTool({ name: 'plan_video', arguments: { brief: 'launch video for our CLI', archetype: 'product-demo', durationSeconds: 18 } })
    expect(forced.isError).not.toBe(true)
    const plan = forced.structuredContent as { kind: string, archetype: string, variant: string, totalFrames: number, beats: unknown[], offline: boolean }
    expect(plan.kind).toBe('plan')
    expect(plan.archetype).toBe('product-demo')
    expect(plan.variant).toContain('Short')
    expect(plan.totalFrames).toBe(540)
    expect(plan.beats.length).toBeGreaterThan(0)
    expect(plan.offline).toBe(true)
    expect(JSON.stringify(plan.beats)).not.toContain('https://')
    const auto = await client.callTool({ name: 'plan_video', arguments: { brief: 'demo of our terminal cli tool' } })
    expect((auto.structuredContent as { archetype: string }).archetype).toBe('cli-tool-demo')
  })
  it('returns nothing and says so when BM25 matches no component', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { query: 'lower third', vibe: 'social', limit: 10 } })
    expect(result.isError).not.toBe(true)
    expect((result.structuredContent as { results: unknown[] }).results).toEqual([])
    expect((result.content as { type: string, text: string }[])[0].text).toContain('No component matched: "lower third"')
  })
  it('rejects Chinese and keyword-less queries instead of padding with unrelated components', async () => {
    for (const args of [{ query: '口播 关键词 字卡 标题' }, { queries: ['keyword emphasis', '字卡'] }, { query: '!!!' }, {}]) {
      const result = await client.callTool({ name: 'search_components', arguments: args })
      expect(result.isError).toBe(true)
      expect((result.content as { type: string, text: string }[])[0].text).toContain('英文')
    }
    const english = await client.callTool({ name: 'search_components', arguments: { query: 'keyword emphasis' } })
    expect(english.isError).not.toBe(true)
  })
  it('caps over-limit search arguments and says what it changed', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { queries: ['title', 'sticker', 'outline', 'countdown', 'logo', 'wipe'], limit: 60 } })
    expect(result.isError).not.toBe(true)
    const structured = result.structuredContent as { groups: { results: unknown[] }[], adjustments: string[] }
    expect(structured.groups).toHaveLength(5)
    expect(structured.groups.flatMap((group) => group.results).length).toBeGreaterThan(0)
    expect(structured.adjustments.join(' ')).toContain('limit 60 → 50')
    expect(structured.adjustments.join(' ')).toContain('queries truncated to the first 5 of 6')
    expect((result.content as { type: string, text: string }[])[0].text).toContain('Arguments adjusted to the tool limits')
    // 九宫格每次调用最多内联 10 张，命中再多也不会把回包撑爆。
    expect((result.content as { type: string }[]).filter((part) => part.type === 'image')).toHaveLength(10)
  })
  it('rejects unknown tools and invalid arguments', async () => {
    for (const args of [
      { name: 'render_video', arguments: {} },
      { name: 'search_components', arguments: { query: 'title', limit: 'many' } },
      { name: 'plan_video', arguments: { brief: 'launch', durationSeconds: 601 } },
      { name: 'get_component', arguments: { name: 'inline-highlight', endpoint: 'https://bad.example' } }
    ]) expect((await client.callTool(args)).isError).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('exposes Remocn tools through the external aggregate bridge offline', async () => {
    setAggregateServerEntries([{ serverId: 'remocn', serverName: 'remocn', timeoutMs: 70_000, createInstance: () => new RemocnServer().mcpServer }])
    const aggregate = await createExposedAggregateMcpServerForAgent('codex' as never)
    const aggregateClient = new Client({ name: 'aggregate-test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    try {
      await aggregate.connect(remote)
      await aggregateClient.connect(local)
      const { tools } = await aggregateClient.listTools()
      expect(tools).toHaveLength(4)
      expect(tools.map((tool) => tool.name)).toContain('mcp__vectcut__remocnGetComponent')
      const result = await aggregateClient.callTool({ name: 'mcp__vectcut__remocnGetComponent', arguments: { name: 'inline-highlight' } })
      expect(result.isError).not.toBe(true)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      await aggregateClient.close()
      await aggregate.close()
      setAggregateServerEntries([])
    }
  })
})