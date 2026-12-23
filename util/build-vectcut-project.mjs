import { bundle } from '@remotion/bundler'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import { stripSourceMapReferences } from './caption-template-sourcemap.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'resources/vectcut-project/bundle')
await bundle({
  entryPoint: path.join(root, 'src/main/mcpServers/vectcut-project/remotion/root.tsx'),
  outDir: output,
  publicDir: null,
  rootDir: root,
  // Match the Electron renderer: project layers can use JSX without importing React.
  webpackOverride: (config) => ({
    ...config,
    module: {
      ...config.module,
      rules: config.module.rules.map((rule) => !Array.isArray(rule.use) ? rule : ({
        ...rule,
        use: rule.use.map((entry) => typeof entry === 'object' && entry.loader?.includes('/esbuild-loader/')
          ? { ...entry, options: { ...entry.options, jsx: 'automatic' } }
          : entry)
      }))
    }
  })
})
// bundler 会把仓库的 public 目录整体拷进来；字体在运行时按 URL 加载，这里全部清掉。
await fs.rm(path.join(output, 'public'), { recursive: true, force: true })
await stripSourceMapReferences(output)
console.log(`VectCut project bundle: ${output}`)