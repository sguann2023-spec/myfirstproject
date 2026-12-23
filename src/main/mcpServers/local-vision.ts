import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { getResourcePath } from '@main/utils'
import { findBundledPython } from '@main/utils/process'
import sharp from 'sharp'
import { z } from 'zod'

import { expandHome, validatePath } from './filesystem/types'
import { retouchVideoLocal } from './video-beauty-local'

const MAX_PIXELS = 25_000_000
const MAX_BYTES = 50 * 1024 * 1024
const localPath = z.string().min(1).max(4096)
const uint = (max: number) => z.number().int().min(0).max(max)
const dimension = z.number().int().min(1).max(16_384)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const timeout = z.number().int().min(1).max(300).default(180)
const point = z.tuple([z.number().nonnegative(), z.number().nonnegative(), z.union([z.literal(0), z.literal(1)])])
const box = z.tuple([z.number().nonnegative(), z.number().nonnegative(), z.number().positive(), z.number().positive()])

const schemas = {
  segment_image_local: z.object({ image_path: localPath, mask_path: localPath, cutout_path: localPath.optional(),
    points: z.array(point).max(64).default([]), box: box.optional(), timeout_seconds: timeout }).strict()
    .refine(args => args.points.length > 0 || args.box !== undefined, 'Provide foreground/background points or a box'),
  refine_image_mask: z.object({ mask_path: localPath, output_path: localPath,
    threshold: uint(255).default(127), grow_pixels: z.number().int().min(-64).max(64).default(0),
    close_pixels: uint(64).default(0), feather_pixels: uint(64).default(0),
    keep_largest: z.boolean().default(false), invert: z.boolean().default(false), timeout_seconds: timeout }).strict(),
  apply_image_mask: z.object({ image_path: localPath, mask_path: localPath, output_path: localPath,
    background_path: localPath.optional(), background_color: color.optional(), timeout_seconds: timeout }).strict()
    .refine(args => !(args.background_path && args.background_color), 'Choose a background image or color, not both'),
  transform_image_local: z.object({ image_path: localPath, output_path: localPath,
    crop: z.tuple([uint(16_384), uint(16_384), dimension, dimension]).optional(),
    width: dimension.optional(), height: dimension.optional(),
    fit: z.enum(['contain', 'cover', 'stretch']).default('contain'), background_color: color.default('#000000'),
    rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
    flip: z.enum(['none', 'horizontal', 'vertical', 'both']).default('none'),
    blur_pixels: uint(64).default(0), timeout_seconds: timeout }).strict(),
  match_image_template: z.object({ image_path: localPath, template_path: localPath,
    threshold: z.number().min(0).max(1).default(0.8), max_matches: z.number().int().min(1).max(50).default(10),
    timeout_seconds: timeout }).strict(),
  retouch_video_local: z.object({ video_path: localPath, output_path: localPath,
    smooth: z.number().min(0).max(1).default(0.32), brighten: z.number().min(0).max(1).default(0.18),
    timeout_seconds: z.number().int().min(1).max(330).default(300) }).strict()
}

const outputSchema = z.object({
  ok: z.boolean(), tool: z.string(), error: z.string().optional(),
  output_path: z.string().optional(), mask_path: z.string().optional(), cutout_path: z.string().optional(),
  width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), score: z.number().optional(),
  applied: z.boolean().optional(), reason: z.enum(['disabled', 'no_visible_change']).optional(),
  frames: z.number().int().positive().optional(), retouched_frames: z.number().int().nonnegative().optional(),
  matches: z.array(z.object({ x: uint(16_384), y: uint(16_384), width: dimension, height: dimension,
    score: z.number().min(-1).max(1) })).optional()
}).strict()

