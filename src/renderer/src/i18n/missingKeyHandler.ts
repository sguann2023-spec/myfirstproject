const MAX_REPORTED_MCP_KEYS = 512

export function createMissingKeyHandler(logError: (message: string) => void) {
  const reportedMcpKeys = new Set<string>()
  return (languages: readonly string[], namespace: string, key: string): void => {
    // Dynamic tool names are translated again during streaming and grouping.
    if (key.startsWith('message.tools.mcp.')) {
      const identity = JSON.stringify([languages, namespace, key])
      if (reportedMcpKeys.has(identity)) return
      if (reportedMcpKeys.size >= MAX_REPORTED_MCP_KEYS) {
        const oldest = reportedMcpKeys.values().next().value
        if (oldest !== undefined) reportedMcpKeys.delete(oldest)
      }
      reportedMcpKeys.add(identity)
    }
    logError(`Missing key: ${key}`)
  }
}
