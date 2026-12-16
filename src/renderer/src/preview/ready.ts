import { playerRef, pushWarning, snapshotStore } from './store'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const mediaProgress = new WeakMap<HTMLMediaElement, { frame: number; time: number }>()

/** 两帧 rAF；webview 被遮挡时 rAF 可能不触发，用定时器兜底避免永久挂起。 */
const nextPaint = () =>
  new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    requestAnimationFrame(() => requestAnimationFrame(done))
    setTimeout(done, 200)
  })

const shortSrc = (value: string) => {
  const clean = value.split('?')[0]
  return clean.length > 48 ? `…${clean.slice(-48)}` : clean
}

/**
 * 时间轴在走、<video> 的 currentTime 却不动，说明这个元素没被 Remotion 驱动（多半是 code 里直接写了 <video>），
 * 截图和导出会拿到一张静止画面，必须提示出来。
 */
const checkMediaTimeline = () => {
  const frame = snapshotStore.get().frame

  document.querySelectorAll('video').forEach((element) => {
    const media = element as HTMLVideoElement
    if (media.seeking || media.readyState < 2) return

    const time = media.currentTime
    const previous = mediaProgress.get(media)
    mediaProgress.set(media, { frame, time })
    if (!previous || previous.frame === frame) return

    const atEnd = Number.isFinite(media.duration) && media.duration - time < 0.05
    if (atEnd || Math.abs(time - previous.time) > 0.001) return

    pushWarning(
      `A <video> element (${shortSrc(media.currentSrc || media.src)}) stays at ${time.toFixed(2)}s while the timeline moves, so screenshots and exports show a frozen picture. Render video with <OffthreadVideo> or <Video> from remotion, or declare it as a video node — a plain <video> element is never seeked.`
    )
  })
}

export const collectPending = (): string[] => {
  const pending: string[] = []

  const handles = (window as unknown as { remotion_delayRenderHandles?: unknown[] }).remotion_delayRenderHandles
  if (Array.isArray(handles) && handles.length > 0) {
    pending.push(`delayRender handles pending: ${handles.length}`)
  }

  if (document.fonts.status !== 'loaded') {
    pending.push('fonts loading')
  }

  document.querySelectorAll('video, audio').forEach((element) => {
    const media = element as HTMLMediaElement
    if (media.seeking || media.readyState < 2) {
      pending.push(`media not ready: ${shortSrc(media.currentSrc || media.src)}`)
    }
  })

  document.querySelectorAll('img').forEach((element) => {
    const image = element as HTMLImageElement
    if (!image.complete || image.naturalWidth === 0) {
      pending.push(`image not ready: ${shortSrc(image.currentSrc || image.src)}`)
    }
  })

  const player = playerRef.current
  if (!player) {
    pending.push('player not mounted')
  } else if (player.getCurrentFrame() !== snapshotStore.get().frame) {
    pending.push('player frame not applied')
  }

  return pending
}

export const ensureReady = async (timeoutMs: number) => {
  const deadline = Date.now() + Math.max(0, timeoutMs)
  let pending = collectPending()

  while (Date.now() < deadline) {
    if (pending.length === 0) {
      await nextPaint()
      pending = collectPending()
      if (pending.length === 0) {
        checkMediaTimeline()
        return { ok: true, pending: [] as string[] }
      }
      continue
    }
    await sleep(50)
    pending = collectPending()
  }

  checkMediaTimeline()
  return { ok: false, pending }
}
