import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: { alias: {
    '@renderer': resolve('src/renderer/src'),
    '@types': resolve('src/renderer/src/types'),
    '@shared': resolve('src/packages/shared'),
    '@logger': resolve('src/renderer/src/services/LoggerService')
  } },
  test: {
    environment: 'jsdom',
    include: [
      'src/renderer/src/utils/__tests__/imageBlock.test.ts',
      'src/renderer/src/services/db/__tests__/DexieMessageDataSource.test.ts'
    ]
  }
})