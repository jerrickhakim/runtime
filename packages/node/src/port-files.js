// fs.js's transport across threads, for files handed over (files.js) in a cross-origin isolated session: one worker
// holds them (app/files-worker.js) and does nothing else, and the session's worker and each worker_threads thread
// read and write them through a MessagePort of their own, synchronously, as Node's threads share one file system.
// A call posts its request, then waits on a SharedArrayBuffer (Atomics.wait) for the answer the holder writes there.
// The holder runs no project code, so it is always free to answer: napi-rs WebAssembly (Rolldown) and Emscripten
// (sharp) block the session's thread while their threads start and work, and those threads read files meanwhile.
// The shared buffer is a header (Int32: done, status, length) and the body. A body larger than the buffer is kept
// by the holder until the caller hands over a larger buffer (`grow`).

const HEADER = 12
const OVERFLOW = -1
const INITIAL = 1 << 20
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// Answers on `port`: `transport`'s calls (send), and `holder`'s methods (files.js's write, place, remove, mkdir,
// rename and changes) for the session. A port asking to `connect` another gets that one answered too, and one asking
// for a thread gets it from `makeThread(control, message)`, for a child process from `makeProcess` (files-worker.js). Every port answered joins one `hub`,
// so each client's `changes` are what the others changed (changeHub below).
export function serveFiles(port, transport, { holder = transport, makeThread = null, makeProcess = null, hub = changeHub(holder) } = {}) {
  const client = hub.join()
  let buffer = null
  let overflow = null
  const reply = ({ status, body }) => {
    const header = new Int32Array(buffer, 0, 3)
    if (HEADER + body.length > buffer.byteLength) {
      overflow = { status, body }
      header[1] = OVERFLOW
      header[2] = body.length
    } else {
      new Uint8Array(buffer, HEADER, body.length).set(body)
      header[1] = status
      header[2] = body.length
    }
    Atomics.store(header, 0, 1)
    Atomics.notify(header, 0)
  }
  const failure = (error) => ({ status: 500, body: encoder.encode(JSON.stringify({ code: error?.code ?? 'EIO', message: error?.message })) })
  port.onmessage = async ({ data }) => {
    if (data.type === 'connect') return serveFiles(data.port, transport, { holder, makeThread, makeProcess, hub })
    if (data.type === 'thread') return makeThread(data.control, data.message)
    if (data.type === 'process') return makeProcess(data.control, data.message)
    if (data.type === 'buffer') buffer = data.buffer
    if (data.type === 'grow') {
      buffer = data.buffer
      const answer = overflow
      overflow = null
      return reply(answer)
    }
    if (data.type === 'call') {
      let answer
      try {
        const changes = hub.changesOf(data.op, data.path, data.data, transport)
        answer = transport.send(data.op, data.path, data.data)
        if (answer.status === 200) hub.changed(client, changes)
      } catch (error) {
        answer = failure(error)
      }
      reply({ status: answer.status, body: answer.body ?? new Uint8Array(0) })
    }
    if (data.type === 'method') {
      let answer
      try {
        const value = data.name === 'changes' ? await hub.changes(client) : await holder[data.name](...data.args)
        answer = { status: 200, body: encoder.encode(JSON.stringify(value ?? null)) }
      } catch (error) {
        answer = failure(error)
      }
      reply(answer)
    }
  }
}

