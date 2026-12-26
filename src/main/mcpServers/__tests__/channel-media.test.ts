import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ handlers: new Map<string, any>(), adapter: undefined as any }))
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: class {
    server = { setRequestHandler(schema: unknown, handler: unknown) { state.handlers.set(schema as string, handler) } }
  }
}))
vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }) }
}))
vi.mock('@main/services/agents/services/channels/ChannelManager', () => ({
  channelManager: { getAdapter: () => state.adapter }
}))

import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import ChannelMediaServer, { CHANNEL_MEDIA_TOOL } from '../channel-media'

const call = (args: unknown, name = CHANNEL_MEDIA_TOOL) =>
  state.handlers.get(CallToolRequestSchema)({ params: { name, arguments: args } })

let root: string
let outside: string

beforeEach(async () => {
  state.handlers.clear()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'channel-media-'))
  outside = await fs.mkdtemp(path.join(os.tmpdir(), 'channel-media-outside-'))
  await fs.writeFile(path.join(root, 'cover.png'), 'png')
  await fs.writeFile(path.join(root, 'final.mp4'), 'mp4')
  await fs.writeFile(path.join(outside, 'secret.pdf'), 'secret')
  state.adapter = { sendMessage: vi.fn(), sendMedia: vi.fn() }
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(outside, { recursive: true, force: true })
})

describe('channel-media send_media', () => {
  it('advertises native video and audio file attachments in the send_media tool', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    const { tools } = await state.handlers.get(ListToolsRequestSchema)({})
    expect(tools).toEqual([expect.objectContaining({ name: CHANNEL_MEDIA_TOOL })])
    expect(tools[0].description).toContain('videos (MP4/MOV)')
    expect(tools[0].description).toContain('audio (MP3/WAV)')
  })

  it('sends the caption first, then every file in order to the bound chat', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: ['cover.png', path.join(root, 'final.mp4')], message: ' 成片好了 ' })

    expect(result.isError).toBeUndefined()
    expect(state.adapter.sendMessage).toHaveBeenCalledExactlyOnceWith('user-1', '成片好了')
    expect(state.adapter.sendMedia.mock.calls).toEqual([
      ['user-1', path.join(root, 'cover.png')],
      ['user-1', path.join(root, 'final.mp4')]
    ])
    expect(result.content[0].text).toContain('cover.png, final.mp4')
  })

  it('skips the caption when message is absent or blank', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    await call({ files: ['cover.png'] })
    await call({ files: ['cover.png'], message: '   ' })
    expect(state.adapter.sendMessage).not.toHaveBeenCalled()
    expect(state.adapter.sendMedia).toHaveBeenCalledTimes(2)
  })

  it('rejects paths outside the session workspace', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: [path.join(outside, 'secret.pdf')] })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('outside the session workspace')
    expect(state.adapter.sendMedia).not.toHaveBeenCalled()
  })

  it('rejects traversal out of the workspace', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: [`../${path.basename(outside)}/secret.pdf`] })
    expect(result.isError).toBe(true)
    expect(state.adapter.sendMedia).not.toHaveBeenCalled()
  })

  it('accepts files under an additional accessible path', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root, [outside])
    const result = await call({ files: [path.join(outside, 'secret.pdf')] })
    expect(result.isError).toBeUndefined()
    expect(state.adapter.sendMedia).toHaveBeenCalledWith('user-1', path.join(outside, 'secret.pdf'))
  })

  it('rejects empty or malformed files input', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    for (const args of [{}, { files: [] }, { files: 'cover.png' }, { files: [1] }]) {
      const result = await call(args)
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain("'files' must be a non-empty array")
    }
    expect(state.adapter.sendMedia).not.toHaveBeenCalled()
  })

  it('rejects directories and missing files', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    expect((await call({ files: ['.'] })).isError).toBe(true)
    expect((await call({ files: ['missing.png'] })).isError).toBe(true)
    expect(state.adapter.sendMedia).not.toHaveBeenCalled()
  })

  it('reports a disconnected channel', async () => {
    state.adapter = undefined
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: ['cover.png'] })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('is not connected')
  })

  it('surfaces an adapter delivery failure', async () => {
    state.adapter.sendMedia.mockRejectedValue(new Error('CDN rejected the upload'))
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: ['cover.png'] })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('CDN rejected the upload')
  })

  it('rejects unknown tool names', async () => {
    new ChannelMediaServer('ch-1', 'user-1', root)
    const result = await call({ files: ['cover.png'] }, 'something_else')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Unknown tool')
  })
})