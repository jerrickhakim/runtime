// A terminal's worker (shipped as terminal.js): host.js starts one for each terminal it opens (repogoTerminalOpen)
// and hands it a port to the session's held files. It runs the shell here, off the page, so a long grep doesn't
// block the page, and reads the files synchronously as the session's threads do. Processes are the page's: a runtime
// command asks the page to run one (`exec`), as host.js's exec processes, and hears its lines and its end.
//
// On NodeFS (an app's site, its files on disk) it's given the routes instead of a port: it reads through them, and
// a write fails as on a read-only file system (EROFS) until NodeFS takes the project's writes.
//
// From the page: `open` ({ files or routes, cols, env, serverRunning }), `input` ({ data }), `resize` ({ cols }), `close`,
// `server` ({ running }), and `process-started`, `process-failed` ({ message }), `process-output` ({ line }) and
// `process-exit` ({ code }), each with its `process`. To the page: `ready`, `output` ({ data }), `exit` ({ code }),
// `exec` ({ process, name, args, env, directory }) and `kill` ({ process, code }).
import { loopback } from '../loopback.js'
import { portFiles } from '../port-files.js'
import { readOnly } from './files.js'
import { Shell } from './shell.js'
import { Output, Terminal } from './terminal.js'

let terminal = null
let output = null
let serverRunning = false
const processes = new Map() // id → { onLine, started, exited }
let nextProcess = 1

addEventListener('message', ({ data }) => {
  switch (data?.type) {
    case 'open': return open(data)
    case 'input': return terminal?.input(data.data)
    case 'resize': return terminal?.resize(data.cols)
    case 'close': return terminal?.end(data.code ?? 0)
    case 'server': serverRunning = data.running; return
    default: if (data?.type?.startsWith('process-')) heard(data)
  }
})

function open({ files, routes, cols, env, serverRunning: running }) {
  serverRunning = running
  output = new Output((text) => postMessage({ type: 'output', data: text }))
  const transport = files ? portFiles(files) : readOnly(loopback(routes))
  const shell = new Shell({ transport, processes: { run }, serverRunning: () => serverRunning, env })
  terminal = new Terminal({ shell, output, cols, onExit: (code) => postMessage({ type: 'exit', code }) })
  terminal.start()
  postMessage({ type: 'ready' })
}

// A runtime command as the page's process: resolves with its code once it ends, and whether Ctrl+C ended it.
function run({ name, args, env, directory }, signal) {
  const id = nextProcess++
  let killed = false
  return new Promise((resolve, reject) => {
    const kill = () => {
      killed = true
      postMessage({ type: 'kill', process: id, code: 130 })
    }
    const done = () => {
      processes.delete(id)
      signal?.removeEventListener('abort', kill)
    }
    const ran = `Running ${[name, ...args].join(' ')}: `
    processes.set(id, {
      onLine: (line) => show(line, ran),
      failed: (message) => { done(); reject(new Error(message)) },
      exited: (code) => { done(); resolve({ code, killed }) },
    })
    signal?.addEventListener('abort', kill, { once: true })
    postMessage({ type: 'exec', process: id, name, args, env, directory })
  })
}

function heard(data) {
  const process = processes.get(data.process)
  if (!process) return
  if (data.type === 'process-output') process.onLine(data.line)
  if (data.type === 'process-failed') process.failed(data.message)
  if (data.type === 'process-exit') process.exited(data.code)
}

// A line of a process's console, as the session's Process has it: warnings and errors to stderr, the rest to stdout,
// what the runtime says it runs for it (`ran`, app/worker.js) as a note, its metrics not at all.
function show(line, ran) {
  const match = /^(log|info|warn|error): ([\s\S]*)$/.exec(line)
  const text = match ? match[2] : line
  if (text.startsWith('lifecycle ')) return
  if (text.startsWith(ran)) return output.note(text)
  if (match && (match[1] === 'warn' || match[1] === 'error')) output.stderr(`${text}\n`)
  else output.stdout(`${text}\n`)
}
