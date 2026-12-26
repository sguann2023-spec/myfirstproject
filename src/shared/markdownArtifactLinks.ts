const artifactLinkPrefix = 'artifact://'
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export function isMarkdownArtifactId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && uuidPattern.test(value)
}

export function parseMarkdownArtifactLink(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(artifactLinkPrefix)) return null
  const id = value.slice(artifactLinkPrefix.length)
  return isMarkdownArtifactId(id) ? id : null
}

// Recognize malformed spellings only to block fallbacks, never to open an artifact.
export function hasMarkdownArtifactScheme(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const normalized = value.replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/[\t\r\n]/g, '')
    .replace(/^[\s\u0000-\u0020]+/, '')
  return /^artifact\s*:/i.test(normalized)
}
