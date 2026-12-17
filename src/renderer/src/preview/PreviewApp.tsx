import { Player, type PlayerRef } from '@remotion/player'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import NodeRenderer from './NodeRenderer'
import { describeError, messageStore, playerRef, pushError, snapshotStore } from './store'
import TrackPanel from './TrackPanel'

const ErrorFallback = ({ error }: { error: Error }) => {
  useEffect(() => {
    pushError(`Render error: ${describeError(error)}`)
  }, [error])
  return null
}

export default function PreviewApp() {
  const snapshot = useSyncExternalStore(snapshotStore.subscribe, snapshotStore.get)
  const messages = useSyncExternalStore(messageStore.subscribe, messageStore.get)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const update = () => setViewport({ width: element.clientWidth, height: element.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    playerRef.current?.seekTo(snapshot.frame)
  }, [snapshot.revision])

  // 舞台按可用区域等比缩放并居中，面板比合成尺寸小也不会出现滚动条。
  const fit =
    viewport.width > 0 && viewport.height > 0
      ? Math.min(viewport.width / snapshot.width, viewport.height / snapshot.height)
      : 1

  const lines = [...messages.errors, ...messages.warnings]

  return (
    <div
      id="preview-root"
      style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', background: '#000' }}>
      <div
        ref={viewportRef}
        id="preview-viewport"
        style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', background: '#000' }}>
        {snapshot.revision > 0 ? (
          <div
            id="preview-stage"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: snapshot.width,
              height: snapshot.height,
              transform: `translate(-50%, -50%) scale(${fit})`,
              transformOrigin: 'center center',
              overflow: 'hidden',
              backgroundColor: '#000'
            }}>
            <Player
              key={snapshot.revision}
              ref={(instance: PlayerRef | null) => {
                playerRef.current = instance
              }}
              component={snapshot.component ?? NodeRenderer}
              inputProps={snapshot.inputProps}
              durationInFrames={snapshot.durationInFrames}
              fps={snapshot.fps}
              compositionWidth={snapshot.width}
              compositionHeight={snapshot.height}
              style={{ width: snapshot.width, height: snapshot.height }}
              controls={false}
              autoPlay={false}
              loop={false}
              clickToPlay={false}
              doubleClickToFullscreen={false}
              spaceKeyToPlayOrPause={false}
              allowFullscreen={false}
              showVolumeControls={false}
              acknowledgeRemotionLicense
              errorFallback={ErrorFallback}
            />
          </div>
        ) : null}
      </div>
      <TrackPanel snapshot={snapshot} />
      {lines.length > 0 ? <pre id="preview-messages">{lines.join('\n\n')}</pre> : null}
    </div>
  )
}
