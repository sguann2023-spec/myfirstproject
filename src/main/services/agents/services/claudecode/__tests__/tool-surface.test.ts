import { describe, expect, it } from 'vitest'

import { buildToolSurface } from '../tool-surface'

const BASE_BUILTIN_TOOLS = ['Bash', 'Read', 'Write', 'Edit']

describe('buildToolSurface', () => {
  it('exposes Bash and the file builtins as direct builtin tools', () => {
    const surface = buildToolSurface({
      isAssistant: false
    })

    expect(surface.layer).toBe('codemode')
    expect(surface.toolsOption).toEqual(BASE_BUILTIN_TOOLS)
    expect(surface.builtinTools).toEqual(BASE_BUILTIN_TOOLS)
  })

  it('keeps Bash and the file builtins available for assistant sessions', () => {
    const surface = buildToolSurface({
      isAssistant: true
    })

    expect(surface.builtinTools).toEqual(BASE_BUILTIN_TOOLS)
  })

  it('exposes the file builtins regardless of an explicit skill invocation', () => {
    const surface = buildToolSurface({
      isAssistant: false,
      hasExplicitSkillInvocation: true
    })

    expect(surface.builtinTools).toEqual(BASE_BUILTIN_TOOLS)
    expect(surface.toolsOption).toEqual(BASE_BUILTIN_TOOLS)
  })

  it('has no approval state or allowlist', () => {
    const surface = buildToolSurface({ isAssistant: false })
    expect(surface).not.toHaveProperty('autoAllowedTools')
    expect(surface).not.toHaveProperty('allowedTools')
  })
})
