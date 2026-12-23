import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getDataPath } = vi.hoisted(() => ({ getDataPath: vi.fn<() => string>() }))
vi.mock('@main/utils', () => ({ getDataPath }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))

import { EditingMemoryStore, resolveEditingMemoryWorkspace } from '@main/services/EditingMemoryService'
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

  it('keeps the MCP name and shares only among sessions using the same directory', async () => {
    const a = await connect(() => bind(first))
    const b = await connect(() => bind(first))
    const c = await connect(() => bind(other))
    const update = vi.fn()
    store.subscribe(update)
    expect((await a.client.listTools()).tools.map((tool) => tool.name)).toEqual(['memory'])
    const { id } = await a.call({ action: 'save', category: 'pacing', text: '压缩口播停顿，保留转折前的呼吸' })
    expect(await b.call({ action: 'list' })).toMatchObject({ entries: [{ id, category: 'pacing', text: '压缩口播停顿，保留转折前的呼吸' }] })
    expect(await c.call({ action: 'list' })).toEqual({ updatedAt: null, entries: [] })
    expect((await c.call({ action: 'save', id, category: 'visuals', text: 'Match cuts on motion' })).error).toContain('not found')
    expect(update).toHaveBeenCalledOnce()
    expect(update).toHaveBeenCalledWith((await resolveEditingMemoryWorkspace(bind(first)))!.key)
  })

  it('rejects unbound, stale, arbitrary and protected workspace paths', async () => {
    const unbound = await connect(() => ({ accessible_paths: [] }))
    expect((await unbound.call({ action: 'list' })).error).toContain('not available')
    const selected = { accessible_paths: [first, other], configuration: { selected_workspace_path: other } }
    expect(await resolveEditingMemoryWorkspace(selected)).toEqual(await resolveEditingMemoryWorkspace(bind(other)))
    expect(await resolveEditingMemoryWorkspace({ ...selected, accessible_paths: [first] })).toBeNull()
    expect(await resolveEditingMemoryWorkspace({ ...selected, configuration: { ...selected.configuration, wechat_channel: {} } })).toBeNull()
    const wechat = path.join(getDataPath(), 'wechatclaw')
    await mkdir(wechat, { recursive: true })
    expect(await resolveEditingMemoryWorkspace(bind(wechat))).toBeNull()

    let active = first
    const running = await connect(() => bind(active))
    expect((await running.call({ action: 'list', workspacePath: other })).error).toContain('Invalid editing memory arguments')
    active = other
    expect((await running.call({ action: 'save', category: 'hook', text: 'Open with the result' })).error).toContain('not available')
    expect(await resolveEditingMemoryWorkspace(bind(path.join(root, 'does-not-exist')))).toBeNull()
  })

  it('preserves memories across aliases and renames and leaves old files untouched', async () => {
    const alias = path.join(root, 'alias')
    await symlink(first, alias, 'junction')
    await mkdir(path.join(first, 'memory'))
    const oldFacts = 'Unrelated old facts'
    await writeFile(path.join(first, 'memory', 'FACT.md'), oldFacts)
    const source = await connect(() => bind(first))
    expect(await source.call({ action: 'list' })).toEqual({ updatedAt: null, entries: [] })
    await source.call({ action: 'save', category: 'hook', text: 'Open with a before-and-after' })
    const fromAlias = await connect(() => bind(alias))
    const snapshot = await fromAlias.call({ action: 'list' })
    expect(snapshot.entries).toHaveLength(1)
    const renamed = path.join(root, 'renamed')
    await rename(first, renamed)
    const moved = await connect(() => bind(renamed))
    expect(await moved.call({ action: 'list' })).toEqual(snapshot)
    expect(await readFile(path.join(renamed, 'memory', 'FACT.md'), 'utf8')).toBe(oldFacts)
    await mkdir(first)
    const replacement = await connect(() => bind(first))
    expect(await replacement.call({ action: 'list' })).toEqual({ updatedAt: null, entries: [] })
  })

  it('serializes commits, deduplicates, updates in place and forgets by ID', async () => {
    const workspace = (await resolveEditingMemoryWorkspace(bind(first)))!
    const notices = vi.fn()
    store.subscribe(notices)
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      store.save(workspace, { category: 'captions', text: `Use the caption rule ${i}` })))
    expect((await store.getSnapshot(workspace)).entries).toHaveLength(12)
    expect(await store.save(workspace, { category: 'captions', text: 'USE  THE CAPTION RULE 0' })).toEqual({ id: ids[0].id, changed: false })
    expect(await store.save(workspace, { category: 'captions', id: ids[0].id, text: 'Highlight key words only' })).toEqual({ id: ids[0].id, changed: true })
    expect(await store.forget(workspace, ids[1].id)).toEqual({ id: ids[1].id, changed: true })
    expect(await store.forget(workspace, ids[1].id)).toEqual({ id: ids[1].id, changed: false })
    const persisted = await new EditingMemoryStore(() => path.join(getDataPath(), 'EditingMemory')).getSnapshot(workspace)
    expect(persisted.entries).toHaveLength(11)
    expect(persisted.entries[0]).toMatchObject({ id: ids[0].id, text: 'Highlight key words only' })
    expect(notices).toHaveBeenCalledTimes(14)
  })

  it('stores project parameters and preserves exact script, copy, and vocabulary text', async () => {
    const a = await connect(() => bind(first))
    const entries = [
      { category: 'style', text: 'Use pale green subtitles' },
      { category: 'workflow', text: 'Trim the dialogue, then add captions' },
      { category: 'config', text: 'This video: 30 fps, 1080×1920, BGM -18 dB' },
      { category: 'script', text: '// title cue\nif (pause) {\n  showTitle();\n}' },
      { category: 'copy', text: '开场：现在出发。\n收尾：下次见。' },
      { category: 'keywords', text: 'Vlog, Travel' },
      { category: 'keywords', text: 'vlog, Travel' },
      { category: 'blocked_words', text: '绝对保证、史上第一' }
    ]
    for (const entry of entries) expect(await a.call({ action: 'save', ...entry })).toMatchObject({ changed: true })
    expect((await a.call({ action: 'list' })).entries).toMatchObject([...entries].reverse())
  })

  it('rejects old or invalid actions and bounds model reads', async () => {
    const a = await connect(() => bind(first))
    for (const args of [
      { action: 'append', text: 'Status log' },
      { action: 'save', category: 'status', text: 'Status log' },
      { action: 'save', category: 'audio', text: 'Use /tmp/music.wav' },
      { action: 'save', category: 'audio', text: 'x'.repeat(451) },
      { action: 'list', limit: 9 }
    ]) expect((await a.call(args)).error).toContain('Invalid editing memory arguments')
    expect((await a.call({ action: 'list' })).entries).toEqual([])
    await a.call({ action: 'save', category: 'audio', text: 'Fade music under the spoken hook' })
    await a.call({ action: 'save', category: 'visuals', text: 'Cut on action' })
    expect((await a.call({ action: 'list', category: 'audio', limit: 1 })).entries).toMatchObject([{ category: 'audio' }])
    const page = await a.call({ action: 'list', limit: 1 })
    expect(page).toMatchObject({ entries: [{ category: 'visuals' }], nextOffset: 1 })
    expect((await a.call({ action: 'list', offset: page.nextOffset })).entries).toMatchObject([{ category: 'audio' }])
  })
})
