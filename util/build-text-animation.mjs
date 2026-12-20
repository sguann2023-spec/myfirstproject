import { bundle } from '@remotion/bundler'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'resources/text-animation/bundle')
const font = path.join(root, 'resources/fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf')
await fs.access(font)
await bundle({
  entryPoint: path.join(root, 'src/main/mcpServers/text-animations/remotion/index.tsx'),
  outDir: output,
  publicDir: null,
  rootDir: root
})
await fs.mkdir(path.join(output, 'public'), { recursive: true })
await fs.copyFile(font, path.join(output, 'public/NotoSansCJKsc-Regular.otf'))
console.log(`Text animation bundle: ${output}`)
