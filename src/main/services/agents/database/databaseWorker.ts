import { parentPort, workerData } from 'node:worker_threads'
import { createServer, type Socket } from 'node:net'
import { PersistentRecordStore } from './persistentRecordStore'
import { DATABASE_ENDPOINT_ATTEMPTS, databaseEndpoint, encodeFrame, FrameDecoder, storageConfiguration } from './brokerProtocol'

const database: string = workerData.database
const ownerToken: string = workerData.ownerToken
const configuration = storageConfiguration(workerData.overlayStorage)
const sockets = new Set<Socket>()
const configuredSockets = new WeakSet<Socket>()
let store: PersistentRecordStore | undefined
let startupFailure: Error | undefined
let stopping = false
let maintenance = false
let relocationFence = false
const relocationControls = new Set(['backupStorage', 'pauseForRelocation', 'resumeAfterRelocation', 'shutdown'])
const queue: Array<{ socket: Socket; request: any }> = []
let draining = false

function errorData(error: any): any {
  return error && { name: error.name, message: error.message ?? String(error), stack: error.stack, code: error.code, rawCode: error.rawCode,
    frameBytes: error.frameBytes, maxFrameBytes: error.maxFrameBytes, cause: error.cause ? errorData(error.cause) : undefined }
}

function reply(socket: Socket, id: number, value?: unknown, error?: unknown, fatal = true): void {
  if (!socket.destroyed) socket.write(encodeFrame({ id, value, error: errorData(error), fatal }))
}

function stopBroker(): void {
  stopping = true
  store?.close()
  for (const socket of sockets) {
    socket.end()
    const timer = setTimeout(() => socket.destroy(), 1000)
    timer.unref()
    socket.once('close', () => clearTimeout(timer))
  }
  server.close(() => parentPort?.close())
}

// Queue ownership spans one statement only. No BEGIN, mutex or transaction handle.
async function drain(): Promise<void> {
  if (draining || (!store && !startupFailure)) return
  draining = true
  try {
    while (queue.length) {
      // Keep the endpoint and clients alive during a reversible cutover. Control
      // requests must be able to pass the parked SQL or resume would deadlock.
      const index = relocationFence ? queue.findIndex(({ request }) => relocationControls.has(request.method)) : 0
      if (index < 0) break
      const [{ socket, request }] = queue.splice(index, 1)
      const { id, method, args = [] } = request
      try {
        if (request.database !== database) throw new Error('Database broker endpoint identity mismatch')
        if (startupFailure) throw startupFailure
        if (stopping) throw new Error('Database broker is shutting down')
        if (maintenance && method !== 'shutdown' && method !== 'beginMaintenance') throw new Error('Database broker is offline for storage replacement')
        if (method !== 'hello' && method !== 'shutdown' && !configuredSockets.has(socket)) throw new Error('Database broker requires a configuration hello')
        let value: unknown
        switch (method) {
          case 'hello':
            if (args[1] !== configuration) {
              configuredSockets.delete(socket)
              throw new Error('Database broker storage configuration mismatch')
            }
            configuredSockets.add(socket)
            value = { owner: args[0] === ownerToken, historyRevision: true, topicHistoryRevision: true }
            break
          case 'execute': value = store!.execute(args[0], args[1]); break
          case 'executeMultiple': store!.executeMultiple(args[0]); break
          case 'batch': case 'migrate': value = store!.batch(args[0]); break
          case 'applyMigration': store!.applyMigration(args[0], args[1], args[2]); break
          case 'finalizeSchema': store!.finalizeSchema(); break
          case 'historyRevision': value = store!.historyRevision(); break
          case 'topicHistoryRevision': value = store!.topicHistoryRevision(args[0], args[1]); break
          case 'backup':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can export storage')
            await store!.backup(args[1])
            break
          case 'backupStorage':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can export storage')
            try {
              value = await store!.backupStorage(args[1])
            } catch (error) {
              // An output path error does not invalidate an otherwise healthy store.
              if (store!.isStopped) throw error
              reply(socket, id, undefined, error, false)
              continue
            }
            break
          case 'pauseForRelocation':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can relocate storage')
            relocationFence = true
            break
          case 'resumeAfterRelocation':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can relocate storage')
            relocationFence = false
            break
          case 'compactStorage':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can compact storage')
            value = store!.compactStorage()
            break
          case 'beginMaintenance':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can replace storage')
            store!.close()
            maintenance = true
            break
          case 'shutdown':
            if (args[0] !== ownerToken) throw new Error('Only the broker owner can shut it down')
            reply(socket, id)
            stopBroker()
            continue
          default: throw new Error(`Unsupported append broker method: ${method}`)
        }
        reply(socket, id, value)
      } catch (error) {
        const requestOnly = ['execute', 'executeMultiple', 'batch', 'migrate', 'historyRevision', 'topicHistoryRevision', 'compactStorage'].includes(method)
          && !startupFailure && !stopping && !maintenance && configuredSockets.has(socket)
          && request.database === database && store && !store.isStopped
        reply(socket, id, undefined, error, !requestOnly)
      }
    }
  } finally {
    draining = false
  }
}

const server = createServer(socket => {
  sockets.add(socket)
  const decoder = new FrameDecoder()
  socket.on('error', () => socket.destroy())
  socket.on('close', () => sockets.delete(socket))
  socket.on('data', chunk => {
    try {
      decoder.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk), request => {
        queue.push({ socket, request })
        drain()
      })
    } catch { socket.destroy() }
  })
})

let listenAttempt = 0

server.on('error', error => {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'EADDRINUSE' && !store) {
    // Losing candidates never open the writable append file.
    parentPort?.postMessage({ ready: true, owner: false })
    parentPort?.close()
  } else if (code === 'EACCES' && !store && listenAttempt + 1 < DATABASE_ENDPOINT_ATTEMPTS) {
    listenAttempt += 1
    server.listen(databaseEndpoint(database, listenAttempt), onListening)
  } else {
    parentPort?.postMessage({ error: errorData(error) })
    store?.close()
    for (const socket of sockets) socket.destroy()
    server.close(() => parentPort?.close())
  }
})

async function onListening(): Promise<void> {
  try {
    // Result representation belongs to each client, never to durable recovery.
    parentPort?.postMessage({ progress: true, phase: 'opening' })
    const progress = (phase: string, count?: number, total?: number, detail?: string) => parentPort?.postMessage({ progress: true, phase, count, total, detail })
    store = workerData.overlayStorage
      ? await PersistentRecordStore.openOverlay(database, 'bigint', progress, workerData.overlayStorage)
      : await PersistentRecordStore.open(database, 'bigint', progress)
    console.info('[PersistentRecordStore] Database ready', store.startup)
    parentPort?.postMessage({ ready: true, owner: true })
    drain()
  } catch (error) {
    startupFailure = error instanceof Error ? error : new Error(String(error))
    parentPort?.postMessage({ error: errorData(error) })
    drain()
    stopBroker()
  }
}

server.listen(databaseEndpoint(database), onListening)
