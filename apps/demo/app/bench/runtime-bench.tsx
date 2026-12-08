'use client'

import { boot } from '@repogo/runtime'
import { useEffect, useRef, useState } from 'react'
import type { BenchResult } from '@/lib/bench'
import styles from './runtime-bench.module.css'
type Timings = Record<string, number | string>

// Lines for RepoGo's log server, sent together a moment after the first of them, to this demo's ./log route, or to
// another demo's (`?log=<its origin>`): a deployed demo's page through a tunnel to the Mac that runs the log server.
let pendingLines: string[] = []
let logRelay = '/bench/log'
function logLine(line: string) {
  if (pendingLines.push(line) > 1) return
  setTimeout(() => {
    const body = JSON.stringify(pendingLines)
    pendingLines = []
    fetch(logRelay, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => {})
  }, 250)
}

/** An example's files: text by path, and other files base64. */
export type BenchFiles = { text: Record<string, string>; binary: Record<string, string> }

// An example run as an editor runs it on the Node runtime, in a session on `siteURL`: the files handed over, `npm
// install` from its lockfile, `npm run dev`, the app in a frame; then, with `edit`, an edit to its first source
// file, saved, and the frame reloaded. Each step's time, from this page's start, goes to the console once as
// `vite-runtime {json}` (scripts/time-vite.mjs reads it) and to the page. Framed, the steps' durations also go to
// the parent as a `repogo-bench` message.
export function RuntimeBench({ name, siteURL, files: example, edit = true }: { name: string; siteURL: string; files: BenchFiles; edit?: boolean }) {
  const [appURL, setAppURL] = useState<string | null>(null)
  const [frameKey, setFrameKey] = useState(0)
  // The frame on show; a newer one (frameKey) loads hidden over it and takes its place when its shell arrives, so the pane shows
  // the placeholder or the last page while Next compiles, never a blank frame.
  const [shownKey, setShownKey] = useState<number | null>(null)
  const [lines, setLines] = useState<string[]>(['Starting…'])
  const loaded = useRef<(() => void) | null>(null)
  const frames = useRef(new Map<number, HTMLIFrameElement>())

  useEffect(() => {
    if (!appURL) return
    const receive = (event: MessageEvent) => {
      if (event.origin === new URL(appURL).origin && event.source === frames.current.get(frameKey)?.contentWindow && event.data?.type === 'repogo-content-ready') setShownKey(frameKey)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [appURL, frameKey])

  useEffect(() => {
    let disposed = false
    const timings: Timings = {}
    const mark = (step: string) => (timings[step] = Math.round(performance.now()))
    const say = (line: string) => setLines((current) => [...current.slice(-30), line])
    const frameLoad = () => new Promise<void>((resolve) => (loaded.current = resolve))
    const files: Record<string, string | Uint8Array> = { ...example.text }
    for (const [path, encoded] of Object.entries(example.binary)) files[path] = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
    const result: BenchResult = { side: 'runtime', example: name, ok: false, phases: {} }
    const report = () => {
      if (window.parent !== window) window.parent.postMessage({ type: 'repogo-bench', result }, location.origin)
    }
    const start = performance.now()
    let last = start
    let steps: ((step: string) => void) | null = null
    const phase = (key: keyof BenchResult['phases']) => {
      const now = performance.now()
      result.phases[key] = Math.round(now - last)
      last = now
      steps?.(key)
    }

    ;(async () => {
      // `?shared=1` has a worker of their own hold the files (sharedFiles), in a cross-origin isolated page
      // (`?isolated=1`): scripts/bench.mjs --ab shared compares it with the files in the session's worker.
      const sharedFiles = new URLSearchParams(location.search).get('shared') === '1'
      const session = await boot({ origin: siteURL }).create({ files, sharedFiles })
      if (disposed) return session.dispose()
      // `?log=1` sends the runtime's lifecycle lines and each step's time to RepoGo's log server (./log), category
      // `safari-bench`, as RepoGo logs its own: a phone's Safari timed beside RepoGo's web view.
      const logTo = new URLSearchParams(location.search).get('log')
      if (logTo) {
        if (logTo !== '1') logRelay = `${new URL(logTo).origin}/bench/log`
        logLine(`Starting ${name} bench at ${location.origin}`)
        session.on('log', ({ line }) => {
          const text = line.replace(/^\w+: /, '')
          if (text.startsWith('lifecycle ')) logLine(`log: ${text}`)
        })
        steps = (step) => logLine(`bench ${JSON.stringify({ example: name, step, elapsedMS: Math.round(performance.now() - start), phases: result.phases, ...timings })}`)
      }
      mark('sessionMS')
      phase('startMS')
      const install = await session.spawn('npm', ['install'])
      const reader = install.stdout.getReader()
      for (let line = await reader.read(); !line.done; line = await reader.read()) {
        say(line.value.trim())
        const cached = /\((\d+) from the cache\)/.exec(line.value)
        if (cached) timings.packagesFromCache = result.packagesFromCache = Number(cached[1])
      }
      if ((await install.exited) !== 0) throw new Error(await new Response(install.stderr).text())
      mark('installedMS')
      phase('installMS')
      const ready = new Promise<string>((resolve) => session.on('server-ready', ({ url }) => resolve(url)))
      const dev = await session.spawn('npm', ['run', 'dev'])
      dev.stdout.pipeTo(new WritableStream({ write: (line) => say(line.trim()) })).catch(() => {})
      const errors: string[] = []
      dev.stderr.pipeTo(new WritableStream({ write: (line) => void errors.push(line) })).catch(() => {})
      const url = await Promise.race([ready, dev.exited.then((code) => {
        throw new Error(`npm run dev exited with ${code}: ${errors.join('').trim().slice(0, 4000)}`)
      })])
      mark('viteReadyMS')
      phase('devReadyMS')
      const first = frameLoad()
      setAppURL(url)
      await first
      mark('firstPageMS')
      phase('firstPageMS')
      result.phases.totalMS = Math.round(performance.now() - start)

      const source = Object.keys(example.text).filter((path) => /^\/(src|app)\/.*\.[jt]sx?$/.test(path)).sort()[0]
      if (edit && source) {
        const editing = performance.now()
        await session.fs.writeFile(source, `${example.text[source]}\n`)
        const reloaded = frameLoad()
        setFrameKey((count) => count + 1)
        await reloaded
        timings.editToReloadMS = result.phases.editReloadMS = Math.round(performance.now() - editing)
      }
      timings.example = name
      result.ok = true
      steps?.('done')
      report()
      console.log(`vite-runtime ${JSON.stringify(timings)}`)
      say(`Done: ${JSON.stringify(timings)}`)
    })().catch((error: Error) => {
      result.error = error.message.slice(0, 500)
      steps?.(`failed: ${result.error}`)
      report()
      console.log(`vite-runtime ${JSON.stringify({ error: error.message.slice(0, 500) })}`)
      say(`Failed: ${error.message}`)
    })
    return () => {
      disposed = true
    }
  }, [name, siteURL, example, edit])

  return (
    <main className={styles.runner}>
      <div className={styles.panes}>
        <pre role="log" aria-label="Output" className={styles.log}>{lines.join('\n')}</pre>
        <div className={styles.stage}>
          {shownKey === null && <div className={styles.placeholder}>{appURL ? 'Loading the app…' : 'The app shows here.'}</div>}
          {appURL && [...new Set([shownKey, frameKey])].filter((key) => key !== null).map((key) => (
            <iframe key={key} ref={element => { if (element) frames.current.set(key, element); else frames.current.delete(key) }} title={name} src={appURL} sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
              className={key === shownKey ? styles.frame : `${styles.frame} ${styles.loading}`}
              onLoad={key === frameKey ? () => { setShownKey(key); loaded.current?.() } : undefined} />
          ))}
        </div>
      </div>
    </main>
  )
}
