/**
 * 把 # 引用面板需要的预设目录快照成 resources/reference-catalog.json。
 *
 * 目录本体是 TS 模块（部分还带 tsx 配方），主进程不宜为了列目录把它们全部打包进 ipc；
 * 这里用 esbuild 打成临时 ESM 读一次，只留展示字段，运行时由主进程补上预览路径。
 *
 * 用法：node util/build-reference-catalog.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const nodeRequire = createRequire(import.meta.url)
const viteRequire = createRequire(nodeRequire.resolve('vite'))
const esbuild = viteRequire('esbuild')

// 临时产物必须落在工程内，否则 node 解析不到 zod 等裸依赖。
const helperDir = path.join(root, 'node_modules', '.cache')
fs.mkdirSync(helperDir, { recursive: true })
const helperOut = path.join(helperDir, `reference-catalog-${process.pid}.mjs`)
await build({
  stdin: {
    contents: [
      `export { TEMPLATES } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/caption-templates/catalog.ts'))};`,
      `export { TEXT_ANIMATIONS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/text-animations/catalog/index.ts'))};`,
      `export { TITLE_TEMPLATE_PRESETS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/title-templates/model.ts'))};`,
      `export { FLOWER_TEXT_PRESETS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/flower-text/model.ts'))};`,
      `export { MEDIA_ANIMATIONS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/media-animations/model.ts'))};`,
      `export { VIDEO_TRANSITIONS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/video-transitions/model.ts'))};`,
      `export { VIDEO_EFFECTS } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/video-effects/model.ts'))};`,
      `export { published } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/reviewed-presets.ts'))};`
    ].join('\n'),
    resolveDir: root,
    loader: 'ts'
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  loader: { '.tsx': 'tsx' },
  outfile: helperOut,
  logLevel: 'error'
})

try {
  const models = await import(pathToFileURL(helperOut).href)
  const remocnIndex = JSON.parse(fs.readFileSync(path.join(root, 'resources/remocn/index.json'), 'utf8')).components
  const remocnTitles = new Map(
    JSON.parse(fs.readFileSync(path.join(root, 'resources/remocn/catalog.json'), 'utf8')).components
      .map((component) => [component.name, component.title])
  )
  const effectItem = (effect) => ({ id: effect.id, name: effect.name, nameEn: effect.english, tags: effect.tags })

  const catalog = {
    version: 1,
    categories: {
      caption: models.TEMPLATES.map((template) => ({ id: template.id, name: template.name_zh, nameEn: template.name })),
      remocn: remocnIndex
        .filter((component) => component.preview_image_path)
        .map((component) => {
          const title = remocnTitles.get(component.name) || component.name
          return { id: component.name, name: title, nameEn: title, tags: [component.section] }
        }),
      textAnimation: models.TEXT_ANIMATIONS.map((animation) => ({
        id: animation.id, name: animation.name_zh, nameEn: animation.name_en, tags: [animation.category]
      })),
      textTemplate: models.TITLE_TEMPLATE_PRESETS
        .filter((preset) => models.published.title.has(preset.id))
        .map((preset) => ({ id: preset.id, name: preset.name, nameEn: preset.english, tags: preset.tags })),
      flower: models.FLOWER_TEXT_PRESETS
        .filter((preset) => models.published.flower.has(preset.id))
        .map((preset) => ({ id: preset.id, name: preset.name, nameEn: preset.english, tags: preset.tags })),
      // 循环是面板分组，不是新的配方槽位；保留 combo: 前缀用于插入和查找预览。
      mediaAnimation: models.MEDIA_ANIMATIONS.map(({ id, name, category, behavior }) => ({
        id, name, tags: [category === 'combo' && behavior === 'repeat' ? 'loop' : category]
      })),
      transition: models.VIDEO_TRANSITIONS.map((transition) => ({
        id: transition.id, name: transition.name, nameEn: transition.english, tags: transition.tags
      })),
      effect: models.VIDEO_EFFECTS.filter((effect) => effect.category === 'scene').map(effectItem),
      characterEffect: models.VIDEO_EFFECTS.filter((effect) => effect.category === 'character').map(effectItem)
    }
  }

  const target = path.join(root, 'resources/reference-catalog.json')
  fs.writeFileSync(target, `${JSON.stringify(catalog)}\n`)
  for (const [key, items] of Object.entries(catalog.categories)) console.log(`${key}: ${items.length}`)
  console.log(`wrote ${path.relative(root, target)}`)
} finally {
  fs.rmSync(helperOut, { force: true })
}
