import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

const state = vi.hoisted(() => ({ dataPath: '' }))

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ error: vi.fn(), warn: vi.fn(), debug: vi.fn() }) } }))
vi.mock('@main/utils', async () => {
  const os = await import('node:os')
  // An existing path satisfies binary discovery without requiring a bundled ripgrep.
  return { getDataPath: () => state.dataPath || os.tmpdir(), toAsarUnpackedPath: () => os.tmpdir() }
})
vi.mock('@main/utils/file', async () => {
  const os = await import('node:os')
  return {
    getFilesDir: () => os.tmpdir(), getNotesDir: () => os.tmpdir(), getTempDir: () => os.tmpdir()
  }
})
vi.mock('@main/utils/locales', () => ({ t: vi.fn() }))
vi.mock('@shared/config/constant', () => ({ documentExts: [], imageExts: [], KB: 1024, MB: 1048576 }))
vi.mock('@shared/utils', () => ({ parseDataUrl: vi.fn() }))
vi.mock('@types', () => ({ FILE_TYPE: {} }))
vi.mock('electron', () => ({ dialog: {}, net: {}, shell: {} }))
vi.mock('chardet', () => ({ default: {} }))
vi.mock('chokidar', () => ({ default: {} }))
vi.mock('isbinaryfile', () => ({ isBinaryFile: vi.fn() }))
vi.mock('officeparser', () => ({ default: {} }))
vi.mock('pdf-lib', () => ({ PDFDocument: {} }))
vi.mock('word-extractor', () => ({ default: class {} }))

import { fileStorage } from '../FileStorage'
import { WECHAT_WORKSPACE_ERROR } from '../agents/services/wechatWorkspaceProtection'

const roots: string[] = []
const event = {} as Electron.IpcMainInvokeEvent
const shallow = { typed: true, recursive: false }

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })))
  state.dataPath = ''
})

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'file-storage-list-'))
  roots.push(root)
  for (const name of ['Zoo', 'AppDir', '.hiddenDir']) await fs.mkdir(path.join(root, name))
  for (const name of ['zeta.txt', 'b-APP.txt', 'a.txt', 'app*.txt', '.app-hidden']) {
    await fs.writeFile(path.join(root, name), 'content-only-needle')
  }
  await fs.writeFile(path.join(root, 'AppDir', 'nested-app.txt'), '')
  return root
}

const entry = (name: string, type = 'file') => ({ name, path: name, type })

