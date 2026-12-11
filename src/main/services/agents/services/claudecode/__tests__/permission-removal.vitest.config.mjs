import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: { alias: {
    '@renderer': resolve('src/renderer/src'),
    '@shared': resolve('src/packages/shared'),
    '@logger': resolve('src/renderer/src/services/LoggerService')
  } },
  test: { environment: 'node', include: [
    'src/main/services/agents/services/claudecode/__tests__/permission-removal.test.ts',
    'src/renderer/src/aiCore/utils/__tests__/mcp.test.ts'
  ] }
})
