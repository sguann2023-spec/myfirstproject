import { fileURLToPath } from 'node:url';
import { defineConfig, transformWithEsbuild } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('../../../', import.meta.url)),
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../../packages/shared', import.meta.url)),
    },
  },
  plugins: [{
    name: 'chat-history-list-jsx',
    enforce: 'pre',
    transform(code, id) {
      if (/\/ChatHistoryList\.js$/.test(id.split('?')[0])) {
        return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
      }
    },
  }],
  test: {
    environment: 'jsdom',
    include: ['src/components/ChatHistoryList/ChatHistoryList.test.jsx'],
  },
});
