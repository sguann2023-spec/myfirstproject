/**
 * 把 remocn 组件用到的 Google 字体按需下载进离线包。
 *
 * 组件里有三种入口：loadFont(style, { weights, subsets })、loadVariableFont(style, { subsets })，
 * 以及 @fontsource/<包名>/<规格>.css 的副作用导入。这里解析每个入口实际请求的 style/weight/subset，
 * 再用 @remotion/google-fonts 的 getInfo() 拿到 gstatic 上的 woff2 地址逐个落盘；解析不出来的维度按“全量”处理。
 *
 * gstatic 现在按 style+subset 发一份可变字体，多个 weight 共用同一个 URL，所以按 src 归并，
 * manifest 里记的是这一份文件覆盖的 weight 区间，运行时按区间注册 FontFace。
 *
 * 输出：resources/remocn/fonts/<ImportName>/<gstatic 文件名>.woff2 与 manifest.json。
 * manifest.unresolved 记录元数据里根本不存在或站点上没有的请求，供上层决定是否删组件。
 *
 * 用法：node util/build-remocn-fonts.mjs [--force]
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const registryDir = path.join(root, 'resources/remocn/registry')
const outDir = path.join(root, 'resources/remocn/fonts')
const FORCE = process.argv.includes('--force')

const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const balanced = (code, openIndex) => {
  let depth = 0
  for (let i = openIndex; i < code.length; i++) {
    if (code[i] === '(') depth++
    else if (code[i] === ')') {
      depth--
      if (depth === 0) return code.slice(openIndex + 1, i)
    }
  }
  return null
}

// 组件里 weights/subsets 常写成 const（LATIN、WEIGHTS）或展开进去，这里按名字回查字面量数组。
const constStrings = (code, name) => {
  const match = code.match(new RegExp(`(?:const|let|var|export const)\\s+${name}\\s*(?::[^=]+)?=\\s*\\[([^\\]]*)\\]`))
  if (!match) return null
  const values = [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((item) => item[1])
  return values.length ? values : null
}

const constObjectStrings = (code, name, key) => {
  const match = code.match(new RegExp(`(?:const|let|var|export const)\\s+${name}\\s*(?::[^=]+)?=\\s*\\{([\\s\\S]*?)\\}`))
  if (!match) return null
  const inner = match[1].match(new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`))
  if (!inner) return null
  const values = [...inner[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((item) => item[1])
  return values.length ? values : null
}

const splitTopLevel = (args) => {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of args) {
    if (char === '(' || char === '[' || char === '{') depth++
    if (char === ')' || char === ']' || char === '}') depth--
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) parts.push(current)
  return parts.map((part) => part.trim())
}

const requests = new Map() // importName → Map(请求签名 → { kind, style, weights, subsets, components:Set })
// @fontsource/<包名>/<规格>.css：包名对应 @remotion/google-fonts 里的 PascalCase 模块名，规格形如 400 / latin-400 / 300-italic。
const FONTSOURCE_IMPORT = /["']@fontsource\/([a-z0-9-]+)\/([a-z0-9-]+)\.css["']/g
const pascal = (name) => name.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('')
const parseFontsourceSpec = (spec) => {
  const parts = spec.split('-')
  const weight = parts.find((part) => /^\d{3}$/.test(part))
  const subset = parts.find((part) => part !== 'italic' && !/^\d{3}$/.test(part))
  return { weight: weight ?? '400', style: parts.includes('italic') ? 'italic' : 'normal', subset: subset ?? null }
}

const addRequest = (importName, signature, request) => {
  if (!requests.has(importName)) requests.set(importName, new Map())
  const bySignature = requests.get(importName)
  if (!bySignature.has(signature)) bySignature.set(signature, { ...request, components: new Set() })
  bySignature.get(signature).components.add(request.component)
}

for (const file of fs.readdirSync(registryDir).filter((name) => name.endsWith('.json.gz'))) {
  const component = file.slice(0, -'.json.gz'.length)
  const entry = JSON.parse(gunzipSync(fs.readFileSync(path.join(registryDir, file))).toString('utf8'))
  const code = stripComments((entry.files || []).map((item) => item.content || '').join('\n'))
  for (const match of code.matchAll(FONTSOURCE_IMPORT)) {
    const pkg = match[1]
    const { weight, style, subset } = parseFontsourceSpec(match[2])
    addRequest(pascal(pkg), JSON.stringify({ kind: 'fontsource', pkg, style, weight, subset }), {
      kind: 'fontsource',
      pkg,
      style,
      weight,
      subset,
      component
    })
  }
  if (!/@remotion\/google-fonts/.test(code)) continue
  const aliases = new Map() // 本地名 → { importName, kind }
  for (const match of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']@remotion\/google-fonts\/([A-Za-z0-9_]+)["']/g)) {
    for (const part of match[1].split(',')) {
      const text = part.trim()
      if (!text) continue
      const [original, local] = text.split(/\s+as\s+/).map((value) => value.trim())
      aliases.set(local || original, { importName: match[2], kind: original })
    }
  }
  for (const [local, { importName, kind }] of aliases) {
    if (kind !== 'loadFont' && kind !== 'loadVariableFont') continue
    for (const match of code.matchAll(new RegExp(`\\b${local}\\s*\\(`, 'g'))) {
      const args = balanced(code, match.index + match[0].length - 1)
      if (args === null) continue
      const parts = splitTopLevel(args)
      const style = parts.length && /^["'`]/.test(parts[0]) ? parts[0].slice(1, -1) : null
      const options = parts.slice(style ? 1 : 0).join(',')
      let weights = null
      let subsets = null
      const weightLiteral = options.match(/weights\s*:\s*\[([^\]]*)\]/)
      if (weightLiteral) {
        const values = [...weightLiteral[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((item) => item[1])
        if (values.length) weights = values
      }
      const weightSpread = options.match(/weights\s*:\s*\[\s*\.\.\.([A-Za-z0-9_$]+)/)
      if (!weights && weightSpread) weights = constStrings(code, weightSpread[1])
      const subsetLiteral = options.match(/subsets\s*:\s*\[([^\]]*)\]/)
      if (subsetLiteral) {
        const values = [...subsetLiteral[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((item) => item[1])
        if (values.length) subsets = values
      }
      for (const spread of options.matchAll(/\.\.\.([A-Za-z0-9_$]+)/g)) {
        const name = spread[1]
        subsets = subsets || constObjectStrings(code, name, 'subsets') || constStrings(code, name)
        weights = weights || constObjectStrings(code, name, 'weights')
      }
      const signature = JSON.stringify({ kind, style, weights, subsets })
      addRequest(importName, signature, { kind, style, weights, subsets, component })
    }
  }
}

await fsp.mkdir(outDir, { recursive: true })
const manifest = {
  note: 'Google font faces bundled for remocn components. file is relative to this manifest; weight is the range one file covers; unicodeRange mirrors @remotion/google-fonts metadata; fontsource is set when the face was requested by an @fontsource/<package> CSS import and must be registered under the plain family name.',
  entries: [],
  unresolved: []
}
const downloaded = new Map() // src → 相对文件名
let bytes = 0

const weightRange = (weights) => {
  const numbers = weights
    .flatMap((weight) => String(weight).split(/\s+/))
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isFinite(value))
  if (!numbers.length) return String(weights[0] ?? '400')
  const min = Math.min(...numbers)
  const max = Math.max(...numbers)
  return min === max ? String(min) : `${min} ${max}`
}

for (const [importName, bySignature] of [...requests.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const allComponents = [...new Set([...bySignature.values()].flatMap((item) => [...item.components]))]
  let info
  try {
    info = require(`@remotion/google-fonts/${importName}`).getInfo()
  } catch (error) {
    manifest.unresolved.push({ importName, reason: `not in @remotion/google-fonts: ${error.message.split('\n')[0]}`, components: allComponents })
    continue
  }
  const faces = []
  for (const request of bySignature.values()) {
    const { kind, components } = request
    const resolved = []
    if (kind === 'fontsource') {
      const { style, weight, subset, pkg } = request
      const bySubset = info.fonts[style]?.[weight]
      if (!bySubset) {
        manifest.unresolved.push({ importName, reason: `no ${style} ${weight} for @fontsource/${pkg}`, components: [...components] })
        continue
      }
      // 规格里没写子集（400.css）时 fontsource 会给出全部子集，这里照做。
      for (const current of subset ? [subset] : Object.keys(bySubset)) {
        const src = bySubset[current]
        if (!src) {
          manifest.unresolved.push({ importName, reason: `no subset ${current} for @fontsource/${pkg} ${weight}`, components: [...components] })
          continue
        }
        resolved.push({ kind: 'static', style, weight, stretch: null, subset: current, unicodeRange: info.unicodeRanges?.[current] || null, src, components, fontsource: pkg })
      }
    } else if (kind === 'loadVariableFont') {
      const { style, subsets } = request
      if (!info.variable) {
        manifest.unresolved.push({ importName, reason: 'no variable font in metadata', components: [...components] })
        continue
      }
      for (const face of info.variable.fontFaces) {
        if (style && face.style !== style) continue
        if (subsets && !subsets.includes(face.subset)) continue
        resolved.push({ kind: 'variable', style: face.style, weight: face.weight, stretch: face.stretch || null, subset: face.subset, unicodeRange: face.unicodeRange, src: face.src, components })
      }
      if (!resolved.length) {
        manifest.unresolved.push({ importName, reason: `no variable face for style=${style} subsets=${JSON.stringify(subsets)}`, components: [...components] })
        continue
      }
    } else {
      const { style, weights, subsets } = request
      const styles = style ? [style] : Object.keys(info.fonts)
      for (const currentStyle of styles) {
        const byWeight = info.fonts[currentStyle]
        if (!byWeight) {
          manifest.unresolved.push({ importName, reason: `no style ${currentStyle}`, components: [...components] })
          continue
        }
        for (const weight of weights || Object.keys(byWeight)) {
          const bySubset = byWeight[weight]
          if (!bySubset) {
            manifest.unresolved.push({ importName, reason: `no weight ${weight} in style ${currentStyle}`, components: [...components] })
            continue
          }
          for (const subset of subsets || Object.keys(bySubset)) {
            const src = bySubset[subset]
            if (!src) {
              manifest.unresolved.push({ importName, reason: `no subset ${subset} for weight ${weight}`, components: [...components] })
              continue
            }
            resolved.push({ kind: 'static', style: currentStyle, weight, stretch: null, subset, unicodeRange: info.unicodeRanges?.[subset] || null, src, components })
          }
        }
      }
    }
    faces.push(...resolved)
  }

  const groups = new Map() // src → faces
  for (const face of faces) {
    if (!groups.has(face.src)) groups.set(face.src, [])
    groups.get(face.src).push(face)
  }
  for (const [src, group] of groups) {
    let file = downloaded.get(src)
    if (!file) {
      file = `${importName}/${path.basename(new URL(src).pathname)}`
      const destination = path.join(outDir, file)
      if (!FORCE && fs.existsSync(destination)) {
        bytes += fs.statSync(destination).size
      } else {
        const response = await fetch(src)
        if (!response.ok) {
          manifest.unresolved.push({ importName, reason: `HTTP ${response.status} for ${src}`, components: [...new Set(group.flatMap((face) => [...face.components]))] })
          continue
        }
        const buffer = Buffer.from(await response.arrayBuffer())
        await fsp.mkdir(path.dirname(destination), { recursive: true })
        await fsp.writeFile(destination, buffer)
        bytes += buffer.length
      }
      downloaded.set(src, file)
    }
    const weight = weightRange(group.map((face) => face.weight))
    const stretch = group.find((face) => face.stretch)?.stretch ?? null
    const kind = group.some((face) => face.kind === 'variable') ? 'variable' : 'static'
    for (const key of new Set(group.map((face) => `${face.style}|${face.subset}|${face.fontsource ?? ''}`))) {
      const [style, subset, pkg] = key.split('|')
      const sample = group.find((face) => face.style === style && face.subset === subset && (face.fontsource ?? '') === pkg)
      manifest.entries.push({ importName, family: info.fontFamily, kind, style, weight, stretch, subset, unicodeRange: sample.unicodeRange ?? null, fontsource: sample.fontsource ?? null, file })
    }
  }
}

manifest.entries.sort((a, b) => `${a.importName}${a.file}${a.style}${a.subset}`.localeCompare(`${b.importName}${b.file}${b.style}${b.subset}`))
await fsp.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

console.log(`families requested: ${requests.size}, bundled: ${new Set(manifest.entries.map((entry) => entry.importName)).size}`)
console.log(`faces bundled: ${manifest.entries.length}, files: ${downloaded.size}, size: ${(bytes / 1024 / 1024).toFixed(2)} MB`)
console.log(`unresolved requests: ${manifest.unresolved.length}`)
for (const item of manifest.unresolved) console.log(`  ${item.importName}: ${item.reason} ← ${item.components.join(', ')}`)
