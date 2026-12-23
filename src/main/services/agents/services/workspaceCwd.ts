import path from 'node:path'

type WorkspaceBinding = { accessible_paths: string[]; configuration?: unknown }

export function resolveWorkspaceCwd(session: WorkspaceBinding): string {
  const selected = String(
    (session.configuration as Record<string, unknown> | undefined)?.selected_workspace_path || ''
  ).trim()
  const candidate = path.isAbsolute(selected) ? selected : session.accessible_paths[0] || ''
  return candidate ? path.normalize(path.resolve(candidate)) : ''
}
