'use client'

import { boot, type LogBuffer, type PreviewStatus, type Session } from '@repogo/runtime'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPerf } from '@/lib/runtime-perf'

export interface PreviewState {
  url: string | null
  title: string
  canGoBack: boolean
  canGoForward: boolean
  status: PreviewStatus
}

const idle: PreviewState = { url: null, title: '', canGoBack: false, canGoForward: false, status: 'idle' }

// A runtime example (Next.js, Express, Hono) as an editor runs it with @repogo/runtime: a session on the example's
// origin, made from the files the page holds, then `session.bootstrap()`, the install and the dev script as a
// terminal would run them. Its packages come from the example's node_modules through NodeFS routes (`dependencies`,
// so the install is skipped), or, with `install`, from the lockfile, installed in the browser. The app shows in the
// SDK's preview, in the element `container` is given. `files()` is read when a session starts, so a restart
// (`restart`) runs the edits made so far, and comes back to the page the app was on. Until the app has content, the
// preview shows the runtime's loader, the page RepoGo's app shows; `failed` says the runtime didn't start, which a
// page shows itself when the loader may not be up. With `logs`, every session's console lines go to that buffer,
// with a note at each start and restart, so a console view keeps them across restarts. In a cross-origin isolated page
// the session shares its files (`sharedFiles`), so terminals open on it (session.openTerminal).
export function useSession(siteURL: string, files: () => Record<string, string | Uint8Array>, enabled: boolean,
  { install = false, title = 'Running app', logs }: { install?: boolean; title?: string; logs?: LogBuffer } = {}) {
  const [run, setRun] = useState(0)
  const [status, setStatus] = useState('Starting the runtime…')
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<PreviewState>(idle)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const session = useRef<Session | null>(null)
  const [current, setCurrent] = useState<Session | null>(null)
  const readFiles = useRef(files)
  readFiles.current = files
  const lastURL = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled || !target) return
    let ended = false
    const perf = createPerf()
    const demo = window as unknown as { repogoPerf?: () => unknown }
    demo.repogoPerf = () => perf.report()
    let stopLogs: (() => void) | undefined
    logs?.note(run ? 'Restarting…' : 'Starting the runtime…')

    ;(async () => {
      const files = readFiles.current()
      const created = await boot({ origin: siteURL, outbound: true })
        .create({ files, ...(install ? {} : { dependencies: { url: '/__repogo/node/fs/' } }), sharedFiles: crossOriginIsolated })
      if (ended) return created.dispose()
      session.current = created
      setCurrent(created)
      stopLogs = logs?.follow(created)
      created.on('log', ({ line }) => perf.take(line))
      const shown = created.preview
      const sync = () => {
        if (shown.url) lastURL.current = shown.url
        setPreview({ url: shown.url, title: shown.title, canGoBack: shown.canGoBack, canGoForward: shown.canGoForward, status: shown.status })
      }
      shown.on('navigate', sync)
      shown.on('status', sync)
      shown.on('update', sync)
      // A first page that hasn't shown: the console says so, beside the lines that say how far it got.
      shown.on('stalled', ({ path, seconds }) => {
        logs?.note(`${path} hasn't shown after ${seconds} s. The lines above show how far it got; Reload in the preview asks again.`, 'warn')
        if (!ended) setStatus(`${path} hasn't shown after ${seconds} s`)
      })

      let summary = ''
      let command = '' // the dev server's, from bootstrap's first `starting` status
      let listened = 0
      // The first page: from the server listening to its frame's load, for the status and the console's table.
      const stopStatus = shown.on('status', ({ status }) => {
        if (status !== 'loading' || !shown.frame) return
        stopStatus()
        shown.frame.addEventListener('load', () => {
          const ms = performance.now() - listened
          perf.firstPage(ms)
          // The pool reports once its transforms settle, shortly after the page loads.
          setTimeout(() => perf.report(), 1500)
          if (!ended) setStatus(`${summary}, first page in ${(ms / 1000).toFixed(1)} s`)
        }, { once: true })
      })
      const started = performance.now()
      const path = lastURL.current ? new URL(lastURL.current).pathname + new URL(lastURL.current).search : '/'
      const { dev } = await created.bootstrap({
        preview: target,
        // `?stallAfter=<ms>` on the page shortens the stuck-page wait, for the tests (preview.spec.ts).
        previewOptions: { path, title, ...stallAfter() },
        onStatus: ({ status, detail }) => {
          if (ended) return
          if (status === 'starting' && !command) command = detail
          if (status === 'ready') {
            listened = performance.now()
            summary = `${command} in a Web Worker · started in ${((listened - started) / 1000).toFixed(1)} s`
            return setStatus(`${summary}; compiling…`)
          }
          if (detail.length < 120) setStatus(detail)
        },
      })
      const code = await dev.exited
      if (code !== 0 && code !== 143 && !ended) {
        setStatus(`The dev server exited with ${code}`)
        logs?.note(`The dev server exited with ${code}`, 'error')
      }
    })().catch((error: Error) => {
      if (ended) return
      logs?.note(`The dev server didn't start: ${error.message}`, 'error')
      setFailed(true)
      setStatus(`The dev server didn't start: ${error.message.split('\n')[0]}`)
    })

    return () => {
      ended = true
      stopLogs?.()
      session.current?.dispose()
      session.current = null
      setCurrent(null)
      delete demo.repogoPerf
      setPreview(idle)
      setStatus('Starting the runtime…')
      setFailed(false)
    }
  }, [siteURL, enabled, install, title, run, target, logs])

  return {
    status,
    failed,
    setStatus,
    session,
    /** The session as state, for what renders with it (terminals): null until it's made, and while it restarts. */
    current,
    preview,
    /** A ref for the element the app's frame goes in. */
    container: useCallback((element: HTMLElement | null) => setTarget(element), []),
    restart: () => setRun((count) => count + 1),
  }
}

/** The page's `?stallAfter=<ms>`, as the preview's option, for tests that need a first page to count as stuck. */
function stallAfter(): { stallAfter?: number } {
  const value = Number(new URLSearchParams(location.search).get('stallAfter'))
  return Number.isFinite(value) && value > 0 ? { stallAfter: value } : {}
}
