import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { getReferenceCatalog, resolveReferencePresets } from '../ReferenceCatalogService'
import { getReferenceCandidates, REFERENCE_ANIMATIONS, REFERENCE_TRANSITION_GROUPS } from '@shared/referenceCatalog'
import { categories } from '../../../../resources/reference-catalog.json'

const { stat, readFile, loadCaptionFonts } = vi.hoisted(() => ({
  stat: vi.fn(async (_file: string) => ({ isFile: () => true, size: 100 })),
  readFile: vi.fn(),
  loadCaptionFonts: vi.fn(async () => [
    { id: 'cjk', family: 'CJK Sans', filePath: '/fonts/cjk.otf', group: 'CJK', category: 'Sans' }
  ])
}))

vi.mock('node:fs/promises', () => ({ default: { stat, readFile } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => resources }))
vi.mock('@main/mcpServers/caption-templates/fonts', () => ({ loadCaptionFonts }))

const resources = path.resolve('mock-resources')
const effects = Array.from({ length: 53 }, (_, i) => ({ id: `fx-${i}`, name: `Glow ${i}` }))
const entrances = Array.from({ length: 51 }, (_, i) => ({ id: `a-${i}`, name: `Bounce ${i}`, tags: ['in'] }))
readFile.mockResolvedValue(JSON.stringify({
  version: 1,
  categories: {
    effect: effects.flatMap((item, i) => [{ id: `skip-${i}`, name: 'Blur' }, item]),
    caption: [{ id: 'fx-52', name: 'Caption' }],
    mediaAnimation: [{ id: 'combo:分身', name: '分身', tags: ['loop'] }],
    textAnimation: [
      { id: 'a-exit', name: 'Bounce', tags: ['out'] },
      { id: 'a-repeat', name: 'Bounce', tags: ['loop'] },
      { id: 'a-fade', name: 'Fade', tags: ['in'] },
      ...entrances
    ]
  }
}))

describe('getReferenceCatalog', () => {
  it('resolves only current-page previews on a cold load without loading fonts', async () => {
    stat.mockClear()
    const page = await getReferenceCatalog({ category: 'effect', query: 'Glow', offset: 52 })
    const sheet = path.join(resources, 'video-effect', 'previews', 'fx-52.jpg')
    const gif = path.join(resources, 'video-effect', 'gifs', 'fx-52.gif')
    expect(page).toEqual({ items: [{ ...effects[52], sheet, gif }], total: 53 })
    const files = stat.mock.calls.map(([file]) => file).filter(file => file !== path.join(resources, 'reference-catalog.json'))
    expect(files.sort()).toEqual([sheet, gif].sort())
    expect(loadCaptionFonts).not.toHaveBeenCalled()
  })

  it('filters before paging, returns 50 matches per full page and preserves the total past the last page', async () => {
    const request = { category: 'effect', query: '  gLoW  ' }
    const first = await getReferenceCatalog({ ...request, offset: 0 })
    expect(first.total).toBe(53)
    expect(first.items.map(item => item.id)).toEqual(effects.slice(0, 50).map(item => item.id))

    const last = await getReferenceCatalog({ ...request, offset: 50 })
    expect(last.total).toBe(53)
    expect(last.items.map(item => item.id)).toEqual(['fx-50', 'fx-51', 'fx-52'])
    await expect(getReferenceCatalog({ ...request, offset: 53 })).resolves.toEqual({ items: [], total: 53 })
  })

  it('combines text animation tags with the query before applying the offset', async () => {
    const request = { category: 'textAnimation', query: 'Bounce', offset: 50 }
    const page = await getReferenceCatalog({ ...request, animation: 'in' })
    expect(page.total).toBe(51)
    expect(page.items.map(item => item.id)).toEqual(['a-50'])
    expect((await getReferenceCatalog(request)).total).toBe(53)
  })

  it.each([['out', 'a-exit'], ['loop', 'a-repeat']])('selects the %s tag independently of the item ID', async (animation, id) => {
    const page = await getReferenceCatalog({ category: 'textAnimation', query: '', offset: 0, animation })
    expect(page.total).toBe(1)
    expect(page.items.map(item => item.id)).toEqual([id])
  })

  it('groups every bundled media animation once and keeps repeat IDs usable', () => {
    const groups = REFERENCE_ANIMATIONS.map(animation => getReferenceCandidates(categories.mediaAnimation, { category: 'mediaAnimation', animation }))
    expect(groups.map(group => group.length)).toEqual([40, 17, 8, 11])
    expect(groups.flat().map(item => item.id).sort()).toEqual(categories.mediaAnimation.map(item => item.id).sort())
    expect(groups[2].every(item => item.id.startsWith('combo:'))).toBe(true)
  })

  it('lets users browse all transitions or one mutually exclusive style', () => {
    const all = getReferenceCandidates(categories.transition, { category: 'transition' })
    const groups = REFERENCE_TRANSITION_GROUPS.map(transitionGroup => getReferenceCandidates(all, { category: 'transition', transitionGroup }))
    expect(groups.every(group => group.length > 0)).toBe(true)
    expect(groups.flat().map(item => item.id).sort()).toEqual(all.map(item => item.id).sort())
    expect(groups[2].some(item => item.name === '圆形分割_II')).toBe(true)
  })

  it('restores only exact category/ID pairs without fetching unrelated preview files', async () => {
    stat.mockClear()
    const items = await resolveReferencePresets([
      { category: 'effect', id: 'fx-52' }, { category: 'effect', id: 'fx-52' },
      { category: 'caption', id: 'fx-52' }, { category: 'caption', id: 'fx-5' },
      { category: 'mediaAnimation', id: 'combo:分身' }, { category: 'font', id: 'cjk' }
    ])
    expect(items.map(item => item.name)).toEqual(['Glow 52', 'Caption', '分身', 'CJK Sans'])
    expect(items[2].gif).toContain(encodeURIComponent('combo:分身'))
    expect(items[3].font).toBe('/fonts/cjk.otf')
    expect(stat.mock.calls.filter(([file]) => /\.(jpg|gif)$/.test(file))).toHaveLength(6)
  })

  it('bounds marker lookups and rejects arbitrary resource paths', async () => {
    await expect(resolveReferencePresets(Array(65).fill({ category: 'font', id: 'cjk' }))).rejects.toThrow()
    await expect(resolveReferencePresets([{ category: 'effect', id: '../other' }])).rejects.toThrow()
    await expect(resolveReferencePresets([{ category: '__proto__', id: 'fx-52' }])).rejects.toThrow()
    expect(await resolveReferencePresets([{ category: 'beauty', id: 'unknown' }])).toEqual([])
  })

  it.each(['unknown', '__proto__', 'constructor'])('rejects invalid category %s', async category => {
    await expect(getReferenceCatalog({ category, query: '', offset: 0 })).rejects.toThrow()
  })

  it.each([-1, 1.5, '50', NaN, Infinity])('rejects invalid offset %s', async offset => {
    await expect(getReferenceCatalog({ category: 'effect', query: '', offset })).rejects.toThrow()
  })
})
