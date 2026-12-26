import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'
import fs from 'fs/promises'
import path from 'path'

import {
  getDeleteToolDefinition,
  getDownloadToolDefinition,
  getEditToolDefinition,
  getGlobToolDefinition,
  getGrepToolDefinition,
  getLsToolDefinition,
  getReadToolDefinition,
  getWriteToolDefinition,
  handleDeleteTool,
  handleDownloadTool,
  handleEditTool,
  handleGlobTool,
  handleGrepTool,
  handleLsTool,
  handleReadTool,
  handleWriteTool
} from './tools'
import { expandHome, logger, normalizePath, resolveFilesystemToolPath, validatePath } from './types'

export class FileSystemServer {
  public mcpServer: McpServer
  private baseDir: string

  public get server(): Server {
    return this.mcpServer.server
  }

  constructor(baseDir?: string, options: { allowOutsideWorkspace?: boolean } = {}) {
    const expandedBaseDir = baseDir ? expandHome(baseDir) : undefined

    if (expandedBaseDir && path.isAbsolute(expandedBaseDir)) {
      this.baseDir = normalizePath(path.resolve(expandedBaseDir))
    } else {
      const userData = app.getPath('userData')
      this.baseDir = path.join(userData, 'Data', 'Workspace')
    }

    this.mcpServer = new McpServer(
      {
        name: 'filesystem-server',
        version: '2.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )

    this.registerHandlers(options.allowOutsideWorkspace === true)
    void this.ensureBaseDir()
  }

  private async ensureBaseDir() {
    try {
      await fs.mkdir(this.baseDir, { recursive: true })
    } catch (error) {
      logger.error('Failed to create filesystem MCP baseDir', { error, baseDir: this.baseDir })
    }
  }

  private registerHandlers(allowOutsideWorkspace: boolean) {
    const resolvePath = allowOutsideWorkspace ? resolveFilesystemToolPath : validatePath
    const tools = [
      getGlobToolDefinition(allowOutsideWorkspace),
      getLsToolDefinition(allowOutsideWorkspace),
      getGrepToolDefinition(allowOutsideWorkspace),
      getReadToolDefinition(allowOutsideWorkspace),
      getDownloadToolDefinition(allowOutsideWorkspace),
      getEditToolDefinition(allowOutsideWorkspace),
      getWriteToolDefinition(allowOutsideWorkspace),
      getDeleteToolDefinition(allowOutsideWorkspace)
    ]
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))

    // Register tool call handler
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        const { name, arguments: args } = request.params

        switch (name) {
          case 'glob':
            return await handleGlobTool(args, this.baseDir, resolvePath)

          case 'ls':
            return await handleLsTool(args, this.baseDir, resolvePath)

          case 'grep':
            return await handleGrepTool(args, this.baseDir, resolvePath)

          case 'read':
            return await handleReadTool(args, this.baseDir, resolvePath)

          case 'download':
            return await handleDownloadTool(args, this.baseDir, resolvePath)

          case 'edit':
            return await handleEditTool(args, this.baseDir, resolvePath)

          case 'write':
            return await handleWriteTool(args, this.baseDir, resolvePath)

          case 'delete':
            return await handleDeleteTool(args, this.baseDir, resolvePath)

          default:
            throw new Error(`Unknown tool: ${name}`)
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error(`Tool execution error for ${request.params.name}:`, { error })
        return {
          content: [{ type: 'text', text: `Error: ${errorMessage}` }],
          isError: true
        }
      }
    })
  }
}

export default FileSystemServer
