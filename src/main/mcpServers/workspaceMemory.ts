import { loggerService } from '@logger'
import {
  type EditingMemoryWorkspace,
  editingMemoryActionSchema,
  editingMemoryStore,
  type EditingMemoryStore
} from '@main/services/EditingMemoryService'
import { EDITING_MEMORY_PRESET_FORMAT, EDITING_MEMORY_PRESET_GUIDANCE } from '@shared/editingMemory'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const logger = loggerService.withContext('MCPServer:WorkspaceMemory')

const MEMORY_TOOL: Tool = {
  name: 'memory',
  description: [
    'Read and update the single editing memory shared across this workspace: the reusable editing strategy for future videos, not a record of the current one.',
    '`read` returns the current memory. `write` replaces the whole memory: start from the current memory, merge the new or corrected detail, and drop what the user retracted. `clear` empties it when the user asks to forget everything.',
    'Write one line per aspect as a reusable rule with its exact values (fonts, sizes, colors, thresholds, gains, template ids, placement, workflow steps, local asset file names), and keep it concise and de-duplicated.',
    EDITING_MEMORY_PRESET_GUIDANCE,
    'Drop what only describes the current video, such as its copy, the list of title cards made for it, or its file names.',
    'Exclude secrets, links and unrelated content.'
  ].join(' '),
  // The outer object keeps the tool schema compatible with providers that require
  // a top-level object. Strict action-specific validation happens below.
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['read', 'write', 'clear'] },
      text: {
        type: 'string',
        description: `The complete memory after this update, with preset references as ${EDITING_MEMORY_PRESET_FORMAT}.`
      }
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
        if (action.action === 'write') return this.result(await this.store.write(workspace, action.text))
        if (action.action === 'clear') return this.result(await this.store.clear(workspace))
        return this.result(await this.store.getMemory(workspace))
      } catch (error) {
        // The model must see why a write was rejected so it can shorten the memory.
        if (error instanceof z.ZodError) return this.result(`Invalid editing memory text: ${z.prettifyError(error)}`, true)
        logger.warn('Editing memory operation failed', { action: action.action })
        return this.result('Editing memory could not be accessed.', true)
      }
    })
  }

  private result(data: string | object, isError = false) {
    return { content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data) }], ...(isError ? { isError } : {}) }
  }
}
