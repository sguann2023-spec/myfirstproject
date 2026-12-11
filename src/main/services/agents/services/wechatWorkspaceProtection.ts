import fs from 'node:fs'
import path from 'node:path'

export const WECHAT_WORKSPACE_ERROR = '微信专用工作空间固定为 Data/wechatclaw，不允许更改或重命名'

type WorkspaceSession = { accessible_paths?: string[]; configuration?: unknown }

export const getWechatWorkspacePath = (dataPath: string): string => path.resolve(dataPath, 'wechatclaw')

export function hasWechatWorkspaceBinding(session: WorkspaceSession): boolean {
  return !!(session.configuration as Record<string, unknown> | undefined)?.wechat_channel
}

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

// Resolve existing ancestors too, so a missing directory below a symlink cannot bypass protection.
function physicalPath(value: string): string {
  try { return fs.realpathSync(value) } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    const parent = path.dirname(value)
    return parent === value ? value : path.join(physicalPath(parent), path.basename(value))
  }
}

export function overlapsWechatWorkspace(value: string, dataPath: string): boolean {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return false
  const source = path.resolve(value)
  const workspace = getWechatWorkspacePath(dataPath)
  if (contains(source, workspace) || contains(workspace, source)) return true
  const realSource = physicalPath(source)
  const realWorkspace = physicalPath(workspace)
  return contains(realSource, realWorkspace) || contains(realWorkspace, realSource)
}

export function isProtectedWechatSession(session: WorkspaceSession, dataPath: string): boolean {
  const selected = (session.configuration as Record<string, unknown> | undefined)?.selected_workspace_path
  return hasWechatWorkspaceBinding(session) || [...(session.accessible_paths || []), selected]
    .some((value) => typeof value === 'string' && overlapsWechatWorkspace(value, dataPath))
}

/** Validate before any directory creation or SQL write. Omitted paths are repaired to the fixed space. */
export function protectWechatWorkspaceUpdate(
  existing: WorkspaceSession,
  updates: WorkspaceSession,
  dataPath: string
): WorkspaceSession {
  const workspace = getWechatWorkspacePath(dataPath)
  const selected = (existing.configuration as Record<string, unknown> | undefined)?.selected_workspace_path
  const usesDedicatedSpace = [...(existing.accessible_paths || []), selected].some((value) => {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return false
    return contains(workspace, path.resolve(value)) || contains(physicalPath(workspace), physicalPath(path.resolve(value)))
  })
  if (!hasWechatWorkspaceBinding(existing) && !hasWechatWorkspaceBinding(updates) && !usesDedicatedSpace) return updates
  const incoming = (updates.configuration ?? {}) as Record<string, unknown>
  const previous = (existing.configuration ?? {}) as Record<string, unknown>
  if (updates.accessible_paths !== undefined
    && (updates.accessible_paths.length !== 1 || updates.accessible_paths[0] !== workspace)) {
    throw new Error(WECHAT_WORKSPACE_ERROR)
  }
  if (Object.prototype.hasOwnProperty.call(incoming, 'selected_workspace_path')
    && incoming.selected_workspace_path !== workspace) throw new Error(WECHAT_WORKSPACE_ERROR)
  if (hasWechatWorkspaceBinding(existing) && Object.prototype.hasOwnProperty.call(incoming, 'wechat_channel')) {
    const oldBinding = previous.wechat_channel as { channelId?: unknown; chatId?: unknown }
    const newBinding = incoming.wechat_channel as { channelId?: unknown; chatId?: unknown } | null
    if (!newBinding || newBinding.channelId !== oldBinding.channelId || newBinding.chatId !== oldBinding.chatId) {
      throw new Error(WECHAT_WORKSPACE_ERROR)
    }
  }
  return {
    ...updates,
    accessible_paths: [workspace],
    configuration: { ...previous, ...incoming, selected_workspace_path: workspace }
  }
}
