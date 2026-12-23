import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

import { validatePath } from '../filesystem/types'
import { emptyProject } from '../vectcut-project/model'
import { insertFlowerTextPreset } from '../vectcut-project/mutations'
import { captureProjectFrames } from '../vectcut-project/render'
import { FLOWER_TEXT_SAMPLE } from './model'

type PreviewInput = { preset_id: string; text?: string; x?: number; y?: number; size?: number; width?: number; height?: number; fps?: number; duration?: number }

export async function renderFlowerTextPreview(input: PreviewInput, { workspaceRoot, signal }: { workspaceRoot: string; signal: AbortSignal }) {
  const { width = 960, height = 540, fps = 30, duration = 3 } = input
  if (![width, height].every(value => Number.isInteger(value) && value >= 128 && value <= 1920 && value % 2 === 0)) {
    throw new Error('Preview width and height must be even integers from 128 to 1920')
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 60 || !Number.isFinite(duration) || duration <= 0 || duration > 15) {
    throw new Error('Preview requires fps 1–60 and duration up to 15 seconds')
  }
  signal.throwIfAborted()
  const root = await fs.realpath(workspaceRoot)
  const project = emptyProject('flower-preview', width, height, fps, 'Flower text preview')
  const frameCount = Math.max(1, Math.round(duration * fps))
  insertFlowerTextPreset(project, { preset_id: input.preset_id, text: input.text ?? FLOWER_TEXT_SAMPLE, start: 0, duration: frameCount / fps, x: input.x, y: input.y, size: input.size })
  // A tiny forward epsilon avoids the floating-point floor landing on the preceding frame.
  const times = Array.from({ length: 9 }, (_, index) => (Math.round((frameCount - 1) * index / 8) + 1e-6) / fps)
  const frames = await captureProjectFrames(project, times, root, signal)
  const times_ms = frames.map(item => Math.round(item.frame * 1000 / fps))
  const overlays = await Promise.all(frames.map(async ({ png }, index) => {
    const tileWidth = 288
    const tileHeight = 176
    const left = index % 3 * tileWidth
    const top = Math.floor(index / 3) * (tileHeight + 20)
    const tile = await sharp(png).resize(tileWidth, tileHeight, { fit: 'contain', background: '#000000' }).png().toBuffer()
    const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${(times_ms[index] / 1000).toFixed(2)} s</text></svg>`)
    return [{ input: tile, top, left }, { input: stamp, top: top + tileHeight, left }]
  }))
  const jpeg = await sharp({ create: { width: 864, height: 588, channels: 3, background: '#151821' } }).composite(overlays.flat()).jpeg({ quality: 87 }).toBuffer()
  signal.throwIfAborted()
  const stem = path.join('previews', 'flower-text')
  const directory = await validatePath(stem, root)
  await fs.mkdir(directory, { recursive: true })
  const file = await validatePath(path.join(stem, `${randomUUID()}.jpg`), root)
  signal.throwIfAborted()
  await fs.writeFile(file, jpeg, { flag: 'wx', signal })
  return { jpeg, file, times_ms }
}
