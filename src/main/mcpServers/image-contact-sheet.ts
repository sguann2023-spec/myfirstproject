import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import sharp from 'sharp'

import { expandHome, validatePath } from './filesystem/types'

const logger = loggerService.withContext('MCPServer:ImageContactSheet')
const MAX_IMAGES = 64
const MAX_IMAGE_BYTES = 50 * 1024 * 1024
const MAX_TOTAL_BYTES = 200 * 1024 * 1024
const MAX_PIXELS = 25_000_000
let queue: Promise<void> = Promise.resolve()
let pending = 0

const TOOL: Tool = {
  name: 'create_image_contact_sheet',
  description: 'Create a local image contact sheet with Sharp, preserving input order and aspect ratios. No shell, network or upload. Only workspace and explicitly accessible paths are allowed. Refuses existing outputs and source overwrite. Supports 1-64 single-page images, each up to 50 MB and 25 million pixels, 200 MB total; output is limited to 25 million pixels. Cancellation is checked between library operations, not inside an active Sharp operation.',
  inputSchema: {
    type: 'object',
    properties: {
      file_paths: { type: 'array', minItems: 1, maxItems: MAX_IMAGES, items: { type: 'string', minLength: 1 }, description: 'Local image paths or file URLs. Relative paths always use the workspace.' },
      output_path: { type: 'string', minLength: 1, description: 'New PNG, JPEG or WebP file. Parent directory must already exist.' },
      columns: { type: 'integer', minimum: 1, maximum: 16, description: 'Defaults to 4; unused columns are omitted for smaller input lists.' },
      thumbnail_width: { type: 'integer', minimum: 1, maximum: 1024, description: 'Cell width, default 320.' },
      thumbnail_height: { type: 'integer', minimum: 1, maximum: 1024, description: 'Cell height, default 180.' },
      gap: { type: 'integer', minimum: 0, maximum: 64, description: 'Spacing and outer padding, default 8.' },
      background: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Opaque RGB hex color, default #ffffff.' }
    },
    required: ['file_paths', 'output_path'],
    additionalProperties: false
  }
}

