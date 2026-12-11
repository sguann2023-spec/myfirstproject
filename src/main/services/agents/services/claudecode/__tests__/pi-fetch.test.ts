import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { setImmediate } from 'node:timers/promises'
import { Agent, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolvePiFetch, sharedPiFetch } from '../harness/pi-fetch'

const originalDispatcher = getGlobalDispatcher()
const cleanup: Array<() => Promise<unknown>> = []

afterEach(async () => {
  setGlobalDispatcher(originalDispatcher)
  for (const close of cleanup.splice(0).reverse()) await close()
})

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler)
  const sockets = new Set<Socket>()
  let connections = 0
  server.on('connection', socket => {
    connections++
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  cleanup.push(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    for (const socket of sockets) socket.destroy()
  }))
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    get connections() { return connections }
  }
}

function useDirectDispatcher(connections?: number) {
  const agent = new Agent(connections === undefined ? {} : { connections })
  cleanup.push(() => agent.destroy())
  setGlobalDispatcher(agent)
  return agent
}

describe('pi fetch selection', () => {
  it('shares one undici fetch without replacing the global dispatcher', () => {
    const dispatcher = getGlobalDispatcher()
    expect(resolvePiFetch()).toBe(sharedPiFetch)
    expect(resolvePiFetch()).toBe(resolvePiFetch())
    expect(getGlobalDispatcher()).toBe(dispatcher)
  })

  it('preserves custom fetch, arguments, signal, response and rejection identity', async () => {
    const response = new Response('custom')
    const failure = new Error('custom failure')
    const custom = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response).mockRejectedValueOnce(failure)
    const fetch = resolvePiFetch(custom)
    const request = new Request('http://example.invalid/')
    const init = { method: 'POST', body: 'payload', signal: new AbortController().signal }
    expect(fetch).toBe(custom)
    expect(await fetch(request, init)).toBe(response)
    expect(custom.mock.calls[0][0]).toBe(request)
    expect(custom.mock.calls[0][1]).toBe(init)
    expect(custom.mock.calls[0][1]?.signal).toBe(init.signal)
    await expect(fetch(request, init)).rejects.toBe(failure)
  })
})

describe('pi fetch real TCP transport', () => {
  it.each([
    ['existing Node fetch', undefined],
    ['shared undici fetch', undefined],
    ['existing Node fetch', 1],
    ['shared undici fetch', 1]
  ] as const)(
    '%s reuses TCP with global pool connections=%s', async (implementation, connections) => {
      const requests: Socket[] = []
      const origin = await listen((req, res) => {
        requests.push(req.socket)
        res.end('ok')
      })
      // The same configured global pool is used for both baselines. This is
      // evidence of reuse, not a claim that the new module introduces pooling.
      useDirectDispatcher(connections)
      for (let index = 0; index < 4; index++) {
        const fetch = implementation === 'existing Node fetch' ? globalThis.fetch : resolvePiFetch()
        expect(await (await fetch(origin.url)).text()).toBe('ok')
        await setImmediate()
      }
      expect(requests).toHaveLength(4)
      expect(new Set(requests).size).toBe(1)
      expect(origin.connections).toBe(1)
    }
  )

  it('follows global proxy changes even after fetch has been selected', async () => {
    const origin = await listen((_req, res) => res.end('origin'))
    const proxy = await listen((_req, res) => { res.writeHead(500).end() })
    let tunnels = 0
    const upstreamSockets = new Set<Socket>()
    proxy.server.on('connect', (req, downstream, head) => {
      tunnels++
      const target = new URL(`http://${req.url}`)
      const upstream = connect(Number(target.port), target.hostname, () => {
        downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) upstream.write(head)
        downstream.pipe(upstream).pipe(downstream)
      })
      upstreamSockets.add(upstream)
      upstream.on('close', () => upstreamSockets.delete(upstream))
      upstream.on('error', () => downstream.destroy())
      downstream.on('error', () => upstream.destroy())
      downstream.on('close', () => upstream.destroy())
    })
    cleanup.push(async () => { for (const socket of upstreamSockets) socket.destroy() })
    useDirectDispatcher()
    const fetch = resolvePiFetch()
    expect(await (await fetch(origin.url)).text()).toBe('origin')
    expect(tunnels).toBe(0)

    const agent = new ProxyAgent(proxy.url)
    cleanup.push(() => agent.destroy())
    setGlobalDispatcher(agent)
    expect(await (await fetch(origin.url)).text()).toBe('origin')
    expect(tunnels).toBe(1)
    expect(proxy.connections).toBe(1)
    expect(getGlobalDispatcher()).toBe(agent)

    useDirectDispatcher()
    expect(await (await fetch(origin.url)).text()).toBe('origin')
    expect(tunnels).toBe(1)
  })

  it('rejects an already aborted signal without opening TCP', async () => {
    const origin = await listen((_req, res) => res.end('unexpected'))
    useDirectDispatcher()
    const controller = new AbortController()
    const reason = new Error('cancel before fetch')
    controller.abort(reason)
    await expect(resolvePiFetch()(origin.url, { signal: controller.signal })).rejects.toBe(reason)
    await setImmediate()
    expect(origin.connections).toBe(0)
  })

  it('preserves a native Request body and headers with init overrides', async () => {
    const received = deferred<{ method?: string; header?: string; body: string }>()
    const origin = await listen((req, res) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        received.resolve({ method: req.method, header: req.headers['x-test'] as string, body })
        res.end('ok')
      })
    })
    useDirectDispatcher()
    const request = new Request(origin.url, { method: 'POST', headers: { 'x-test': 'original' }, body: 'payload' })
    const response = await resolvePiFetch()(request, { headers: { 'x-test': 'override' } })
    expect(await response.text()).toBe('ok')
    expect(await received.promise).toEqual({ method: 'POST', header: 'override', body: 'payload' })
  })

  it('aborts a pending request and closes its actual TCP socket', async () => {
    const received = deferred()
    const closed = deferred()
    let requestSocket: Socket | undefined
    let requestCount = 0
    const origin = await listen(req => {
      requestCount++
      requestSocket = req.socket
      req.socket.once('close', () => closed.resolve())
      received.resolve()
    })
    useDirectDispatcher()
    const controller = new AbortController()
    const pending = resolvePiFetch()(origin.url, { signal: controller.signal })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await received.promise
    controller.abort()
    await rejected
    await closed.promise
    // The pool may preconnect a replacement idle socket after cancellation.
    expect(requestSocket?.destroyed).toBe(true)
    expect(requestCount).toBe(1)
  })

  it('preserves Request.signal cancellation while reading a streaming body', async () => {
    const closed = deferred()
    const origin = await listen((req, res) => {
      req.socket.once('close', () => closed.resolve())
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: first\n\n')
    })
    useDirectDispatcher()
    const controller = new AbortController()
    const request = new Request(origin.url, { signal: controller.signal })
    const response = await resolvePiFetch()(request)
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: first\n\n')
    const rejected = expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await rejected
    await closed.promise
    reader.releaseLock()
  })
})
