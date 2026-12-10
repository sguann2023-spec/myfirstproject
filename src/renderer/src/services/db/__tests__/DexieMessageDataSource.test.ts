import type { ImageMessageBlock, Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getTopic: vi.fn(),
  addTopic: vi.fn(),
  toArray: vi.fn(),
  put: vi.fn(),
  addFile: vi.fn(),
  getFileUrl: vi.fn(),
  saveBase64Image: vi.fn(),
  warn: vi.fn()
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => {
      const logger = { info: vi.fn(), silly: vi.fn(), warn: mocks.warn, error: vi.fn() }
      return logger
    }
  }
}))
vi.mock('@renderer/databases', () => ({
  default: {
    topics: { get: mocks.getTopic, add: mocks.addTopic },
    message_blocks: { where: () => ({ anyOf: () => ({ toArray: mocks.toArray }) }), put: mocks.put }
  }
}))
vi.mock('@renderer/store', () => ({ default: { getState: () => ({ runtime: { filesPath: '/files' } }) } }))
vi.mock('@renderer/store/assistants', () => ({ updateTopicUpdatedAt: vi.fn() }))
vi.mock('@renderer/services/FileManager', () => ({
  default: { addFile: mocks.addFile, getFileUrl: mocks.getFileUrl }
}))

import { DexieMessageDataSource } from '../DexieMessageDataSource'

const inline = (payload: string) => `data:image/png;base64,${payload}`

const savedFile = (id: string) => ({
  id,
  name: `${id}.png`,
  origin_name: `${id}.png`,
  path: `/files/${id}.png`,
  size: 3,
  ext: '.png',
  type: 'image',
  created_at: '2026-12-10T00:00:00.000Z',
  count: 1
})

const imageBlock = (overrides: Record<string, unknown> = {}): MessageBlock =>
  ({
    id: 'block-1',
    messageId: 'message-1',
    type: MessageBlockType.IMAGE,
    createdAt: '2026-12-10T00:00:00.000Z',
    status: MessageBlockStatus.SUCCESS,
    ...overrides
  }) as MessageBlock

describe('DexieMessageDataSource.fetchMessages', () => {
  const messages: Message[] = [{ id: 'message-1', blocks: ['block-1'] } as Message]

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getTopic.mockResolvedValue({ id: 'topic-1', messages })
    mocks.addFile.mockImplementation(async (file: unknown) => file)
    mocks.getFileUrl.mockImplementation((file: { name: string }) => `file:///files/${file.name}`)
    mocks.saveBase64Image.mockImplementation(async (data: string) => savedFile(data.split(',')[1]))
    Object.defineProperty(window, 'api', {
      value: { file: { saveBase64Image: mocks.saveBase64Image } },
      configurable: true
    })
  })

  it('offloads legacy inline images and stores the lightweight row back', async () => {
    const legacy = imageBlock({
      url: inline('AAA'),
      metadata: { generateImageResponse: { type: 'base64', images: [inline('AAA')] } }
    })
    mocks.toArray.mockResolvedValue([legacy])

    const { blocks } = await new DexieMessageDataSource().fetchMessages('topic-1')

    const offloaded = blocks[0] as ImageMessageBlock
    expect(offloaded.url).toBe('file:///files/AAA.png')
    expect(offloaded.metadata?.generateImageResponse?.images).toEqual(['file:///files/AAA.png'])
    expect(mocks.put).toHaveBeenCalledOnce()
    expect(mocks.put.mock.calls[0][0]).toBe(blocks[0])

    // A second open reads the migrated row, so no image is written again.
    mocks.toArray.mockResolvedValue(blocks)
    mocks.put.mockClear()
    mocks.saveBase64Image.mockClear()
    await new DexieMessageDataSource().fetchMessages('topic-1')
    expect(mocks.saveBase64Image).not.toHaveBeenCalled()
    expect(mocks.put).not.toHaveBeenCalled()
  })

  it('keeps the original block when the image cannot be offloaded', async () => {
    const legacy = imageBlock({
      url: inline('AAA'),
      metadata: { generateImageResponse: { type: 'base64', images: [inline('AAA')] } }
    })
    mocks.toArray.mockResolvedValue([legacy])
    mocks.saveBase64Image.mockRejectedValue(new Error('disk unavailable'))

    const { blocks } = await new DexieMessageDataSource().fetchMessages('topic-1')

    expect(blocks[0]).toBe(legacy)
    expect(mocks.put).not.toHaveBeenCalled()
    expect(mocks.warn).toHaveBeenCalled()
  })

  it('does not touch blocks without inline images', async () => {
    const text = {
      id: 'block-2',
      messageId: 'message-1',
      type: MessageBlockType.MAIN_TEXT,
      createdAt: '2026-12-10T00:00:00.000Z',
      status: MessageBlockStatus.SUCCESS,
      content: 'hello'
    } as MessageBlock
    const remote = imageBlock({ url: 'https://example.com/a.png' })
    mocks.toArray.mockResolvedValue([text, remote])

    const { blocks } = await new DexieMessageDataSource().fetchMessages('topic-1')

    expect(blocks).toEqual([text, remote])
    expect(mocks.saveBase64Image).not.toHaveBeenCalled()
    expect(mocks.put).not.toHaveBeenCalled()
  })
})