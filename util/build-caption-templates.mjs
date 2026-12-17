import { bundle } from '@remotion/bundler'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import { stripSourceMapReferences } from './caption-template-sourcemap.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'resources/caption-templates/bundle')
const font = path.join(root, 'resources/fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf')
await fs.access(font)
await bundle({
  entryPoint: path.join(root, 'src/main/mcpServers/caption-templates/remotion/index.tsx'),
  outDir: output,
  publicDir: null,
  rootDir: root,
  // 预览渲染合成复用了渲染进程里的 NodeRenderer，它按 @shared/* 路径别名 import。
  webpackOverride: (config) => ({
    ...config,
    resolve: {
      ...config.resolve,
      alias: { ...config.resolve?.alias, '@shared': path.join(root, 'src/packages/shared') }
    }
  })
})
await fs.mkdir(path.join(output, 'public'), { recursive: true })
await fs.copyFile(font, path.join(output, 'public/NotoSansCJKsc-Regular.otf'))
await fs.copyFile(path.join(root, 'src/main/mcpServers/caption-templates/README.md'), path.join(output, 'CAPTION_TEMPLATES.md'))
const packages = ['remotion-captions-kit', 'remotion-captions-themes', 'remotion-captioneer']
const licenses = await Promise.all(packages.map(async (name) => {
  const directory = path.join(root, 'node_modules', name)
  const metadata = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'))
  return `## ${name} ${metadata.version}\n\n${await fs.readFile(path.join(directory, 'LICENSE'), 'utf8')}`
}))
await fs.writeFile(path.join(output, 'THIRD_PARTY_LICENSES.md'), licenses.join('\n\n'))
await stripSourceMapReferences(output)
console.log(`Caption template bundle: ${output}`)
