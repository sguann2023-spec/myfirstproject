import type { CSSProperties } from 'react'
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, useVideoConfig } from 'remotion'

import { toFrames, type PreviewNode, type PreviewTextStyle, type PreviewTransform } from '@shared/previewScene'

const DEFAULT_TRANSFORM: PreviewTransform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }

const JUSTIFY_BY_ALIGN = { left: 'flex-start', center: 'center', right: 'flex-end' } as const

const textStyle = (style?: PreviewTextStyle): CSSProperties => ({
  color: style?.color ?? '#ffffff',
  fontSize: style?.font_size ?? 64,
  fontFamily: style?.font_family ?? 'sans-serif',
  fontWeight: style?.font_weight ?? 'normal',
  backgroundColor: style?.background_color ?? 'transparent',
  padding: style?.padding ?? 0,
  borderRadius: style?.border_radius ?? 0,
  textAlign: style?.align ?? 'center',
  whiteSpace: 'pre-wrap'
})

const NodeItem = ({ node }: { node: PreviewNode }) => {
  const { fps, width, height } = useVideoConfig()
  const from = toFrames(node.start_sec, fps)
  const durationInFrames = Math.max(1, toFrames(node.duration_sec, fps))

  if (node.kind === 'audio') {
    return (
      <Sequence from={from} durationInFrames={durationInFrames} layout="none">
        <Audio src={node.src} volume={node.volume} trimBefore={toFrames(node.trim_start_sec, fps)} />
      </Sequence>
    )
  }

  const transform = { ...DEFAULT_TRANSFORM, ...(node.transform ?? {}) }
  const wrapper: CSSProperties = {
    position: 'absolute',
    left: 0,
    top: 0,
    width,
    height,
    display: 'flex',
    alignItems: 'center',
    justifyContent: node.kind === 'text' ? JUSTIFY_BY_ALIGN[node.style?.align ?? 'center'] : 'center',
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`,
    opacity: transform.opacity
  }

  return (
    <Sequence from={from} durationInFrames={durationInFrames} layout="none">
      <div style={wrapper}>
        {node.kind === 'text' ? <span style={textStyle(node.style)}>{node.text}</span> : null}
        {node.kind === 'image' ? <Img src={node.src} style={{ width, height, objectFit: node.fit }} /> : null}
        {node.kind === 'video' ? (
          <OffthreadVideo
            src={node.src}
            muted={node.muted}
            volume={node.volume}
            trimBefore={toFrames(node.trim_start_sec, fps)}
            style={{ width, height, objectFit: 'contain' }}
          />
        ) : null}
      </div>
    </Sequence>
  )
}

/** code 缺省时的内置渲染器：按 nodes 清单铺一层文字 / 图片 / 视频 / 音频。 */
export default function NodeRenderer({
  nodes,
  transparentBackground
}: {
  nodes: PreviewNode[]
  transparentBackground?: boolean
}) {
  return (
    <AbsoluteFill style={{ backgroundColor: transparentBackground ? 'transparent' : '#000' }}>
      {nodes.map((node) => (
        <NodeItem key={node.id} node={node} />
      ))}
    </AbsoluteFill>
  )
}
