import { loggerService } from '@logger'
import { agentRuntimeAuthService } from '@main/services/agents/services/AgentRuntimeAuthService'
import { mainHttpClient } from '@main/services/network/MainHttpClient'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

import { requestWithVectcutAuth } from './vectcut-auth'
import { getVectcutStore } from './vectcut-store'

const logger = loggerService.withContext('MCPServer:PointsTransactions')
const API_HOST = 'https://open.vectcut.com'
const TRANSACTIONS_ENDPOINT = '/lago/points/transactions'

const LIST_TRANSACTIONS_TOOL: Tool = {
  name: 'list_points_transactions',
  description:
    "Query the signed-in user's own VectCut points wallet transactions (recharges and consumption). Each record includes name, amount, credit_amount, transaction_type (inbound/outbound), transaction_status, status, source and created_at/settled_at timestamps. Read-only; use page and per_page to paginate.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  inputSchema: {
    type: 'object',
    properties: {
      page: { type: 'integer', minimum: 1, description: 'Page number, starting from 1.' },
      per_page: { type: 'integer', minimum: 1, description: 'Number of records per page.' }
    },
    additionalProperties: false
  }
}

function buildQuery(args: Record<string, unknown>): URLSearchParams {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue
    if (key !== 'page' && key !== 'per_page') {
      throw new McpError(ErrorCode.InvalidParams, `Unknown parameter: ${key}`)
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
      throw new McpError(ErrorCode.InvalidParams, `Invalid ${key}: expected an integer from 1`)
    }
    query.set(key, String(value))
  }
  return query
}

class PointsTransactionsServer {
  public mcpServer: McpServer
  private get store() {
    return getVectcutStore()
  }

  constructor() {
    this.mcpServer = new McpServer({ name: 'points-transactions', version: '1.0.0' }, { capabilities: { tools: {} } })
    this.setupHandlers()
  }

  private setupHandlers() {
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [LIST_TRANSACTIONS_TOOL] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name
      try {
        if (toolName !== LIST_TRANSACTIONS_TOOL.name) {
          throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
        return await this.listTransactions(request.params.arguments ?? {})
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`Tool error: ${toolName}`, { error: message })
        return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true }
      }
    })
  }

  private async listTransactions(args: Record<string, unknown>) {
    const url = new URL(TRANSACTIONS_ENDPOINT, API_HOST)
    url.search = buildQuery(args).toString()
    const response = await requestWithVectcutAuth(
      this.store,
      (forceRefresh) => agentRuntimeAuthService.ensureValidAccessToken(forceRefresh),
      (token) =>
        mainHttpClient.fetch(url.toString(), {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` }
        })
    )
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Points transactions request failed (${response.status}): ${body || 'unknown error'}`)
    }
    const result = (await response.json()) as Record<string, unknown>
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ provider: 'vectcut', action: LIST_TRANSACTIONS_TOOL.name, ...result }, null, 2) }]
    }
  }
}

export default PointsTransactionsServer
