import { PRESET_CATEGORIES } from './presetMarkers'

export const EDITING_MEMORY_MAX_TEXT_LENGTH = 2000

/** Bytes the escaped memory may occupy inside the injected block. */
export const EDITING_MEMORY_MAX_ESCAPED_BYTES = 6000

export const EDITING_MEMORY_PRESET_FORMAT = '[[preset:分类|ID]]'
export const EDITING_MEMORY_PRESET_GUIDANCE = [
  `Read and write preset references as ${EDITING_MEMORY_PRESET_FORMAT}. Allowed categories (分类): ${PRESET_CATEGORIES.join(', ')}.`,
  'Copy the exact ID from a trusted catalog, including any prefix. Never invent an ID or substitute a display name. If the ID is unknown, use plain text.',
  'Preserve existing markers verbatim when merging. Keep colors and parameters outside markers.',
  'Examples: "口播样式：[[preset:caption|word-highlight]]，字体 [[preset:font|huninn]] 69px（1080×1920）；文字 #FFF9EE、高亮 #FFDA63、描边 #181923 6px" or "入场 [[preset:mediaAnimation|in:渐显]] 300ms".',
  `Keep the complete memory, including markers, within ${EDITING_MEMORY_MAX_TEXT_LENGTH} characters and ${EDITING_MEMORY_MAX_ESCAPED_BYTES} UTF-8 bytes after escaping.`
].join(' ')

// Keep the memory from imitating block markup or breaking the injected block's line structure.
export function escapeEditingMemoryText(text: string): string {
  return text.replace(/[<>&\u0085\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}
