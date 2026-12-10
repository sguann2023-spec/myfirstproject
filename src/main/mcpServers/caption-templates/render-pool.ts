export function createRenderPool(limit: number) {
  let active = 0
  const waiting: Array<() => void> = []
  return async (signal: AbortSignal): Promise<() => void> => {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', abort)
        active++
        resolve()
      }
      const abort = () => {
        const index = waiting.indexOf(start)
        if (index >= 0) waiting.splice(index, 1)
        reject(signal.reason)
      }
      if (active < limit) start()
      else {
        waiting.push(start)
        signal.addEventListener('abort', abort, { once: true })
      }
    })
    let released = false
    const release = () => {
      if (released) return
      released = true
      active--
      waiting.shift()?.()
    }
    if (signal.aborted) { release(); signal.throwIfAborted() }
    return release
  }
}
