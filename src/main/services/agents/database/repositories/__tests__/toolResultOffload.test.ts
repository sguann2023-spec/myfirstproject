import { mkdtemp, readFile, rm, symlink, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TOOL_RESULT_OFFLOAD_BYTES, TOOL_RESULT_PREVIEW_BYTES, isOffloadedToolResult, offloadPiEntry, offloadToolResults } from '../toolResultOffload'

describe('toolResultOffload', () => {
  let workspace: string

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), 'tool-result-offload-'))
  })

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  const big = (extra: Record<string, unknown> = {}): string => JSON.stringify({ text: 'x'.repeat(TOOL_RESULT_OFFLOAD_BYTES * 2), ...extra })

  it('keeps small raw copies inline', async () => {
    const payload = { metadata: { rawMcpToolResponse: { responseRaw: '{"ok":true}' } } }
    expect(await offloadToolResults(payload, workspace)).toEqual(payload)
  })

  it('stores oversized raw copies in the workspace and keeps their billing', async () => {
    const responseRaw = big({ billing: { total_consumed_points: 42 } })
    const stored = await offloadToolResults({ metadata: { rawMcpToolResponse: { response: 'preview', responseRaw } } }, workspace)

    const pointer = stored.metadata.rawMcpToolResponse.responseRaw
    expect(isOffloadedToolResult(pointer)).toBe(true)
    expect(pointer.billing).toEqual({ total_consumed_points: 42 })
    expect(pointer.artifact.relative_path.startsWith('.tool-results')).toBe(true)
    expect(await readFile(pointer.artifact.file_path, 'utf8')).toBe(responseRaw)
    expect(stored.metadata.rawMcpToolResponse.response).toBe('preview')
  })

  it('leaves media payloads for the history-image projection', async () => {
    const responseRaw = big({ image_base64: 'AAAA' })
    const stored = await offloadToolResults({ responseRaw }, workspace)
    expect(stored.responseRaw).toBe(responseRaw)
  })

  it('keeps payloads inline without a workspace', async () => {
    const responseRaw = big()
    expect((await offloadToolResults({ responseRaw }, '')).responseRaw).toBe(responseRaw)
  })

  it('keeps payloads inline when the artifact directory is a symlink', async () => {
    const outside = path.join(workspace, 'outside')
    await mkdir(outside)
    const target = path.join(workspace, 'project')
    await mkdir(target)
    await symlink(outside, path.join(target, '.tool-results'))

    const responseRaw = big()
    expect((await offloadToolResults({ responseRaw }, target)).responseRaw).toBe(responseRaw)
  })

  it('slims persisted tool-result entries without touching the in-memory entry', async () => {
    const entry = {
      type: 'message',
      message: { role: 'toolResult', toolCallId: 'call-1', content: [{ type: 'text', text: big() }], details: { rawOutput: big() } }
    }
    const stored = await offloadPiEntry(entry, workspace)

    const pointer = JSON.parse(stored.message.content.at(-1).text)
    expect(isOffloadedToolResult(pointer)).toBe(true)
    expect(await readFile(pointer.artifact.file_path, 'utf8')).toBe(JSON.stringify(entry.message.content, null, 2))
    expect(isOffloadedToolResult(stored.message.details.rawOutput)).toBe(true)
    expect(entry.message.content[0].text).toBe(big())
    expect(entry.message.details.rawOutput).toBe(big())
  })

  it('keeps a bounded inline preview of the body next to the artifact pointer', async () => {
    const body = `HEAD-${'x'.repeat(TOOL_RESULT_OFFLOAD_BYTES * 2)}`
    const entry = {
      type: 'message',
      message: { role: 'toolResult', toolCallId: 'call-1', content: [{ type: 'text', text: body }] }
    }
    const stored = await offloadPiEntry(entry, workspace)

    const preview = stored.message.content[0].text
    expect(preview.startsWith('HEAD-')).toBe(true)
    expect(preview).toContain('已截断')
    expect(Buffer.byteLength(preview, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_PREVIEW_BYTES)
    expect(JSON.parse(stored.message.content.at(-1).text).offloaded).toBe(true)
  })
})
