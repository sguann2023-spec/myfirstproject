/**
 * 把各分类已有的 3×3 JPG 九宫格拆成 9 帧循环 GIF，供 # 引用面板悬停预览。
 *
 * 输入：resources/<category>/previews/<id>.jpg（每格左上角带采样时间标签）
 * 输出：resources/<category>/gifs/<id>.gif
 *
 * 用法：
 *   node util/build-reference-gifs.mjs                      # 全量，跳过已存在
 *   node util/build-reference-gifs.mjs --force              # 全量重生成
 *   node util/build-reference-gifs.mjs --category=remocn    # 只处理一个分类
 *   node util/build-reference-gifs.mjs --max-width=200 --colors=64
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

const argValue = (name, fallback) => {
  const found = process.argv.find((entry) => entry.startsWith(`--${name}=`))
  return found ? found.slice(name.length + 3) : fallback
}
const FORCE = process.argv.includes('--force')
const ONLY = argValue('category', '')
const MAX_WIDTH = Number(argValue('max-width', '160'))
const COLORS = Number(argValue('colors', '48'))
const FPS = Number(argValue('fps', '5'))
const CONCURRENCY = Number(argValue('concurrency', '4'))

// 面板里的 12 个分类中，有九宫格的 8 个走 GIF；字体/颜色/美颜在渲染进程实时预览。
const CATEGORIES = [
  'caption-templates',
  'text-animation',
  'text-template',
  'flower-text',
  'media-animation',
  'video-transition',
  'video-effect',
  'remocn'
]

const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const ffmpeg = path.join(root, 'resources', 'ffmpeg', process.platform, process.arch, executable)
if (!fs.existsSync(ffmpeg)) {
  console.error(`Bundled ffmpeg missing: ${ffmpeg}`)
  process.exit(1)
}

const CELL = 'w=floor(iw/3/2)*2:h=floor(ih/3/2)*2'
const crops = Array.from({ length: 9 }, (_, index) => {
  const column = index % 3
  const row = Math.floor(index / 3)
  return `[0:v]crop=${CELL}:x=${column}*floor(iw/3/2)*2:y=${row}*floor(ih/3/2)*2[c${index}]`
})
const filter = [
  ...crops,
  `[c0][c1][c2][c3][c4][c5][c6][c7][c8]concat=n=9:v=1:a=0,scale=min(${MAX_WIDTH}\\,iw):-2:flags=lanczos,setpts=N/(${FPS}*TB),split[s0][s1]`,
  `[s0]palettegen=max_colors=${COLORS}[p]`,
  `[s1][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[o]`
].join(';')

function convert(source, target) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', source,
      '-filter_complex', filter,
      '-map', '[o]',
      '-loop', '0',
      // setpts 让每帧 1/FPS 秒；末帧默认只有 10ms，补成同样时长再循环。
      '-final_delay', String(Math.round(100 / FPS)),
      '-f', 'gif', target
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${path.basename(source)}: ${stderr.trim() || `exit ${code}`}`))
    })
  })
}

const categories = ONLY ? CATEGORIES.filter((category) => category === ONLY) : CATEGORIES
if (!categories.length) {
  console.error(`Unknown category: ${ONLY}. Valid: ${CATEGORIES.join(', ')}`)
  process.exit(1)
}

let generated = 0
let skipped = 0
const failures = []
let bytes = 0

for (const category of categories) {
  const previews = path.join(root, 'resources', category, 'previews')
  const gifs = path.join(root, 'resources', category, 'gifs')
  if (!fs.existsSync(previews)) {
    console.error(`Skip ${category}: ${previews} missing`)
    continue
  }
  await fsp.mkdir(gifs, { recursive: true })
  const sheets = (await fsp.readdir(previews)).filter((name) => name.endsWith('.jpg')).sort()
  const queue = [...sheets]

  const worker = async () => {
    while (queue.length) {
      const sheet = queue.shift()
      const source = path.join(previews, sheet)
      const target = path.join(gifs, `${sheet.slice(0, -4)}.gif`)
      if (!FORCE && fs.existsSync(target)) {
        const [sourceStat, targetStat] = await Promise.all([fsp.stat(source), fsp.stat(target)])
        if (targetStat.mtimeMs >= sourceStat.mtimeMs && targetStat.size > 0) {
          skipped += 1
          bytes += targetStat.size
          continue
        }
      }
      try {
        await convert(source, target)
        generated += 1
        bytes += (await fsp.stat(target)).size
      } catch (error) {
        failures.push(`${category}/${sheet}: ${error.message}`)
        await fsp.rm(target, { force: true })
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
  console.log(`${category}: ${sheets.length} sheets processed`)
}

console.log(`generated=${generated} skipped=${skipped} failed=${failures.length} total=${(bytes / 1024 / 1024).toFixed(1)}MB`)
for (const failure of failures.slice(0, 20)) console.error(`  ${failure}`)
if (failures.length) process.exitCode = 1
