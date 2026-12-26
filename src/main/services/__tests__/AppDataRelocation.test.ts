import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

import { AppDataRelocation } from '../AppDataRelocation'

let root: string
async function fixture() {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'app-data-relocation-'))
  const source = path.join(root, 'original')
  const target = path.join(root, 'target')
  await fs.mkdir(path.join(source, 'Data', 'history-media'), { recursive: true })
  await fs.mkdir(target)
  const relocation = new AppDataRelocation()
  const backup = vi.fn(async (suite: string) => {
    await fs.mkdir(suite, { recursive: true })
    await fs.writeFile(path.join(suite, 'records.db'), 'snapshot')
  })
  const deps = {
    backup,
    validate: vi.fn(async (_data: string) => {}),
    setFence: vi.fn(async (_paused: boolean) => {}),
    prepareCutover: vi.fn(async () => true),
    flush: vi.fn(async () => {}),
    finishCutover: vi.fn(async () => true),
    releaseCutover: vi.fn(),
    commit: vi.fn()
  }
  return { source, target, relocation, deps }
}

afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }) })

it('isolates an ENOENT during bulk copy from the original database', async () => {
  const { source, target, relocation, deps } = await fixture()
  const copy = vi.spyOn(fs, 'cp').mockRejectedValueOnce(Object.assign(new Error('ENOENT: missing MOV'), { code: 'ENOENT' }))
  try {
    await expect(relocation.run(source, target, [], deps)).resolves.toEqual({ success: false, error: 'ENOENT: missing MOV' })
    expect(deps.setFence).not.toHaveBeenCalled()
    expect(deps.commit).not.toHaveBeenCalled()
    expect(await fs.readdir(target)).toEqual([])
    expect(await fs.readdir(root)).toEqual(['original', 'target'])
  } finally { copy.mockRestore() }
})

it('publishes a snapshot and media written after bulk copy, without copying live database files', async () => {
  const { source, target, relocation, deps } = await fixture()
  await fs.writeFile(path.join(source, 'Data', 'records.db-wal'), 'raw WAL')
  await fs.writeFile(path.join(source, 'agents.db'), 'raw legacy')
  deps.prepareCutover.mockImplementationOnce(async () => {
    await fs.writeFile(path.join(source, 'Data', 'history-media', 'latest.mp4'), 'added during copy')
    return true
  })
  await expect(relocation.run(source, target, [], deps)).resolves.toEqual({ success: true })
  expect(deps.commit).toHaveBeenCalledWith(await fs.realpath(target))
  expect(deps.setFence.mock.calls).toEqual([[true]])
  expect(await fs.readFile(path.join(target, 'Data', 'history-media', 'latest.mp4'), 'utf8')).toBe('added during copy')
  expect(await fs.readFile(path.join(target, 'Data', 'record-storage', 'records.db'), 'utf8')).toBe('snapshot')
  expect(await fs.readdir(target)).toEqual(['Data'])
  expect(await fs.readdir(path.join(target, 'Data'))).toEqual(['history-media', 'record-storage'])
})

it('unfences the source after a failed snapshot and refuses concurrent migration', async () => {
  const { source, target, relocation, deps } = await fixture()
  deps.backup.mockRejectedValueOnce(new Error('disk full'))
  const pending = relocation.run(source, target, [], deps)
  await expect(relocation.run(source, target, [], deps)).resolves.toMatchObject({ success: false })
  await expect(pending).resolves.toEqual({ success: false, error: 'disk full' })
  expect(deps.setFence.mock.calls).toEqual([[true], [false]])
  expect(deps.releaseCutover).toHaveBeenCalledOnce()
  expect(deps.commit).not.toHaveBeenCalled()
  expect(await fs.readdir(target)).toEqual([])
})

it('resumes queued work and takes a fresh snapshot if chat declines the first commit', async () => {
  const { source, target, relocation, deps } = await fixture()
  deps.finishCutover.mockResolvedValueOnce(false)
  deps.releaseCutover.mockImplementationOnce(async () => {
    await fs.writeFile(path.join(source, 'Data', 'history-media', 'during-cutover.mp4'), 'queued message media')
  })
  await expect(relocation.run(source, target, [], deps)).resolves.toEqual({ success: true })
  expect(deps.setFence.mock.calls).toEqual([[true], [false], [true]])
  expect(deps.backup).toHaveBeenCalledTimes(2)
  expect(await fs.readFile(path.join(target, 'Data', 'history-media', 'during-cutover.mp4'), 'utf8')).toBe('queued message media')
})

it('does not overwrite existing destination files or leave a committed path on config failure', async () => {
  const { source, target, relocation, deps } = await fixture()
  const existing = path.join(target, 'existing.txt')
  await fs.writeFile(existing, 'keep')
  await expect(relocation.run(source, target, [], deps)).resolves.toMatchObject({ success: false })
  expect(await fs.readFile(existing, 'utf8')).toBe('keep')
  await fs.unlink(existing)
  deps.commit.mockImplementationOnce(() => { throw new Error('config update failed') })
  await expect(relocation.run(source, target, [], deps)).resolves.toEqual({ success: false, error: 'config update failed' })
  expect(await fs.readdir(target)).toEqual([])
  expect(deps.setFence.mock.calls).toEqual([[true], [false]])
})
