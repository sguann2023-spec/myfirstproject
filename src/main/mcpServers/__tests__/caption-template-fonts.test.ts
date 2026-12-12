import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { captionFontWarnings, loadCaptionFonts, publicCaptionFont, resolveCaptionFont } from '../caption-templates/fonts'

describe('Bundled caption font catalog', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'caption-font-test-'))
    await mkdir(path.join(root, 'noto-sans-sc'))
    await writeFile(path.join(root, 'noto-sans-sc/NotoSansCJKsc-Regular.otf'), 'fixture')
    await writeFile(path.join(root, 'Regular[wght].ttf'), 'fixture')
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })
  const font = { family: 'Example Font', slug: 'example', file: 'Regular[wght].ttf', subsets: ['latin'], variable: true }
  const manifest = (fonts: unknown[]) => JSON.stringify({ count: fonts.length, fonts })

  it('loads manifest slugs and variable fonts plus the default, without exposing file paths', async () => {
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([font]))
    const fonts = await loadCaptionFonts(root)
    expect(fonts.map((item) => item.id)).toEqual(['noto-sans-cjk-sc', 'example'])
    expect(fonts[1]).toMatchObject({ family: 'Example Font', variable: true, supports_cjk: false })
    expect(publicCaptionFont(fonts[1])).not.toHaveProperty('filePath')
    expect(await resolveCaptionFont('example', root)).toMatchObject({ family: 'Example Font' })
    expect(captionFontWarnings(fonts[1], '\u4f60\u597d caption')).toHaveLength(1)
    expect(captionFontWarnings(fonts[1], 'caption')).toEqual([])
    expect(captionFontWarnings(fonts[0], '\u4f60\u597d')).toEqual([])
  })
  it('rejects unknown and duplicate font IDs rather than silently switching fonts', async () => {
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([font]))
    await expect(resolveCaptionFont('missing', root)).rejects.toThrow(/Unknown font_id/)
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([font, font]))
    await expect(loadCaptionFonts(root)).rejects.toThrow(/Duplicate/)
  })
  it('recognizes CJK groups even when upstream subsets only say latin, and preserves audit metadata', async () => {
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([{
      ...font, group: 'CJK', license_file: 'OFL.txt', license_provenance: 'bundled-author-license',
      coverage_check: { standard: 'GB2312 level-one Han characters', tested: 3755, missing: 0, glyphs: 10000 }
    }]))
    const selected = await resolveCaptionFont('example', root)
    expect(selected.supports_cjk).toBe(true)
    expect(captionFontWarnings(selected, '\u4f60\u597d')).toEqual([])
    expect(publicCaptionFont(selected)).toMatchObject({
      license_file: 'OFL.txt', license_provenance: 'bundled-author-license',
      coverage_check: { tested: 3755, missing: 0 }
    })
  })
  it.each(['../outside.ttf', '/tmp/outside.ttf', 'https://example.com/font.ttf', 'C:\\font.ttf', 'font.js'])('rejects unsafe manifest file %s', async (file) => {
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([{ ...font, file }]))
    await expect(loadCaptionFonts(root)).rejects.toThrow(/Invalid bundled font path/)
  })
  it('rejects font symlinks that escape the resource directory', async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), 'caption-font-outside-'))
    try {
      await writeFile(path.join(outside, 'font.ttf'), 'fixture')
      await symlink(path.join(outside, 'font.ttf'), path.join(root, 'escape.ttf'))
      await writeFile(path.join(root, 'FONT_MANIFEST.json'), manifest([{ ...font, file: 'escape.ttf' }]))
      await expect(loadCaptionFonts(root)).rejects.toThrow(/escapes/)
    } finally { await rm(outside, { recursive: true, force: true }) }
  })
  it('uses the default when no manifest is installed, but reports malformed manifests', async () => {
    expect(await loadCaptionFonts(root)).toHaveLength(1)
    await writeFile(path.join(root, 'FONT_MANIFEST.json'), 'invalid json')
    await expect(loadCaptionFonts(root)).rejects.toThrow()
  })
})
