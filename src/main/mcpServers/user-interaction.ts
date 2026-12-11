import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { USER_INTERACTION_SCHEMA, USER_INTERACTION_SERVER, USER_INTERACTION_TOOL } from '@shared/userInteraction'

/** Human interaction is the tool's execution, independent of tool authorization. */
export default class UserInteractionServer {
  public mcpServer = new McpServer({ name: USER_INTERACTION_SERVER, version: '1.0.0' }, { capabilities: { tools: {} } })
  constructor(ask: (input: Record<string, unknown>, signal?: AbortSignal) => Promise<Record<string, unknown>>) {
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
      name: USER_INTERACTION_TOOL, description: 'Ask the user for choices, text or local uploads and wait for their answer. Supports grouped choices and conditional text/upload inputs on selected options.', inputSchema: USER_INTERACTION_SCHEMA
    }] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      if (request.params.name !== USER_INTERACTION_TOOL) throw new Error('Unknown user interaction tool')
      const args = await ask(request.params.arguments ?? {}, extra.signal)
      return { content: [{ type: 'text', text: JSON.stringify({ questions: args.questions, answers: args.answers, structuredAnswers: args.structuredAnswers }) }] }
    })
  }
}
