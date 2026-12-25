import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { resolveFfmpegPath, resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'

const execute = promisify(execFile)
const logger = loggerService.withContext('VectCutProject:HdrProxy')

// Remotion 的 OffthreadVideo 直接把 HLG/PQ 帧转成 8bit，不做色调映射，画面会发灰过曝。
const TONEMAP_FILTER =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p'
const CACHE_DIRECTORY = path.join(os.tmpdir(), 'vectcut-hdr-proxy')
const PROBE_TIMEOUT_MS = 30_000
const TRANSCODE_TIMEOUT_MS = 30 * 60 * 1000
const MAX_CONCURRENT = 2

type ProbeStream = { pix_fmt?: string; color_transfer?: string; color_space?: string }

let active = 0
const waiting: Array<() => void> = []

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => { waiting.push(resolve) })
  active += 1
  try {
    return await task()
  } finally {
    active -= 1
    waiting.shift()?.()
  }
}

const exists = (file: string) => fs.stat(file).then((stat) => stat.isFile() && stat.size > 0, () => false)

async function isHdr(file: string) {
  const { stdout } = await execute(resolveFfprobePath(), [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,color_transfer,color_space', '-of', 'json', file
  ], { windowsHide: true, timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 })
  const stream = (JSON.parse(String(stdout || '{}')).streams as ProbeStream[] | undefined)?.[0]
  if (!stream) return false
  return ['arib-std-b67', 'smpte2084'].includes(String(stream.color_transfer || '')) ||
    String(stream.color_space || '').startsWith('bt2020')
}

async function buildProxy(source: string) {
  const stat = await fs.stat(source)
  const key = createHash('sha1').update(`${source}:${stat.size}:${stat.mtimeMs}:${TONEMAP_FILTER}`).digest('hex')
  const target = path.join(CACHE_DIRECTORY, `${key}.mp4`)
  if (await exists(target)) return target
  await fs.mkdir(CACHE_DIRECTORY, { recursive: true })
  const temporary = path.join(CACHE_DIRECTORY, `${key}.${process.pid}.${Date.now()}.mp4`)
  const startedAt = Date.now()
  await execute(resolveFfmpegPath(), [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', source,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', TONEMAP_FILTER,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', temporary
  ], { windowsHide: true, timeout: TRANSCODE_TIMEOUT_MS, maxBuffer: 1024 * 1024 })
  await fs.rename(temporary, target)
  logger.info('HDR 素材已生成色调映射代理', { source, target, elapsedMs: Date.now() - startedAt })
  return target
}

async function normalize(source: string) {
  let hdr = false
  try {
    hdr = await isHdr(source)
  } catch (error) {
    logger.warn('读取素材色彩信息失败，按 SDR 处理', { source, error: String(error) })
    return source
  }
  if (!hdr) return source
  try {
    return await buildProxy(source)
  } catch (error) {
    throw new Error(`HDR 素材色调映射失败：${source}（${error instanceof Error ? error.message : String(error)}）`)
  }
}

/** 预览、截图与导出共用的素材入口：HDR 素材换成缓存的 bt709 代理，SDR 原样返回。 */
export async function normalizeHdrSources(sources: string[]): Promise<string[]> {
  const pending = new Map<string, Promise<string>>()
  return Promise.all(sources.map((source) => {
    const cached = pending.get(source) ?? pending.set(source, withSlot(() => normalize(source))).get(source)!
    return cached
  }))
}
