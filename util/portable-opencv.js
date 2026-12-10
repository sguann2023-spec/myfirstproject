const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { assertArchitecture } = require('./ffprobe-integrity')

const TARGETS = {
  'win32/x64': { python: '3.14', platform: 'win_amd64', opencv: '4.13.0.92', numpy: '2.3.5', onnxruntime: '1.32.0' },
  'darwin/x64': { python: '3.12', platform: 'macosx_13_0_x86_64', opencv: '4.12.0.88', numpy: '2.2.6', onnxruntime: '1.23.2' },
  'darwin/arm64': { python: '3.12', platform: 'macosx_13_0_arm64', opencv: '4.12.0.88', numpy: '2.2.6', onnxruntime: '1.23.2' }
}
const DEPENDENCIES = ['flatbuffers==25.12.19', 'packaging==24.2', 'protobuf==6.33.0',
  'coloredlogs==15.0.1', 'humanfriendly==10.0', 'sympy==1.14.0', 'mpmath==1.3.0']
const SMOKE = 'import cv2, numpy as np, onnxruntime as ort; from importlib.metadata import version; assert version("opencv-python-headless") == "OPENCV"; assert np.__version__ == "NUMPY"; assert ort.__version__ == "ORT"; assert "CPUExecutionProvider" in ort.get_available_providers(); a=np.zeros((8,8,3),dtype=np.uint8); assert cv2.cvtColor(a,cv2.COLOR_BGR2GRAY).shape==(8,8); print("OpenCV",cv2.__version__,"NumPy",np.__version__,"ONNX Runtime",ort.__version__)'

function targetFor(platform, arch) {
  const target = TARGETS[`${platform}/${arch}`]
  if (!target) throw new Error(`Unsupported OpenCV target: ${platform}/${arch}`)
  return target
}

function run(python, args) {
  const result = spawnSync(python, args, { stdio: 'inherit', env: { ...process.env, PYTHONNOUSERSITE: '1' } })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`OpenCV preparation failed (${result.status}): ${python}`)
}

function installArgs(target, sitePackages) {
  return ['-I', '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check', '--no-cache-dir',
    '--index-url', process.env.VECTCUT_PYPI_INDEX_URL || 'https://pypi.org/simple', '--timeout', '60', '--retries', '2',
    '--only-binary=:all:', '--no-deps', '--upgrade', '--target', sitePackages,
    '--platform', target.platform, '--python-version', target.python,
    '--implementation', 'cp', '--abi', `cp${target.python.replace('.', '')}`, '--abi', 'abi3',
    `opencv-python-headless==${target.opencv}`, `numpy==${target.numpy}`,
    `onnxruntime==${target.onnxruntime}`, ...DEPENDENCIES]
}

function installed(sitePackages, requirement) {
  const [name, version] = requirement.split('==')
  const metadata = path.join(sitePackages, `${name.replace(/-/g, '_')}-${version}.dist-info`, 'METADATA')
  return fs.existsSync(metadata) && fs.readFileSync(metadata, 'utf8').split(/\r?\n/).includes(`Version: ${version}`)
}

function verify(python, target) {
  run(python, ['-I', '-c', SMOKE.replace('OPENCV', target.opencv).replace('NUMPY', target.numpy).replace('ORT', target.onnxruntime)])
}

function assertExtensionArchitecture(data, platform, arch) {
  if (platform === 'win32') return assertArchitecture(data, platform, arch)
  if (platform !== 'darwin' || data.length < 32) throw new Error('Invalid OpenCV Mach-O extension')
  const magic = data.readUInt32BE(0)
  const read = magic === 0xcffaedfe ? at => data.readUInt32LE(at)
    : magic === 0xfeedfacf ? at => data.readUInt32BE(at) : null
  // Wheels contain thin MH_DYLIB/MH_BUNDLE files, not MH_EXECUTE binaries.
  if (!read || ![6, 8].includes(read(12))) throw new Error('Expected Mach-O dynamic extension')
  const cpu = read(4)
  const expected = { x64: 0x01000007, arm64: 0x0100000c }[arch]
  if (!expected || cpu !== expected) throw new Error(`OpenCV architecture mismatch: ${platform}/${arch}`)
}

function validateInstall(sitePackages, platform, arch) {
  const target = targetFor(platform, arch)
  for (const requirement of DEPENDENCIES) {
    if (!installed(sitePackages, requirement)) throw new Error(`Missing portable ONNX dependency: ${requirement}`)
  }
  for (const [name, version] of [['opencv_python_headless', target.opencv], ['numpy', target.numpy], ['onnxruntime', target.onnxruntime]]) {
    const metadata = path.join(sitePackages, `${name}-${version}.dist-info`, 'METADATA')
    if (!fs.existsSync(metadata) || !fs.readFileSync(metadata, 'utf8').split(/\r?\n/).includes(`Version: ${version}`)) {
      throw new Error(`Missing or incorrect ${name} metadata for ${platform}/${arch}`)
    }
  }
  const suffix = platform === 'win32' ? '.pyd' : '.so'
  const cvDirectory = path.join(sitePackages, 'cv2')
  const numpyDirectory = path.join(sitePackages, 'numpy', '_core')
  for (const [directory, prefix] of [[cvDirectory, 'cv2'], [numpyDirectory, '_multiarray_umath'],
    [path.join(sitePackages, 'onnxruntime', 'capi'), 'onnxruntime_pybind11_state']]) {
    const binary = fs.readdirSync(directory).find(name => name.startsWith(prefix) && name.endsWith(suffix))
    if (!binary) throw new Error(`Missing ${prefix} native extension for ${platform}/${arch}`)
    assertExtensionArchitecture(fs.readFileSync(path.join(directory, binary)), platform, arch)
  }
}

function prepare({ installer, python, sitePackages, platform, arch }) {
  const target = targetFor(platform, arch)
  const marker = path.join(sitePackages, 'vectcut-opencv.json')
  const fingerprint = JSON.stringify({ target, dependencies: DEPENDENCIES })
  const ready = fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === fingerprint &&
    ['cv2', 'numpy', 'onnxruntime'].every(name => fs.existsSync(path.join(sitePackages, name))) &&
    DEPENDENCIES.every(requirement => installed(sitePackages, requirement))
  if (!ready) {
    fs.mkdirSync(sitePackages, { recursive: true })
    // Each target has its own site-packages; pip must never compile for the host.
    const args = installArgs(target, sitePackages)
    const missing = args.filter(value => /^[a-zA-Z][\w-]*==/.test(value) && !installed(sitePackages, value))
    if (missing.length) run(installer, args.filter(value => !/^[a-zA-Z][\w-]*==/.test(value) || missing.includes(value)))
  }
  validateInstall(sitePackages, platform, arch)
  if (process.platform === platform && process.arch === arch) verify(python, target)
  if (!ready) fs.writeFileSync(marker, fingerprint)
}

module.exports = { TARGETS, targetFor, installArgs, verify, validateInstall, prepare, assertExtensionArchitecture }
