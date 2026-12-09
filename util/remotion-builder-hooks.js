const fs = require('node:fs')
const path = require('node:path')
const { assertArchitecture, readRegular, sha256 } = require('./ffprobe-integrity')

function platformOf(context) {
  return context.electronPlatformName === 'mas' ? 'darwin' : context.electronPlatformName
}

function archesFor(context) {
  const platform = platformOf(context)
  // Both Mac slices ship at distinct paths, including in single-arch apps.
  if (platform === 'darwin' && [1, 3, 4, 'x64', 'arm64', 'universal'].includes(context.arch)) return ['x64', 'arm64']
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

async function afterPack(context) {
  await beforePack(context)
  const platform = platformOf(context)
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  for (const arch of archesFor(context)) {
    const destination = path.join(resources, 'resources', 'remotion', 'compositor', platform, arch)
    verify(destination, platform, arch, versionOf(context))
    // Universal inputs are already signed; codesign can change native bytes.
    if ([4, 'universal'].includes(context.arch)) continue
    const { executables, libraries } = requiredFiles(platform)
    for (const file of [...executables, ...libraries, 'package.json', 'LICENSE.md']) {
      if (sha256(readRegular(path.join(destination, file))) !== sha256(readRegular(path.join(sourceDirectory(context, arch), file)))) {
        throw new Error(`Remotion compositor SHA256 mismatch: ${path.join(destination, file)}`)
      }
    }
  }
}

module.exports = { beforePack, afterPack, verify, requiredFiles, packageName }
