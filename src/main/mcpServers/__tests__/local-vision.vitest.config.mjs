import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: {
    '@main': fileURLToPath(new URL('../..', import.meta.url)),
    '@logger': fileURLToPath(new URL('../../services/LoggerService.ts', import.meta.url))
  } },
  test: { environment: 'node', testTimeout: 60_000, include: ['src/main/mcpServers/__tests__/local-vision.test.ts'] }
})
