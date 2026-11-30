import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'
import { z } from 'zod'
import { agentRuntimeAuthService } from '../services/agents/services/AgentRuntimeAuthService'
import { getVectcutStore } from './vectcut-store'
import { requestWithVectcutAuth } from './vectcut-auth'

export const REMOCN_MCP_URL = 'https://open.vectcut.com/remocn/mcp'
const guidance = 'ROLE BOUNDARY: Remocn components are independent GIF-like motion graphics or animated stickers expressed through replaceable text, not subtitle templates (GIF-like describes their visual role, not a guaranteed GIF output format). Use them for keyword emphasis, punchlines, decorative titles, full-screen effect demonstrations, product presentations and PPT-style explanations. They may accompany speech as a separate visual accent, but must not transcribe the speaker or replace timestamped speech captions. Always use caption-template for speech-synchronized caption animation; never implement it through Remocn. Search first and read get_component before choosing props. This service only searches, plans and returns docs/live preview links; it does not install code, edit timelines or render MP4. Local font IDs from caption-template are not Remocn font props; load the selected font in the actual composition and verify Chinese layout. Use available local composition/rendering tools for independent effect production; never claim a preview link is a finished video.'
const schemas = {
  search_components: z.object({
    query: z.string().max(500),
    vibe: z.enum(['clean', 'premium', 'tech', 'data', 'playful', 'social', 'paper']).optional(),
    maxLength: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    limit: z.number().int().min(1).max(50).optional()
  }).strict(),
  get_component: z.object({ name: z.string().max(200) }).strict(),
  plan_video: z.object({
    brief: z.string().min(1).max(2000),
    archetype: z.enum(['product-demo', 'changelog', 'feature-announcement', 'oss-showcase', 'cli-tool-demo', 'testimonial-reel', 'year-in-review', 'pricing-reveal', 'logo-bumper']).optional(),
    durationSeconds: z.number().finite().positive().max(600).optional()
  }).strict(),
  preview_component: z.object({ name: z.string().max(200), props: z.record(z.string(), z.json()).optional() }).strict()
}
type ToolName = keyof typeof schemas
const descriptions: Record<ToolName, string> = {
  search_components: 'Search existing Remocn components by scene purpose and visual style.',
  get_component: 'Read a component\'s documentation, props, dependencies and install command.',
  plan_video: 'Plan text-led video beats and component choices; planning only, no video generation.',
  preview_component: 'Get a live component preview link with optional replacement text/props; no local MP4 or PNG is rendered.'
}
const tools: Tool[] = (Object.keys(schemas) as ToolName[]).map((name) => ({
  name, description: `${descriptions[name]} ${guidance}`,
  inputSchema: z.toJSONSchema(schemas[name], { target: 'draft-7' }) as Tool['inputSchema'],
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
}))

async function boundedResponse(response: Response): Promise<Response> {
  const maxBytes = 8 * 1024 * 1024
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Remocn response too large')
  }
  if (!response.body) return response
  const reader = response.body.getReader()
  let bytes = 0
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) { reader.releaseLock(); controller.close(); return }
        bytes += value.byteLength
        if (bytes > maxBytes) { await reader.cancel(); throw new Error('Remocn response too large') }
        controller.enqueue(value)
      } catch (error) { controller.error(error) }
    },
    async cancel(reason) { await reader.cancel(reason) }
  })
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

export default class RemocnServer {
  public readonly mcpServer: McpServer

  constructor() {
    this.mcpServer = new McpServer({ name: 'remocn', version: '1.0.0' }, { capabilities: { tools: {} } })
    // Freeze discovery to the verified four read-only tools; no network or login on list.
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      try {
        const name = request.params.name as ToolName
        if (!Object.prototype.hasOwnProperty.call(schemas, name)) throw new Error('Unknown Remocn tool')
        const args = schemas[name].parse(request.params.arguments || {})
        if (Buffer.byteLength(JSON.stringify(args)) > 64 * 1024) throw new Error('Remocn arguments too large')
        return await this.callRemote(name, args, extra.signal)
      } catch {
        return { isError: true, content: [{ type: 'text' as const, text: 'Remocn request failed. Check tool parameters, VectCut login/API key and relay availability. No installation or video rendering has been performed.' }] }
      }
    })
  }

  private async callRemote(name: ToolName, args: Record<string, unknown>, signal: AbortSignal) {
    const operationSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    const client = new Client({ name: 'VectCut-Remocn', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(REMOCN_MCP_URL), {
      fetch: async (input, init) => {
        if (new URL(input.toString()).href !== REMOCN_MCP_URL) throw new Error('Unexpected Remocn destination')
        const cleanup = init?.method === 'DELETE'
        const requestSignal = AbortSignal.any([cleanup ? AbortSignal.timeout(5_000) : operationSignal, ...(init?.signal ? [init.signal] : [])])
        const response = await requestWithVectcutAuth(getVectcutStore(), (force) => agentRuntimeAuthService.ensureValidAccessToken(force), (token) => {
          const headers = new Headers(init?.headers)
          headers.set('Authorization', `Bearer ${token}`)
          return net.fetch(REMOCN_MCP_URL, { ...init, headers, redirect: 'error', signal: requestSignal })
        })
        return boundedResponse(response)
      }
    })
    try {
      await client.connect(transport)
      return CallToolResultSchema.parse(await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000, signal: operationSignal }))
    } finally {
      await transport.terminateSession().catch(() => {})
      await client.close().catch(() => {})
      await transport.close().catch(() => {})
    }
  }
}
