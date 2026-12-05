import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  MODEL_IMAGE_RESIZE_OPTIONS,
  createModelImageContextProjector,
  modelReadImageProcessor,
  normalizeModelImageContent
} from '../harness/model-images'

describe('official Pi model image processing', () => {
  it('resizes real images without changing original bytes and preserves coordinate hints', async () => {
    const bytes = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const original = { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/png' }
    const output = await normalizeModelImageContent([original])
    const image = output.find(part => part.type === 'image') as typeof original
    const metadata = await sharp(Buffer.from(image.data, 'base64')).metadata()
    expect(metadata.width).toBe(1568)
    expect(metadata.height).toBe(784)
    expect(Buffer.byteLength(image.data)).toBeLessThan(MODEL_IMAGE_RESIZE_OPTIONS.maxBytes)
    expect(image.mimeType).toBe(`image/${metadata.format}`)
    expect(original.data).toBe(bytes.toString('base64'))
    expect(output).toContainEqual(expect.objectContaining({ type: 'text', text: expect.stringContaining('original 2400x1200') }))
    expect(await normalizeModelImageContent(output)).toBe(output)
  }, 30_000)

  it('enforces the encoded byte limit even when dimensions are already small', async () => {
    const pixels = Buffer.alloc(700 * 700 * 3)
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 31 + (i >> 8) * 17) % 256
    const bytes = await sharp(pixels, { raw: { width: 700, height: 700, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()
    expect(bytes.toString('base64').length).toBeGreaterThan(MODEL_IMAGE_RESIZE_OPTIONS.maxBytes)
    const result = await modelReadImageProcessor(bytes, 'image/png', { autoResizeImages: true })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.length).toBeLessThan(MODEL_IMAGE_RESIZE_OPTIONS.maxBytes)
      expect((await sharp(Buffer.from(result.data, 'base64')).metadata()).width).toBeLessThanOrEqual(700)
    }
  }, 30_000)

  it('does not pass through damaged images when the official processor fails', async () => {
    const data = Buffer.from('not an image')
    await expect(normalizeModelImageContent([{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }]))
      .rejects.toThrow('original image was not sent')
    expect(await modelReadImageProcessor(data, 'image/png', { autoResizeImages: true }))
      .toEqual(expect.objectContaining({ ok: false }))
  }, 30_000)

  it('projects user and arbitrary tool images without rewriting session history', async () => {
    const bytes = await sharp({ create: { width: 1800, height: 900, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const image = { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/png' }
    const messages = [
      { role: 'user', content: [image], timestamp: 1 },
      { role: 'toolResult', toolCallId: 'call', toolName: 'screenshot', content: [image], isError: false, timestamp: 2 }
    ] as AgentMessage[]
    const project = createModelImageContextProjector()
    const projected = await project(messages)
    expect(projected[0]).not.toBe(messages[0])
    expect(projected[1]).not.toBe(messages[1])
    expect(messages[0].content).toEqual([image])
    expect(messages[1].content).toEqual([image])
    const repeated = await project(messages)
    expect(repeated[0]).toBe(projected[0])
    expect(repeated[1]).toBe(projected[1])
  }, 30_000)

  it('honors cancellation before decoding images', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(normalizeModelImageContent([{ type: 'image', data: '', mimeType: 'image/png' }], controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
  })
})
