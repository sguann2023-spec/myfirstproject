import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useVideoConfig } from 'remotion'
import { paintPixels, type PixelPass } from './pixels'

export type FrameSink = (image: CanvasImageSource) => void

// Use the very same decoded media as the fallback picture. Remotion calls
// onVideoFrame/onImageFrame during decoding, before it releases delayRender.
// A frozen frame or still can stay mounted for the whole effect, so redraw on
// time changes as well as on decoder callbacks.
export function PixelSurface({ passes, pair = false, children }: {
  passes: readonly PixelPass[]
  pair?: boolean
  children: (first: FrameSink, second: FrameSink) => ReactNode
}) {
  const { width, height } = useVideoConfig()
  const canvas = useRef<HTMLCanvasElement>(null)
  const fallback = useRef<HTMLDivElement>(null)
  const sources = useRef<CanvasImageSource[]>([])
  const current = useRef(passes)
  const draw = useCallback(() => {
    const surface = canvas.current, original = fallback.current
    if (!surface || !original) return
    const [a, b] = sources.current
    const ready = current.current.length > 0 && a && (!pair || b) && paintPixels(surface, current.current, a, pair ? b : undefined)
    // Do not hide the media node from the editor's seek/audio synchronizer.
    original.style.filter = ready ? 'opacity(0)' : ''
    surface.style.visibility = ready ? 'visible' : 'hidden'
    surface.dataset.pixelSource = ready ? 'webgl' : 'fallback'
  }, [pair])
  const first = useCallback((image: CanvasImageSource) => { sources.current[0] = image; draw() }, [draw])
  const second = useCallback((image: CanvasImageSource) => { sources.current[1] = image; draw() }, [draw])
  useLayoutEffect(() => { current.current = passes; draw() }, [draw, passes, width, height])
  return <>
    <div ref={fallback} style={{ position: 'absolute', inset: 0 }}>{children(first, second)}</div>
    <canvas ref={canvas} aria-hidden width={width} height={height}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', visibility: 'hidden', pointerEvents: 'none' }} />
  </>
}
