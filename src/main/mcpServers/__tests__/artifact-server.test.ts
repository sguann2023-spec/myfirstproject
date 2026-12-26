import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const state = vi.hoisted(() => ({ handlers: new Map(), data: new Map(), send: vi.fn() }))
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({ McpServer: class { server = { setRequestHandler(schema: unknown, handler: unknown) { state.handlers.set(schema, handler) } } } }))
vi.mock('electron-store', () => ({ default: class { get(key: string, fallback: unknown) { return state.data.get(key) ?? fallback } set(key: string, value: unknown) { state.data.set(key, value) } } }))
vi.mock('@main/services/WindowService', () => ({ windowService: { getMainWindow: () => ({ webContents: { send: state.send } }) } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }) } }))
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import ArtifactServer from '../artifact-server'
vi.mock('electron', () => ({ net: { fetch: vi.fn(async () => new Response('media')) } }))
describe('artifact MCP document authorization', () => {
  it('registers existing allowed files, rejects escapes, symlinks, remote and unsupported documents', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-test-'))
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-outside-'))
    try {
      await fs.writeFile(path.join(root, 'a.md'), 'hello')
      await fs.writeFile(path.join(root, 'a.html'), '<script>alert(1)</script>')
      await fs.writeFile(path.join(root, 'a.js'), 'hello')
      await fs.writeFile(path.join(outside, 'secret.md'), 'secret')
      await fs.symlink(path.join(outside, 'secret.md'), path.join(root, 'link.md'))
      new ArtifactServer(root, 'session')
      const call = (args: object, name = 'add_artifact') => state.handlers.get(CallToolRequestSchema)({ params: { name, arguments: args } })
      expect((await call({ type: 'document', filePath: 'a.md' })).isError).toBeUndefined()
      expect((await call({ type: 'document', filePath: 'a.html' })).isError).toBeUndefined()
      const registered = JSON.parse((await call({ type: 'document', filePath: 'a.md' })).content[0].text)
      expect(await fs.realpath(path.dirname(registered.filePath))).toBe(await fs.realpath(path.join(root, 'artifact')))
      expect(registered.name).toBe('a.md')
      expect(await fs.readFile(registered.filePath, 'utf8')).toBe('hello')
      expect(await fs.readFile(path.join(root, 'a.md'), 'utf8')).toBe('hello')
      expect((await call({ type: 'document', filePath: registered.filePath })).isError).toBeUndefined()
      for (const filePath of ['missing.md', 'a.js', '.', 'link.md', path.join(outside, 'secret.md')]) {
        expect((await call({ type: 'document', filePath })).isError).toBe(true)
      }
      expect((await call({ type: 'document', url: 'https://example.com/a.md' })).isError).toBe(true)
      expect(JSON.parse((await call({ type: 'document' }, 'list_artifacts')).content[0].text)).toHaveLength(2)
      new ArtifactServer(root, 'authorized', [outside])
      expect((await call({ type: 'document', filePath: path.join(outside, 'secret.md') })).isError).toBeUndefined()
      for (const type of ['video', 'image', 'audio']) {
        expect((await call({ type, url: `https://example.com/${type}` })).isError).toBeUndefined()
        expect(state.send).toHaveBeenLastCalledWith('app:artifact-registered', expect.objectContaining({ type, runtimeSessionId: 'authorized' }))
      }
      expect((await call({ type: 'draft', draftId: 'manual' })).isError).toBeUndefined()
      expect(state.send).toHaveBeenLastCalledWith('app:artifact-registered', expect.objectContaining({ type: 'draft' }))
      expect((await call({ type: 'project', filePath: 'a.md' })).isError).toBe(true)
      new ArtifactServer(root)
      expect((await call({}, 'list_artifacts')).isError).toBe(true)
    } finally { await fs.rm(root, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true }) }
  })

  it('offers a desktop Markdown link to the registered file, without changing JSON or IPC', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-desktop-'))
    try {
      const directory = path.join(root, `中文 [一] (二)#%${process.platform === 'win32' ? '' : '?'}`)
      await fs.mkdir(directory)
      const original = path.join(directory, 'notes.md')
      await fs.writeFile(original, 'hello')
      new ArtifactServer(directory, 'desktop-link-session')
      const call = (args: object, name = 'add_artifact') => state.handlers.get(CallToolRequestSchema)({ params: { name, arguments: args } })

      const result = await call({ type: 'document', filePath: original })
      expect(result.isError).toBeUndefined()
      expect(result.content).toHaveLength(2)
      const registered = JSON.parse(result.content[0].text)
      expect(registered).not.toHaveProperty('href')
      expect(registered).not.toHaveProperty('url')
      expect(registered.filePath).not.toBe(original)
      expect(await fs.readFile(registered.filePath, 'utf8')).toBe('hello')
      const href = result.content[1].text.match(/\[Open file\]\((file:\/\/[^)]+)\)$/)?.[1]
      expect(href).toContain(`%E4%B8%AD%E6%96%87%20%5B%E4%B8%80%5D%20%28%E4%BA%8C%29%23%25${process.platform === 'win32' ? '' : '%3F'}`)
      expect(fileURLToPath(href!)).toBe(registered.filePath)
      expect(result.content[1].text).not.toContain('artifact://')
      expect(state.send).toHaveBeenLastCalledWith('app:artifact-registered', registered)
      expect((await call({}, 'list_artifacts')).content).toEqual([{ type: 'text', text: JSON.stringify([registered]) }])

      const draft = await call({ type: 'draft', draftId: 'cloud-only', url: 'https://example.com/draft' })
      expect(draft.isError).toBeUndefined()
      expect(draft.content).toHaveLength(1)
      expect(JSON.parse(draft.content[0].text)).not.toHaveProperty('filePath')
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  })

  it('tells a WeChat-bound session that registering is not delivering', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-wechat-'))
    try {
      await fs.writeFile(path.join(root, 'cover.png'), 'image')
      const call = (args: object, name = 'add_artifact') => state.handlers.get(CallToolRequestSchema)({ params: { name, arguments: args } })

      new ArtifactServer(root, 'wechat-session', [], true)
      const delivered = await call({ type: 'image', filePath: 'cover.png' })
      expect(delivered.isError).toBeUndefined()
      expect(delivered.content).toHaveLength(2)
      const registered = JSON.parse(delivered.content[0].text)
      expect(delivered.content[1].text).toContain('has NOT received this file')
      expect(delivered.content[1].text).toContain('return await tools["mcp__vectcut__channel-media__send_media"]')
      expect(delivered.content[1].text).toContain(JSON.stringify(registered.filePath))
      expect(delivered.content[1].text).not.toContain('file://')

      expect((await call({ type: 'image' }, 'list_artifacts')).content).toHaveLength(1)
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  })
})
