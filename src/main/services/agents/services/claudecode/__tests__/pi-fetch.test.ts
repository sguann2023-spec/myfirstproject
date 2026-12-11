import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { setImmediate } from 'node:timers/promises'
import { Agent, ProxyAgent, MockAgent, Request as UndiciRequest, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveClientType } from '@shared/network/clientMeta'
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

describe('Pi default transport client metadata', () => {
  let agent: MockAgent
  let previousDispatcher: ReturnType<typeof getGlobalDispatcher>
  const path = '/llm/chat/v1/chat/completions'
  const officialOrigin = 'https://open.vectcut.com'
  const body = JSON.stringify({ model: 'qwen4-35b', messages: [{ role: 'user', content: 'hello' }] })

  beforeEach(() => {
    previousDispatcher = getGlobalDispatcher()
    agent = new MockAgent()
    agent.disableNetConnect()
    setGlobalDispatcher(agent)
  })

  afterEach(async () => {
    setGlobalDispatcher(previousDispatcher)
    vi.unstubAllGlobals()
    await agent.close()
  })

  const intercept = (origin = officialOrigin) => {
    const received = vi.fn(async (options: { headers: Record<string, string>; body: unknown }) => {
      let requestBody = options.body
      if (requestBody && typeof requestBody === 'object' && Symbol.asyncIterator in requestBody) {
        let text = ''
        const decoder = new TextDecoder()
        for await (const chunk of requestBody as AsyncIterable<Uint8Array>) text += decoder.decode(chunk, { stream: true })
        requestBody = text + decoder.decode()
      }
      return JSON.stringify({
        headers: Object.fromEntries(Object.entries(options.headers).map(([key, value]) => [key.toLowerCase(), value])),
        body: requestBody
      })
    })
    agent.get(origin).intercept({ path, method: 'POST' }).reply(200, received)
    return received
  }

  it('tags official requests without using global fetch or mutating caller headers', async () => {
    const received = intercept()
    const globalFetch = vi.fn()
    vi.stubGlobal('fetch', globalFetch)
    const headers = new Headers({ Authorization: 'Bearer test-token', 'Content-Type': 'application/json' })
    const response = await sharedPiFetch(officialOrigin + path, { method: 'POST', headers, body })
    const payload = await response.json()

    expect(payload.headers['x-client-type']).toBe(resolveClientType())
    expect(payload.headers.authorization).toBe('Bearer test-token')
    expect(payload.body).toBe(body)
    expect(headers.has('X-Client-Type')).toBe(false)
    expect(globalFetch).not.toHaveBeenCalled()
    expect(received).toHaveBeenCalledOnce()
    agent.assertNoPendingInterceptors()
  })

  it.each(['native', 'undici'])('preserves %s Request headers and body', async kind => {
    intercept()
    const RequestClass = kind === 'native' ? Request : UndiciRequest
    const request = new RequestClass(officialOrigin + path, {
      method: 'POST', headers: { Authorization: 'Bearer request-token', 'X-Client-Type': 'desktop' }, body
    })
    const response = await sharedPiFetch(request as Request)
    const payload = await response.json()

    expect(payload.headers['x-client-type']).toBe('desktop')
    expect(payload.headers.authorization).toBe('Bearer request-token')
    expect(payload.body).toBe(body)
    agent.assertNoPendingInterceptors()
  })

  it('respects init header overrides and an explicit client type', async () => {
    intercept()
    const request = new Request(officialOrigin + path, {
      method: 'POST', headers: { Authorization: 'Bearer old-token' }, body
    })
    const response = await sharedPiFetch(request, {
      headers: { Authorization: 'Bearer override-token', 'X-Client-Type': 'pc' }
    })
    const payload = await response.json()

    expect(payload.headers.authorization).toBe('Bearer override-token')
    expect(payload.headers['x-client-type']).toBe('pc')
    expect(payload.body).toBe(body)
    agent.assertNoPendingInterceptors()
  })

  it('does not tag third-party requests', async () => {
    const origin = 'https://provider.example'
    intercept(origin)
    const response = await sharedPiFetch(origin + path, { method: 'POST', body })
    const payload = await response.json()

    expect(payload.headers['x-client-type']).toBeUndefined()
    agent.assertNoPendingInterceptors()
  })

  it.each(['request', 'init'])('preserves cancellation from the %s signal', async source => {
    const controller = new AbortController()
    const reason = new Error('cancelled by caller')
    controller.abort(reason)
    const request = new Request(officialOrigin + path, {
      method: 'POST', body, ...(source === 'request' ? { signal: controller.signal } : {})
    })

    await expect(sharedPiFetch(request, source === 'init' ? { signal: controller.signal } : undefined)).rejects.toBe(reason)
  })

  it('leaves caller-owned transports unchanged', () => {
    const customFetch = vi.fn<typeof globalThis.fetch>()
    expect(resolvePiFetch(customFetch)).toBe(customFetch)
    expect(resolvePiFetch()).toBe(sharedPiFetch)
  })
})
