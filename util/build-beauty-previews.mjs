/**
 * 用本地美颜 worker 对演示人像生成各档美颜模版的预览图。
 *
 * 输入：resources/opencv/beauty/demo.jpg、resources/opencv/beauty/presets.json
 * 输出：resources/opencv/beauty/previews/<id>.jpg
 *
 * 用法：node util/build-beauty-previews.mjs [--force]
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const FORCE = process.argv.includes('--force')

const beauty = path.join(root, 'resources', 'opencv', 'beauty')
const demo = path.join(beauty, 'demo.jpg')
const worker = path.join(beauty, 'retouch.py')
const previews = path.join(beauty, 'previews')
const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const ffmpeg = path.join(root, 'resources', 'ffmpeg', process.platform, process.arch, executable)
const python = path.join(
  root, 'resources', 'python',
  ...(process.platform === 'win32' ? [process.arch, 'python', 'python.exe'] : ['darwin', process.arch, 'python', 'bin', 'python3'])
)
for (const required of [demo, worker, ffmpeg, python]) {
  if (!fs.existsSync(required)) {
    console.error(`Missing required file: ${required}`)
    process.exit(1)
  }
}

const WIDTH = 720
const HEIGHT = 720
const FRAME_BYTES = WIDTH * HEIGHT * 3

function run(command, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const stdout = []
    let stderr = ''
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(stdout), stderr })
      else reject(new Error(`${path.basename(command)}: ${stderr.trim() || `exit ${code}`}`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

const { presets } = JSON.parse(await fsp.readFile(path.join(beauty, 'presets.json'), 'utf8'))
await fsp.mkdir(previews, { recursive: true })

const decoded = await run(ffmpeg, [
  '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', demo,
  '-vf', `scale=${WIDTH}:${HEIGHT}`, '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1'
])
if (decoded.stdout.length !== FRAME_BYTES) {
  console.error(`Unexpected decoded frame size: ${decoded.stdout.length}`)
  process.exit(1)
}

for (const preset of presets) {
  const target = path.join(previews, `${preset.id}.jpg`)
  if (!FORCE && fs.existsSync(target)) continue
  const filtered = await run(python, ['-I', worker, String(WIDTH), String(HEIGHT), String(preset.smooth), String(preset.brighten)], decoded.stdout)
  if (filtered.stdout.length !== FRAME_BYTES) throw new Error(`${preset.id}: worker returned ${filtered.stdout.length} bytes`)
  const stats = filtered.stderr.match(/^BEAUTY_RESULT (.+)$/m)?.[1]
  await run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-video_size', `${WIDTH}x${HEIGHT}`, '-i', 'pipe:0',
    '-q:v', '3', target
  ], filtered.stdout)
  console.log(`${preset.id}: ${stats || 'no stats'}`)
}
