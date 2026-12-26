import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() })
  }
}))

vi.mock('node:fs/promises', () => ({
  stat: vi.fn(),
  readFile: vi.fn(),
  readdir: vi.fn()
}))

import { readdir, readFile, stat } from 'node:fs/promises'

import { PromptBuilder } from '../prompt'
import { getPromptTokenSources } from '../../claudecode/runtime/prompt-provenance'
import { estimateTokenPayload } from '../../claudecode/harness/token-telemetry'

const mockedStat = vi.mocked(stat)
const mockedReadFile = vi.mocked(readFile)
const mockedReaddir = vi.mocked(readdir)

function setupFiles(files: Record<string, string>) {
  const dirs = new Map<string, string[]>()
  for (const filePath of Object.keys(files)) {
    const dir = filePath.substring(0, filePath.lastIndexOf('/'))
    const name = filePath.substring(filePath.lastIndexOf('/') + 1)
    if (!dirs.has(dir)) dirs.set(dir, [])
    dirs.get(dir)!.push(name)
  }

  mockedStat.mockImplementation(async (filePath) => {
    const p = typeof filePath === 'string' ? filePath : filePath.toString()
    if (files[p] !== undefined) {
      return { mtimeMs: 1000 } as any
    }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  })
  mockedReadFile.mockImplementation(async (filePath) => {
    const p = typeof filePath === 'string' ? filePath : filePath.toString()
    if (files[p] !== undefined) {
      return files[p]
    }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  })
  mockedReaddir.mockImplementation(async (dirPath) => {
    const p = typeof dirPath === 'string' ? dirPath : dirPath.toString()
    return (dirs.get(p) ?? []) as any
  })
}

