import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@logger': fileURLToPath(new URL('../../../../LoggerService.ts', import.meta.url)),
      '@main': fileURLToPath(new URL('../../../../../', import.meta.url)),
      '@shared': fileURLToPath(new URL('../../../../../../packages/shared/', import.meta.url)),
      '@types': fileURLToPath(new URL('../../../../../../renderer/src/types/index.ts', import.meta.url))
    }
  },
  test: {
    environment: 'node',
    include: [
      'src/main/services/agents/services/channels/__tests__/wechatDesktopRelay.test.ts',
      'src/main/services/agents/services/channels/__tests__/sessionStreamIpc.test.ts'
    ]
  }
})
