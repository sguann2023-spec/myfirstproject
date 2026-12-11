import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ dataPath: '', insert: vi.fn() }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn() }) } }))
vi.mock('@main/utils', () => ({ getDataPath: (sub?: string) => sub ? path.join(state.dataPath, sub) : state.dataPath }))
vi.mock('@main/utils/markdownParser', () => ({ parsePluginMetadata: vi.fn() }))
vi.mock('@types', () => ({ AgentBaseSchema: { shape: { accessible_paths: {}, configuration: {}, name: {} } } }))
vi.mock('../claudecode/commands', () => ({ builtinSlashCommands: [] }))
vi.mock('../../../artifactIndex', () => ({ remapArtifactPaths: vi.fn() }))
vi.mock('../../database/repositories/servicePersistence', () => ({
  insertSessionAtFront: state.insert, persistWorkspaceSessionPaths: vi.fn(), reorderSessionRows: vi.fn()
}))
vi.mock('../../BaseService', () => ({ BaseService: class {
  async getDatabase() { throw new Error('mock required') }
  deserializeJsonFields(row: any) { return structuredClone(row) }
  serializeJsonFields(row: any) { return row }
  async validateAgentModels() {}
  ensurePathsExist(paths: string[]) { paths.forEach((p) => fs.mkdirSync(p, { recursive: true })); return paths }
  resolveAccessiblePaths(paths: string[]) { return this.ensurePathsExist(paths) }
} }))
vi.mock('../../database/schema', () => ({ sessionsTable: { id: 'id' }, agentsTable: { id: 'id' } }))
vi.mock('drizzle-orm', () => ({ eq: vi.fn(), and: vi.fn(), asc: vi.fn(), count: vi.fn(), desc: vi.fn(), isNull: vi.fn() }))

import { SessionService } from '../SessionService'
import { overlapsWechatWorkspace, protectWechatWorkspaceUpdate, WECHAT_WORKSPACE_ERROR } from '../wechatWorkspaceProtection'

let root: string
let workspace: string
const binding = { channelId: 'channel', chatId: 'chat' }
beforeEach(() => {
  vi.clearAllMocks()
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-space-')))
  state.dataPath = path.join(root, 'Data')
  workspace = path.join(state.dataPath, 'wechatclaw')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'shared.txt'), 'keep')
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

function setup(existing: any) {
  const service = new SessionService()
  const set = vi.fn(() => ({ where: async () => undefined }))
  const remove = vi.fn(() => ({ where: async () => ({ rowsAffected: 1 }) }))
  const database = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [existing] }) }) }),
    update: () => ({ set }), delete: remove
  }
  vi.spyOn(service, 'getDatabase').mockResolvedValue(database as any)
  vi.spyOn(service, 'getSession').mockResolvedValue(existing)
  return { service, database, set, remove }
}

