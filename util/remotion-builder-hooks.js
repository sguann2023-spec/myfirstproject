const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { assertArchitecture, readRegular, sha256 } = require('./ffprobe-integrity')

const MACHO_64 = 0xfeedfacf
const DYLIB_LOAD_COMMANDS = new Set([0x0c, 0x20, 0x80000018, 0x8000001f])

function linkedDylibs(file) {
  const data = readRegular(file)
  if (data.length < 32 || data.readUInt32LE(0) !== MACHO_64) throw new Error(`Expected 64-bit Mach-O: ${file}`)
  const names = []
  let offset = 32
  for (let index = data.readUInt32LE(16); index > 0; index -= 1) {
    if (offset + 8 > data.length) throw new Error(`Truncated Mach-O load commands: ${file}`)
    const command = data.readUInt32LE(offset)
    const size = data.readUInt32LE(offset + 4)
    if (size < 8 || offset + size > data.length) throw new Error(`Truncated Mach-O load command: ${file}`)
    if (DYLIB_LOAD_COMMANDS.has(command)) {
      const start = offset + data.readUInt32LE(offset + 8)
      const end = data.indexOf(0, start)
      if (start > offset + size || end < 0 || end > offset + size) throw new Error(`Invalid dylib name: ${file}`)
      names.push(data.toString('utf8', start, end))
    }
    offset += size
  }
  return names
}

function platformOf(context) {
  return context.electronPlatformName === 'mas' ? 'darwin' : context.electronPlatformName
}

function archesFor(context) {
  const platform = platformOf(context)
  // Each Mac app carries only the compositor slice matching its own architecture.
  if (platform === 'darwin') {
    if ([1, 'x64'].includes(context.arch)) return ['x64']
    if ([3, 'arm64'].includes(context.arch)) return ['arm64']
    throw new Error(`Unsupported Remotion target: ${platform}/${context.arch}`)
  }
  if (platform === 'win32' && [1, 'x64'].includes(context.arch)) return ['x64']
  throw new Error(`Unsupported Remotion target: ${platform}/${context.arch}`)
}

function packageName(platform, arch) {
  return `@remotion/compositor-${platform}-${arch}${platform === 'win32' ? '-msvc' : ''}`
}

function sourceDirectory(context, arch) {
  return path.join(context.packager.projectDir, 'node_modules', packageName(platformOf(context), arch))
}

function requiredFiles(platform) {
  const executables = ['remotion', 'ffmpeg', 'ffprobe'].map(name => platform === 'win32' ? `${name}.exe` : name)
  const libraries = platform === 'darwin'
    ? ['avcodec', 'avdevice', 'avfilter', 'avformat', 'avutil', 'swresample', 'swscale'].map(name => `lib${name}.dylib`)
    : ['avcodec-61.dll', 'avdevice-61.dll', 'avfilter-10.dll', 'avformat-61.dll', 'avutil-59.dll', 'swresample-5.dll', 'swscale-8.dll', 'libgcc_s_seh-1.dll', 'libssp-0.dll', 'libstdc++-6.dll', 'libvpx-1.dll', 'libwinpthread-1.dll', 'msvcr100.dll', 'zlib1.dll']
  return { executables, libraries }
}

function verify(directory, platform, arch, version) {
  try {
    const metadata = JSON.parse(readRegular(path.join(directory, 'package.json')))
    if (metadata.name !== packageName(platform, arch) || metadata.version !== version) {
      throw new Error(`Package/version mismatch: expected ${packageName(platform, arch)}@${version}`)
    }
    const { executables, libraries } = requiredFiles(platform)
    for (const file of [...executables, ...libraries, 'LICENSE.md']) {
      const fullPath = path.join(directory, file)
      const bytes = readRegular(fullPath)
      if (!bytes.length) throw new Error(`Empty file: ${file}`)
      if (executables.includes(file)) {
        assertArchitecture(bytes, platform, arch)
        if (platform === 'darwin' && !(fs.statSync(fullPath).mode & 0o111)) throw new Error(`Not executable: ${file}`)
      }
    }
  } catch (error) {
    throw new Error(`Invalid Remotion compositor ${platform}/${arch} at ${directory}: ${error.message}`)
  }
}

function versionOf(context) {
  return JSON.parse(fs.readFileSync(path.join(context.packager.projectDir, 'package.json'), 'utf8')).dependencies['@remotion/renderer']
}

async function beforePack(context) {
  const platform = platformOf(context)
  for (const arch of archesFor(context)) verify(sourceDirectory(context, arch), platform, arch, versionOf(context))
}

// Remotion links its companion dylibs by bare name and relies on the process cwd plus
// DYLD_LIBRARY_PATH, both of which dyld refuses inside a hardened (notarized) program.
// Point the packaged binaries at their own directory before the app is signed.
function rewriteDarwinInstallNames(directory) {
  const { executables, libraries } = requiredFiles('darwin')
  for (const file of [...executables, ...libraries]) {
    const fullPath = path.join(directory, file)
    if (!fs.existsSync(fullPath)) continue
    const bare = linkedDylibs(fullPath).filter(name => libraries.includes(name))
    if (!bare.length) continue
    for (const name of bare) {
      execFileSync('install_name_tool', ['-change', name, `@loader_path/${name}`, fullPath], { stdio: 'ignore' })
    }
    if (linkedDylibs(fullPath).some(name => libraries.includes(name))) {
      throw new Error(`Failed to rewrite dylib install names: ${fullPath}`)
    }
    execFileSync('codesign', ['--force', '--sign', '-', fullPath], { stdio: 'ignore' })
  }
}

// The renderer resolves the compositor through node_modules when the distributed
// copy is absent, and that unpacked copy is signed and shipped the same way.
function unpackedDarwinDirectories(resources) {
  const scope = path.join(resources, 'app.asar.unpacked', 'node_modules', '@remotion')
  return ['arm64', 'x64'].map(arch => path.join(scope, `compositor-darwin-${arch}`)).filter(directory => fs.existsSync(directory))
}

async function afterPack(context) {
  await beforePack(context)
  const platform = platformOf(context)
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  for (const arch of archesFor(context)) {
    const destination = path.join(resources, 'resources', 'remotion', 'compositor', platform, arch)
    verify(destination, platform, arch, versionOf(context))
    const { executables, libraries } = requiredFiles(platform)
    for (const file of [...executables, ...libraries, 'package.json', 'LICENSE.md']) {
      if (sha256(readRegular(path.join(destination, file))) !== sha256(readRegular(path.join(sourceDirectory(context, arch), file)))) {
        throw new Error(`Remotion compositor SHA256 mismatch: ${path.join(destination, file)}`)
      }
    }
    if (platform === 'darwin') rewriteDarwinInstallNames(destination)
  }
  if (platform === 'darwin') {
    for (const directory of unpackedDarwinDirectories(resources)) rewriteDarwinInstallNames(directory)
  }
}

module.exports = { beforePack, afterPack, verify, requiredFiles, packageName, archesFor }
