import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mocks = vi.hoisted(() => ({ execFile: vi.fn(), resourceRoot: { value: '' } }))
vi.mock('node:child_process', () => ({ execFile: mocks.execFile }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {}, debug() {}, error() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => mocks.resourceRoot.value }))

import DouyinOpenServer, { DOUYIN_OPEN_READ_ONLY_TOOLS } from '../douyin-open'

type Handler = (request: unknown, extra: unknown) => Promise<any>

function getHandlers(server: DouyinOpenServer) {
  const handlers = (server.mcpServer.server as any)._requestHandlers as Map<string, Handler>
  return {
    listTools: handlers.get('tools/list')!,
    callTool: handlers.get('tools/call')!
  }
}

function call(callTool: Handler, name: string, args: Record<string, unknown> = {}) {
  return callTool({ method: 'tools/call', params: { name, arguments: args } }, {})
}

describe('DouyinOpenServer', () => {
  let server: DouyinOpenServer
  let listTools: Handler
  let callTool: Handler
  let resourceRoot: string
  let bundledBinary: string
  let mediaFile: string

  beforeEach(() => {
    vi.clearAllMocks()
    resourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-open-resources-'))
    const binaryName = process.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli'
    bundledBinary = path.join(resourceRoot, 'douyin-open-cli', process.platform, process.arch, binaryName)
    fs.mkdirSync(path.dirname(bundledBinary), { recursive: true })
    fs.writeFileSync(bundledBinary, 'fake-binary')
    mediaFile = path.join(resourceRoot, 'video.mp4')
    fs.writeFileSync(mediaFile, 'fake-video')
    mocks.resourceRoot.value = resourceRoot
    mocks.execFile.mockImplementation((_file: string, _args: string[], _opts: unknown, cb: Function) => {
      cb(null, '{"ok":true,"data":{"ItemIds":[7714339361235409764]}}', '')
    })
    server = new DouyinOpenServer()
    ;({ listTools, callTool } = getHandlers(server))
  })

  afterEach(() => {
    delete process.env.DOUYIN_OPEN_CLI_PATH
    fs.rmSync(resourceRoot, { recursive: true, force: true })
  })

  it('exposes the typed tool set and a read-only export for permission wiring', async () => {
    const { tools } = await listTools({ method: 'tools/list' }, {})
    expect(tools).toHaveLength(17)
    expect(tools.map((tool: any) => tool.name)).toContain('publish_video')
    expect(DOUYIN_OPEN_READ_ONLY_TOOLS).toContain('list_my_videos')
    expect(DOUYIN_OPEN_READ_ONLY_TOOLS).toContain('search_douyin')
    for (const writeTool of ['auth_login', 'upload_video', 'upload_cover_image', 'publish_video']) {
      expect(DOUYIN_OPEN_READ_ONLY_TOOLS).not.toContain(writeTool)
    }
  })

  it('builds video list arguments and keeps int64 IDs intact in raw stdout', async () => {
    const result = await call(callTool, 'list_my_videos', { count: 10, max_time: 1795889461000 })
    expect(mocks.execFile).toHaveBeenCalledTimes(1)
    const [file, argv] = mocks.execFile.mock.calls[0]
    expect(file).toBe(bundledBinary)
    expect(argv).toEqual(['video', 'list', '--count', '10', '--max-time', '1795889461000'])
    expect(result.isError).toBeUndefined()
    expect(result.content[0].text).toContain('7714339361235409764')
  })

  it('serializes video ID arrays without float precision loss', async () => {
    await call(callTool, 'get_video_details', { video_ids: ['7714339361235409764', '7714028924329643302'] })
    expect(mocks.execFile.mock.calls[0][1]).toEqual([
      'video', 'get', '--data', '{"VideoIds":[7714339361235409764,7714028924329643302]}'
    ])
    const invalid = await call(callTool, 'get_video_details', { video_ids: [7714339361235409764] })
    expect(invalid.isError).toBe(true)
  })

  it('maps search parameters and enforces per-type restrictions', async () => {
    await call(callTool, 'search_douyin', { search_type: 'all', keyword: 'AI剪辑', count: 5, sort_type: 1, publish_time: 7, duration: '1~5' })
    expect(mocks.execFile.mock.calls[0][1]).toEqual([
      'search', 'all', '--keyword', 'AI剪辑', '--count', '5', '--sort-type', '1', '--publish-time', '7', '--duration', '1~5'
    ])
    expect((await call(callTool, 'search_douyin', { keyword: 'x', duration: '0' })).isError).toBe(true)
    expect((await call(callTool, 'search_douyin', { search_type: 'users', keyword: 'x', sort_type: 1 })).isError).toBe(true)
    expect((await call(callTool, 'search_douyin', { search_type: 'image-text', keyword: 'x', publish_time: 7 })).isError).toBe(true)
  })

  it('builds comment queries with string IDs', async () => {
    await call(callTool, 'list_video_comments', { video_id: '7714339361235409764', page_size: 50, page_token: '20' })
    expect(mocks.execFile.mock.calls[0][1]).toEqual([
      'comment', 'list', '--video-id', '7714339361235409764', '--page-size', '50', '--page-token', '20'
    ])
    await call(callTool, 'list_comment_replies', { video_id: '7714339361235409764', comment_id: '123' })
    expect(mocks.execFile.mock.calls[1][1]).toEqual([
      'comment', 'reply-list', '--video-id', '7714339361235409764', '--comment-id', '123'
    ])
  })

  it('validates search history time range in seconds', async () => {
    expect((await call(callTool, 'list_search_history', { start_time: 200, end_time: 100 })).isError).toBe(true)
    await call(callTool, 'list_search_history', { start_time: 100, end_time: 200 })
    expect(mocks.execFile.mock.calls[0][1]).toEqual(['history', 'search', '--start-time', '100', '--end-time', '200'])
  })

  it('gates uploads behind confirm and an existing absolute file', async () => {
    expect((await call(callTool, 'upload_video', { file: mediaFile })).isError).toBe(true)
    expect((await call(callTool, 'upload_video', { file: mediaFile, confirm: false })).isError).toBe(true)
    expect((await call(callTool, 'upload_video', { file: 'relative.mp4', confirm: true })).isError).toBe(true)
    expect((await call(callTool, 'upload_video', { file: path.join(resourceRoot, 'missing.mp4'), confirm: true })).isError).toBe(true)
    expect(mocks.execFile).not.toHaveBeenCalled()
    const ok = await call(callTool, 'upload_video', { file: mediaFile, confirm: true })
    expect(ok.isError).toBeUndefined()
    expect(mocks.execFile.mock.calls[0][1]).toEqual(['video', 'upload', '--file', mediaFile, '--yes'])
  })

  it('publishes via file shortcut or video_id JSON with advanced options', async () => {
    expect((await call(callTool, 'publish_video', { file: mediaFile, title: 't' })).isError).toBe(true)
    expect((await call(callTool, 'publish_video', { file: mediaFile, title: 't', confirm: true, private_status: 1 })).isError).toBe(true)
    expect((await call(callTool, 'publish_video', { title: 't', confirm: true })).isError).toBe(true)
    expect(mocks.execFile).not.toHaveBeenCalled()

    await call(callTool, 'publish_video', { file: mediaFile, title: '标题 #话题', confirm: true })
    expect(mocks.execFile.mock.calls[0][1]).toEqual(['video', 'publish', '--file', mediaFile, '--title', '标题 #话题', '--yes'])

    await call(callTool, 'publish_video', {
      video_id: 'enc-media-id', title: '标题', confirm: true, cover_tsp: 2.3, custom_cover_image_id: 'img-1', private_status: 1
    })
    expect(mocks.execFile.mock.calls[1][1]).toEqual([
      'video', 'publish', '--data',
      '{"video_id":"enc-media-id","text":"标题","cover_tsp":2.3,"custom_cover_image_url":"img-1","private_status":1}',
      '--yes'
    ])
  })

  it('runs the login begin/complete flow', async () => {
    await call(callTool, 'auth_login', { action: 'begin' })
    expect(mocks.execFile.mock.calls[0][1]).toEqual(['auth', 'login', '--begin'])
    await call(callTool, 'auth_login', { action: 'complete' })
    expect(mocks.execFile.mock.calls[1][1]).toEqual(['auth', 'login', '--complete'])
    expect((await call(callTool, 'auth_login', { action: 'force' })).isError).toBe(true)
  })

  it('marks ok=false business failures as errors while preserving the raw response', async () => {
    mocks.execFile.mockImplementation((_f: string, _a: string[], _o: unknown, cb: Function) => {
      cb(null, '{"ok":false,"error":{"code":"AUTH_REQUIRED"}}', '')
    })
    const result = await call(callTool, 'auth_status')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('AUTH_REQUIRED')
  })

  it('returns CLI stdout with isError when the process exits non-zero', async () => {
    mocks.execFile.mockImplementation((_f: string, _a: string[], _o: unknown, cb: Function) => {
      cb(Object.assign(new Error('exit 1'), { code: 1 }), '{"ok":false,"data":{"err_no":8}}', '')
    })
    const result = await call(callTool, 'list_my_videos')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('err_no')
  })

  it('explains a missing executable', async () => {
    mocks.execFile.mockImplementation((_f: string, _a: string[], _o: unknown, cb: Function) => {
      cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
    })
    const result = await call(callTool, 'auth_status')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('DOUYIN_OPEN_CLI_PATH')
  })

  it('prefers DOUYIN_OPEN_CLI_PATH over the bundled binary', async () => {
    process.env.DOUYIN_OPEN_CLI_PATH = '/custom/douyin-open-cli'
    await call(callTool, 'auth_status')
    expect(mocks.execFile.mock.calls[0][0]).toBe('/custom/douyin-open-cli')
  })

  it('falls back past a missing bundled binary without failing', async () => {
    fs.rmSync(bundledBinary)
    const result = await call(callTool, 'auth_status')
    expect(result.isError).toBeUndefined()
    expect(String(mocks.execFile.mock.calls[0][0]).endsWith('douyin-open-cli')).toBe(true)
  })

  it('rejects unknown tools and out-of-range parameters', async () => {
    expect((await call(callTool, 'no_such_tool')).isError).toBe(true)
    expect((await call(callTool, 'list_my_videos', { count: 31 })).isError).toBe(true)
    expect((await call(callTool, 'list_video_comments', { video_id: '123', page_size: 51 })).isError).toBe(true)
    expect(mocks.execFile).not.toHaveBeenCalled()
  })
})