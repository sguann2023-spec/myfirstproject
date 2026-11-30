import { describe, expect, it } from 'vitest'
import { createRenderPool } from '../caption-templates/render-pool'

describe('caption render concurrency', () => {
  it('allows two parallel jobs and queues the third in FIFO order', async () => {
    const acquire = createRenderPool(2)
    const signal = new AbortController().signal
    const first = await acquire(signal)
    const second = await acquire(signal)
    const order: number[] = []
    const third = acquire(signal).then((release) => { order.push(3); return release })
    const fourth = acquire(signal).then((release) => { order.push(4); return release })
    await Promise.resolve()
    expect(order).toEqual([])
    first()
    const releaseThird = await third
    expect(order).toEqual([3])
    first() // Duplicate cleanup must not release another job's slot.
    await Promise.resolve()
    expect(order).toEqual([3])
    second()
    const releaseFourth = await fourth
    expect(order).toEqual([3, 4])
    releaseThird()
    releaseFourth()
  })
  it('removes cancelled queued jobs without blocking following jobs', async () => {
    const acquire = createRenderPool(1)
    const release = await acquire(new AbortController().signal)
    const cancelled = new AbortController()
    const pending = acquire(cancelled.signal)
    const assertion = expect(pending).rejects.toThrow('cancelled')
    const following = acquire(new AbortController().signal)
    cancelled.abort(new Error('cancelled'))
    await assertion
    release()
    ;(await following)()
    await expect(acquire(cancelled.signal)).rejects.toThrow('cancelled')
  })
  it('returns slots when a job is cancelled immediately after admission', async () => {
    const acquire = createRenderPool(1)
    const controller = new AbortController()
    const pending = acquire(controller.signal)
    controller.abort(new Error('cancelled'))
    await expect(pending).rejects.toThrow('cancelled')
    ;(await acquire(new AbortController().signal))()
  })
})
