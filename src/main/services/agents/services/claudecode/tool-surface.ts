import type { Options } from '@anthropic-ai/claude-agent-sdk'

export type RuntimeToolLayer = 'codemode'

export type ToolSurface = {
  builtinTools: string[]
  toolsOption: Options['tools']
  layer: 'codemode'
}

export function buildToolSurface(args: {
  isAssistant: boolean
  hasExplicitSkillInvocation?: boolean
  supportsImageInput?: boolean
}): ToolSurface {
  const builtinTools = ['Bash', 'Read', 'Write', 'Edit']
  if (args.supportsImageInput) {
    builtinTools.push('ReadImageAsContent')
  }
  return {
    builtinTools,
    toolsOption: builtinTools,
    layer: 'codemode'
  }
}
