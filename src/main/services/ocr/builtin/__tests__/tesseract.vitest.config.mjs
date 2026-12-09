import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@logger': fileURLToPath(new URL('../../../LoggerService.ts', import.meta.url)),
      '@main': fileURLToPath(new URL('../../../../', import.meta.url)),
      '@shared': fileURLToPath(new URL('../../../../../packages/shared/', import.meta.url)),
      '@types': fileURLToPath(new URL('../../../../../renderer/src/types/index.ts', import.meta.url))
    }
  },
  test: {
    environment: 'node',
    include: ['src/main/services/ocr/builtin/__tests__/TesseractService.test.ts']
  }
})
