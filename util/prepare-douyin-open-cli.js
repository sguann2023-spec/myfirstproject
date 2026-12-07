const fs = require('fs')
const path = require('path')
const https = require('https')
const crypto = require('node:crypto')
const os = require('node:os')
const { spawnSync } = require('child_process')

const repoRoot = process.cwd()
const cliRoot = path.join(repoRoot, 'resources', 'douyin-open-cli')
const downloadRoot = path.join(cliRoot, '.downloads')

// Pinned release; bump VERSION and the hashes together from the official
// SHA256SUMS-<version> manifest when upgrading.
const VERSION = '1.0.6'
const BASE_URL = 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli'

const DOWNLOADS = {
  darwin: {
    x64: {
      url: `${BASE_URL}/douyin-open-cli-${VERSION}-darwin-amd64.tar.gz`,
      format: 'tar',
      archiveSha256: '772c0750c5eca3d165ce12c616e20619b7b45b9d8f401e08529c9c41c3b4dbdc',
      binarySha256: 'acb8798823956f71c1ce1e05843ccd2198b55a0ad10fc80260918ea5c2cd8f37',
      binaryRelativePath: 'douyin-open-cli'
    },
    arm64: {
      url: `${BASE_URL}/douyin-open-cli-${VERSION}-darwin-arm64.tar.gz`,
      format: 'tar',
      archiveSha256: '2253346c60c2dad7439b85cd9eda75a48d04ed6f0e44ba6f5559789fe6e0df06',
      binarySha256: '58e663349d7500d4ec5552039f18468363b49d011d1bd8b6ee7b2ecca4e267c4',
      binaryRelativePath: 'douyin-open-cli'
    }
  },
  win32: {
    x64: {
      url: `${BASE_URL}/douyin-open-cli-${VERSION}-windows-amd64.zip`,
      format: 'zip',
      archiveSha256: '681a732312156b7ec6ff1990130404237fdf8b604ed50071cf46ac49c08de3d4',
      binarySha256: 'a176a84e46571add6af58aa08f4491780f3f7d88c81a2c56a278c0831ec7b46a',
      binaryRelativePath: 'douyin-open-cli.exe'
    }
  }
}

function parseArgs(argv) {
  const options = { targetPlatform: process.platform, targetArches: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--target-platform') {
      options.targetPlatform = argv[i + 1] || options.targetPlatform
      i += 1
      continue
    }
    if (arg === '--target-arches') {
      options.targetArches = (argv[i + 1] || '').split(',').map((item) => item.trim()).filter(Boolean)
      i += 1
    }
  }
  return options
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true })
}

async function download(url, destination, redirects = 0, retries = 3) {
  if (redirects > 8 || new URL(url).protocol !== 'https:') {
    throw new Error('Unsafe douyin-open-cli download redirect')
  }
  try {
    await new Promise((resolve, reject) => {
      const request = https.get(url, (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume()
          download(new URL(response.headers.location, url).href, destination, redirects + 1).then(resolve).catch(reject)
          return
        }
        if (response.statusCode !== 200) {
          response.resume()
          reject(new Error(`Download failed with status ${response.statusCode}: ${url}`))
          return
        }
        const file = fs.createWriteStream(destination)
        response.pipe(file)
        file.on('finish', () => file.close(resolve))
        file.on('error', (error) => file.close(() => reject(error)))
      })
      request.setTimeout(120000, () => request.destroy(new Error('douyin-open-cli download timed out')))
      request.on('error', reject)
    })
  } catch (error) {
    if (retries > 0) {
      console.warn(`[prepare-douyin-open-cli] Download failed, retrying (${retries} left): ${error.message}`)
      await new Promise(resolve => setTimeout(resolve, 5000))
      return download(url, destination, redirects, retries - 1)
    }
    throw error
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) {
    console.error(`[prepare-douyin-open-cli] Failed to launch ${command}:`, result.error)
    process.exit(1)
  }
  if (result.status !== 0) {
    console.error(`[prepare-douyin-open-cli] ${command} exited with code ${result.status}`)
    process.exit(result.status || 1)
  }
}

