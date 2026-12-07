import { beforeAll, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PRESETS } from 'remotion-captions-kit'
import { CAPTIONEER_PRESETS, KIT_PRESETS, THEME_PRESETS, TEMPLATE_IDS, TEMPLATES } from '../caption-templates/catalog'
import { previewSchema, renderSchema, resolveCaptionStyle } from '../caption-templates/model'

describe('Source-backed caption catalog', () => {
  let presets: Record<string, { style: string; fontColor: string; highlightColor: string; fontSize: number; position: string }>
  let themeNames: string[]
  beforeAll(async () => {
    // Read the published browser-only registry without pulling JSX into the main-process TS project.
    const directory = path.join(process.cwd(), 'node_modules')
    presets = (await import(pathToFileURL(path.join(directory, 'remotion-captioneer/dist/presets/index.js')).href)).presets
    const registry = await readFile(path.join(directory, 'remotion-captions-themes/src/registry.ts'), 'utf8')
    themeNames = Array.from(registry.matchAll(/^\s*(?:"([^"]+)"|(\w+)):\s*\w+,?\s*$/gm), (match) => match[1] || match[2])
  })
  it('is a deduped subset of the installed upstream registries, one preset per motion family', () => {
    const kitKeys = Object.keys(PRESETS)
    for (const preset of KIT_PRESETS) expect(kitKeys).toContain(preset)
    const captioneerKeys = Object.keys(presets)
    for (const preset of CAPTIONEER_PRESETS) expect(captioneerKeys).toContain(preset)
    for (const preset of THEME_PRESETS) expect(themeNames).toContain(preset)
    const families = TEMPLATES.map((template) => template.animation_family)
    expect(new Set(families).size).toBe(families.length)
    expect(TEMPLATES).toHaveLength(24)
    expect(new Set(TEMPLATE_IDS).size).toBe(24)
    expect(TEMPLATES.map((template) => template.id)).toEqual(TEMPLATE_IDS)
    expect(TEMPLATES.filter((template) => template.provider !== 'builtin').every((template) => template.license === 'MIT' && template.source && template.upstream_version)).toBe(true)
  })
  it('preserves the published Captioneer palette, size, placement and animation family', () => {
    for (const template of TEMPLATES.filter((item) => item.provider === 'captioneer')) {
      const upstream = presets[template.preset]
      expect(template.animation_family).toBe(upstream.style)
      expect(template.default_style).toEqual({ color: upstream.fontColor, highlight_color: upstream.highlightColor, font_size: upstream.fontSize, position: upstream.position })
    }
    const input = previewSchema.parse({ template_id: 'captioneer-documentary', style: { font_id: 'huninn' } })
    expect(resolveCaptionStyle(input.template_id, input.style)).toMatchObject({ font_id: 'huninn', highlight_color: '#D4AF37', font_size: 52 })
  })
  it.each(TEMPLATE_IDS)('accepts %s in both MCP schemas and applies only explicit style overrides', (id) => {
    expect(previewSchema.parse({ template_id: id }).template_id).toBe(id)
    expect(renderSchema.parse({ template_id: id, video_path: 'clip.mp4', text: '字幕' }).template_id).toBe(id)
    const original = resolveCaptionStyle(id)
    expect(resolveCaptionStyle(id, { font_id: 'dymon-handwriting' })).toEqual({ ...original, font_id: 'dymon-handwriting' })
    expect(resolveCaptionStyle(id, { highlight_color: '#123456' })).toEqual({ ...original, highlight_color: '#123456' })
  })
})
