import { eq } from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'

import { sessionsTable } from '../schema'
import type * as schema from '../schema'

type AgentDatabase = LibSQLDatabase<typeof schema>

const LEGACY_TOPIC_PREFIX = 'agent-session:'

const parseJson = (value: unknown): unknown => {
  if (value === null || value === undefined) return undefined
  if (typeof value !== 'string') return value
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

export function workspacePathFromSession(session: { configuration?: unknown; accessible_paths?: unknown } | null | undefined): string {
  if (!session) return ''
  const configuration = parseJson(session.configuration)
  const selected = configuration && typeof configuration === 'object' && !Array.isArray(configuration)
    ? (configuration as Record<string, unknown>).selected_workspace_path
    : undefined
  if (typeof selected === 'string' && selected.trim()) return selected.trim()
  const accessible = parseJson(session.accessible_paths)
  const first = Array.isArray(accessible) ? accessible[0] : undefined
  return typeof first === 'string' ? first.trim() : ''
}

/** Tool results are stored next to the session's workspace, like every other workspace artifact. */
export async function resolveSessionWorkspacePath(database: AgentDatabase, sessionId: string): Promise<string> {
  const id = String(sessionId ?? '').trim()
  if (!id) return ''
  const candidates = id.startsWith(LEGACY_TOPIC_PREFIX) ? [id.slice(LEGACY_TOPIC_PREFIX.length), id] : [id]
  for (const candidate of candidates) {
    const [row] = await database
      .select({ configuration: sessionsTable.configuration, accessible_paths: sessionsTable.accessible_paths })
      .from(sessionsTable)
      .where(eq(sessionsTable.id, candidate))
      .limit(1)
    const workspace = workspacePathFromSession(row)
    if (workspace) return workspace
  }
  return ''
}
