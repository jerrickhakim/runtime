'use client'

import { boot } from '@repogo/runtime'
import { useEffect, useRef, useState } from 'react'
import { runtimeFiles, type ProjectFiles } from '@/lib/project'

// Runs the folder's files with the runtime SDK: a session on the project's origin, then bootstrap(), which installs
// its packages and starts its dev script, and shows the app in the preview element below.
export function LocalProject({ path, siteURL, files }: { path: string, siteURL: string, files: ProjectFiles }) {
  const preview = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState('Starting the runtime…')

  useEffect(() => {
    let ended = false
    const session = boot({ origin: siteURL, outbound: true }).create({ files: runtimeFiles(files), sharedFiles: crossOriginIsolated })
    session.then(async (session) => {
      if (ended) return
      session.on('log', ({ line }) => console.log(line))
      const { dev } = await session.bootstrap({
        preview: preview.current!,
        previewOptions: { title: path },
        onStatus: ({ detail }) => !ended && setStatus(detail),
      })
      const code = await dev.exited
      if (!ended) setStatus(`The dev server exited with ${code}`)
    }).catch((error: Error) => !ended && setStatus(`It didn't start: ${error.message}`))
    return () => {
      ended = true
      session.then((session) => session.dispose()).catch(() => {})
    }
  }, [siteURL, path, files])

  return (
    <main style={{ display: 'flex', flexDirection: 'column', height: '100dvh', font: '13px system-ui, sans-serif' }}>
      <header style={{ padding: '8px 12px', borderBottom: '1px solid #8884' }}>
        <strong>{path}</strong> · {Object.keys(files).length} files · {status}
      </header>
      {/* The SDK makes its frames in here (the loader, then the app); .preview-app in globals.css sizes them. */}
      <div ref={preview} className="preview-app" style={{ minHeight: 0 }} />
    </main>
  )
}
