// The worker that holds a cross-origin isolated session's handed-over files (files.js), and does nothing else: the
// session's worker (app/worker.js) and its worker_threads threads (app/thread.js) read and write them through ports
// it answers (port-files.js), so it is free to answer while any of them is blocked. It makes their threads too, which
// start only while their maker is free (worker-threads.js). The first message hands over the files, `dependencies`
// (NodeFS routes for /node_modules) and the session's port; it says `ready` once they're in, and `change` with the
// changes to the project's files (files.js's onChange).
// A session on NodeFS routes running a project on Rolldown hands over its routes instead (`routes`: `fs`, NodeFS's
// url, and the session's port), and this worker holds the writable layer over them (memory.js).
import { cached, files, loopback, memory, serveFiles, useNativeFS } from './runtime.js'

addEventListener('message', function begin({ data }) {
  if (data?.type === 'routes') {
    removeEventListener('message', begin)
    try {
      useNativeFS(data.nativeFS)
      const link = loopback(data.fs?.url)
      serveFiles(data.port, memory(cached(link), { persist: link.persist, persistBatch: link.persistBatch }), { makeThread, makeProcess })
      postMessage({ type: 'ready' })
    } catch (error) {
      postMessage({ type: 'ready', error: error?.message ?? String(error) })
    }
    return
  }
  if (data?.type !== 'files') return
  removeEventListener('message', begin)
  try {
    const dependencies = data.dependencies ? cached(loopback(data.dependencies.url), { root: '/node_modules' }) : null
    const held = files(data.files, { dependencies, onChange: (changes) => postMessage({ type: 'change', changes }) })
    serveFiles(data.port, held, { makeThread, makeProcess })
    postMessage({ type: 'ready' })
  } catch (error) {
    postMessage({ type: 'ready', error: error?.message ?? String(error) })
  }
})

// A thread for the session or one of its threads: its own channel goes back on `control`, where `terminate` ends it.
function makeThread(control, message) {
  start(new Worker(new URL('./thread.js', import.meta.url), { type: 'module', name: `thread ${message.threadId}` }), control, message)
}

// A child process a parent waits for, blocked (sync-children.js), on a thread of its own: it answers through shared
// memory; `terminate` on `control` ends it early (a timeout).
function makeProcess(control, message) {
  start(new Worker(new URL('./process.js', import.meta.url), { type: 'module', name: 'child process' }), control, message)
}

function start(thread, control, message) {
  thread.onmessage = ({ data }) => control.postMessage(data)
  thread.onerror = (event) => {
    event.preventDefault()
    control.postMessage({ type: 'worker-error', message: event.message || 'The worker thread failed' })
  }
  control.onmessage = ({ data }) => {
    if (data?.type !== 'terminate') return
    thread.terminate()
    control.close()
  }
  thread.postMessage(message, [message.port, message.files].filter(Boolean))
}
