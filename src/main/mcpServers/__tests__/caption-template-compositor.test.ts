import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Module from 'node:module'

const state = vi.hoisted(() => ({ resources: '', unpack: vi.fn((value: string) => value) }))
vi.mock('@main/utils', () => ({ getResourcePath: () => state.resources, toAsarUnpackedPath: state.unpack }))
vi.mock('@main/utils/prepare-subtitle-audio', () => ({ resolveFfprobePath: vi.fn() }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
import { binariesDirectory } from '../caption-templates/runtime'

describe('Remotion compositor runtime resolution', () => {
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'remotion-runtime-'))
    state.resources = path.join(root, 'resources')
    state.unpack.mockReset().mockImplementation((value: string) => value)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it.each([['darwin', 'x64'], ['darwin', 'arm64'], ['win32', 'x64']] as const)('prefers distributed %s/%s without resolving packages', (platform, arch) => {
    const directory = path.join(state.resources, 'remotion/compositor', platform, arch)
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, platform === 'win32' ? 'remotion.exe' : 'remotion'), 'fixture')
    const loader = vi.spyOn(Module, 'createRequire').mockImplementation(() => { throw new Error('must not resolve node_modules') })
    expect(binariesDirectory(platform, arch)).toBe(directory)
    expect(loader).not.toHaveBeenCalled()
    expect(state.unpack).not.toHaveBeenCalled()
  })

  it('rejects an incomplete explicit distribution without silently falling back', () => {
    fs.mkdirSync(path.join(state.resources, 'remotion/compositor/darwin/x64'), { recursive: true })
    const loader = vi.spyOn(Module, 'createRequire')
    expect(() => binariesDirectory('darwin', 'x64')).toThrow(/Remotion compositor is missing/)
    expect(loader).not.toHaveBeenCalled()
  })

  it('rejects a directory masquerading as the compositor executable', () => {
    fs.mkdirSync(path.join(state.resources, 'remotion/compositor/darwin/x64/remotion'), { recursive: true })
    expect(() => binariesDirectory('darwin', 'x64')).toThrow(/Remotion compositor is missing/)
  })

  it('resolves from renderer in development and rewrites ASAR before checking the executable', () => {
    const asar = path.join(root, 'app.asar/node_modules/@remotion/compositor-darwin-arm64')
    const unpacked = asar.replace('app.asar/', 'app.asar.unpacked/')
    fs.mkdirSync(unpacked, { recursive: true })
    fs.writeFileSync(path.join(unpacked, 'remotion'), 'fixture')
    const load = vi.fn(() => ({ dir: asar }))
    vi.spyOn(Module, 'createRequire').mockReturnValue(load as unknown as NodeJS.Require)
    state.unpack.mockImplementation((value: string) => value.replace('app.asar/', 'app.asar.unpacked/'))
    expect(binariesDirectory('darwin', 'arm64')).toBe(unpacked)
    expect(load).toHaveBeenCalledWith('@remotion/compositor-darwin-arm64')
    expect(state.unpack).toHaveBeenCalledWith(asar)
  })

  it('reports the expected distribution when the optional package is missing', () => {
    vi.spyOn(Module, 'createRequire').mockReturnValue((() => { throw new Error('MODULE_NOT_FOUND') }) as unknown as NodeJS.Require)
    expect(() => binariesDirectory('win32', 'x64')).toThrow(/Cannot resolve Remotion compositor win32\/x64; expected .*win32.*x64/)
  })

  it('keeps unsupported operating systems on the renderer default and rejects unsupported CPUs', () => {
    expect(binariesDirectory('linux', 'x64')).toBeNull()
    expect(() => binariesDirectory('win32', 'arm64')).toThrow(/Unsupported Remotion compositor target/)
    expect(() => binariesDirectory('darwin', 'ia32')).toThrow(/Unsupported Remotion compositor target/)
  })
})
