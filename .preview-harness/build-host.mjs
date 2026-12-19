import fs from 'node:fs/promises'
import path from 'node:path'
import * as esbuild from 'esbuild'
import less from 'less'

const root = process.cwd()
const lessPlugin = {
  name: 'less',
  setup(build) {
    build.onLoad({ filter: /\.less$/ }, async (args) => {
      const source = await fs.readFile(args.path, 'utf8')
      const result = await less.render(source, { filename: args.path })
      return { contents: result.css, loader: 'css' }
    })
  }
}

await esbuild.build({
  entryPoints: [path.join(root, '.preview-harness/react-host.jsx')],
  outfile: path.join(root, 'out/harness-react/host.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  loader: { '.js': 'jsx', '.png': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl' },
  alias: {
    '@logger': path.join(root, '.preview-harness/logger-stub.js'),
    '@renderer': path.join(root, 'src/renderer/src')
  },
  plugins: [lessPlugin],
  logLevel: 'info'
})