describe('FileStorage typed shallow directory pagination', () => {
  it('preserves default directory-first stable sorting and relative typed entries', async () => {
    const root = await fixture()
    expect(await fileStorage.listDirectory(event, root, shallow)).toEqual([
      entry('AppDir', 'directory'), entry('Zoo', 'directory'),
      ...['a.txt', 'app*.txt', 'b-APP.txt', 'zeta.txt'].sort((a, b) => a.localeCompare(b)).map(name => entry(name))
    ])
    const first = await fileStorage.listDirectory(event, root, { ...shallow, maxEntries: 2 })
    const second = await fileStorage.listDirectory(event, root, { ...shallow, offset: 2, maxEntries: 2 })
    const third = await fileStorage.listDirectory(event, root, { ...shallow, offset: 4, maxEntries: 2 })
    expect([...first, ...second, ...third]).toEqual(await fileStorage.listDirectory(event, root, shallow))
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: 6 })).toEqual([])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, maxEntries: 0 })).toEqual([])
  })

  it('filters literal names case-insensitively before sorting and paging', async () => {
    const root = await fixture()
    const matches = [entry('AppDir', 'directory'), entry('app*.txt'), entry('b-APP.txt')]
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: 'aPp' })).toEqual(matches)
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: 'APP', offset: 1, maxEntries: 1 })).toEqual([matches[1]])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: '*' })).toEqual([entry('app*.txt')])
    for (const nameQuery of [path.basename(root), 'nested-app', 'AppDir/', 'content-only-needle', ' app ']) {
      expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery })).toEqual([])
    }
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: '' })).toEqual(
      await fileStorage.listDirectory(event, root, shallow)
    )
  })

  it('keeps hidden and entry-kind filters compatible with pagination', async () => {
    const root = await fixture()
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: 'app', includeDirectories: false, offset: 1, maxEntries: 1 })).toEqual([entry('b-APP.txt')])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, includeFiles: false, offset: 1 })).toEqual([entry('Zoo', 'directory')])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, nameQuery: 'app', includeHidden: true, includeDirectories: false, maxEntries: 1 })).toEqual([entry('.app-hidden')])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, includeFiles: false, includeDirectories: false })).toEqual([])
  })

  it.each([-1, -1.8, NaN, Infinity, -Infinity, undefined, null, '2'])('safely normalizes invalid or negative offset %s to zero', async (offset) => {
    const root = await fixture()
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: offset as number, maxEntries: 1 })).toEqual([entry('AppDir', 'directory')])
  })

  it('floors fractional offsets and handles huge or exhausted pages', async () => {
    const root = await fixture()
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: 1.9, maxEntries: 1 })).toEqual([entry('Zoo', 'directory')])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: Number.MAX_VALUE })).toEqual([])
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: 100, nameQuery: 'app' })).toEqual([])
  })

  it('preserves the default maximum of twenty entries', async () => {
    const root = await fixture()
    for (let i = 0; i < 25; i++) await fs.writeFile(path.join(root, `extra-${i}.txt`), '')
    expect(await fileStorage.listDirectory(event, root, shallow)).toHaveLength(20)
    expect(await fileStorage.listDirectory(event, root, { ...shallow, offset: 20 })).toHaveLength(11)
  })

  it('does not apply shallow options to recursive reference search', async () => {
    const root = await fixture()
    const options = { referenceSearch: true, searchPattern: 'nested-app', maxEntries: 1 }
    expect(await fileStorage.listDirectory(event, root, { ...options, ...shallow, nameQuery: 'missing', offset: 999 })).toEqual(
      await fileStorage.listDirectory(event, root, options)
    )
    expect(await fileStorage.listDirectory(event, root, options)).toEqual(['AppDir/nested-app.txt'])
  })

  it.each([{ typed: true }, { typed: false, recursive: false }, {}])('keeps legacy ripgrep routing unchanged for %j', async (options) => {
    const root = await fixture()
    // Stub only the legacy implementation; assert the public IPC handler still delegates unchanged.
    const legacy = vi.spyOn(fileStorage as any, 'listDirectoryWithRipgrep').mockResolvedValue(['legacy.txt'])
    expect(await fileStorage.listDirectory(event, root, { ...options, offset: 999, nameQuery: 'missing' })).toEqual(['legacy.txt'])
    expect(legacy).toHaveBeenCalledWith(root, expect.objectContaining({ ...options, offset: 999, nameQuery: 'missing' }))
  })

  it('continues to surface missing roots and non-directory errors', async () => {
    const root = await fixture()
    await expect(fileStorage.listDirectory(event, path.join(root, 'gone'), shallow)).rejects.toThrow()
    await expect(fileStorage.listDirectory(event, path.join(root, 'a.txt'), shallow)).rejects.toThrow('Path is not a directory')
  })
})

async function workspaceFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'file-storage-wechat-'))
  roots.push(root)
  state.dataPath = path.join(root, 'Data')
  const workspace = path.join(state.dataPath, 'wechatclaw')
  await fs.mkdir(path.join(workspace, 'sub'), { recursive: true })
  await fs.writeFile(path.join(workspace, 'shared.txt'), 'keep')
  const ordinary = path.join(state.dataPath, 'wechatclaw-other')
  await fs.mkdir(ordinary)
  await fs.writeFile(path.join(ordinary, 'ordinary.txt'), 'ordinary')
  const alias = path.join(root, 'alias')
  await fs.symlink(state.dataPath, alias, 'dir')
  return { root, workspace, ordinary, alias }
}

