'use client'

import { useEffect, useRef, useState } from 'react'
import { runtimeFiles, viteOnNode, type ProjectFiles } from '@/lib/project'
import { useSession } from '../../examples/[name]/use-session'

// An example run as the workspace runs it, the preview only: on the Node runtime (`session.bootstrap()`, in the
// SDK's preview, which shows the runtime's loader until the app has content), or, for a Vite app with an index.html, by the bundler on its origin, which asks this page for the
// files.
export function ExamplePreview({ name, kind, files, siteURL }: {
  name: string; kind: 'vite' | 'next' | 'node'; files: ProjectFiles; siteURL: string
}) {
  const onRuntime = kind !== 'vite' || viteOnNode
  // Only `next dev` has nodefs-serve to read the example's installed packages from disk.
  const fromDisk = kind === 'next' && process.env.NODE_ENV === 'development'
  const runtime = useSession(siteURL, () => runtimeFiles(files), onRuntime, { install: onRuntime && !fromDisk, title: name })
  const frame = useRef<HTMLIFrameElement>(null)
  const [bundlerURL, setBundlerURL] = useState<string | null>(null)
  const [status, setStatus] = useState('Starting the bundler…')
  const [bundled, setPainted] = useState(false)
  const painted = onRuntime ? runtime.preview.status === 'ready' : bundled

  useEffect(() => {
    if (onRuntime) return
    const origin = new URL(siteURL).origin
    setBundlerURL(`${siteURL}?parentOrigin=${encodeURIComponent(location.origin)}`)
    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type === 'repogo-bundler-ready') {
        setStatus('Bundling…')
        frame.current.contentWindow?.postMessage({ type: 'repogo-files', files }, origin)
      } else if (event.data?.type === 'repogo-bundle') {
        setStatus(`Bundled in ${event.data.bundleMS} ms`)
        setPainted(true)
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [onRuntime, siteURL, files])

  const shown = onRuntime ? runtime.status : status
  return (
    <main className="embed">
      {onRuntime ? <div ref={runtime.container} className="embed-app" />
        : bundlerURL && <iframe ref={frame} title={name} src={bundlerURL} className={painted ? 'painted' : undefined}
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals" />}
      {!painted && (!onRuntime || runtime.failed) && <div className="embed-loader" role="status"><span className="embed-spinner" aria-hidden="true" /><span>{shown}</span></div>}
      {painted && <p className="embed-status" role="status">{shown}</p>}
    </main>
  )
}
