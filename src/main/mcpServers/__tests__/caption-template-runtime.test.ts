import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
import { resolveReadableFile, serveVideoFile } from '../caption-templates/runtime'

const directories: string[] = []
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }) })
async function temp() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'caption-runtime-test-'))
  directories.push(directory)
  return directory
}
describe('Local caption media boundaries', () => {
  it('rejects outside paths and symlink escapes while honoring explicit read roots', async () => {
    const workspace = await temp()
    const outside = await temp()
    const video = path.join(outside, 'video.mp4')
    await writeFile(video, 'video')
    await symlink(outside, path.join(workspace, 'escape'), 'dir')
    const context = { workspaceRoot: workspace, readRoots: [], signal: new AbortController().signal }
    await expect(resolveReadableFile(video, context)).rejects.toThrow(/outside/)
    await expect(resolveReadableFile('escape/video.mp4', context)).rejects.toThrow(/outside/)
    await expect(resolveReadableFile('https://example.com/video.mp4', context)).rejects.toThrow(/local/)
    expect(await resolveReadableFile(video, { ...context, readRoots: [outside] })).toBe(await realpath(video))
  })
  it('serves only the approved file with valid byte ranges and closes the media listener', async () => {
    const workspace = await temp()
    const video = path.join(workspace, 'video.mp4')
    await writeFile(video, '0123456789')
    const media = await serveVideoFile(video)
    try {
      const range = await fetch(media.url, { headers: { Range: 'bytes=2-5' } })
      expect(range.status).toBe(206)
      expect(range.headers.get('content-range')).toBe('bytes 2-5/10')
      expect(await range.text()).toBe('2345')
      expect(await (await fetch(media.url, { headers: { Range: 'bytes=-3' } })).text()).toBe('789')
      expect((await fetch(media.url, { headers: { Range: 'bytes=99-' } })).status).toBe(416)
      expect((await fetch(new URL('/etc/passwd', media.url))).status).toBe(404)
    } finally { await media.close() }
    await expect(fetch(media.url)).rejects.toThrow()
  })
})
