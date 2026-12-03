import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { transformWithEsbuild } from 'vite';

// tsconfig 的 @shared/* 依次落在三个目录，vite alias 不支持多候选，这里按序解析。
const sharedRoots = ['src/packages/shared', 'src/renderer/src/shared', 'src/shared'];
const sharedAlias = {
  name: 'shared-alias',
  enforce: 'pre',
  resolveId(source) {
    if (!source.startsWith('@shared/')) return null;
    const rel = source.slice('@shared/'.length);
    for (const root of sharedRoots) {
      for (const suffix of ['.ts', '.tsx', '.js', '/index.ts']) {
        const candidate = resolve(process.cwd(), root, rel + suffix);
        if (existsSync(candidate)) return candidate;
      }
    }
    return null;
  },
};

export default defineConfig({
  plugins: [sharedAlias, { name: 'history-jsx', enforce: 'pre', transform(code, id) {
    if (id.split('?')[0].endsWith('/ChatHistoryList/ChatHistoryList.js')) {
      return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
    }
  } }],
  test: { environment: 'jsdom', include: ['src/components/ChatHistoryList/*.test.jsx'] },
});
