import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { resolveFfmpegPath, resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'

const execFileAsync = promisify(execFile)

const COMPOSITE_TIMEOUT_MS = 30 * 60 * 1000
const PROBE_TIMEOUT_MS = 30_000
const PROCESS_MAX_BUFFER = 1024 * 1024

export type AlphaCompositeOptions = {
  baseVideo: string
  /** ProRes 4444 中间文件，带 alpha 通道。 */
  overlayVideo: string
  /** base 沿用底片音轨；file 用已经混好的音轨（预览场景的音频仍由 Remotion 混）。 */
  audio: { kind: 'base' } | { kind: 'file'; path: string }
  outputPath: string
  width: number
  height: number
  fps: number
  signal: AbortSignal
}

/**
 * 把带 alpha 的叠加层压到底片上。底片不经过 Remotion：ffmpeg 按帧序号把底片帧原样送进编码器，
 * 不会像 OffthreadVideo 那样按时间戳采样源视频而重复帧。底片先按目标帧率规整成 CFR。
 */
export async function compositeAlphaOverlay(options: AlphaCompositeOptions): Promise<void> {
  const { baseVideo, overlayVideo, audio, outputPath, width, height, fps, signal } = options
  signal.throwIfAborted()
  const args = [
    '-y',
    '-v', 'error',
    '-i', baseVideo,
    '-i', overlayVideo,
    ...(audio.kind === 'file' ? ['-i', audio.path] : []),
    '-filter_complex',
    `[0:v]fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1[base];[base][1:v]overlay=format=auto:shortest=1[out]`,
    '-map', '[out]',
    '-map', audio.kind === 'file' ? '2:a?' : '0:a?',
    '-c:v', 'libx264',
    '-crf', '18',
    '-preset', 'medium',
    '-pix_fmt', 'yuv420p',
    '-r', String(fps),
    '-c:a', 'aac',
    '-b:a', '192k',
    outputPath
  ]
  try {
    await execFileAsync(resolveFfmpegPath(), args, {
      signal,
      timeout: COMPOSITE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: PROCESS_MAX_BUFFER
    })
  } catch (error) {
    throw new Error(`Failed to composite the overlay onto the video: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 底片时长（秒），用于确认底片能覆盖整个合成。 */
export async function probeMediaDuration(filePath: string, signal: AbortSignal): Promise<number> {
  const { stdout } = await execFileAsync(resolveFfprobePath(), [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', filePath
  ], { signal, timeout: PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: PROCESS_MAX_BUFFER })
  const duration = Number(JSON.parse(stdout).format?.duration)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Cannot read the duration of the base video')
  return duration
}
