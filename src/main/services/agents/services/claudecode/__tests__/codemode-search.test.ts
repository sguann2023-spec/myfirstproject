import { describe, expect, it } from 'vitest'

import { rankCodemodeTools, searchCodemodeTools } from '../harness/codemode-search'

const tools = [
  {
    name: 'mcp__vectcut__video__generate_video',
    description: 'Generate a video from text or reference images.',
    inputSchema: { properties: { prompt: { type: 'string' } } }
  },
  {
    name: 'mcp__vectcut__speech__generate_speech',
    description: 'Generate speech audio with a selected voice.',
    inputSchema: { properties: { text: { type: 'string' }, voice_id: { type: 'string' } } }
  },
  {
    name: 'mcp__vectcut__draft-elements__add_text',
    description: '给剪映草稿添加文字元素。',
    inputSchema: { properties: { draft_id: { type: 'string' } } }
  },
  {
    name: 'mcp__vectcut__filesystem-server__read',
    description: 'Reads a file from the local filesystem.',
    inputSchema: { properties: { file_path: { type: 'string' } } }
  }
]

describe('rankCodemodeTools', () => {
  it('ranks English MCP capability matches without exposing the full catalog', () => {
    expect(rankCodemodeTools(tools, 'generate video', 1).map((tool) => tool.name)).toEqual([
      'mcp__vectcut__video__generate_video'
    ])
  })

  it('supports CJK capability keywords', () => {
    expect(rankCodemodeTools(tools, '草稿添加文字', 2).map((tool) => tool.name)).toContain(
      'mcp__vectcut__draft-elements__add_text'
    )
  })

  it('finds the filesystem read tool by capability', () => {
    expect(rankCodemodeTools(tools, 'read file', 1).map((tool) => tool.name)).toEqual([
      'mcp__vectcut__filesystem-server__read'
    ])
  })

  it('returns the complete input schema for every matching candidate', () => {
    const results = searchCodemodeTools(tools, 'generate', 10)

    expect(results.length).toBeGreaterThan(0)
    for (const result of results) {
      const original = tools.find(tool => tool.name === result.name)!
      expect(result).toEqual({ name: original.name, description: original.description, inputSchema: original.inputSchema })
    }
    expect(results.map(tool => tool.name)).toEqual(rankCodemodeTools(tools, 'generate', 10).map(tool => tool.name))
  })

  it('does not truncate nested schema constraints while keeping descriptions short', () => {
    const inputSchema = {
      type: 'object', required: ['items'], additionalProperties: false,
      $defs: { item: { type: 'object', properties: { text: { type: 'string', description: 'x'.repeat(1000) } } } },
      properties: { items: { type: 'array', minItems: 1, items: { $ref: '#/$defs/item' } } },
      allOf: [{ properties: { mode: { enum: ['fast', 'accurate'] } } }]
    }
    const result = searchCodemodeTools([{ name: 'generate', description: 'd'.repeat(500), inputSchema }], 'generate')[0]
    expect(result.description).toHaveLength(240)
    expect(JSON.parse(JSON.stringify(result)).inputSchema).toEqual(inputSchema)
  })

  it('preserves boolean schemas and explicitly reports unavailable schemas', () => {
    const results = searchCodemodeTools([
      { name: 'generate-true', inputSchema: true }, { name: 'generate-false', inputSchema: false },
      { name: 'generate-missing' }
    ], 'generate')
    expect(results.find(tool => tool.name === 'generate-true')!.inputSchema).toBe(true)
    expect(results.find(tool => tool.name === 'generate-false')!.inputSchema).toBe(false)
    expect(results.find(tool => tool.name === 'generate-missing')!.inputSchema).toBeNull()
  })

  it('keeps the default five candidates, explicit limits and twenty-candidate cap', () => {
    const catalog = Array.from({ length: 25 }, (_, index) => ({ name: `generate_${index}`, inputSchema: { type: 'object' } }))
    expect(searchCodemodeTools(catalog, 'generate')).toHaveLength(5)
    expect(searchCodemodeTools(catalog, 'generate', 2)).toHaveLength(2)
    expect(searchCodemodeTools(catalog, 'generate', 100)).toHaveLength(20)
    expect(searchCodemodeTools(catalog, 'unmatched')).toEqual([])
  })
})