function integer(value: unknown, fallback: number, min: number, max: number, name: string): number {
  const actual = value === undefined ? fallback : value
  if (typeof actual !== 'number' || !Number.isInteger(actual) || actual < min || actual > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`)
  }
  return actual
}

class ImageContactSheetServer {
  public mcpServer: McpServer

  constructor(private workspacePath: string, private accessiblePaths: string[] = []) {
    this.mcpServer = new McpServer({ name: 'image-contact-sheet', version: '1.0.0' }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [TOOL] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      try {
        extra.signal?.throwIfAborted()
        if (request.params.name !== TOOL.name) throw new Error(`Unknown tool: ${request.params.name}`)
        const args = request.params.arguments ?? {}
        for (const key of Object.keys(args)) {
          if (!Object.prototype.hasOwnProperty.call(TOOL.inputSchema.properties!, key)) throw new Error(`Unknown argument: ${key}`)
        }
        if (pending >= 8) throw new Error('Local contact sheet queue is full; wait for current calls to finish')
        pending += 1
        const work = queue.then(() => this.create(args, extra.signal))
        queue = work.then(() => undefined, () => undefined)
        try { return await work } finally { pending -= 1 }
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 2048)
        logger.warn('[ImageContactSheet] failed', { message })
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: message }) }] }
      }
    })
  }

  private async resolveLocal(value: unknown, name: string) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error(`${name} must be a non-empty local path without NUL characters`)
    const raw = value.trim()
    const local = raw.startsWith('file://') ? fileURLToPath(raw) : raw
    if (/^[a-z][a-z\d+.-]*:/i.test(local) && !/^[a-z]:[\\/]/i.test(local)) throw new Error('Only local paths are supported')
    const absolute = path.resolve(expandHome(this.workspacePath), expandHome(local))
    for (const root of [this.workspacePath, ...this.accessiblePaths]) {
      try { return { absolute, resolved: await validatePath(absolute, root) } } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('Access denied:')) throw error
      }
    }
    throw new Error(`${name} is outside the workspace and explicitly accessible paths`)
  }

  private async ensureNewOutput(output: string) {
    try {
      await fs.lstat(output)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    throw new Error('Refusing to overwrite an existing output')
  }

  private async create(args: Record<string, unknown>, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!Array.isArray(args.file_paths) || args.file_paths.length < 1 || args.file_paths.length > MAX_IMAGES) throw new Error('file_paths must contain 1-64 local image paths')
    const columns = Math.min(integer(args.columns, 4, 1, 16, 'columns'), args.file_paths.length)
    const thumbnailWidth = integer(args.thumbnail_width, 320, 1, 1024, 'thumbnail_width')
    const thumbnailHeight = integer(args.thumbnail_height, 180, 1, 1024, 'thumbnail_height')
    const gap = integer(args.gap, 8, 0, 64, 'gap')
    const background = args.background === undefined ? '#ffffff' : args.background
    if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) throw new Error('background must be an RGB hex color such as #ffffff')
    const rows = Math.ceil(args.file_paths.length / columns)
    const width = columns * thumbnailWidth + (columns + 1) * gap
    const height = rows * thumbnailHeight + (rows + 1) * gap
    if (width * height > MAX_PIXELS) throw new Error('Contact sheet exceeds 25 million output pixels')
    const output = await this.resolveLocal(args.output_path, 'output_path')
    const extension = path.extname(output.resolved).toLowerCase()
    const format = extension === '.jpg' || extension === '.jpeg' ? 'jpeg' : extension.slice(1)
    if (format !== 'png' && format !== 'jpeg' && format !== 'webp') throw new Error('output_path must end in .png, .jpg, .jpeg or .webp')
    await this.ensureNewOutput(output.absolute)
    await this.ensureNewOutput(output.resolved)
    if (!(await fs.stat(path.dirname(output.resolved))).isDirectory()) throw new Error('Output parent must be an existing directory')

    const sources: string[] = []
    let totalBytes = 0
    for (const input of args.file_paths) {
      signal?.throwIfAborted()
      const source = (await this.resolveLocal(input, 'file_paths')).resolved
      if (source === output.resolved) throw new Error('Refusing to overwrite a source image')
      const stat = await fs.stat(source)
      if (!stat.isFile() || !stat.size || stat.size > MAX_IMAGE_BYTES) throw new Error('Each image must be a non-empty regular file of at most 50 MB')
      totalBytes += stat.size
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Input images exceed 200 MB total')
      const metadata = await sharp(source, { limitInputPixels: MAX_PIXELS }).metadata()
      signal?.throwIfAborted()
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_PIXELS || (metadata.pages ?? 1) > 1) throw new Error('Only single-page images up to 25 million pixels are supported')
      sources.push(source)
    }

    const tiles: { file_path: string; left: number; top: number; width: number; height: number }[] = []
    const overlays: sharp.OverlayOptions[] = []
    for (const [index, source] of sources.entries()) {
      signal?.throwIfAborted()
      const input = await sharp(source, { limitInputPixels: MAX_PIXELS }).rotate()
        .resize(thumbnailWidth, thumbnailHeight, { fit: 'contain', background }).png().toBuffer()
      signal?.throwIfAborted()
      const left = gap + (index % columns) * (thumbnailWidth + gap)
      const top = gap + Math.floor(index / columns) * (thumbnailHeight + gap)
      overlays.push({ input, left, top })
      tiles.push({ file_path: source, left, top, width: thumbnailWidth, height: thumbnailHeight })
    }
    const buffer = await sharp({ create: { width, height, channels: 3, background } })
      .composite(overlays).toFormat(format).toBuffer()
    signal?.throwIfAborted()
    // Exclusive creation also protects against another call creating the output after validation.
    const handle = await fs.open(output.resolved, 'wx')
    try {
      signal?.throwIfAborted()
      await handle.writeFile(buffer)
      signal?.throwIfAborted()
    } catch (error) {
      await handle.close()
      await fs.unlink(output.resolved)
      throw error
    }
    await handle.close()
    return { content: [{ type: 'text' as const, text: JSON.stringify({
      ok: true, output_path: output.resolved, format, width, height, columns, rows,
      image_count: sources.length, size_bytes: buffer.length, tiles
    }) }] }
  }
}

export default ImageContactSheetServer
