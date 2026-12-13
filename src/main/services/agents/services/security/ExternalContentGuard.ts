const EXTERNAL_CONTENT_RE =
  /<<<EXTERNAL_UNTRUSTED_CONTENT boundary="[0-9a-f]+">>>\n([\s\S]*?)\n<<<END_EXTERNAL_UNTRUSTED_CONTENT boundary="[0-9a-f]+">>>/

/** Recover the channel user's text from legacy security-wrapped prompts; unwrapped text passes through. */
export function extractExternalContentText(wrapped: string): string {
  const match = EXTERNAL_CONTENT_RE.exec(wrapped)
  return match ? match[1] : wrapped
}