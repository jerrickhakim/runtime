'use client'

import { useEffect, useRef, useState } from 'react'
import { StackIcon } from '../home/stack-icon'
import { useSession } from '../examples/[name]/use-session'
import { runtimeFiles, watchesFiles, type ProjectFiles } from '@/lib/project'
import type { TechId } from '@/lib/stack'
import styles from './dashboard.module.css'
import { FilesPanel } from './tree-app/files-panel'

type Project = { name: string, description: string, stack: TechId[] }
type Loaded = { name: string, kind: 'vite' | 'next' | 'node', siteURL: string, files: ProjectFiles }

function Icon({ children, size = 20 }: { children: React.ReactNode, size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

// The project in the address (`?project=`), or the first one.
function initialProject(projects: Project[]) {
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('project')
  return projects.find((project) => project.name === asked)?.name ?? projects[0]?.name ?? null
}

export function Dashboard({ projects }: { projects: Project[] }) {
  const [filesOpen, setFilesOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)

  useEffect(() => setPicked(initialProject(projects)), [projects])

  // A project change: fetch its files as JSON, then hand them to the session below.
  useEffect(() => {
    if (!picked) return
    const url = new URL(location.href)
    url.searchParams.set('project', picked)
    history.replaceState(null, '', url)
    let current = true
    setLoaded(null)
    setLoadError(null)
    fetch(`/scratch/files/${picked}`)
      .then((response) => response.ok ? response.json() as Promise<Loaded> : Promise.reject(new Error(`${response.status}`)))
      .then((project) => current && setLoaded(project))
      .catch((error: Error) => current && setLoadError(`Couldn't load ${picked}'s files: ${error.message}`))
    return () => { current = false }
  }, [picked])

  // Only `next dev` has nodefs-serve to read an example's installed packages from disk; the rest install here.
  const fromDisk = loaded?.kind === 'next' && process.env.NODE_ENV === 'development'
  const runtime = useSession(loaded?.siteURL ?? '', () => runtimeFiles(loaded?.files ?? {}), !!loaded,
    { install: !fromDisk, title: loaded?.name })
  const shown = runtime.preview
  const preview = runtime.session.current?.preview

  const path = shown.url ? new URL(shown.url).pathname + new URL(shown.url).search : '/'
  const [address, setAddress] = useState(path)
  const [addressFor, setAddressFor] = useState(path)
  if (path !== addressFor) { setAddressFor(path); setAddress(path) }

  // A save from the Files panel goes into the files the panel and a restart start from. A Node server has no watcher,
  // so it starts again with the edit; a dev server (Next, Vite, Nuxt) takes it through session.fs, and the preview
  // updates itself (HMR, or a reload). As the project workspace does it.
  const save = (path: string, contents: string) => {
    if (!loaded) return
    const files = { ...loaded.files, [`/${path}`]: contents }
    setLoaded({ ...loaded, files })
    if (!watchesFiles(files)) return runtime.restart()
    runtime.session.current?.fs.writeFile(path, contents)
      .catch((error: Error) => runtime.setStatus(`Couldn't save ${path}: ${error.message}`))
  }

  const state = loadError || runtime.failed ? 'failed' : shown.status === 'ready' ? 'ready' : 'loading'
  const message = loadError ?? (loaded ? runtime.status : `Loading ${picked ?? 'a project'}…`)

  return (
    <div className={styles.dashboard}>
      <main className={styles.stage}>
        <form className={styles.router} onSubmit={(event) => { event.preventDefault(); preview?.go(address) }}>
          <div className={styles.routerNav}>
            <button type="button" aria-label="Back" disabled={!shown.canGoBack} onClick={() => preview?.back()}>
              <Icon size={16}><path d="m15 18-6-6 6-6" /></Icon>
            </button>
            <button type="button" aria-label="Forward" disabled={!shown.canGoForward} onClick={() => preview?.forward()}>
              <Icon size={16}><path d="m9 18 6-6-6-6" /></Icon>
            </button>
            <button type="button" aria-label="Reload" disabled={!shown.url} onClick={() => preview?.reload()}>
              <Icon size={16}><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></Icon>
            </button>
          </div>
          <div className={styles.address}>
            <span className={styles.status} data-state={state} title={message} />
            <button ref={opener} type="button" className={styles.host} aria-haspopup="listbox" aria-expanded={picking}
              onClick={() => setPicking((open) => !open)}>
              {picked ?? 'Pick a project'}
              <Icon size={12}><path d="m6 9 6 6 6-6" /></Icon>
            </button>
            <input value={address} onChange={(event) => setAddress(event.target.value)} spellCheck={false}
              aria-label="Route" disabled={!shown.url} onFocus={(event) => event.target.select()} />
          </div>
          <div className={styles.routerNav}>
            <button type="button" aria-label="Files" aria-pressed={filesOpen} disabled={!loaded}
              onClick={() => setFilesOpen((open) => !open)}>
              <Icon size={16}><path d="M4 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /></Icon>
            </button>
            <a href={shown.url ?? undefined} target="_blank" rel="noreferrer" aria-label="Open in a new tab"
              aria-disabled={!shown.url}>
              <Icon size={16}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></Icon>
            </a>
          </div>
          {picking && (
            <ProjectPicker projects={projects} picked={picked} opener={opener} onClose={() => setPicking(false)}
              onPick={(name) => { setPicking(false); setPicked(name) }} />
          )}
        </form>

        {/* The SDK makes the app's frame in here: the runtime's loader first, then the app once it has content. */}
        <div ref={runtime.container} className={styles.app} />
        {/* Files: the project's tree and editor over the preview, which keeps running underneath. */}
        {filesOpen && loaded && <FilesPanel key={loaded.name} name={loaded.name} files={loaded.files} onSave={save} />}
        {state !== 'ready' && !filesOpen && (
          <div className={styles.loading} role="status" data-state={state}>
            {state === 'loading' && <span className={styles.spinner} aria-hidden />}
            <span>{message}</span>
          </div>
        )}
      </main>
    </div>
  )
}

// The quick switch above the address, its search at the bottom by the router: type to filter, Enter picks the first,
// Escape or a click outside closes it, in the preview too.
function ProjectPicker({ projects, picked, opener, onPick, onClose }: {
  projects: Project[], picked: string | null, opener: React.RefObject<HTMLButtonElement | null>,
  onPick: (name: string) => void, onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const shown = projects.filter((project) => `${project.name} ${project.description}`.toLowerCase()
    .includes(query.trim().toLowerCase()))

  useEffect(() => {
    // The button that opens it toggles it, so a click there is left to the button.
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!box.current?.contains(target) && !opener.current?.contains(target)) onClose()
    }
    // A click in the preview's frame never reaches this document, but it takes the focus from this window.
    const blurred = () => onClose()
    // Deferred, so the click that opened it doesn't close it.
    const timer = setTimeout(() => {
      document.addEventListener('pointerdown', outside)
      window.addEventListener('blur', blurred)
    })
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('blur', blurred)
    }
  }, [onClose, opener])

  return (
    <div ref={box} className={styles.picker}>
      <ul role="listbox" aria-label="Projects">
        {shown.map((project) => (
          <li key={project.name} role="option" aria-selected={project.name === picked}>
            <button type="button" onClick={() => onPick(project.name)}>
              <span className={styles.pickerIcon}>{project.stack[0] && <StackIcon id={project.stack[0]} size={18} />}</span>
              <span className={styles.pickerText}>
                <strong>{project.name}</strong>
                {project.description && <small>{project.description}</small>}
              </span>
              {project.name === picked && <span className={styles.pickerRunning} title="Open" />}
            </button>
          </li>
        ))}
        {!shown.length && <li className={styles.pickerEmpty}>No project matches “{query}”</li>}
      </ul>
      <input autoFocus placeholder="Switch project…" value={query} spellCheck={false} aria-label="Find a project"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
          if (event.key === 'Enter') { event.preventDefault(); if (shown[0]) onPick(shown[0].name) }
        }} />
    </div>
  )
}
