import path from 'node:path'
import vm from 'node:vm'
import fs from 'node:fs/promises'

// Packaged builds ship no *.map files, and @remotion/renderer's prepareServer reads the map
// referenced by bundle.js synchronously, so a dangling reference fails every render.
const SOURCE_MAP_REFERENCE = /\/\/[#@][ \t]*sourceMappingURL=[^\s'"]*[ \t]*$/gm

export async function stripSourceMapReferences(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      await stripSourceMapReferences(target)
      continue
    }
    if (!entry.name.endsWith('.js')) continue
    const source = await fs.readFile(target, 'utf8')
    const stripped = source.replace(SOURCE_MAP_REFERENCE, '')
    if (stripped === source) continue
    new vm.Script(stripped, { filename: target })
    await fs.writeFile(target, stripped)
  }
}