describe('FileStorage WeChat directory protection', () => {
  const kinds = ['root', 'parent', 'ancestor', 'child', 'alias', 'alias-parent', 'normalized'] as const

  describe.each(['delete', 'move', 'rename'] as const)('%s source protection', (operation) => {
    it.each(kinds)('rejects the %s without changing real files', async (kind) => {
      const { root, workspace, ordinary, alias } = await workspaceFixture()
      const sources = {
        root: workspace,
        parent: state.dataPath,
        ancestor: root,
        child: path.join(workspace, 'sub'),
        alias: path.join(alias, 'wechatclaw'),
        'alias-parent': alias,
        normalized: `${workspace}${path.sep}..${path.sep}wechatclaw`
      }
      const destination = path.join(root, 'not-created', 'moved')
      const result = operation === 'delete'
        ? fileStorage.deleteExternalDir(event, sources[kind])
        : operation === 'move'
          ? fileStorage.moveDir(event, sources[kind], destination)
          : fileStorage.renameDir(event, sources[kind], 'renamed')

      await expect(result).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
      expect(await fs.readFile(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
      expect(await fs.readFile(path.join(ordinary, 'ordinary.txt'), 'utf8')).toBe('ordinary')
      expect((await fs.stat(sources[kind])).isDirectory()).toBe(true)
      await expect(fs.access(path.dirname(destination))).rejects.toThrow()
      await expect(fs.access(path.join(path.dirname(sources[kind]), 'renamed'))).rejects.toThrow()
    })
  })

  describe.each(['move', 'rename'] as const)('%s destination protection', (operation) => {
    it.each(['root', 'parent', 'ancestor', 'child', 'alias', 'missing-alias-child'] as const)(
      'rejects the %s destination before filesystem changes', async (kind) => {
        const { root, workspace, ordinary, alias } = await workspaceFixture()
        const destinations = {
          root: workspace,
          parent: state.dataPath,
          ancestor: root,
          child: path.join(workspace, 'missing', 'moved'),
          alias: path.join(alias, 'wechatclaw'),
          'missing-alias-child': path.join(alias, 'wechatclaw', 'missing', 'moved')
        }
        const destination = destinations[kind]
        const result = operation === 'move'
          ? fileStorage.moveDir(event, ordinary, destination)
          : fileStorage.renameDir(event, ordinary, path.relative(path.dirname(ordinary), destination))

        await expect(result).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
        expect(await fs.readFile(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
        expect(await fs.readFile(path.join(ordinary, 'ordinary.txt'), 'utf8')).toBe('ordinary')
        await expect(fs.access(path.join(workspace, 'missing'))).rejects.toThrow()
      }
    )
  })

  it('still deletes ordinary directories and ignores missing ordinary directories', async () => {
    const { ordinary, workspace } = await workspaceFixture()
    await expect(fileStorage.deleteExternalDir(event, ordinary)).resolves.toBeUndefined()
    await expect(fs.access(ordinary)).rejects.toThrow()
    await expect(fileStorage.deleteExternalDir(event, ordinary)).resolves.toBeUndefined()
    expect(await fs.readFile(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
  })

  it('still moves ordinary directories, creates destination parents and renames them', async () => {
    const { root, ordinary, workspace } = await workspaceFixture()
    const destination = path.join(root, 'new-parent', 'moved')
    await expect(fileStorage.moveDir(event, ordinary, destination)).resolves.toBeUndefined()
    await expect(fs.access(ordinary)).rejects.toThrow()
    expect(await fs.readFile(path.join(destination, 'ordinary.txt'), 'utf8')).toBe('ordinary')
    await expect(fileStorage.renameDir(event, destination, 'renamed')).resolves.toBeUndefined()
    await expect(fs.access(destination)).rejects.toThrow()
    expect(await fs.readFile(path.join(root, 'new-parent', 'renamed', 'ordinary.txt'), 'utf8')).toBe('ordinary')
    expect(await fs.readFile(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
  })

  it('preserves ordinary missing-source and existing rename-target errors', async () => {
    const { root, ordinary } = await workspaceFixture()
    const missing = path.join(root, 'missing')
    await expect(fileStorage.moveDir(event, missing, path.join(root, 'new-parent', 'moved')))
      .rejects.toThrow('Source directory does not exist')
    await expect(fileStorage.renameDir(event, missing, 'renamed')).rejects.toThrow('Source directory does not exist')
    await expect(fs.access(path.join(root, 'new-parent'))).rejects.toThrow()
    const existing = path.join(state.dataPath, 'existing')
    await fs.mkdir(existing)
    await expect(fileStorage.renameDir(event, ordinary, 'existing')).rejects.toThrow('Target directory already exists')
    expect(await fs.readFile(path.join(ordinary, 'ordinary.txt'), 'utf8')).toBe('ordinary')
    expect((await fs.stat(existing)).isDirectory()).toBe(true)
  })
})
