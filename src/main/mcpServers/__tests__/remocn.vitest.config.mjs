import { defineConfig } from 'vitest/config'
import captionConfig from './caption-template.vitest.config.mjs'
export default defineConfig({
  resolve: captionConfig.resolve,
  test: { environment: 'node', include: ['src/main/mcpServers/__tests__/remocn.test.ts'] }
})