const descriptions: Record<keyof typeof schemas, string> = {
  segment_image_local: 'Offline CPU SlimSAM object segmentation using foreground/background [x,y,0/1] points or [x0,y0,x1,y1] box. Coordinates refer to the EXIF-oriented image. Produces binary mask PNG and optional transparent cutout PNG. Not text prompts, all-object detection, video tracking or hair matting.',
  refine_image_mask: 'Refine a grayscale mask: threshold, keep largest connected region, close holes, grow (positive) or shrink (negative), feather edges and invert. Returns a grayscale PNG; feathering produces soft alpha.',
  apply_image_mask: 'Apply an equal-sized grayscale mask to an image, preserving existing alpha. Output transparent PNG, or composite on an image (aspect-preserving cover) or RGB hex color. Useful for cutouts and background replacement.',
  transform_image_local: 'Crop [x,y,width,height], rotate clockwise 0/90/180/270, flip, resize (contain/cover/stretch) and blur a local image, in that order. One dimension preserves aspect; two dimensions define the canvas. Output PNG preserves alpha.',
  match_image_template: 'Locate same-scale image patches such as a logo or watermark with OpenCV normalized correlation and overlap suppression. Not semantic detection or video tracking. Returns pixel rectangles and scores without writing files.',
  retouch_video_local: 'Retouch detected faces in a local video using GPUPixel-derived smoothing and gentle brightening. Defaults to a natural strength; 0 disables an effect. No face or no visible change returns the original path without writing an output. Outputs H.264/AAC MP4, preserving audio and applying rotation; variable-rate input is normalized to constant FPS. Input: 8-bit SDR MP4/MOV, up to 10 minutes and 4 GiB. No body shaping.'
}

const TOOLS: Tool[] = Object.entries(schemas).map(([name, schema]) => ({
  name, description: `${descriptions[name as keyof typeof schemas]} Local only; no upload/download, shell or arbitrary code. Authorized workspace paths only. ${name === 'retouch_video_local'
    ? 'Output must be a new .mp4 path in an existing directory.'
    : 'Single-page raster images up to 50 MB/25 million pixels. Outputs must be new PNG files in an existing directory.'}`,
  inputSchema: z.toJSONSchema(schema, { io: 'input' }) as Tool['inputSchema'],
  outputSchema: z.toJSONSchema(outputSchema) as NonNullable<Tool['outputSchema']>,
  annotations: { readOnlyHint: name === 'match_image_template', destructiveHint: false, openWorldHint: false }
}))

let queue: Promise<void> = Promise.resolve()
let pending = 0

export default class LocalVisionServer {
  public readonly mcpServer: McpServer
  private readonly children = new Set<ChildProcess>()
  private readonly videoJobs = new Set<AbortController>()
  private closed = false

