import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'
import sharp from 'sharp'

import { MEDIA_CATEGORIES, type MediaAnimations } from './model'
import { animationPreviewWindow } from './timing'

const execFileAsync = promisify(execFile)
const SAMPLE_COUNT = 9
const TILE_WIDTH = 288
const TILE_HEIGHT = 162
const LABEL_HEIGHT = 24
const GAP = 6
const BACKGROUND = '#151821'

export function mediaAnimationPreviewFrames(animations: MediaAnimations, frames: number, fps: number): number[] {
  const windows = MEDIA_CATEGORIES.flatMap(category => {
    const window = animationPreviewWindow(animations, frames, fps, category)
    return window ? [window] : []
  })
  if (!windows.length) throw new Error('No active animation frames to preview')
  return windows.flatMap(({ start, count }, index) => {
    const samples = Math.floor(SAMPLE_COUNT / windows.length) + (index < SAMPLE_COUNT % windows.length ? 1 : 0)
    return Array.from({ length: samples }, (_, i) => start + Math.round((count - 1) * i / (samples - 1)))
  })
}

/** Select display-order frame indices from the encoded MP4. Short phases can repeat a decoded frame. */
export async function encodedContactSheet(video: string, staging: string, frames: number[], fps: number, signal: AbortSignal) {
  if (frames.length !== SAMPLE_COUNT || frames.some(frame => !Number.isSafeInteger(frame) || frame < 0)) {
    throw new Error('Expected nine nonnegative frame indices')
  }
  signal.throwIfAborted()
  const unique = [...new Set(frames)].sort((a, b) => a - b)
  const frameFile = (index: number) => path.join(staging, `sheet-frame-${String(index).padStart(2, '0')}.png`)
  const selection = unique.map(frame => `eq(n\\,${frame})`).join('+')
  await execFileAsync(resolveFfmpegPath(), [
    '-nostdin', '-v', 'error', '-n', '-protocol_whitelist', 'file', '-f', 'mov', '-i', video,
    '-map', '0:v:0', '-an', '-vf', `select=${selection},scale=${TILE_WIDTH}:${TILE_HEIGHT}:force_original_aspect_ratio=decrease`,
    '-fps_mode', 'passthrough', '-frames:v', String(unique.length), '-start_number', '1', path.join(staging.replaceAll('%', '%%'), 'sheet-frame-%02d.png')
  ], { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024, signal })
  signal.throwIfAborted()

  const thumbnails = new Map(await Promise.all(unique.map(async (frame, index) => {
    const file = await fs.readFile(frameFile(index + 1))
    const thumbnail = await sharp(file).resize(TILE_WIDTH, TILE_HEIGHT, { fit: 'contain', background: '#000000' }).png().toBuffer()
    return [frame, thumbnail] as const
  })))
  const timesMs = frames.map(frame => Math.round(frame * 1000 / fps))
  const layers = frames.flatMap((frame, index): sharp.OverlayOptions[] => {
    const left = GAP + (index % 3) * (TILE_WIDTH + GAP)
    const top = GAP + Math.floor(index / 3) * (TILE_HEIGHT + LABEL_HEIGHT + GAP)
    const label = `${(timesMs[index] / 1000).toFixed(3)} s`
    const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TILE_WIDTH}" height="${LABEL_HEIGHT}"><text x="${TILE_WIDTH / 2}" y="17" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#ffffff">${label}</text></svg>`)
    return [{ input: thumbnails.get(frame)!, top, left }, { input: stamp, top: top + TILE_HEIGHT, left }]
  })
  const jpeg = await sharp({ create: {
    width: TILE_WIDTH * 3 + GAP * 4,
    height: (TILE_HEIGHT + LABEL_HEIGHT) * 3 + GAP * 4,
    channels: 3,
    background: BACKGROUND
  } }).composite(layers).jpeg({ quality: 85 }).toBuffer()
  signal.throwIfAborted()
  return { jpeg, timesMs }
}
