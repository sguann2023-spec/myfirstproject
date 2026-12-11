import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/main/services/agents/services/claudecode/__tests__/pi-fetch.test.ts']
  }
})
