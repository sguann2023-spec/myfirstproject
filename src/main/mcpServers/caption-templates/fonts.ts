import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { DEFAULT_FONT_ID } from './model'

const manifestSchema = z.object({
  fonts: z.array(z.object({
    family: z.string().min(1).max(200),
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
    file: z.string().min(1).max(1024),
    group: z.string().max(100).default('Unknown'),
    category: z.string().max(100).default('Unknown'),
    subsets: z.array(z.string().max(100)).max(100).default([]),
    variable: z.boolean().default(false),
    license: z.string().max(500).default('See bundled font license'),
    license_file: z.string().max(1024).optional(),
    license_provenance: z.string().max(500).optional(),
    coverage_check: z.object({
      standard: z.string().max(500),
      tested: z.number().int().nonnegative(),
      missing: z.number().int().nonnegative(),
      glyphs: z.number().int().nonnegative().optional()
    }).optional()
  })).max(500)
})

export type CaptionFont = {
  id: string
  family: string
  group: string
  category: string
  subsets: string[]
  variable: boolean
  license: string
  license_file?: string
  license_provenance?: string
  coverage_check?: { standard: string; tested: number; missing: number; glyphs?: number }
  supports_cjk: boolean
  filePath: string
}

async function resolveFontFile(root: string, file: string) {
  // A manifest may name local font resources, never URLs, absolute paths or traversal.
  if (file.includes('\\') || file.includes(':') || path.posix.isAbsolute(file) || file.split('/').some((part) => !part || part === '.' || part === '..') || !/\.(ttf|otf|woff2?)$/i.test(file)) {
    throw new Error(`Invalid bundled font path: ${file}`)
  }
  const resolved = await fs.realpath(path.join(root, file))
  const relative = path.relative(root, resolved)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Bundled font symlink escapes the fonts directory')
  const stat = await fs.stat(resolved)
  if (!stat.isFile() || !stat.size || stat.size > 50 * 1024 * 1024) throw new Error('Bundled font must be a nonempty regular file no larger than 50 MB')
  return resolved
}

export async function loadCaptionFonts(fontsDirectory: string): Promise<CaptionFont[]> {
  const root = await fs.realpath(fontsDirectory)
  const fonts: CaptionFont[] = [{
    id: DEFAULT_FONT_ID, family: 'Noto Sans CJK SC', group: 'CJK', category: 'SANS_SERIF',
    subsets: ['chinese-simplified', 'latin'], variable: false,
    license: 'See bundled Noto font license', supports_cjk: true,
    filePath: await resolveFontFile(root, 'noto-sans-sc/NotoSansCJKsc-Regular.otf')
  }]
  const manifestPath = path.join(root, 'FONT_MANIFEST.json')
  let manifestText: string
  try {
    const manifestFile = await fs.realpath(manifestPath)
    const relative = path.relative(root, manifestFile)
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Font manifest symlink escapes the fonts directory')
    if ((await fs.stat(manifestFile)).size > 2 * 1024 * 1024) throw new Error('Font manifest exceeds 2 MB')
    manifestText = await fs.readFile(manifestFile, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fonts
    throw error
  }
  const manifest = manifestSchema.parse(JSON.parse(manifestText.replace(/^\uFEFF/, '')))
  const ids = new Set([DEFAULT_FONT_ID])
  for (const font of manifest.fonts) {
    if (ids.has(font.slug)) throw new Error(`Duplicate bundled font ID: ${font.slug}`)
    ids.add(font.slug)
    fonts.push({
      id: font.slug, family: font.family, group: font.group, category: font.category,
      subsets: font.subsets, variable: font.variable, license: font.license,
      license_file: font.license_file, license_provenance: font.license_provenance,
      coverage_check: font.coverage_check,
      supports_cjk: font.group.toUpperCase() === 'CJK' || font.category.toUpperCase() === 'CJK' || font.subsets.some((subset) => /^(chinese|japanese|korean)/i.test(subset)),
      filePath: await resolveFontFile(root, font.file)
    })
  }
  return fonts
}

export function publicCaptionFont(font: CaptionFont) {
  const { filePath: _path, ...metadata } = font
  return metadata
}

export async function resolveCaptionFont(fontId: string, fontsDirectory: string) {
  const fonts = await loadCaptionFonts(fontsDirectory)
  const font = fonts.find((item) => item.id === fontId)
  if (!font) throw new Error(`Unknown font_id: ${fontId}. Call list_caption_templates to see available fonts`)
  return font
}

export function captionFontWarnings(font: CaptionFont, text: string): string[] {
  return !font.supports_cjk && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)
    ? ['Selected font does not declare CJK coverage. Missing Chinese/CJK glyphs use the bundled Noto fallback; selecting a Latin-only font does not change Chinese glyphs.'] : []
}
