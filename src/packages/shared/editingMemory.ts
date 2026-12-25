export const EDITING_MEMORY_MAX_TEXT_LENGTH = 2000

/** Bytes the escaped memory may occupy inside the injected block. */
export const EDITING_MEMORY_MAX_ESCAPED_BYTES = 6000

// Keep the memory from imitating block markup or breaking the injected block's line structure.
export function escapeEditingMemoryText(text: string): string {
  return text.replace(/[<>&\u0085\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}
