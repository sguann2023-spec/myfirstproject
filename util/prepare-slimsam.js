const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')

const REPOSITORY = 'Xenova/slimsam-77-uniform'
const REVISION = '5850ab45f587c112167512ffef949107115e26a0'
const FILES = {
  'vision_encoder.onnx': '9f8433273a6750b587779baa0cf5508111001bf7e7acfcf585d370139fd366d0',
  'prompt_encoder_mask_decoder.onnx': 'f4514391764fbd56e08e119060d874ecd7d52994bfb1968af159e12d4943b5bb'
}

async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function download(url, file, redirects = 0) {
  if (redirects > 8) throw new Error('Too many SlimSAM download redirects')
  const response = await new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'VectCut-build' } }, resolve)
    request.setTimeout(60000, () => request.destroy(new Error('SlimSAM download timeout')))
    request.on('error', reject)
  })
  if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
    response.resume()
    return download(new URL(response.headers.location, url).href, file, redirects + 1)
  }
  if (response.statusCode !== 200) {
    response.resume()
    throw new Error(`SlimSAM download HTTP ${response.statusCode}`)
  }
  await pipeline(response, fs.createWriteStream(file))
}

async function prepare(root = process.cwd()) {
  const directory = path.join(root, 'resources', 'slimsam', 'models')
  fs.mkdirSync(directory, { recursive: true })
  const base = (process.env.VECTCUT_MODEL_BASE_URL || 'https://huggingface.co').replace(/\/$/, '')
  for (const [name, hash] of Object.entries(FILES)) {
    const file = path.join(directory, name)
    if (fs.existsSync(file) && await digest(file) === hash) continue
    const temporary = `${file}.download`
    try {
      console.log(`[prepare-slimsam] Downloading ${name}`)
      await download(`${base}/${REPOSITORY}/resolve/${REVISION}/onnx/${name}`, temporary)
      if (await digest(temporary) !== hash) throw new Error(`SlimSAM checksum mismatch: ${name}`)
      fs.renameSync(temporary, file)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  }
  const license = path.join(directory, '..', 'LICENSE-2.0.txt')
  const licenseHash = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
  if (!fs.existsSync(license) || await digest(license) !== licenseHash) {
    const temporary = `${license}.download`
    try {
      await download('https://www.apache.org/licenses/LICENSE-2.0.txt', temporary)
      if (await digest(temporary) !== licenseHash) throw new Error('Apache license checksum mismatch')
      fs.renameSync(temporary, license)
    } finally { fs.rmSync(temporary, { force: true }) }
  }
  console.log(`[prepare-slimsam] Verified models at ${directory}`)
}

if (require.main === module) prepare().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { prepare, FILES, REVISION, REPOSITORY, digest }
