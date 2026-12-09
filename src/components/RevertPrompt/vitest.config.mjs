import { defineConfig } from 'vitest/config';
import { transformWithEsbuild } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'revert-prompt-jsx',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/(RevertPrompt\/index|VideoDetailTool\/index|MessageItem\/MessageItem|Composer\/ToolArea\/index)\.js$/.test(id.split('?')[0])) return null;
      return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
    },
  }],
  resolve: {
    alias: {
      '@types': fileURLToPath(new URL('../../renderer/src/types/index.ts', import.meta.url)),
      '@renderer': fileURLToPath(new URL('../../renderer/src', import.meta.url)),
      '@main': fileURLToPath(new URL('../../main', import.meta.url)),
      '@shared': fileURLToPath(new URL('../../packages/shared', import.meta.url)),
      '@logger': fileURLToPath(new URL('../../main/services/LoggerService', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    include: [
      'src/components/RevertPrompt/*.test.jsx',
      'src/renderer/src/pages/home/Messages/Tools/MessageAgentTools/__tests__/draftRender*.test.*',
      'src/renderer/src/pages/home/Messages/Tools/MessageAgentTools/__tests__/toolGrouping*.test.*',
      'src/renderer/src/pages/home/Messages/Tools/MessageAgentTools/__tests__/codemode*.test.*',
      'src/renderer/src/pages/home/Messages/Tools/MessageAgentTools/__tests__/searchToolScreen.test.tsx',
      'src/renderer/src/pages/home/Messages/Tools/MessageAgentTools/__tests__/mediaGenerationBilling.test.ts',
      'src/renderer/src/pages/home/Messages/__tests__/MessageTokens.test.tsx',
    ],
  },
});
