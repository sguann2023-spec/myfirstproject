import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: { alias: {
    '@main': fileURLToPath(new URL('../../', import.meta.url)),
    '@logger': fileURLToPath(new URL('../../services/LoggerService.ts', import.meta.url)),
    '@types': fileURLToPath(new URL('../../../renderer/src/types/index.ts', import.meta.url)),
    '@shared': fileURLToPath(new URL('../../../packages/shared/', import.meta.url))
  } },
  test: {
    environment: 'node',
    include: ['src/main/mcpServers/__tests__/caption-template*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000
  }
})
