/** Electron does not await event listeners; cancel the first quit until cleanup settles. */
export function createDeferredQuit(
  cleanup: () => Promise<void>,
  quit: () => void,
  onError: (error: unknown) => void,
  timeoutMs = 5000,
  onTimeout?: () => void
): (event: { preventDefault(): void }) => void {
  let complete = false
  let pending: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const finish = () => {
    if (complete) return
    complete = true
    if (timer) clearTimeout(timer)
    quit()
  }

  return event => {
    if (complete) return
    event.preventDefault()
    if (pending) return
    // Cleanup that never settles would otherwise cancel every quit request forever.
    timer = setTimeout(() => {
      onTimeout?.()
      finish()
    }, timeoutMs)
    pending = Promise.resolve().then(cleanup).catch(onError).finally(finish)
  }
}