// The clients of one holder, and what each hasn't heard of yet: as an OS tells every process watching of a write, a
// client's `changes` are the others' writes through the transport, and every edit made through the holder's own
// methods or that its files report themselves (`holder.changes`: the editor's saves, the phone's disk). A client's own
// writes aren't in its queue: a runtime's watchers hear those from the code that wrote them (watch.js). A client is
// queued for once it has asked for changes, so one that never watches (most threads) holds nothing. Installed
// packages and Next's output aren't reported, as files.js reports neither.
export function changeHub(holder) {
  const clients = new Set()
  const unwatched = /^\/(node_modules|\.next)(\/|$)/
  const tell = (from, changes) => {
    for (const client of clients) if (client !== from && client.queue) client.queue.push(...changes)
  }
  return {
    join() {
      const client = { queue: null }
      clients.add(client)
      return client
    },
    // What a call will change, worked out before it's made: whether a written file is new needs a look first.
    changesOf(op, path, data, transport) {
      if (!edits.has(op)) return []
      if (op === 'rename') return [{ path, kind: 'removed' }, { path: data.to, kind: 'added' }].filter((change) => !unwatched.test(change.path))
      if (unwatched.test(path)) return []
      if (op === 'write') return [{ path, kind: transport.send('lstat', path).status === 200 ? 'changed' : 'added' }]
      return [{ path, kind: op === 'mkdir' ? 'added' : op === 'utimes' ? 'changed' : 'removed' }]
    },
    changed(from, changes) {
      if (changes.length) tell(from, changes)
    },
    async changes(client) {
      client.queue ??= []
      tell(null, (await holder.changes?.()) ?? [])
      return client.queue.splice(0)
    },
  }
}

const edits = new Set(['write', 'mkdir', 'rm', 'unlink', 'rename', 'utimes'])

// The transport on a thread, or in the session's worker: every call waits for the holder's answer. `method(name,
// args)` calls one of the holder's methods; `connect()` gives another thread a port of its own, and
// `makeThread(control, message, transfer)` has the holder start one (worker-threads.js), without waiting;
// `makeProcess` the same for a child process (sync-children.js).
export function portFiles(port) {
  let buffer = new SharedArrayBuffer(INITIAL)
  let header = new Int32Array(buffer, 0, 3)
  port.postMessage({ type: 'buffer', buffer })

  function ask(message) {
    port.postMessage(message)
    Atomics.wait(header, 0, 0)
    Atomics.store(header, 0, 0)
    if (header[1] === OVERFLOW) {
      let size = buffer.byteLength
      while (size < HEADER + header[2]) size *= 2
      buffer = new SharedArrayBuffer(size)
      header = new Int32Array(buffer, 0, 3)
      port.postMessage({ type: 'grow', buffer })
      Atomics.wait(header, 0, 0)
      Atomics.store(header, 0, 0)
    }
    return { status: header[1], body: new Uint8Array(buffer, HEADER, header[2]).slice() }
  }

  const send = (op, path, data) => ask({ type: 'call', op, path, data })
  return {
    send,
    sendAsync: async (op, path, data) => send(op, path, data),
    // fs.watch on a thread hears nothing: the session's own watchers hear of edits.
    changes: async () => [],
    method(name, args) {
      const { status, body } = ask({ type: 'method', name, args })
      const value = JSON.parse(decoder.decode(body))
      if (status !== 200) throw Object.assign(new Error(value.message ?? value.code), { code: value.code })
      return value
    },
    connect() {
      const channel = new MessageChannel()
      port.postMessage({ type: 'connect', port: channel.port2 }, [channel.port2])
      return channel.port1
    },
    makeThread(control, message, transfer) {
      port.postMessage({ type: 'thread', control, message }, [control, ...transfer])
    },
    makeProcess(control, message, transfer) {
      port.postMessage({ type: 'process', control, message }, [control, ...transfer])
    },
  }
}

// files.js's API in the session's worker, on the files the holder keeps: the same calls, each a round trip.
export function heldFiles(port) {
  const remote = portFiles(port)
  const method = (name) => (...args) => remote.method(name, args)
  return {
    send: remote.send,
    sendAsync: remote.sendAsync,
    changes: async () => remote.method('changes', []),
    write: method('write'),
    place: method('place'),
    remove: method('remove'),
    mkdir: method('mkdir'),
    rename: method('rename'),
    connect: remote.connect,
    makeThread: remote.makeThread,
    makeProcess: remote.makeProcess,
  }
}
