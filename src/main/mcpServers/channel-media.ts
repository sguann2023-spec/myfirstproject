import { stat } from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { channelManager } from '@main/services/agents/services/channels/ChannelManager'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const logger = loggerService.withContext('MCPServer:ChannelMedia')

export const CHANNEL_MEDIA_SERVER = 'channel-media'
export const CHANNEL_MEDIA_TOOL = 'send_media'

const SEND_MEDIA_TOOL: Tool = {
  name: CHANNEL_MEDIA_TOOL,
  description:
    'Deliver local files to the user in the current IM conversation as real attachments: images (png/jpg/gif/webp), videos (mp4/mov) and documents (pdf/docx/zip/...). The user only sees plain text in their chat app, so a generated or edited file is NOT delivered until you call this tool with its path. Use it whenever the user asks for an image, a video or any file, or when a produced artifact is the answer.',
  inputSchema: {
    type: 'object',
    properties: {
      files: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        description: 'Paths of the files to send, absolute or relative to the session workspace. Sent in order.'
      },
      message: {
        type: 'string',
        description: 'Optional text sent to the user before the attachments.'
      }
    },
    required: ['files']
  }
}

/** Session-scoped: always targets the chat this conversation is bound to. */
export default class ChannelMediaServer {
  public mcpServer: McpServer

  constructor(
    private channelId: string,
    private chatId: string,
    private cwd: string,
    private accessiblePaths: string[] = []
  ) {
    this.mcpServer = new McpServer(
      { name: CHANNEL_MEDIA_SERVER, version: '1.0.0' },
      { capabilities: { tools: {} } }
    )
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [SEND_MEDIA_TOOL] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (request.params.name !== CHANNEL_MEDIA_TOOL) {
        return { isError: true, content: [{ type: 'text' as const, text: `Unknown tool: ${request.params.name}` }] }
      }
      try {
        return await this.sendMedia((request.params.arguments ?? {}) as Record<string, unknown>)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('send_media failed', { channelId: this.channelId, chatId: this.chatId, error: message })
        return { isError: true, content: [{ type: 'text' as const, text: `Error: ${message}` }] }
      }
    })
  }

  private async sendMedia(args: Record<string, unknown>) {
    const rawFiles = args.files
    if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.some((file) => typeof file !== 'string')) {
      throw new Error("'files' must be a non-empty array of file paths")
    }
    const files = (rawFiles as string[]).map((file) => this.resolveWorkspacePath(file))

    const adapter = channelManager.getAdapter(this.channelId)
    if (!adapter) throw new Error(`Channel "${this.channelId}" is not connected`)

    const message = typeof args.message === 'string' ? args.message.trim() : ''
    if (message) await adapter.sendMessage(this.chatId, message)

    const sent: string[] = []
    for (const file of files) {
      const info = await stat(file)
      if (!info.isFile()) throw new Error(`Not a file: ${file}`)
      await adapter.sendMedia(this.chatId, file)
      sent.push(path.basename(file))
    }

    logger.info('Media delivered to channel', {
      channelId: this.channelId,
      chatId: this.chatId,
      count: sent.length
    })
    return {
      content: [{ type: 'text' as const, text: `Sent ${sent.length} attachment(s): ${sent.join(', ')}` }]
    }
  }

  private resolveWorkspacePath(filePath: string): string {
    const resolved = path.resolve(this.cwd, filePath)
    const roots = [this.cwd, ...this.accessiblePaths].map((root) => path.resolve(root))
    const inside = roots.some((root) => {
      const relative = path.relative(root, resolved)
      return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
    })
    if (!inside) throw new Error(`File is outside the session workspace: ${filePath}`)
    return resolved
  }
}