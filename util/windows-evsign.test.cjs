const { test, mock } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const childProcess = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')

test('defers resources, serializes signing, and propagates verification failures', async () => {
  const saved = { ...process.env }
  const calls = []
  let active = 0
  let peak = 0
  let exitCode = 0
  mock.method(childProcess, 'spawn', (command, args, options) => {
    calls.push({ command, args, options })
    active++
    peak = Math.max(peak, active)
    const child = new EventEmitter()
    child.kill = () => {}
    setImmediate(() => {
      active--
      child.emit('close', exitCode)
    })
    return child
  })
  delete require.cache[require.resolve('./windows-evsign.cjs')]
  const sign = require('./windows-evsign.cjs')
  try {
    delete process.env.EVSIGN_LICENSE
    delete process.env.EVSIGN_CLIENT_PATH
    await sign({ path: 'build/win-unpacked/resources/ffmpeg.exe' })
    assert.equal(calls.length, 0)
    await assert.rejects(sign({ path: 'build/win-unpacked/VectCut.exe' }), /Missing EVSIGN/)
    process.env.EVSIGN_LICENSE = 'test-license'
    process.env.EVSIGN_CLIENT_PATH = 'test-client.exe'
    await Promise.all([
      sign({ path: 'build/win-unpacked/VectCut.exe' }),
      sign({ path: 'build/Setup.exe' })
    ])
    assert.equal(peak, 1)
    assert.equal(calls[0].command, 'powershell.exe')
    assert.equal(calls[0].options.env.EVSIGN_FILE_PATH, path.resolve('build/win-unpacked/VectCut.exe'))
    assert.ok(!calls[0].args.includes('test-license'))

    mock.method(fs, 'readdir', async directory => {
      const names = directory.endsWith('nested') ? ['ffprobe.exe', 'binding.node', 'readme.txt'] : ['nested', 'library.dll']
      return names.map(name => ({ name, isDirectory: () => name === 'nested', isFile: () => name !== 'nested' }))
    })
    await sign.signResources('build/win-unpacked/resources')
    assert.equal(calls.length, 5)
    exitCode = 1
    await assert.rejects(sign({ path: 'build/Setup.exe' }), /verification failed/)
  } finally {
    mock.restoreAll()
    for (const key of ['EVSIGN_LICENSE', 'EVSIGN_CLIENT_PATH']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    delete require.cache[require.resolve('./windows-evsign.cjs')]
  }
})