describe('PromptBuilder', () => {
  let builder: PromptBuilder

  beforeEach(() => {
    builder = new PromptBuilder()
    vi.clearAllMocks()
  })

  it('builds a claw-style prompt without Soul bootstrap content', async () => {
    setupFiles({})

    const result = await builder.buildSystemPrompt('/workspace')

    expect(result).toContain('You are VectCut’s assistant for generating, understanding, and editing media.')
    expect(result).toContain('# Rules')
    expect(result).toContain('# Execution')
    expect(result).toContain('python "$VECTCUT_FONT_HELPER" --list')
    expect(result).toContain('bundled_font.load_font/safe_variation_axes')
    expect(result).toContain('Do not download fonts or call raw PIL get_variation_axes')
    expect(result).toContain('never print pseudo tool-call markup')
    expect(result).not.toContain('__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__')
    expect(result).toContain('# Environment')
    expect(result).toContain('- Workspace: /workspace')
    expect(result).not.toContain('# Workspace root')
    expect(result).not.toContain('# Workspace skills')
    expect(result).not.toContain('proactively ask')
    expect(result).not.toContain('## Bootstrap Mode')
    expect(result).not.toContain('## Memories')
    expect(result).not.toContain('<soul>')
    expect(result).not.toContain('<user>')
    const presets = result.match(/## Visual presets and reference matching\n[\s\S]*?(?=\n\n# Environment)/)?.[0]
    expect(presets).toBeDefined()
    expect(result.length - presets!.length).toBeLessThan(2400)
    expect(presets!.length).toBeLessThan(900)
    expect(presets).toContain('editable local presets')
    expect(presets).toContain('Compare candidate preview grids with the reference')
    expect(presets).toContain('preview the edited sequence')
    expect(presets).not.toMatch(/[\u4e00-\u9fff]|\b(?:search|list|preview|add|set|mcp)_/)
  })

  it('registers producer-side system/environment and workspace injection attribution without prompt tags', async () => {
    setupFiles({ '/workspace/CLAUDE.md': 'Use this workspace convention' })
    const result = await builder.buildSystemPrompt('/workspace')
    const sources = getPromptTokenSources(result)
    expect(sources.some(source => source.category === 'system' && source.text.includes('# Environment'))).toBe(true)
    expect(sources.some(source => source.category === 'injections' && source.text.includes('Use this workspace convention'))).toBe(true)
    const measured = estimateTokenPayload({ system: result }, sources)
    expect(measured.categories.system).toBeGreaterThan(0)
    expect(measured.categories.injections).toBeGreaterThan(0)
    expect(measured.categories.unattributed).toBeUndefined()
    expect(result).not.toContain('token-telemetry')
  })

  it('keeps the Sol static prompt identical across dates without removing workspace instructions', async () => {
    setupFiles({ '/workspace/CLAUDE.md': 'Keep this complete workspace rule' })
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-11T12:00:00Z'))
      const first = await builder.buildSystemPrompt('/workspace', undefined, {}, true)
      vi.setSystemTime(new Date('2026-12-12T12:00:00Z'))
      const second = await builder.buildSystemPrompt('/workspace', undefined, {}, true)
      expect(second).toBe(first)
      expect(first).toContain('Keep this complete workspace rule')
      expect(first).toContain('- Platform:')
      expect(first).not.toContain('Date/platform:')
      expect(await builder.buildSystemPrompt('/workspace')).toContain('2026-12-12')
    } finally { vi.useRealTimers() }
  })

  it('includes web verification rules even without capability-scoped guidance', async () => {
    setupFiles({})

    const result = await builder.buildSystemPrompt('/workspace', undefined, {})

    expect(result).toContain('For current prices, recent releases, or uncertain external facts')
    expect(result).toContain('searchTools("web search")')
    expect(result).toContain('verify reliable sources before answering')
    expect(result).toContain('Tool-catalog search is not web search')
    expect(result).toContain('no matching tool does not mean the information is unavailable')
    expect(result).not.toContain('## Web and browser')
  })

  it('keeps a compact six-stage, speech-timed workflow without a draft-first delivery policy', async () => {
    setupFiles({})

    const result = await builder.buildSystemPrompt('/workspace', undefined, {})

    expect(result).toContain('# Editing')
    expect(result).toContain('Default deliverable: direct-output video')
    expect(result).toContain('vectcut-project (剪辑工程) ONLY on explicit request')
    expect(result).not.toContain('Default timeline: vectcut-project')
    expect(result).toContain('Jianying draft ONLY on explicit request')
    expect(result).toContain('Discover MCP tools via api().')
    expect(result).not.toContain('compare all three')
    expect(result).toContain('MUST use VectCut MCP')
    expect(result).not.toContain('Prefer available MCP tools')
    expect(result).not.toContain('only when the user requests a finished video')
    expect(result).not.toContain('otherwise prefer Jianying draft export')
    expect(result).toContain('preserve originals and project state')
    const stages = result.split('\n').filter(line => /^\d\. /.test(line))
    expect(stages.map(line => line.split(':')[0])).toEqual([
      '1. Voice', '2. A-roll', '3. B-roll', '4. Text', '5. Polish', '6. Mix'
    ])
    expect(stages[0]).toContain('speech, sound')
    expect(stages[0]).toContain('actual timestamps (subtitle-recognition)')
    expect(stages[1]).toContain('speech timing and meaning')
    expect(stages[2]).toContain('footage-search')
    expect(stages[3]).toContain('mcp__vectcut__text')
    expect(stages[3]).toContain('no scripts')
    expect(stages[4]).toContain('filters, keyframes and masks as supported')
    expect(stages[5]).toContain('stock-search, sound')
    expect(stages[5]).toContain('Apply gain once: voice +20 dB, BGM/SFX +5 dB')
    expect(stages[5]).toContain('Check units and clipping')
    expect(stages.join('\n').length).toBeLessThan(550)
  })

  it.each([
    {},
    { hasWorkspaceTools: true, hasWriteTools: true, hasAgenticTools: true }
  ])('enforces MCP-only drafts regardless of file and scripting capabilities: %j', async (guidance) => {
    setupFiles({})

    const result = await builder.buildSystemPrompt('/workspace', undefined, guidance)

    expect(result).toContain('MUST use VectCut MCP')
    expect(result).toContain('use draft-elements for timeline edits')
    expect(result).toContain('NEVER write draft files via scripts or file tools, even if MCP fails: they are unusable')
    const deliveryRules = result.split('# Editing\n')[1].split('Edit in order;')[0]
    expect(deliveryRules.length).toBeLessThan(500)
  })

  it('loads capped workspace instruction files instead of Soul memory files', async () => {
    setupFiles({
      '/workspace/CLAUDE.md': 'Root project instructions',
      '/workspace/.claw/instructions.md': 'Claw local instructions',
      '/workspace/SOUL.md': 'Legacy soul content should not load',
      '/workspace/USER.md': 'Legacy user content should not load'
    })

    const result = await builder.buildSystemPrompt('/workspace')

    expect(result).toContain('# Workspace instructions')
    expect(result).toContain('Root project instructions')
    expect(result).toContain('Claw local instructions')
    expect(result).not.toContain('Legacy soul content')
    expect(result).not.toContain('Legacy user content')
  })

  it('keeps only a compact workspace environment block', async () => {
    setupFiles({})

    const result = await builder.buildSystemPrompt('/workspace')

    expect(result).toContain('- Workspace: /workspace')
    expect(result).not.toContain('.claude/skills')
    expect(result).not.toContain('Desktop')
    expect(result).not.toContain('Downloads')
  })

  it('resolves instruction filenames case-insensitively', async () => {
    setupFiles({
      '/workspace/claude.md': 'lowercase instructions',
      '/workspace/.claw/Instructions.md': 'mixed instructions'
    })

    const result = await builder.buildSystemPrompt('/workspace')

    expect(result).toContain('lowercase instructions')
    expect(result).toContain('mixed instructions')
  })

  it('truncates oversized instruction content', async () => {
    setupFiles({
      '/workspace/CLAUDE.md': 'x'.repeat(5000)
    })

    const result = await builder.buildSystemPrompt('/workspace')

    expect(result).toContain('[truncated]')
    expect(result.length).toBeLessThan(8000)
  })

  it('uses mtime cache for repeated reads', async () => {
    setupFiles({
      '/workspace/CLAUDE.md': 'Cached instructions'
    })

    await builder.buildSystemPrompt('/workspace')
    await builder.buildSystemPrompt('/workspace')

    const readCalls = mockedReadFile.mock.calls.filter(
      (call) => typeof call[0] === 'string' && call[0].includes('CLAUDE.md')
    )
    expect(readCalls).toHaveLength(1)
  })

  describe('buildToolGuidance', () => {
    it('returns empty guidance when no capability is selected', () => {
      expect(builder.buildToolGuidance('/workspace')).toBe('')
    })

    it('adds only capability-scoped guidance', () => {
      const result = builder.buildToolGuidance('/workspace', {
        hasWeb: true,
        hasWorkspaceTools: true,
        hasWriteTools: true
      })

      expect(result).toContain('## Web and browser')
      expect(result).toContain('## Workspace work')
      expect(result).toContain('## File editing')
      expect(result).toContain('prefer Git Bash-compatible commands and POSIX shell syntax')
      expect(result).toContain('avoid suggesting or emitting PowerShell- or cmd.exe-specific syntax')
      expect(result).toContain('copy `old_string` exactly from the latest Read output')
      expect(result).toContain('including whitespace, indentation, emojis, quotes, and escape sequences')
      expect(result).toContain('prefer `MultiEdit` so related edits are grouped into one tool call')
      expect(result).toContain('Use `Edit` for a single localized change')
      expect(result).toContain('Prefer the smallest unique snippet')
      expect(result).toContain('read the file again and retry with a freshly copied, smaller snippet')
      expect(result).toContain('avoid emitting multiple large write payloads in a single assistant message')
      expect(result).toContain('Prefer sequential writes and smaller steps over parallel large writes')
      expect(result).toContain('prefer local scripts or shell heredocs')
      expect(result).toContain('do not dump the full body inline into the conversation')
      expect(result).toContain('write intermediate full inputs/outputs to files inside the workspace')
      expect(result).not.toContain('## Skills')
      expect(result).not.toContain('## Workspace memory')
      expect(result).not.toContain('## Content creation')
    })

    it('keeps self-media guidance concise and opt-in', () => {
      const result = builder.buildToolGuidance('/workspace', { hasContentCreation: true })

      expect(result).toContain('## Content creation')
      expect(result).toContain('distribution strength')
      expect(result).toContain('prefer the dedicated copylab tool')
      expect(result.length).toBeLessThan(700)
    })

  })
})
