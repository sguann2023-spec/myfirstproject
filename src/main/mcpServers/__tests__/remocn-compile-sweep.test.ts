import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {}, info() {}, error() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))

import { compileCodeLayer } from '../vectcut-project/codeLayer'
import { registryEntryMain, registryEntryType, resolveRemocnComponent } from '../vectcut-project/remocnRegistry'

// 全量编译回归：825 个组件逐个走一遍真实的代码图层编译链路，统计哪些装不进工程。
// 需要几分钟，默认跳过；改了编译插件或 shim 后用 REMOCN_SWEEP=1 跑一次。
describe.runIf(process.env.REMOCN_SWEEP === '1')('remocn 全量编译', () => {
  it('统计可安装的组件并列出失败原因', async () => {
    const directory = path.join(process.cwd(), 'resources/remocn/registry')
    const names = fs.readdirSync(directory).filter((file) => file.endsWith('.json.gz')).map((file) => file.slice(0, -'.json.gz'.length))
    const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remocn-sweep-')))
    const failures = new Map<string, string[]>()
    let components = 0
    let installed = 0
    for (const name of names) {
      if (registryEntryType(name) === 'registry:lib' || !registryEntryMain(name)) continue
      components++
      try {
        const { wrapper } = resolveRemocnComponent(name)
        await compileCodeLayer(wrapper, `sweep-${name}`, workspace)
        installed++
      } catch (error) {
        const message = String((error as Error).message).replace(/[0-9a-f]{8,}/g, '').slice(0, 160)
        const key = message.replace(/\s+/g, ' ')
        failures.set(key, [...(failures.get(key) ?? []), name])
      }
    }
    fs.rmSync(workspace, { recursive: true, force: true })
    console.log(`components=${components} installed=${installed} failed=${components - installed}`)
    for (const [reason, list] of [...failures.entries()].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`- ${list.length} × ${reason}\n    ${list.slice(0, 8).join(', ')}`)
    }
    expect(installed).toBeGreaterThan(components * 0.9)
  }, 1_800_000)
})
