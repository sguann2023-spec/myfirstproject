import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { getResourcePath } from '@main/utils'
import { validatePath } from '../filesystem/types'
import { captionFontWarnings, resolveCaptionFont } from '../caption-templates/fonts'
import { probeVideo, renderComposition, resolveReadableFile } from './remotion-render'
import type { RenderContext } from './remotion-render'
import { defaultSelection, resolveTextStyle, TEXT_ANIMATION_VERSION } from './model'
import { getTextAnimation, resolveSelection } from './catalog'
import { cueFrames, previewFrames } from './timing'
import type { PreviewInput, RenderInput, TextAnimationProps } from './model'

export const TEXT_ANIMATION_RENDER_TIMEOUT_MS = 30 * 60 * 1000

async function render(input: RenderInput, context: RenderContext, preview: boolean) {
  const defaults = defaultSelection(input)
  const selected = Object.values(defaults)
  let width = input.width ?? 1920
  let height = input.height ?? 1080
  let totalMs = input.duration_ms ?? input.cues?.[input.cues.length - 1]?.end_ms ??
    Math.max(2000, selected.reduce((sum, id) => sum + getTextAnimation(id).duration_ms, 0))
  let videoPath: string | undefined
  let audio = false
  if (input.video_path) {
    if (input.width !== undefined || input.height !== undefined) throw new Error('The source video defines width and height')
    videoPath = await resolveReadableFile(input.video_path, context)
    const media = await probeVideo(videoPath, context.signal)
    width = media.width
    height = media.height
    totalMs = media.duration * 1000
    audio = media.hasAudio
  }
  if (width % 2 || height % 2 || width * height > 3840 * 2160) throw new Error('Use even dimensions within the 4K pixel limit')
  if (input.cues && input.duration_ms !== undefined) throw new Error('cues define their own timing')
  if ((input.text === undefined) === (input.cues === undefined)) throw new Error('Provide exactly one of text or cues')

  const cues = input.cues ?? [{ text: input.text!, start_ms: 0, end_ms: Math.min(totalMs, input.duration_ms ?? totalMs) }]
  let previousEnd = 0
  const segments = cues.map(cue => {
    if (cue.start_ms < previousEnd || cue.end_ms <= cue.start_ms || cue.end_ms > totalMs + .001) {
      throw new Error('Cues must be ordered, non-overlapping and within the video')
    }
    previousEnd = cue.end_ms
    const segment = { ...cue, animations: resolveSelection(defaults, cue.animations) }
    if (!Object.keys(segment.animations).length && !Object.keys(defaults).length && !cue.animations) {
      throw new Error('Choose animation_id, animations, or animations on each cue')
    }
    if (cueFrames(segment, input.fps).frames < 1) throw new Error('Cue contains no displayable frame at this fps')
    return segment
  })
  const text = segments.map(segment => segment.text).join('')
  if (text.length > 100_000) throw new Error('Text exceeds the 100,000 character limit')
  const ids = [...new Set(segments.flatMap(segment => Object.values(segment.animations)))]
  if (!ids.length) throw new Error('Select at least one text animation')
  const name = ids.length === 1 ? ids[0] : 'subtitles'
  const dir = preview ? 'artifact/text-animations/previews' : 'artifact/text-animations'
  const output = await validatePath(input.output_path ?? `${dir}/${name}-${randomUUID()}.mp4`, context.workspaceRoot)
  if (path.extname(output).toLowerCase() !== '.mp4') throw new Error('output_path must end in .mp4')
  const style = resolveTextStyle(input.style)
  const font = await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))
  const durationInFrames = Math.ceil(totalMs * input.fps / 1000)
  const posterFrames = preview ? previewFrames(segments[0], input.fps) : undefined
  const result = await renderComposition<TextAnimationProps>({
    compositionId: 'TextAnimation', context, outputPath: output, posterFrames, audio,
    assetFiles: { font: font.filePath, video: videoPath },
    buildProps: urls => ({
      segments, style, width, height, fps: input.fps, durationInFrames,
      font: { id: font.id, family: font.family, src: urls.font ?? null }, videoSrc: urls.video ?? null
    })
  })
  return {
    animation_id: ids.length === 1 ? ids[0] : null, animation_ids: ids, animation_version: TEXT_ANIMATION_VERSION,
    name_zh: ids.map(id => getTextAnimation(id).name_zh).join(' / '), font_id: font.id, font_family: font.family,
    output_path: result.outputPath, video_url: pathToFileURL(result.outputPath).href, poster_path: result.posterPath,
    keyframe_times_ms: posterFrames?.map(n => Math.round(n * 1000 / input.fps)), width, height, fps: input.fps,
    duration_seconds: durationInFrames / input.fps, segments: segments.length, style_used: style, warnings: captionFontWarnings(font, text)
  }
}

export function renderTextAnimationVideo(input: RenderInput, context: RenderContext) {
  return render(input, context, false)
}

export function renderTextAnimationPreview(input: PreviewInput, context: RenderContext) {
  return render(input, context, true)
}

export type TextAnimationRenderResult = Awaited<ReturnType<typeof render>>
