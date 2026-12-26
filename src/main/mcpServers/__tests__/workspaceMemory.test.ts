import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getDataPath } = vi.hoisted(() => ({ getDataPath: vi.fn<() => string>() }))
vi.mock('@main/utils', () => ({ getDataPath }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))

import { WORKSPACE_MEMORY_MCP_GUIDANCE } from '@main/services/agents/services/cherryclaw/prompt'
import { EditingMemoryStore, resolveEditingMemoryWorkspace } from '@main/services/EditingMemoryService'
import { EDITING_MEMORY_MAX_TEXT_LENGTH, EDITING_MEMORY_PRESET_GUIDANCE } from '@shared/editingMemory'
import WorkspaceMemoryServer from '../workspaceMemory'

describe('workspace editing memory', () => {
  let root: string
  let first: string
  let other: string
  let store: EditingMemoryStore
  const cleanup: (() => Promise<void>)[] = []

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'editing-memory-'))
    first = path.join(root, 'first')
    other = path.join(root, 'other')
    await Promise.all([mkdir(first), mkdir(other)])
    getDataPath.mockReturnValue(path.join(root, 'data'))
    store = new EditingMemoryStore(() => path.join(getDataPath(), 'EditingMemory'))
  })

  afterEach(async () => {
    await Promise.all(cleanup.splice(0).map((stop) => stop()))
    await rm(root, { recursive: true, force: true })
  })

  const bind = (cwd: string) => ({ accessible_paths: [cwd], configuration: { selected_workspace_path: cwd } })

  async function connect(session: () => Parameters<typeof resolveEditingMemoryWorkspace>[0]) {
    const workspace = await resolveEditingMemoryWorkspace(session())
    const server = new WorkspaceMemoryServer(async () => {
      const current = await resolveEditingMemoryWorkspace(session())
      return current?.key === workspace?.key ? current : null
    }, store)
    const client = new Client({ name: 'memory-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.mcpServer.connect(serverTransport), client.connect(clientTransport)])
    cleanup.push(async () => { await client.close(); await server.mcpServer.close() })
    return {
      client,
      async call(args: Record<string, unknown>) {
        const result = await client.callTool({ name: 'memory', arguments: args })
        const text = (result.content as Array<{ text: string }>)[0].text
        return result.isError ? { error: text } : JSON.parse(text)
      }
    }
  }

  it('advertises the same preset format in the workspace prompt and the existing text-only MCP tool', async () => {
    const { client } = await connect(() => bind(first))
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(['memory'])
    expect(tools[0].inputSchema).toEqual({
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['read', 'write', 'clear'] },
        text: { type: 'string', description: expect.stringContaining('[[preset:分类|ID]]') }
      },
      required: ['action'],
      additionalProperties: false
    })
    expect(tools[0].description).toContain(EDITING_MEMORY_PRESET_GUIDANCE)
    expect(WORKSPACE_MEMORY_MCP_GUIDANCE).toContain(EDITING_MEMORY_PRESET_GUIDANCE)
    expect(EDITING_MEMORY_PRESET_GUIDANCE).toContain(
      'font, caption, remocn, textAnimation, textTemplate, flower, mediaAnimation, transition, effect, characterEffect, beauty.'
    )
    expect(EDITING_MEMORY_PRESET_GUIDANCE).toContain('[[preset:caption|word-highlight]]')
    expect(EDITING_MEMORY_PRESET_GUIDANCE).toContain('[[preset:font|huninn]]')
    expect(EDITING_MEMORY_PRESET_GUIDANCE).toContain('[[preset:mediaAnimation|in:渐显]]')
    expect(EDITING_MEMORY_PRESET_GUIDANCE).toContain(`${EDITING_MEMORY_MAX_TEXT_LENGTH} characters`)
  })

  it('shares one memory among sessions using the same directory', async () => {
    const a = await connect(() => bind(first))
    const b = await connect(() => bind(first))
    const c = await connect(() => bind(other))
    const update = vi.fn()
    store.subscribe(update)
    expect(await a.call({ action: 'write', text: '压缩口播停顿，保留转折前的呼吸' })).toEqual({ changed: true })
    expect(await b.call({ action: 'read' })).toMatchObject({ text: '压缩口播停顿，保留转折前的呼吸' })
    expect(await c.call({ action: 'read' })).toEqual({ updatedAt: null, text: '' })
    expect(await c.call({ action: 'write', text: 'Match cuts on motion' })).toEqual({ changed: true })
    expect(await a.call({ action: 'read' })).toMatchObject({ text: '压缩口播停顿，保留转折前的呼吸' })
    expect(update).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenLastCalledWith((await resolveEditingMemoryWorkspace(bind(other)))!.key)
  })

  it('round-trips preset markers and notifies the workspace only when the text changes', async () => {
    const { call } = await connect(() => bind(first))
    const workspace = (await resolveEditingMemoryWorkspace(bind(first)))!
    const notices = vi.fn()
    store.subscribe(notices)
    const text = '字幕 [[preset:caption|word-highlight]]，字体 [[preset:font|huninn]] 69px，高亮 #FFDA63\n入场 [[preset:mediaAnimation|in:渐显]] 300ms'
    expect(await call({ action: 'write', text })).toEqual({ changed: true })
    expect((await call({ action: 'read' })).text).toBe(text)
    expect(await call({ action: 'write', text })).toEqual({ changed: false })
    expect(notices).toHaveBeenCalledExactlyOnceWith(workspace.key)

    const edited = text.replace('69px', '72px')
    expect(await call({ action: 'write', text: edited })).toEqual({ changed: true })
    expect((await call({ action: 'read' })).text).toBe(edited)
    expect(notices).toHaveBeenCalledTimes(2)
    expect(notices).toHaveBeenLastCalledWith(workspace.key)
  })

  it('leaves legacy references as plain text even alongside new markers', async () => {
    const { call } = await connect(() => bind(first))
    const legacy = '字体 Huninn 粉圆（huninn）\n字幕模板 word-highlight；动画 in:渐显'
    await call({ action: 'write', text: legacy })
    expect((await call({ action: 'read' })).text).toBe(legacy)
    const mixed = `${legacy}\n标题字体 [[preset:font|huninn]] 80px`
    await call({ action: 'write', text: mixed })
    expect((await call({ action: 'read' })).text).toBe(mixed)
  })

  it('counts the full marker toward the existing text limit and never truncates it', async () => {
    const { call } = await connect(() => bind(first))
    const text = '[[preset:font|huninn]]'.padStart(EDITING_MEMORY_MAX_TEXT_LENGTH, 'x')
    expect(await call({ action: 'write', text })).toEqual({ changed: true })
    expect((await call({ action: 'write', text: `x${text}` })).error).toContain('Invalid editing memory arguments')
    expect((await call({ action: 'read' })).text).toBe(text)
  })

  it('rejects unbound, stale, arbitrary and protected workspace paths', async () => {
    const unbound = await connect(() => ({ accessible_paths: [] }))
    expect((await unbound.call({ action: 'read' })).error).toContain('not available')
    const selected = { accessible_paths: [first, other], configuration: { selected_workspace_path: other } }
    expect(await resolveEditingMemoryWorkspace(selected)).toEqual(await resolveEditingMemoryWorkspace(bind(other)))
    expect(await resolveEditingMemoryWorkspace({ ...selected, accessible_paths: [first] })).toBeNull()
    expect(await resolveEditingMemoryWorkspace({ ...selected, configuration: { ...selected.configuration, wechat_channel: {} } })).toBeNull()
    const wechat = path.join(getDataPath(), 'wechatclaw')
    await mkdir(wechat, { recursive: true })
    expect(await resolveEditingMemoryWorkspace(bind(wechat))).toBeNull()

    let active = first
    const running = await connect(() => bind(active))
    expect((await running.call({ action: 'read', workspacePath: other })).error).toContain('Invalid editing memory arguments')
    active = other
    expect((await running.call({ action: 'write', text: 'Open with the result' })).error).toContain('not available')
    expect(await resolveEditingMemoryWorkspace(bind(path.join(root, 'does-not-exist')))).toBeNull()
  })

  it('preserves the memory across aliases and renames and leaves old files untouched', async () => {
    const alias = path.join(root, 'alias')
    await symlink(first, alias, 'junction')
    await mkdir(path.join(first, 'memory'))
    const oldFacts = 'Unrelated old facts'
    await writeFile(path.join(first, 'memory', 'FACT.md'), oldFacts)
    const source = await connect(() => bind(first))
    expect(await source.call({ action: 'read' })).toEqual({ updatedAt: null, text: '' })
    await source.call({ action: 'write', text: 'Open with a before-and-after' })
    const fromAlias = await connect(() => bind(alias))
    const snapshot = await fromAlias.call({ action: 'read' })
    expect(snapshot.text).toBe('Open with a before-and-after')
    const renamed = path.join(root, 'renamed')
    await rename(first, renamed)
    const moved = await connect(() => bind(renamed))
    expect(await moved.call({ action: 'read' })).toEqual(snapshot)
    expect(await readFile(path.join(renamed, 'memory', 'FACT.md'), 'utf8')).toBe(oldFacts)
    await mkdir(first)
    const replacement = await connect(() => bind(first))
    expect(await replacement.call({ action: 'read' })).toEqual({ updatedAt: null, text: '' })
  })

  it('serializes commits, replaces the whole memory and clears it', async () => {
    const workspace = (await resolveEditingMemoryWorkspace(bind(first)))!
    const notices = vi.fn()
    store.subscribe(notices)
    const writes = await Promise.all(Array.from({ length: 12 }, (_, i) => store.write(workspace, `Use the caption rule ${i}`)))
    expect(writes.every((write) => write.changed)).toBe(true)
    const current = await store.getMemory(workspace)
    expect(current.text).toMatch(/^Use the caption rule \d+$/)
    expect(await store.write(workspace, current.text)).toEqual({ changed: false })
    expect(await store.write(workspace, '  Highlight key words only  ')).toEqual({ changed: true })
    expect(await store.clear(workspace)).toEqual({ changed: true })
    expect(await store.clear(workspace)).toEqual({ changed: false })
    const persisted = await new EditingMemoryStore(() => path.join(getDataPath(), 'EditingMemory')).getMemory(workspace)
    expect(persisted).toEqual({ updatedAt: expect.any(String), text: '' })
    expect(notices).toHaveBeenCalledTimes(14)
  })

  it('stores project parameters and preserves exact script, copy and vocabulary text', async () => {
    const a = await connect(() => bind(first))
    const text = [
      '字幕用浅绿色',
      '工作流程：先剪对白，再加字幕',
      '本条视频：30 fps，1080×1920，BGM -18 dB',
      '// title cue\nif (pause) {\n  showTitle();\n}',
      '开场：现在出发。\n收尾：下次见。',
      '关键词：Vlog, Travel',
      '屏蔽词：绝对保证、史上第一'
    ].join('\n')
    expect(await a.call({ action: 'write', text })).toEqual({ changed: true })
    expect((await a.call({ action: 'read' })).text).toBe(text)
    expect(await a.call({ action: 'write', text: `  ${text}  ` })).toEqual({ changed: false })
  })

  it('rejects retired or invalid actions and bounds the memory', async () => {
    const a = await connect(() => bind(first))
    for (const args of [
      { action: 'list' },
      { action: 'save', category: 'pacing', text: 'Status log' },
      { action: 'write' },
      { action: 'write', text: '   ' },
      { action: 'write', text: 'See https://example.com' },
      { action: 'write', text: 'x'.repeat(2001) }
    ]) expect((await a.call(args)).error).toContain('Invalid editing memory arguments')
    expect((await a.call({ action: 'read' })).text).toBe('')
    expect(await a.call({ action: 'write', text: 'BGM 用 /tmp/music.wav' })).toEqual({ changed: true })
    await a.call({ action: 'write', text: 'Fade music under the spoken hook' })
    expect((await a.call({ action: 'read' })).text).toBe('Fade music under the spoken hook')
    await a.call({ action: 'clear' })
    expect((await a.call({ action: 'read' })).text).toBe('')
  })

  it('collapses the retired per-entry file into one memory', async () => {
    const workspace = (await resolveEditingMemoryWorkspace(bind(first)))!
    const file = path.join(getDataPath(), 'EditingMemory', `${workspace.key}.json`)
    await mkdir(path.dirname(file), { recursive: true })
    const updatedAt = '2026-12-22T12:00:00.000Z'
    await writeFile(file, JSON.stringify({
      version: 1,
      updatedAt,
      entries: [
        { id: 'a', category: 'pacing', text: '第一条', updatedAt },
        { id: 'b', category: 'style', text: '第二条', updatedAt }
      ]
    }))
    expect(await store.getMemory(workspace)).toEqual({ updatedAt, text: '第一条\n第二条' })
  })
})
