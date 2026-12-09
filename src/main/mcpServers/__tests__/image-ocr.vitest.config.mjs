import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: {
    '@main': fileURLToPath(new URL('../..', import.meta.url)),
    '@logger': fileURLToPath(new URL('../../services/LoggerService.ts', import.meta.url)),
    '@types': fileURLToPath(new URL('../../../renderer/src/types/index.ts', import.meta.url))
  } },
  test: { environment: 'node', include: ['src/main/mcpServers/__tests__/image-ocr.test.ts', 'src/main/mcpServers/__tests__/system-ocr.test.ts'] }
})
