import type { FileMetadata } from '@renderer/types'
import type { ImageMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { persistImageBlockBase64 } from '@renderer/utils/imageBlock'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  addFile: vi.fn(),
  getFileUrl: vi.fn(),
  saveBase64Image: vi.fn()
}))

vi.mock('@renderer/services/FileManager', () => ({
  default: { addFile: mocks.addFile, getFileUrl: mocks.getFileUrl }
}))

const savedFile = (id: string): FileMetadata => ({
  id,
  name: `${id}.png`,
  origin_name: `${id}.png`,
  path: `/files/${id}.png`,
  size: 3,
  ext: '.png',
  type: 'image',
  created_at: '2026-12-10T00:00:00.000Z',
  count: 1
}) as FileMetadata

const imageBlock = (overrides: Partial<ImageMessageBlock> = {}): ImageMessageBlock =>
  ({
    id: 'block-1',
    messageId: 'message-1',
    type: MessageBlockType.IMAGE,
    createdAt: '2026-12-10T00:00:00.000Z',
    status: MessageBlockStatus.SUCCESS,
    ...overrides
  }) as ImageMessageBlock

const inline = (payload: string) => `data:image/png;base64,${payload}`

describe('persistImageBlockBase64', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.addFile.mockImplementation(async (file: FileMetadata) => file)
    mocks.getFileUrl.mockImplementation((file: FileMetadata) => `file:///files/${file.name}`)
    mocks.saveBase64Image.mockImplementation(async (data: string) => savedFile(data.split(',')[1]))
    Object.defineProperty(window, 'api', {
      value: { file: { saveBase64Image: mocks.saveBase64Image } },
      configurable: true
    })
  })

  it('leaves remote payloads untouched', async () => {
    const block = imageBlock({
      url: 'https://example.com/a.png',
      metadata: { generateImageResponse: { type: 'url', images: ['https://example.com/a.png'] } }
    })

    expect(await persistImageBlockBase64(block)).toBe(block)
    expect(mocks.saveBase64Image).not.toHaveBeenCalled()
  })

  it('offloads every inline image of a multi-image response', async () => {
    const block = imageBlock({
      url: inline('AAA'),
      metadata: { generateImageResponse: { type: 'base64', images: [inline('AAA'), inline('BBB')] } }
    })

    const result = await persistImageBlockBase64(block)

    expect(mocks.saveBase64Image.mock.calls.map(([data]) => data)).toEqual([inline('AAA'), inline('BBB')])
    expect(result.metadata?.generateImageResponse?.images).toEqual([
      'file:///files/AAA.png',
      'file:///files/BBB.png'
    ])
    expect(result.file?.id).toBe('AAA')
    expect(result.url).toBe('file:///files/AAA.png')
    expect(result.status).toBe(MessageBlockStatus.SUCCESS)
    // The caller's block must stay usable for the live preview while streaming.
    expect(block.metadata?.generateImageResponse?.images?.[0]).toBe(inline('AAA'))
    expect(block.file).toBeUndefined()
  })

  it('keeps an existing file reference and non-inline entries', async () => {
    const existing = savedFile('existing')
    const block = imageBlock({
      file: existing,
      url: 'file:///files/existing.png',
      metadata: { generateImageResponse: { type: 'base64', images: [inline('AAA'), 'https://example.com/b.png'] } }
    })

    const result = await persistImageBlockBase64(block)

    expect(result.file).toBe(existing)
    expect(result.url).toBe('file:///files/existing.png')
    expect(result.metadata?.generateImageResponse?.images).toEqual([
      'file:///files/AAA.png',
      'https://example.com/b.png'
    ])
    expect(mocks.saveBase64Image).toHaveBeenCalledOnce()
  })

  it('returns blocks without an image payload unchanged', async () => {
    const block = imageBlock()
    expect(await persistImageBlockBase64(block)).toBe(block)
    expect(await persistImageBlockBase64({})).toEqual({})
  })
})