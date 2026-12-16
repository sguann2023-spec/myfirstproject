import type { PreviewNode } from '@shared/previewScene'

import { describeError, snapshotStore } from './store'

const SAMPLE_RATE = 48_000

export type PreviewAudioRender = {
  sampleRate: number
  channels: number
  durationSec: number
  wavBase64: string
  warnings: string[]
}

type AudibleNode = Extract<PreviewNode, { kind: 'audio' }> | Extract<PreviewNode, { kind: 'video' }>

const isAudible = (node: PreviewNode): node is AudibleNode =>
  node.kind === 'audio' || (node.kind === 'video' && !node.muted && node.volume > 0)

const writeAscii = (view: DataView, offset: number, text: string) => {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index))
  }
}

const encodeWav = (channels: Float32Array[], sampleRate: number): Uint8Array => {
  const length = channels[0].length
  const dataBytes = length * channels.length * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels.length * 2, true)
  view.setUint16(32, channels.length * 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let index = 0; index < length; index += 1) {
    for (const channel of channels) {
      const sample = Math.max(-1, Math.min(1, channel[index]))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += 2
    }
  }
  return bytes
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

const decodeSource = async (context: OfflineAudioContext, src: string): Promise<AudioBuffer> => {
  const response = await fetch(src)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return await context.decodeAudioData(await response.arrayBuffer())
}

/**
 * 按 nodes 清单离线混音：只反映声明的 start/duration/trim/volume，
 * code 里对音量做的动态变化不会体现在这里。
 */
export const renderAudio = async (startSec: number, endSec: number): Promise<PreviewAudioRender> => {
  const durationSec = Math.max(0.01, endSec - startSec)
  const context = new OfflineAudioContext(2, Math.ceil(durationSec * SAMPLE_RATE), SAMPLE_RATE)
  const warnings: string[] = []

  for (const node of snapshotStore.get().nodes) {
    if (!isAudible(node)) continue
    const nodeEnd = node.start_sec + node.duration_sec
    const clipStart = Math.max(node.start_sec, startSec)
    const clipEnd = Math.min(nodeEnd, startSec + durationSec)
    if (clipEnd <= clipStart) continue

    try {
      const buffer = await decodeSource(context, node.src)
      const offset = node.trim_start_sec + (clipStart - node.start_sec)
      const playDuration = Math.min(clipEnd - clipStart, buffer.duration - offset)
      if (playDuration <= 0) continue

      const source = context.createBufferSource()
      source.buffer = buffer
      const gain = context.createGain()
      gain.gain.value = node.volume
      source.connect(gain).connect(context.destination)
      source.start(clipStart - startSec, offset, playDuration)
    } catch (error) {
      warnings.push(`node ${node.id}: audio could not be decoded (${describeError(error)})`)
    }
  }

  const rendered = await context.startRendering()
  const channels = [rendered.getChannelData(0), rendered.getChannelData(1)]

  return {
    sampleRate: SAMPLE_RATE,
    channels: channels.length,
    durationSec: rendered.duration,
    wavBase64: toBase64(encodeWav(channels, SAMPLE_RATE)),
    warnings
  }
}
