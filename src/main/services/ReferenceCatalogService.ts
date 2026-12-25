import fs from 'node:fs/promises'
import path from 'node:path'

import { loadCaptionFonts } from '@main/mcpServers/caption-templates/fonts'
import { getResourcePath } from '@main/utils'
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

export type ReferenceCategoryKey = keyof typeof CATEGORY_DIRECTORIES | 'font' | 'beauty'

export type ReferenceItem = {
  id: string
  name: string
  nameEn?: string
  tags?: string[]
  /** 3×3 contact sheet; the first cell is the static list thumbnail. */
  sheet?: string
  /** Nine-frame loop shown while the row is hovered or keyboard-selected. */
  gif?: string
  /** Still preview for presets that are not animations. */
  image?: string
  /** Bundled font file, used for the live sample text. */
  font?: string
  smooth?: number
  brighten?: number
}

export type ReferenceCatalog = Record<ReferenceCategoryKey, ReferenceItem[]>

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

async function buildCatalog(): Promise<ReferenceCatalog> {
  const resources = getResourcePath()
  const snapshot = snapshotSchema.parse(await readJson(path.join(resources, SNAPSHOT_FILE), 4 * 1024 * 1024))
  const entries = await Promise.all(
    (Object.keys(CATEGORY_DIRECTORIES) as (keyof typeof CATEGORY_DIRECTORIES)[]).map(async (key) => {
      const items = snapshot.categories[key] ?? []
      // Official media animation IDs contain `:` and Chinese, and their sheets are URL-encoded.
      return [key, await readCategory(resources, CATEGORY_DIRECTORIES[key], items, key === 'mediaAnimation')] as const
    })
  )
  const [font, beauty] = await Promise.all([readFonts(resources), readBeauty(resources)])
  return { ...Object.fromEntries(entries), font, beauty } as ReferenceCatalog
}

let cached: Promise<ReferenceCatalog> | undefined

export function getReferenceCatalog(): Promise<ReferenceCatalog> {
  cached ??= buildCatalog().catch((error) => {
    cached = undefined
    throw error
  })
  return cached
}
