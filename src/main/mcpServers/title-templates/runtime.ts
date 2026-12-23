import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

import { validatePath } from '../filesystem/types'
import { emptyProject } from '../vectcut-project/model'
import { insertTitleTemplatePreset } from '../vectcut-project/mutations'
import { captureProjectFrames } from '../vectcut-project/render'
import { getTitleTemplatePreset, titlePreviewFrames } from './model'

type PreviewInput = { preset_id: string; texts?: string[]; x?: number; y?: number; size?: number; width?: number; height?: number; fps?: number; duration?: number }

export async function renderTitleTemplatePreview(input: PreviewInput, { workspaceRoot, signal }: { workspaceRoot: string; signal: AbortSignal }) {
  const preset = getTitleTemplatePreset(input.preset_id)
  if (!preset) throw new Error('Unknown text template preset')
  const portrait = preset.orientation === 'portrait'
  const { width = portrait ? 540 : 960, height = portrait ? 960 : 540, fps = 30, duration = 3 } = input
  if (![width, height].every(value => Number.isInteger(value) && value >= 128 && value <= 1920 && value % 2 === 0)) throw new Error('Preview dimensions must be even integers between 128 and 1920')
  if (!Number.isInteger(fps) || fps < 1 || fps > 60 || !Number.isFinite(duration) || duration <= 0 || duration > 15) throw new Error('Invalid preview timing')
  signal.throwIfAborted()
  const root = await fs.realpath(workspaceRoot)
  const project = emptyProject('title-preview', width, height, fps, 'Text template preview')
  const frameCount = Math.max(1, Math.round(duration * fps))
  insertTitleTemplatePreset(project, { preset_id: preset.id, texts: input.texts ?? preset.slots, start: 0, duration: frameCount / fps, x: input.x, y: input.y, size: input.size })
  const frames = await captureProjectFrames(project, titlePreviewFrames(frameCount, fps).map(frame => (frame + 1e-6) / fps), root, signal)
  const times_ms = frames.map(item => Math.round(item.frame * 1000 / fps))
  const overlays = await Promise.all(frames.map(async ({ png }, index) => {
    const left = index % 3 * 288
    const top = Math.floor(index / 3) * 196
    const tile = await sharp(png).resize(288, 176, { fit: 'contain', background: '#000000' }).png().toBuffer()
    const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${(times_ms[index] / 1000).toFixed(2)} s</text></svg>`)
    return [{ input: tile, top, left }, { input: stamp, top: top + 176, left }]
  }))
  const jpeg = await sharp({ create: { width: 864, height: 588, channels: 3, background: '#151821' } }).composite(overlays.flat()).jpeg({ quality: 87 }).toBuffer()
  signal.throwIfAborted()
  const stem = path.join('previews', 'text-template')
  await fs.mkdir(await validatePath(stem, root), { recursive: true })
  const file = await validatePath(path.join(stem, `${randomUUID()}.jpg`), root)
  await fs.writeFile(file, jpeg, { flag: 'wx', signal })
  return { jpeg, file, times_ms }
}
