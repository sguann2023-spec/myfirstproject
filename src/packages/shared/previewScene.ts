import { z } from 'zod'

/**
 * 预览页允许 AI 代码 import 的模块。
 * 主进程编译时把它们 external 化，渲染进程在 window.__preview_modules 里提供同一份实例，
 * 保证 AI 组件和 Player 共享同一个 React / Remotion context。
 */
export const PREVIEW_MODULES = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'remotion',
  '@remotion/layout-utils',
  '@remotion/captions',
  '@remotion/fonts',
  'remotion-captions-kit',
  'remotion-captions-themes',
  'remotion-captioneer/components',
  'remotion-captioneer/presets'
] as const

export type PreviewModuleName = (typeof PREVIEW_MODULES)[number]

/** 预构建渲染 bundle 里注册的无头渲染合成 id。 */
export const PREVIEW_SCENE_COMPOSITION_ID = 'PreviewScene'

const MEDIA_EXTENSION = /\.(mp4|mov|webm|mkv|mp3|wav|m4a|aac|ogg|flac|png|jpe?g|webp|gif|svg|otf|ttf|woff2?)$/i
const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g

const unquote = (literal: string) => literal.slice(1, -1).replace(/\\(["'\\/`])/g, '$1')

export const isDirectMediaUrl = (src: string) => /^(https?:|data:|blob:)/i.test(src)

export const mediaBasename = (value: string) => value.split(/[?#]/)[0].split(/[\\/]/).pop() || value

export const looksLikeLocalMediaPath = (value: string) =>
  /^(file:\/\/|\/|[A-Za-z]:[\\/])/.test(value) && MEDIA_EXTENSION.test(value.split(/[?#]/)[0])

/** 从打包后的 code 里挑出本地媒体路径（只认字符串字面量，避免把任意文本当成路径）。 */
export const collectLocalPaths = (text: string): string[] => {
  const found = new Set<string>()
  for (const match of text.matchAll(STRING_LITERAL)) {
    const value = unquote(match[0])
    if (looksLikeLocalMediaPath(value)) found.add(value)
  }
  return [...found]
}

export const collectLocalPathsFromValue = (value: unknown, found = new Set<string>()): string[] => {
  if (typeof value === 'string') {
    if (looksLikeLocalMediaPath(value)) found.add(value)
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectLocalPathsFromValue(item, found))
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => collectLocalPathsFromValue(item, found))
  }
  return [...found]
}

const seconds = z.number().finite()
const identifier = z.string().min(1).max(120)
const mediaSrc = z.string().min(1).max(4096)
const timing = {
  start_sec: seconds.min(0),
  duration_sec: seconds.min(0.01)
}

export const previewTransformSchema = z.object({
  x: seconds.default(0),
  y: seconds.default(0),
  scale: seconds.min(0).max(100).default(1),
  rotation: seconds.default(0),
  opacity: seconds.min(0).max(1).default(1)
}).strict()

export const previewTextStyleSchema = z.object({
  color: z.string().max(64).default('#ffffff'),
  font_size: seconds.min(1).max(2000).default(64),
  font_family: z.string().max(200).default('sans-serif'),
  font_weight: z.union([z.number().int().min(100).max(900), z.enum(['normal', 'bold'])]).default('normal'),
  background_color: z.string().max(64).default('transparent'),
  padding: seconds.min(0).max(1000).default(0),
  border_radius: seconds.min(0).max(1000).default(0),
  align: z.enum(['left', 'center', 'right']).default('center')
}).strict()

export const previewNodeSchema = z.discriminatedUnion('kind', [
  z.object({
    id: identifier,
    kind: z.literal('text'),
    ...timing,
    text: z.string().max(4000),
    style: previewTextStyleSchema.optional(),
    transform: previewTransformSchema.optional()
  }).strict(),
  z.object({
    id: identifier,
    kind: z.literal('image'),
    ...timing,
    src: mediaSrc,
    fit: z.enum(['cover', 'contain']).default('contain'),
    transform: previewTransformSchema.optional()
  }).strict(),
  z.object({
    id: identifier,
    kind: z.literal('video'),
    ...timing,
    src: mediaSrc,
    trim_start_sec: seconds.min(0).default(0),
    muted: z.boolean().default(false),
    volume: seconds.min(0).max(1).default(1),
    transform: previewTransformSchema.optional()
  }).strict(),
  z.object({
    id: identifier,
    kind: z.literal('audio'),
    ...timing,
    src: mediaSrc,
    trim_start_sec: seconds.min(0).default(0),
    volume: seconds.min(0).max(1).default(1)
  }).strict()
])

export const previewSceneSchema = z.object({
  width: z.number().int().min(16).max(4096).default(720),
  height: z.number().int().min(16).max(4096).default(1280),
  fps: z.number().int().min(1).max(120).default(30),
  duration_sec: seconds.min(0.1).max(600).default(4),
  nodes: z.array(previewNodeSchema).max(200).default([]),
  /** 预加载的静态资源（字体等），供 code 里的 staticFile('name') 命中；本地路径或 URL。 */
  static_files: z.array(mediaSrc).max(100).default([]),
  code: z.string().max(200_000).optional(),
  props: z.record(z.string(), z.unknown()).optional()
}).strict()

/** preview_set 的入参：全部可选，未传的字段保留当前场景的值。 */
export const previewSetSchema = z.object({
  width: z.number().int().min(16).max(4096).optional(),
  height: z.number().int().min(16).max(4096).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  duration_sec: seconds.min(0.1).max(600).optional(),
  nodes: z.array(previewNodeSchema).max(200).optional(),
  static_files: z.array(mediaSrc).max(100).nullable().optional(),
  code: z.string().max(200_000).nullable().optional(),
  props: z.record(z.string(), z.unknown()).nullable().optional()
}).strict()

export const previewScreenshotSchema = z.object({
  frame: z.number().int().min(0).optional(),
  time_sec: seconds.min(0).optional(),
  scale: seconds.min(0.1).max(4).default(1),
  format: z.enum(['png', 'jpeg']).default('png')
}).strict()

export const previewContactSheetSchema = z.object({
  /** 帧数（在整个时长内均匀采样）或显式帧号列表。 */
  frames: z.union([z.number().int().min(1).max(24), z.array(z.number().int().min(0)).min(1).max(24)]),
  cols: z.number().int().min(1).max(8).optional(),
  scale: seconds.min(0.1).max(2).default(0.5)
}).strict()

export const previewAudioSchema = z.object({
  start_sec: seconds.min(0).default(0),
  /** 缺省截到场景结尾。 */
  end_sec: seconds.min(0.01).optional()
}).strict()

export type PreviewScene = z.infer<typeof previewSceneSchema>
export type PreviewNode = z.infer<typeof previewNodeSchema>
export type PreviewTextStyle = z.infer<typeof previewTextStyleSchema>
export type PreviewTransform = z.infer<typeof previewTransformSchema>
export type PreviewSetInput = z.infer<typeof previewSetSchema>
export type PreviewScreenshotInput = z.infer<typeof previewScreenshotSchema>
export type PreviewContactSheetInput = z.infer<typeof previewContactSheetSchema>
export type PreviewAudioInput = z.infer<typeof previewAudioSchema>

export const toFrames = (value: number, fps: number): number => Math.round(value * fps)
