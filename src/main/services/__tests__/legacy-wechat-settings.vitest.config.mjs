import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: {
    '@logger': fileURLToPath(new URL('../LoggerService.ts', import.meta.url)),
    '@main': fileURLToPath(new URL('../../', import.meta.url)),
    '@shared': fileURLToPath(new URL('../../../packages/shared/', import.meta.url))
  } },
  test: { environment: 'jsdom', include: [
    'src/main/services/__tests__/LegacyWeChatSettingsIpc.test.ts',
    'src/main/services/__tests__/LegacyWeChatSettingsBridge.test.ts',
    'src/main/services/agents/services/channels/adapters/__tests__/WeChatAdapter.test.ts',
    'src/main/services/agents/services/channels/adapters/__tests__/WeChatProtocol.test.ts',
    'src/page/SettingPage/SettingPage.test.jsx',
    'src/components/WeChatSettings/WeChatSettings.test.jsx'
  ] }
})
