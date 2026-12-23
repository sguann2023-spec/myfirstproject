import { loggerService } from '@logger'
import {
  EDITING_MEMORY_CATEGORIES,
  EditingMemoryError,
  type EditingMemoryWorkspace,
  editingMemoryActionSchema,
  editingMemoryStore,
  type EditingMemoryStore
} from '@main/services/EditingMemoryService'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const logger = loggerService.withContext('MCPServer:WorkspaceMemory')

const MEMORY_TOOL: Tool = {
  name: 'memory',
  description: [
    'Read or maintain reusable editing ideas for the current workspace, shared across its conversations.',
    '`list` returns the most recently updated ideas (optionally filter by category). `save` stores a short idea or corrects it by ID. `forget` removes one idea by ID only at the user’s request.',
    'Only save reusable editing methods or preferences explicitly expressed or confirmed by the user. Do not save transcripts, private information, file paths, errors, progress, one-off parameters or inferred preferences.'
  ].join(' '),
  // The outer object keeps the tool schema compatible with providers that require
  // a top-level object. Strict action-specific validation happens below.
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'save', 'forget'] },
      category: { type: 'string', enum: [...EDITING_MEMORY_CATEGORIES] },
      id: { type: 'string', description: 'Entry ID for correction or deletion' },
      text: { type: 'string', description: 'One short line describing a reusable editing idea' },
      limit: { type: 'integer', minimum: 1, maximum: 8 },
      offset: { type: 'integer', minimum: 0, maximum: 31, description: 'Start at this index when listing older entries' }
    },
    required: ['action'],
    additionalProperties: false
  }
}

export default class WorkspaceMemoryServer {
  public readonly mcpServer: McpServer

  constructor(
    private readonly resolveWorkspace: () => Promise<EditingMemoryWorkspace | null>,
    private readonly store: EditingMemoryStore = editingMemoryStore
  ) {
    this.mcpServer = new McpServer({ name: 'agent-memory', version: '2.0.0' }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [MEMORY_TOOL] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (request.params.name !== MEMORY_TOOL.name) {
        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`)
      }
      const parsed = editingMemoryActionSchema.safeParse(request.params.arguments)
      if (!parsed.success) return this.result(`Invalid editing memory arguments: ${z.prettifyError(parsed.error)}`, true)
      const action = parsed.data
      try {
        const workspace = await this.resolveWorkspace()
        if (!workspace) return this.result('Editing memory is not available for this workspace.', true)
        if (action.action === 'save') {
          const { category, text, id } = action
          return this.result(await this.store.save(workspace, { category, text, id }))
        }
        if (action.action === 'forget') return this.result(await this.store.forget(workspace, action.id))

        const snapshot = await this.store.getSnapshot(workspace)
        const entries = action.category ? snapshot.entries.filter((entry) => entry.category === action.category) : snapshot.entries
        const offset = action.offset ?? 0
        const end = offset + (action.limit ?? 8)
        const nextOffset = end < entries.length ? end : undefined
        return this.result({ updatedAt: snapshot.updatedAt, entries: entries.slice(offset, end), nextOffset })
      } catch (error) {
        if (error instanceof EditingMemoryError) return this.result(error.message, true)
        logger.warn('Editing memory operation failed', { action: action.action })
        return this.result('Editing memory could not be accessed.', true)
      }
    })
  }

  private result(data: string | object, isError = false) {
    return { content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data) }], ...(isError ? { isError } : {}) }
  }
}