  constructor(private readonly workspacePath: string, private readonly accessiblePaths: string[] = []) {
    const mcp = this.mcpServer = new McpServer({ name: 'local-vision', version: '1.0.0' }, { capabilities: { tools: {} } })
    mcp.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
    mcp.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const name = request.params.name
      try {
        extra.signal?.throwIfAborted()
        if (!Object.prototype.hasOwnProperty.call(schemas, name)) throw new Error(`Unknown local vision tool: ${name}`)
        const args = schemas[name as keyof typeof schemas].parse(request.params.arguments ?? {})
        if (pending >= 8) throw new Error('Local vision queue is full; wait for current calls')
        pending += 1
        const work = queue.then(() => this.execute(name, args, extra.signal))
        queue = work.then(() => undefined, () => undefined)
        try { return this.result(await work) } finally { pending -= 1 }
      } catch (error) {
        return this.result({ ok: false, tool: name, error: (error instanceof Error ? error.message : String(error)).slice(0, 2048) })
      }
    })
    const originalClose = mcp.close.bind(mcp)
    mcp.close = async () => { this.stop(); await originalClose() }
    const originalOnClose = mcp.server.onclose
    mcp.server.onclose = () => { this.stop(); originalOnClose?.() }
  }

  private stop() {
    this.closed = true
    for (const child of this.children) child.kill('SIGKILL')
    for (const job of this.videoJobs) job.abort(new Error('Local vision server closed'))
  }

  private result(value: z.infer<typeof outputSchema>) {
    const payload = outputSchema.parse(value)
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], structuredContent: payload,
      ...(!payload.ok ? { isError: true } : {}) }
  }

  private async resolveLocal(value: string) {
    if (!value.trim() || value.includes('\0')) throw new Error('Expected a non-empty local path without NUL')
    const local = value.startsWith('file://') ? fileURLToPath(value) : value
    if (/^[a-z][a-z\d+.-]*:/i.test(local) && !/^[a-z]:[\\/]/i.test(local)) throw new Error('Only local paths are supported')
    const absolute = path.resolve(expandHome(this.workspacePath), expandHome(local))
    for (const root of [this.workspacePath, ...this.accessiblePaths]) {
      try { return { absolute, resolved: await validatePath(absolute, root) } } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('Access denied:')) throw error
      }
    }
    throw new Error('Path is outside workspace and explicitly accessible paths')
  }

  private async snapshot(source: string, destination: string) {
    const stat = await fs.stat(source)
    if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) throw new Error('Input must be a nonempty regular image file up to 50 MB')
    const buffer = await fs.readFile(source)
    if (buffer.length > MAX_BYTES) throw new Error('Input exceeds 50 MB')
    const metadata = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata()
    if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_PIXELS ||
      Math.max(metadata.width, metadata.height) > 16_384 || (metadata.pages ?? 1) > 1 ||
      !['png', 'jpeg', 'webp', 'tiff', 'gif', 'avif', 'heif'].includes(metadata.format ?? '')) {
      throw new Error('Only single-page raster images up to 25 million pixels are supported')
    }
    // Decode once into a trusted snapshot; Python never follows the original input path.
    await sharp(buffer, { limitInputPixels: MAX_PIXELS }).rotate().png().toFile(destination)
  }

  private run(python: string, worker: string, config: Record<string, unknown>, signal: AbortSignal | undefined, deadline: number) {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const child = spawn(python, ['-I', worker], { shell: false, windowsHide: true,
        env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', OMP_NUM_THREADS: '2' },
        stdio: ['pipe', 'pipe', 'pipe'] })
      this.children.add(child)
      let stdout = '', stderr = '', failure: Error | undefined
      let finished = false
      const abort = () => { failure = new Error('Local vision call cancelled'); child.kill('SIGKILL') }
      const timer = setTimeout(() => { failure = new Error('Local vision deadline exceeded'); child.kill('SIGKILL') }, Math.max(1, deadline - Date.now()))
      const finish = (error?: Error, value?: Record<string, unknown>) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.children.delete(child)
        if (error) reject(error)
        else resolve(value!)
      }
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      child.stdout!.on('data', data => {
        stdout += data.toString('utf8')
        if (Buffer.byteLength(stdout) > 128 * 1024) { failure = new Error('Worker output limit exceeded'); child.kill('SIGKILL') }
      })
      child.stderr!.on('data', data => { stderr = (stderr + data.toString('utf8')).slice(-8192) })
      child.on('error', error => finish(error))
      child.on('close', code => {
        if (failure) return finish(failure)
        if (this.closed) return finish(new Error('Local vision server closed'))
        if (code !== 0) return finish(new Error(`Local vision worker failed: ${stderr || code}`))
        try {
          const value: unknown = JSON.parse(stdout)
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid worker result')
          finish(undefined, value as Record<string, unknown>)
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
      })
      child.stdin!.on('error', () => {})
      child.stdin!.end(JSON.stringify(config))
    })
  }

  private async execute(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const deadline = Date.now() + Number(args.timeout_seconds) * 1000
    const check = () => {
      signal?.throwIfAborted()
      if (this.closed) throw new Error('Local vision server closed')
      if (Date.now() >= deadline) throw new Error('Local vision deadline exceeded')
    }
    check()
    const python = findBundledPython()
    if (!python) throw new Error('Bundled Python unavailable; prepare portable Python/OpenCV/ONNX for this platform')
    if (name === 'retouch_video_local') {
      const input = await this.resolveLocal(String(args.video_path))
      const output = await this.resolveLocal(String(args.output_path))
      if (process.platform === 'win32' && [input.resolved, output.resolved].some(file => file.startsWith('\\\\'))) {
        throw new Error('Local beauty requires local drive paths, not UNC shares')
      }
      if (path.extname(output.resolved).toLowerCase() !== '.mp4') throw new Error('Output must end in .mp4')
      if (input.resolved === output.resolved) throw new Error('Refusing to overwrite the source video')
      // Reject an existing link even if it resolves to another in-workspace path.
      try { await fs.lstat(output.absolute); throw new Error('Refusing to overwrite an existing output') }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      check()
      const controller = new AbortController()
      this.videoJobs.add(controller)
      const timer = setTimeout(() => controller.abort(new Error('Local vision deadline exceeded')), Math.max(1, deadline - Date.now()))
      const jobSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
      try {
        const result = await retouchVideoLocal(input.resolved, output.resolved, python,
          path.join(getResourcePath(), 'opencv', 'beauty', 'retouch.py'), {
            smooth: Number(args.smooth), brighten: Number(args.brighten)
          }, jobSignal)
        return { ok: true, tool: name, ...result }
      } finally {
        clearTimeout(timer)
        this.videoJobs.delete(controller)
      }
    }
    const worker = path.join(getResourcePath(), 'opencv', 'worker.py')
    await fs.access(worker)
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-vision-'))
    const outputs: { key: string; file: string; temporary: string; handle?: fs.FileHandle }[] = []
    let success = false
    try {
      const config: Record<string, unknown> = { ...args, tool: name, model_dir: path.join(getResourcePath(), 'slimsam', 'models') }
      const inputKeys = name === 'segment_image_local' || name === 'transform_image_local' ? ['image_path']
        : name === 'refine_image_mask' ? ['mask_path'] : name === 'apply_image_mask' ? ['image_path', 'mask_path', 'background_path']
          : ['image_path', 'template_path']
      const sources = new Set<string>()
      for (const key of inputKeys) {
        if (args[key] === undefined) continue
        check()
        const source = (await this.resolveLocal(args[key] as string)).resolved
        sources.add(source)
        const snapshot = path.join(directory, `${key}.png`)
        await this.snapshot(source, snapshot)
        config[key] = snapshot
      }
      const outputKeys = name === 'segment_image_local' ? ['mask_path', 'cutout_path']
        : name === 'match_image_template' ? [] : ['output_path']
      for (const key of outputKeys) {
        if (args[key] === undefined) continue
        check()
        const output = await this.resolveLocal(args[key] as string)
        if (path.extname(output.resolved).toLowerCase() !== '.png') throw new Error('Outputs must end in .png')
        if (sources.has(output.resolved)) throw new Error('Refusing to overwrite a source image')
        if (outputs.some(entry => entry.file === output.resolved)) throw new Error('Outputs must use different paths')
        if (!(await fs.stat(path.dirname(output.resolved))).isDirectory()) throw new Error('Output parent directory must exist')
        // Reject symlinks and reserve outputs exclusively before starting inference.
        try { await fs.lstat(output.absolute); throw new Error('Refusing to overwrite an existing output') }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
        const handle = await fs.open(output.resolved, 'wx')
        const temporary = path.join(directory, `${key}.png`)
        outputs.push({ key, file: output.resolved, temporary, handle })
        config[key] = temporary
      }
      check()
      const value = await this.run(python, worker, config, signal, deadline)
      check()
      const result = outputSchema.parse({ ...value, ok: true, tool: name,
        ...Object.fromEntries(outputs.map(entry => [entry.key, entry.file])) })
      for (const output of outputs) {
        const stat = await fs.stat(output.temporary)
        if (!stat.isFile() || !stat.size || stat.size > 200 * 1024 * 1024) throw new Error('Invalid or oversized worker image')
        await output.handle!.writeFile(await fs.readFile(output.temporary))
        check()
      }
      success = true
      return result
    } finally {
      for (const output of outputs) {
        await output.handle?.close()
        if (!success) await fs.unlink(output.file).catch(() => {})
      }
      await fs.rm(directory, { recursive: true, force: true })
    }
  }
}
