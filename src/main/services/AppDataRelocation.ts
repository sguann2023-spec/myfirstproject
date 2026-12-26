import { constants, mkdirSync, renameSync, rmdirSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

const storageArtifact = /^(?:agents|records)\.db(?:$|[.-])/

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function optionalStat(filename: string) {
  return fs.lstat(filename).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
}

async function removeStaleCopies(live: string, staged: string): Promise<void> {
  const source = await optionalStat(live)
  const copy = await optionalStat(staged)
  if (!copy) return
  if (!source) {
    await fs.rm(staged, { recursive: true, force: true })
  } else if (source.isDirectory() && copy.isDirectory()) {
    for (const child of await fs.readdir(staged)) {
      await removeStaleCopies(path.join(live, child), path.join(staged, child))
    }
  }
}

export type RelocationResult = { success: true } | { success: false; error: string }

interface RelocationDependencies {
  backup: (destination: string) => Promise<unknown>
  validate: (dataDirectory: string) => Promise<void>
  setFence: (paused: boolean) => Promise<void>
  prepareCutover: () => Promise<boolean>
  flush: () => Promise<void>
  finishCutover: () => Promise<boolean>
  releaseCutover: () => void
  commit: (target: string) => void
}

export class AppDataRelocation {
  private running = false

  get busy() { return this.running }

  async run(source: string, target: string, occupied: string[], deps: RelocationDependencies): Promise<RelocationResult> {
    if (this.running) return { success: false, error: '已有数据迁移在进行。' }
    this.running = true
    let stage: string | undefined
    let fenced = false
    let waiting = false
    let committed = false
    try {
      const original = await fs.realpath(source)
      const destination = await fs.realpath(target)
      if (contains(original, destination) || contains(destination, original)) {
        throw new Error('新旧数据目录不能相同或相互包含。')
      }
      if ((await fs.readdir(destination)).length) throw new Error('请使用空目录，迁移不会覆盖已有数据。')
      const sourceData = await optionalStat(path.join(original, 'Data'))
      if (sourceData && !sourceData.isDirectory()) throw new Error('迁移需要普通 Data 目录，不能使用符号链接。')
      stage = await fs.mkdtemp(path.join(path.dirname(destination), '.vectcut-migration-'))
      const occupiedPaths = occupied.map(entry => path.resolve(original, path.relative(source, entry)))
      const include = (filename: string) => {
        if (occupiedPaths.some(entry => contains(entry, filename))) return false
        const parts = path.relative(original, filename).split(path.sep)
        if (parts.length === 1 && storageArtifact.test(parts[0])) return false
        if (parts[0] === 'Data' && (parts[1] === 'record-storage' || storageArtifact.test(parts[1] || ''))) return false
        return true
      }
      const copyOptions = {
        recursive: true,
        filter: include,
        mode: constants.COPYFILE_FICLONE,
        preserveTimestamps: true,
        verbatimSymlinks: true
      }
      await fs.cp(original, stage, copyOptions)

      const deadline = Date.now() + 2 * 60_000
      while (Date.now() < deadline) {
        waiting = true
        if (!(await deps.prepareCutover())) {
          deps.releaseCutover()
          waiting = false
          await new Promise(resolve => setTimeout(resolve, 750))
          continue
        }
        await deps.setFence(true)
        fenced = true
        await deps.flush()
        const data = path.join(stage, 'Data')
        const suite = path.join(data, 'record-storage')
        await fs.rm(suite, { recursive: true, force: true })
        // Catch up conversation media and local state written while the initial copy ran.
        for (const relative of [
          'Data/history-media', 'Data/Files', 'Data/Workspaces', 'Local Storage', 'IndexedDB',
          'Cookies', 'Cookies-journal', 'config.json', 'vectcut.json', 'session-artifacts.json'
        ]) {
          const live = path.join(original, relative)
          const copied = path.join(stage, relative)
          await removeStaleCopies(live, copied)
          if (!(await optionalStat(live))) continue
          await fs.cp(live, copied, {
            ...copyOptions,
            filter: async (src, dest) => {
              if (!include(src)) return false
              const before = await fs.lstat(src)
              const after = await optionalStat(dest)
              if (before.isDirectory() && after?.isDirectory()) return true
              if (before.isFile() && after?.isFile() && before.size === after.size && Math.abs(before.mtimeMs - after.mtimeMs) < 1) return false
              if (after && (before.isDirectory() !== after.isDirectory() || before.isSymbolicLink() || after.isSymbolicLink())) {
                await fs.rm(dest, { recursive: true, force: true })
              }
              return true
            }
          })
        }
        await fs.mkdir(data, { recursive: true })
        await deps.backup(suite)
        await deps.validate(data)
        if (!(await deps.finishCutover())) {
          await deps.setFence(false)
          fenced = false
          deps.releaseCutover()
          waiting = false
          await new Promise(resolve => setTimeout(resolve, 750))
          continue
        }
        // rmdir refuses a non-empty destination, including one changed since staging.
        rmdirSync(destination)
        try {
          renameSync(stage, destination)
        } catch (error) {
          try { mkdirSync(destination) } catch { /* Preserve the original publish error. */ }
          throw error
        }
        try {
          deps.commit(destination)
        } catch (error) {
          renameSync(destination, stage)
          mkdirSync(destination)
          throw error
        }
        stage = undefined
        committed = true
        return { success: true }
      }
      throw new Error('还有消息或任务尚未完成，已保留在原数据目录，请稍后重试迁移。')
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      try {
        if (!committed && fenced) await deps.setFence(false)
      } finally {
        if (!committed && waiting) deps.releaseCutover()
        try {
          if (stage) await fs.rm(stage, { recursive: true, force: true })
        } finally {
          this.running = false
        }
      }
    }
  }
}

export const appDataRelocation = new AppDataRelocation()
