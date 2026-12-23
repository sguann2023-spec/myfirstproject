import { loggerService } from '@logger'
import { editingMemoryStore, type EditingMemoryWorkspace } from '@main/services/EditingMemoryService'

import { WORKSPACE_MEMORY_MCP_GUIDANCE } from '../../cherryclaw/prompt'

const MAX_MEMORY_SECTION_BYTES = 8 * 1024
const MAX_MEMORY_ENTRY_COUNT = 32
const MAX_MEMORY_FIELD_CHARS = 1024

// Keep each record on one line and prevent entry text from imitating markup delimiters.
function serializeMemoryEntry(entry: { id: string; category: string; text: string; updatedAt: string }): string {
  const limit = (value: string) => value.length > MAX_MEMORY_FIELD_CHARS
    ? `${value.slice(0, MAX_MEMORY_FIELD_CHARS - 1)}…` : value
  return JSON.stringify({ id: limit(entry.id), category: limit(entry.category), text: limit(entry.text), updatedAt: limit(entry.updatedAt) })
    .replace(/[<>&\u0085\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export async function buildEditingMemoryPrompt(workspace: EditingMemoryWorkspace): Promise<string> {
  const section = WORKSPACE_MEMORY_MCP_GUIDANCE
  let entries: Awaited<ReturnType<typeof editingMemoryStore.getSnapshot>>['entries']
  try {
    ({ entries } = await editingMemoryStore.getSnapshot(workspace))
  } catch {
    // Do not log store errors that could contain entry data.
    loggerService.withContext('InvocationPrompt').warn('Workspace editing memory snapshot unavailable')
    return section
  }
  const start = '\n\nSaved entries (one JSON object per line):\n<editing-memory-entries>\n'
  const end = '\n</editing-memory-entries>'
  let remainingBytes = MAX_MEMORY_SECTION_BYTES - Buffer.byteLength(section + start + end)
  const lines: string[] = []
  for (const entry of entries.slice(0, MAX_MEMORY_ENTRY_COUNT)) {
    const line = serializeMemoryEntry(entry)
    const bytes = Buffer.byteLength(line) + Number(lines.length > 0)
    if (bytes > remainingBytes) continue
    lines.push(line)
    remainingBytes -= bytes
  }
  return lines.length > 0 ? `${section}${start}${lines.join('\n')}${end}` : section
}