describe('WeChat workspace service protection', () => {
  it.each(['paths', 'selected', 'empty', 'extra', 'remove-binding', 'replace-binding'])('rejects %s before filesystem or SQL writes', async (change) => {
    const existing = { id: 's', agent_id: 'a', accessible_paths: [workspace], configuration: {
      selected_workspace_path: workspace, wechat_channel: binding
    } }
    const updates: Record<string, any> = {
      paths: { accessible_paths: [path.join(root, 'escape')] },
      selected: { configuration: { selected_workspace_path: path.join(root, 'escape') } },
      empty: { accessible_paths: [] }, extra: { accessible_paths: [workspace, path.join(root, 'escape')] },
      'remove-binding': { configuration: { wechat_channel: null } },
      'replace-binding': { configuration: { wechat_channel: { channelId: 'other', chatId: 'chat' } } }
    }
    const { service, set } = setup(existing)
    await expect(service.updateSession('a', 's', updates[change])).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
    expect(set).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(root, 'escape'))).toBe(false)
  })

  it('repairs omitted legacy paths and preserves binding on ordinary configuration updates', async () => {
    const { service, set } = setup({ id: 's', agent_id: 'a', accessible_paths: ['/legacy'], configuration: {
      selected_workspace_path: '/legacy', wechat_channel: binding, custom: true
    } })
    await service.updateSession('a', 's', { configuration: { permission_mode: 'acceptEdits' } } as any)
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ accessible_paths: [workspace], configuration: expect.objectContaining({
      selected_workspace_path: workspace, wechat_channel: binding, custom: true, permission_mode: 'acceptEdits'
    }) }))
  })

  it('allows channel migration to the fixed path', async () => {
    const { service, set } = setup({ id: 's', agent_id: 'a', accessible_paths: ['/legacy'], configuration: {} })
    await service.updateSession('a', 's', { accessible_paths: [workspace], configuration: {
      selected_workspace_path: workspace, wechat_channel: binding
    } } as any)
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ accessible_paths: [workspace] }))
  })

  it('protects the directory even if an existing session has no channel metadata', async () => {
    const { service, set } = setup({ id: 's', agent_id: 'a', accessible_paths: [workspace], configuration: {} })
    await expect(service.updateSession('a', 's', { accessible_paths: [path.join(root, 'other')] })).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
    expect(set).not.toHaveBeenCalled()
  })

  it('normalizes WeChat creation before directory creation and insertion', async () => {
    const agent = { id: 'a', type: 'claude-code', configuration: {} }
    const { service } = setup(agent)
    await service.createSession('a', { accessible_paths: [path.join(root, 'escape')], configuration: {
      selected_workspace_path: path.join(root, 'escape'), wechat_channel: binding
    } } as any)
    expect(state.insert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      accessible_paths: [workspace], configuration: expect.objectContaining({ selected_workspace_path: workspace, wechat_channel: binding })
    }))
    expect(fs.existsSync(path.join(root, 'escape'))).toBe(false)
  })

  it.each(['root', 'parent', 'child', 'alias'])('rejects renaming %s of the dedicated directory', async (kind) => {
    const child = path.join(workspace, 'sub')
    fs.mkdirSync(child)
    const alias = path.join(root, 'alias')
    fs.symlinkSync(state.dataPath, alias)
    const sources: Record<string, string> = { root: workspace, parent: state.dataPath, child, alias: path.join(alias, 'wechatclaw') }
    const { service } = setup({})
    const rename = vi.spyOn(fs, 'renameSync')
    await expect(service.renameWorkspace(sources[kind], 'new', () => false)).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
    expect(rename).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
  })

  it('rejects renaming a legacy WeChat-bound directory', async () => {
    const legacy = path.join(root, 'legacy')
    fs.mkdirSync(legacy)
    const { service } = setup({})
    vi.mocked(service.getDatabase).mockResolvedValue({ select: () => ({ from: async () => [{
      id: 's', accessible_paths: [legacy], configuration: { wechat_channel: binding }
    }] }) } as any)
    await expect(service.renameWorkspace(legacy, 'new', () => false)).rejects.toThrow(WECHAT_WORKSPACE_ERROR)
    expect(fs.existsSync(legacy)).toBe(true)
  })

  it.each(['bound', 'unbound', 'ancestor', 'legacy', 'alias'])('deletes the %s session without removing protected/shared files', async (kind) => {
    const legacy = path.join(state.dataPath, 'SessionWorkspaces', 'a', 'old')
    fs.mkdirSync(legacy, { recursive: true })
    fs.writeFileSync(path.join(legacy, 'keep.txt'), 'keep')
    const alias = path.join(state.dataPath, 'SessionWorkspaces', 'alias')
    fs.symlinkSync(workspace, alias)
    const selected: Record<string, string> = { bound: workspace, unbound: workspace, ancestor: state.dataPath, legacy, alias }
    const { service, remove } = setup({ id: 's', agent_id: 'a', accessible_paths: [selected[kind]], configuration:
      ['bound', 'legacy'].includes(kind) ? { wechat_channel: binding } : {} })
    const rm = vi.spyOn(fs.promises, 'rm')
    expect(await service.deleteSession('a', 's')).toBe(true)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(rm).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(workspace, 'shared.txt'), 'utf8')).toBe('keep')
    expect(fs.readFileSync(path.join(legacy, 'keep.txt'), 'utf8')).toBe('keep')
  })

  it('still removes ordinary managed session directories', async () => {
    const ordinary = path.join(state.dataPath, 'SessionWorkspaces', 'a', 's')
    fs.mkdirSync(ordinary, { recursive: true })
    const { service } = setup({ id: 's', agent_id: 'a', accessible_paths: [ordinary], configuration: {} })
    expect(await service.deleteSession('a', 's')).toBe(true)
    expect(fs.existsSync(ordinary)).toBe(false)
  })

  it('keeps ordinary updates unchanged and does not confuse prefix siblings with the dedicated space', () => {
    const updates = { accessible_paths: [path.join(root, 'ordinary')] }
    expect(protectWechatWorkspaceUpdate({ accessible_paths: [path.join(root, 'old')] }, updates, state.dataPath)).toBe(updates)
    expect(protectWechatWorkspaceUpdate({ accessible_paths: [state.dataPath] }, updates, state.dataPath)).toBe(updates)
    expect(overlapsWechatWorkspace(`${workspace}-other`, state.dataPath)).toBe(false)
    expect(overlapsWechatWorkspace(path.join(workspace, '..', 'wechatclaw', 'missing'), state.dataPath)).toBe(true)
  })
})