function extract(archivePath, destination, format) {
  fs.rmSync(destination, { recursive: true, force: true })
  ensureDir(destination)
  if (format === 'tar') {
    run('tar', ['-xzf', archivePath, '-C', destination])
    return
  }
  if (process.platform === 'win32') {
    run('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`
    ])
    return
  }
  run('ditto', ['-x', '-k', archivePath, destination])
}

function collectTargets(targetPlatform, targetArches) {
  if (targetArches && targetArches.length > 0) return targetArches
  if (targetPlatform === 'darwin') return ['x64', 'arm64']
  if (targetPlatform === 'win32') return ['x64']
  throw new Error(`Unsupported target platform: ${targetPlatform}`)
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

function binaryNameFor(platform) {
  return platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli'
}

function validateNative(binary, platform, arch) {
  if (platform !== process.platform || arch !== process.arch) return
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true })
  if (result.error || result.status !== 0) throw new Error(`douyin-open-cli validation failed: ${result.error || result.stderr}`)
  if (!new RegExp(`douyin-open-cli version ${VERSION.replace(/\./g, '\\.')}\\b`).test(result.stdout)) {
    throw new Error(`Unexpected douyin-open-cli version: ${result.stdout}`)
  }
}

async function prepareTarget(platform, arch, config) {
  const destination = path.join(cliRoot, platform, arch)
  const binaryPath = path.join(destination, binaryNameFor(platform))
  const archiveDir = path.join(downloadRoot, platform, arch)
  const archivePath = path.join(archiveDir, path.basename(new URL(config.url).pathname))
  ensureDir(destination)
  ensureDir(archiveDir)
  if (fs.existsSync(binaryPath) && sha256(binaryPath) === config.binarySha256) {
    validateNative(binaryPath, platform, arch)
    console.log(`[prepare-douyin-open-cli] Verified ${VERSION}: ${binaryPath}`)
    return
  }
  if (!fs.existsSync(archivePath) || sha256(archivePath) !== config.archiveSha256) {
    console.log(`[prepare-douyin-open-cli] Downloading ${config.url}`)
    await download(config.url, archivePath)
  }
  if (sha256(archivePath) !== config.archiveSha256) throw new Error('douyin-open-cli archive SHA256 mismatch')
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'vectcut-douyin-open-cli-'))
  try {
    extract(archivePath, stage, config.format)
    const stagedBinary = path.join(stage, config.binaryRelativePath)
    if (!fs.existsSync(stagedBinary) || sha256(stagedBinary) !== config.binarySha256) {
      throw new Error('douyin-open-cli binary SHA256 mismatch')
    }
    if (platform !== 'win32') fs.chmodSync(stagedBinary, 0o755)
    validateNative(stagedBinary, platform, arch)
    const next = `${binaryPath}.next`
    fs.copyFileSync(stagedBinary, next)
    if (platform !== 'win32') fs.chmodSync(next, 0o755)
    fs.renameSync(next, binaryPath)
    fs.writeFileSync(path.join(destination, 'douyin-open-cli.build.json'), JSON.stringify({
      version: VERSION, platform, arch, url: config.url, archiveSha256: config.archiveSha256, binarySha256: config.binarySha256
    }, null, 2))
    console.log(`[prepare-douyin-open-cli] Installed verified ${VERSION}: ${binaryPath}`)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const platformConfigs = DOWNLOADS[options.targetPlatform]
  if (!platformConfigs) {
    console.log('[prepare-douyin-open-cli] Skip unsupported target platform:', options.targetPlatform)
    process.exit(0)
  }
  for (const arch of collectTargets(options.targetPlatform, options.targetArches)) {
    const config = platformConfigs[arch]
    if (!config) {
      console.error(`[prepare-douyin-open-cli] No binary config for ${options.targetPlatform}/${arch}`)
      process.exit(1)
    }
    await prepareTarget(options.targetPlatform, arch, config)
  }
}

if (require.main === module) main().catch((error) => {
  console.error('[prepare-douyin-open-cli] Failed:', error)
  process.exit(1)
})

module.exports = { VERSION, DOWNLOADS, collectTargets, sha256, binaryNameFor, validateNative, prepareTarget }