/**
 * 把 remocn 组件里 staticFile() 用到的静态资产从站点补进离线包。
 *
 * 源：https://remocn.dev/<相对路径>（与组件里 staticFile 的路径一一对应）
 * 输出：resources/remocn/assets/<相对路径> 与 resources/remocn/assets/manifest.json
 *
 * 组件里的 staticFile 参数有三种写法：字面量、const 变量、数组/模板串（reel/reel-${i}.jpg）。
 * 这里把组件源码里所有像素材路径的字符串都收集起来，逐个向站点探测，存在的落盘；
 * 站点上没有的记进 manifest.missing，供上层决定是换素材还是删组件。
 *
 * 用法：node util/build-remocn-assets.mjs [--force]
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const registryDir = path.join(root, 'resources/remocn/registry')
const outDir = path.join(root, 'resources/remocn/assets')
const FORCE = process.argv.includes('--force')
const SITE = 'https://remocn.dev'

const ASSET_LITERAL = /^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:jpg|jpeg|png|svg|webp|gif|avif|mp4|webm|mov|mp3|wav|ttf|otf|woff2?)$/i
const TEMPLATE = /^[A-Za-z0-9_][A-Za-z0-9_./-]*\$\{[^}]*\}[A-Za-z0-9_./-]*\.(?:jpg|jpeg|png|svg|webp|gif|avif|mp4|webm|mov|mp3|wav|ttf|otf|woff2?)$/i
const STRING = /["'`]([^"'`\n]+)["'`]/g
const STATIC_FILE_CALL = /staticFile\s*\(\s*(["'`])([^"'`\n]+)\1/g
// 注释里的 staticFile('prisma/symbol-light.svg') 之类不是运行期引用，扫之前先去掉块注释和整行注释。
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// 硬性要求：staticFile() 直接传的字面量必须存在；模板串（reel/reel-${n}.jpg）只要有一个展开命中就算齐。
// 其余长得像素材的字符串（标签名、注释里的例子）只顺手下载，不作为组件完整性判据。
const uses = new Map() // 组件名 → { required: Set, optional: Set, templates: Map<模板串, 展开路径[]> }
for (const file of fs.readdirSync(registryDir).filter((name) => name.endsWith('.json.gz'))) {
  const name = file.slice(0, -'.json.gz'.length)
  const entry = JSON.parse(gunzipSync(fs.readFileSync(path.join(registryDir, file))).toString('utf8'))
  const code = stripComments((entry.files || []).map((item) => item.content || '').join('\n'))
  if (!/staticFile\s*\(/.test(code)) continue
  const required = new Set()
  const optional = new Set()
  const templates = new Map()
  for (const match of code.matchAll(STATIC_FILE_CALL)) {
    const value = match[2].trim()
    if (value.startsWith('http') || value.startsWith('data:') || value.startsWith('/')) continue
    if (ASSET_LITERAL.test(value)) required.add(value)
    else if (TEMPLATE.test(value)) {
      const expanded = []
      for (let index = 0; index <= 15; index++) {
        const expandedPath = value.replace(/\$\{[^}]*\}/g, String(index))
        expanded.push(expandedPath)
        optional.add(expandedPath)
      }
      templates.set(value, expanded)
    }
  }
  for (const match of code.matchAll(STRING)) {
    const value = match[1].trim()
    if (value.startsWith('http') || value.startsWith('data:') || value.startsWith('/')) continue
    if (ASSET_LITERAL.test(value) && !required.has(value)) optional.add(value)
  }
  if (required.size || optional.size) uses.set(name, { required, optional, templates })
}

const all = new Map() // 路径 → 使用它的组件
for (const [name, { required, optional }] of uses) {
  for (const candidate of [...required, ...optional]) {
    if (!all.has(candidate)) all.set(candidate, new Set())
    all.get(candidate).add(name)
  }
}

await fsp.mkdir(outDir, { recursive: true })
const manifest = { note: 'Static assets referenced by remocn components through staticFile(). Paths relative to this file.', files: [], missing: [] }
let downloaded = 0
for (const [asset, owners] of [...all.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const destination = path.join(outDir, asset)
  if (!FORCE && fs.existsSync(destination)) {
    manifest.files.push(asset)
    continue
  }
  let response
  try {
    response = await fetch(`${SITE}/${asset}`)
  } catch (error) {
    manifest.missing.push({ asset, owners: [...owners], reason: String(error) })
    continue
  }
  if (!response.ok) {
    manifest.missing.push({ asset, owners: [...owners], reason: `HTTP ${response.status}` })
    continue
  }
  await fsp.mkdir(path.dirname(destination), { recursive: true })
  await fsp.writeFile(destination, Buffer.from(await response.arrayBuffer()))
  manifest.files.push(asset)
  downloaded++
}

await fsp.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

// 组件级结论：字面量缺一个、或模板串一个展开都没命中，才算补不齐。
const bundled = new Set(manifest.files)
const incomplete = []
for (const [name, { required, templates }] of uses) {
  const missing = [...required].filter((asset) => !bundled.has(asset))
  for (const [template, expanded] of templates) {
    if (!expanded.some((asset) => bundled.has(asset))) missing.push(template)
  }
  if (missing.length) incomplete.push({ name, missing })
}

console.log(`components using staticFile: ${uses.size}`)
console.log(`candidate paths: ${all.size}, downloaded now: ${downloaded}, bundled: ${manifest.files.length}, missing: ${manifest.missing.length}`)
for (const item of manifest.missing) console.log(`  optional miss ${item.asset} (${item.reason}) ← ${item.owners.join(', ')}`)
console.log(`components with unresolved assets: ${incomplete.length}`)
for (const item of incomplete) console.log(`  ${item.name}: ${item.missing.join(', ')}`)
