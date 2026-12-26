import fs from 'node:fs/promises'
import path from 'node:path'

import { loadCaptionFonts } from '@main/mcpServers/caption-templates/fonts'
import { getResourcePath } from '@main/utils'
import {
  getReferenceCandidates,
  getReferencePage,
  REFERENCE_ANIMATIONS,
  REFERENCE_TRANSITION_GROUPS,
  type ReferenceItem,
  type ReferencePage
} from '@shared/referenceCatalog'
import { z } from 'zod'

const SNAPSHOT_FILE = 'reference-catalog.json'
const BEAUTY_DIRECTORY = path.join('opencv', 'beauty')

// Snapshot keys map onto the resource directory that holds their 3×3 sheets and GIFs.
const CATEGORY_DIRECTORIES = {
  caption: 'caption-templates',
  remocn: 'remocn',
  textAnimation: 'text-animation',
  textTemplate: 'text-template',
  flower: 'flower-text',
  mediaAnimation: 'media-animation',
  transition: 'video-transition',
  effect: 'video-effect',
  characterEffect: 'video-effect'
} as const

type ReferenceCategoryKey = keyof typeof CATEGORY_DIRECTORIES | 'font' | 'beauty'

const requestSchema = z.object({
  category: z.custom<ReferenceCategoryKey>((value) => typeof value === 'string' && (
    value === 'font' || value === 'beauty' || Object.prototype.hasOwnProperty.call(CATEGORY_DIRECTORIES, value)
  )),
  animation: z.enum(REFERENCE_ANIMATIONS).optional(),
  transitionGroup: z.enum(REFERENCE_TRANSITION_GROUPS).optional(),
  query: z.string().default(''),
  offset: z.number().int().nonnegative().default(0)
})

const itemSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  nameEn: z.string().min(1).max(200).optional(),
  tags: z.array(z.string().min(1).max(100)).max(20).optional()
})

const snapshotSchema = z.object({
  version: z.literal(1),
  categories: z.record(z.string(), z.array(itemSchema).max(5000))
})

const beautySchema = z.object({
  version: z.literal(1),
  presets: z.array(z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
    name_zh: z.string().min(1).max(100),
    name_en: z.string().min(1).max(100),
    smooth: z.number().min(0).max(1),
    brighten: z.number().min(0).max(1)
  })).min(1).max(50)
})

async function readJson(file: string, limit: number): Promise<unknown> {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > limit) throw new Error(`Invalid reference catalog file: ${file}`)
  return JSON.parse(await fs.readFile(file, 'utf8'))
}

/** Keeps a catalog-provided file name inside its own directory. */
async function existingFile(directory: string, name: string): Promise<string | undefined> {
  const target = path.resolve(directory, name)
  if (!target.startsWith(`${path.resolve(directory)}${path.sep}`)) return undefined
  return fs.stat(target).then((stat) => (stat.isFile() && stat.size > 0 ? target : undefined), () => undefined)
}

async function readCategory(
  resources: string,
  directory: string,
  items: z.infer<typeof itemSchema>[],
  encodeName: boolean
): Promise<ReferenceItem[]> {
  const previews = path.join(resources, directory, 'previews')
  const gifs = path.join(resources, directory, 'gifs')
  return Promise.all(items.map(async (item) => {
    const name = encodeName ? encodeURIComponent(item.id) : item.id
    const [sheet, gif] = await Promise.all([
      existingFile(previews, `${name}.jpg`),
      existingFile(gifs, `${name}.gif`)
    ])
    return { ...item, ...(sheet ? { sheet } : {}), ...(gif ? { gif } : {}) }
  }))
}

async function readFonts(resources: string): Promise<ReferenceItem[]> {
  try {
    const fonts = await loadCaptionFonts(path.join(resources, 'fonts'))
    return fonts.map((font) => ({
      id: font.id,
      name: font.family,
      nameEn: font.family,
      tags: [font.group, font.category].filter((tag, index, tags) => Boolean(tag) && tags.indexOf(tag) === index),
      font: font.filePath
    }))
  } catch {
    return []
  }
}

async function readBeauty(resources: string): Promise<ReferenceItem[]> {
  const directory = path.join(resources, BEAUTY_DIRECTORY)
  let parsed: z.infer<typeof beautySchema>
  try {
    parsed = beautySchema.parse(await readJson(path.join(directory, 'presets.json'), 64 * 1024))
  } catch {
    return []
  }
  return Promise.all(parsed.presets.map(async (preset) => {
    const image = await existingFile(path.join(directory, 'previews'), `${preset.id}.jpg`)
    return {
      id: preset.id,
      name: preset.name_zh,
      nameEn: preset.name_en,
      smooth: preset.smooth,
      brighten: preset.brighten,
      ...(image ? { image } : {})
    }
  }))
}

let snapshot: Promise<z.infer<typeof snapshotSchema>> | undefined
let fonts: Promise<ReferenceItem[]> | undefined
let beauty: Promise<ReferenceItem[]> | undefined

export async function getReferenceCatalog(request: unknown): Promise<ReferencePage> {
  const params = requestSchema.parse(request)
  const { category, query, offset } = params
  const resources = getResourcePath()
  if (category === 'font') {
    fonts ??= readFonts(resources)
    return getReferencePage(await fonts, query, offset)
  }
  if (category === 'beauty') {
    beauty ??= readBeauty(resources)
    return getReferencePage(await beauty, query, offset)
  }

  // Cache only searchable metadata. Resolve preview paths for the requested page, never the whole catalog.
  snapshot ??= readJson(path.join(resources, SNAPSHOT_FILE), 4 * 1024 * 1024)
    .then((data) => snapshotSchema.parse(data))
    .catch((error) => {
      snapshot = undefined
      throw error
    })
  const entries = (await snapshot).categories[category] ?? []
  const candidates = getReferenceCandidates(entries, params)
  const { items, total } = getReferencePage(candidates, query, offset)
  // Media animation IDs contain `:` and Chinese, and their sheets are URL-encoded.
  return { items: await readCategory(resources, CATEGORY_DIRECTORIES[category], items, category === 'mediaAnimation'), total }
}
