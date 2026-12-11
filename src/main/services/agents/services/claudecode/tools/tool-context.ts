import { buildVectcutMcpToolName, normalizeVectcutMcpToolName } from '@shared/mcp'

/** Correlation metadata for tools that emit host-side progress/events. Not authorization. */
export function attachInternalToolContext(
  toolName: string,
  toolInput: Record<string, unknown>,
  toolCallId: string
): Record<string, unknown> {
  const normalized = normalizeVectcutMcpToolName(toolName.startsWith('builtin_') ? toolName.slice(8) : toolName)
  if (normalized === buildVectcutMcpToolName('copylab', 'derive_copy_prompt')) {
    return { ...toolInput, __toolCallId: toolCallId }
  }
  return toolInput
}
