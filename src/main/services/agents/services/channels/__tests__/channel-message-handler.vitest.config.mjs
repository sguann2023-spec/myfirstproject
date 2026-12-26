import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@logger': fileURLToPath(new URL('../../../../LoggerService.ts', import.meta.url)),
      '@types': fileURLToPath(new URL('../../../../../../renderer/src/types/index.ts', import.meta.url)),
      '@shared': fileURLToPath(new URL('../../../../../../packages/shared', import.meta.url)),
      '@main/utils/markdownParser': fileURLToPath(new URL('../../../../../utils/markdownParser.ts', import.meta.url)),
      '@main/utils': fileURLToPath(new URL('../../../../../utils/index.ts', import.meta.url))
    }
  },
  test: {
    environment: 'node',
    include: [
      'src/main/services/agents/services/channels/__tests__/ChannelMessageHandler.test.ts',
      'src/main/services/agents/services/channels/adapters/__tests__/WeChatAdapter.test.ts',
      'src/main/services/agents/services/channels/adapters/__tests__/WeChatProtocol.test.ts',
      'src/main/services/agents/services/channels/__tests__/wechatSessionBinding.test.ts',
      'src/main/services/agents/services/channels/__tests__/slashCommands.test.ts',
      'src/main/services/agents/services/__tests__/wechatWorkspaceProtection.test.ts',
      'src/main/services/agents/services/__tests__/workspaceRename.test.ts',
      'src/main/services/agents/services/security/__tests__/ExternalContentGuard.test.ts',
      'src/main/services/agents/services/security/__tests__/OutputSanitizer.test.ts'
    ]
  }
})
