import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import sharp from 'sharp'

import { resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'

import { expandHome } from '../filesystem/types'

const execute = promisify(execFile)

export type MediaInfo = { duration: number; width: number; height: number; hasAudio: boolean }

type ProbeResult = {
  format?: { duration?: string }
  streams?: {
    codec_type?: string
    width?: number
    height?: number
    duration?: string
    tags?: { rotate?: string }
    side_data_list?: { rotation?: number }[]
  }[]
}

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.mts', '.m2ts'])
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.heic'])
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.aiff'])

export class MediaResolver {
  private cache = new Map<string, { key: string; info: MediaInfo }>()

  constructor(private workspacePath: string) {}

  /** 素材只读，可以是任意本地常规文件（含用户拖入的原始文件）；相对路径按工作区解析，不接受 URL。 */
  async resolve(requested: unknown, kind: 'video' | 'image' | 'audio'): Promise<string> {
    if (typeof requested !== 'string' || !requested.trim()) throw new Error('媒体路径必须是非空字符串')
    let raw = requested.trim()
    if (raw.startsWith('file://')) raw = fileURLToPath(raw)
    if (/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) {
      throw new Error('只支持本地文件路径，不支持 http(s) 等远程地址；请先下载到本地')
    }
    const extension = path.extname(raw).toLowerCase()
    const allowed = kind === 'video' ? VIDEO_EXTENSIONS : kind === 'image' ? IMAGE_EXTENSIONS : AUDIO_EXTENSIONS
    if (!allowed.has(extension)) throw new Error(`不支持的${kind}扩展名：${extension || '(无)'}`)
    const absolute = path.resolve(expandHome(this.workspacePath), expandHome(raw))
    const resolved = await fs.realpath(absolute)
    const stat = await fs.stat(resolved)
    if (!stat.isFile() || !stat.size) throw new Error('媒体必须是非空常规文件')
    return resolved
  }

  /** SRT 等文本文件同样只读，不限目录。 */
  async resolveDocument(requested: string): Promise<string> {
    const raw = requested.trim()
    if (!/\.(srt|txt)$/i.test(raw)) throw new Error('字幕文件必须是 .srt 或 .txt')
    const absolute = path.resolve(expandHome(this.workspacePath), expandHome(raw))
    const resolved = await fs.realpath(absolute)
    const stat = await fs.stat(resolved)
    if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 * 1024) throw new Error('字幕文件必须是非空常规文件且不超过 4MB')
    return resolved
  }

  /** 随包 ffprobe 是精简构建，读不出静态图尺寸，图片走 sharp。 */
  async probeImage(file: string): Promise<{ width: number; height: number }> {
    const { width, height } = await sharp(file).metadata()
    if (!width || !height) throw new Error(`无法读取图片尺寸：${file}`)
    return { width, height }
  }

  async probe(file: string, signal?: AbortSignal): Promise<MediaInfo> {
    const stat = await fs.stat(file)
    const key = `${stat.size}:${stat.mtimeMs}`
    const cached = this.cache.get(file)
    if (cached && cached.key === key) return cached.info

    // 旋转信息各版本 ffprobe 放的位置不同（7.x 在 side_data，4.x 在 tags），老构建还会直接拒绝
    // stream_side_data 段，所以按支持程度逐级降级，探测本身不能因此失败。
    const entries = [
      'stream=codec_type,width,height,duration:stream_tags=rotate:stream_side_data=rotation:format=duration',
      'stream=codec_type,width,height,duration:stream_tags=rotate:format=duration',
      'stream=codec_type,width,height,duration:format=duration'
    ]
    let probe: ProbeResult = {}
    for (const entry of entries) {
      try {
        const { stdout } = await execute(
          resolveFfprobePath(),
          ['-v', 'error', '-show_entries', entry, '-of', 'json', file],
          { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024, signal }
        )
        probe = JSON.parse(String(stdout)) as ProbeResult
        break
      } catch (error) {
        if (entry === entries[entries.length - 1]) throw error
      }
    }
    const streams = probe.streams ?? []
    const video = streams.find((stream) => stream.codec_type === 'video')
    const durations = [probe.format?.duration, ...streams.map((stream) => stream.duration)]
      .map(Number)
      .filter((value) => Number.isFinite(value) && value > 0)
    const duration = durations.length ? Math.max(...durations) : 0
    // 手机竖拍素材的容器尺寸是横的，靠旋转元数据才立起来；渲染器按旋转后的画面出帧，
    // 所以宽高必须跟着换，否则模型会照着横屏建画布，成片左右全是黑边。
    const rotation = Number(video?.tags?.rotate ?? video?.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0)
    const portrait = Math.abs(rotation) % 180 === 90
    const rawWidth = Number(video?.width ?? 0)
    const rawHeight = Number(video?.height ?? 0)
    const info: MediaInfo = {
      duration,
      width: portrait ? rawHeight : rawWidth,
      height: portrait ? rawWidth : rawHeight,
      hasAudio: streams.some((stream) => stream.codec_type === 'audio')
    }
    this.cache.set(file, { key, info })
    return info
  }
}