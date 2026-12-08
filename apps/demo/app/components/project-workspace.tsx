'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeStats } from '@repogo/git'
import { createLogBuffer } from '@repogo/runtime'
import { ConsolePanel } from '@/components/console/console-panel'
import { TerminalPanel } from '@/components/terminal/terminal-panel'
import { gitClient, gitHubAuth } from '@/lib/git-client'
import { listed, openRepo, openSample, type Project } from '@/lib/projects'
import { saveSessionChanges, type ProjectChange } from '@/lib/session-saver'
import { projectKind, runtimeFiles, viteOnNode, watchesFiles, type ProjectFiles } from '@/lib/project'
import { WorkspaceShell } from './workspace-shell'
import { useSession } from '../examples/[name]/use-session'

const Editor = dynamic(() => import('@/components/editor/editor').then((module) => module.Editor), {
  ssr: false, loading: () => <p className="editor-message">Loading editor…</p>,
})

type Props = {
  name: string
  /** `next`: the Next.js version its package.json was set to (lib/next-version.ts), installed rather than read from disk. */
  sample?: { kind: 'vite' | 'next' | 'node'; files: ProjectFiles; siteURL: string; next?: string }
  initialFile?: string
}

export function ProjectWorkspace({ name, sample, initialFile }: Props) {
  const [loaded, setLoaded] = useState<{ project: Project; files: ProjectFiles; url: string; snapshotError?: string } | null>(null)
  const [error, setError] = useState('')
  const [cloning, setCloning] = useState('')
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const project = sample ? await openSample({ name, kind: sample.kind, files: sample.files, next: sample.next })
        : await openRepo(name, ({ phase, loaded, total }) => {
          if (!cancelled) setCloning(`Cloning ${name} · ${phase}${total ? ` ${Math.round((loaded / total) * 100)}%` : ''}`)
        })
      let snapshotError: string | undefined
      const files = await project.snapshot().catch((error) => { snapshotError = error.message; return {} })
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(project.id)))
      const onRuntime = projectKind(files) !== 'vite' || viteOnNode
      // A project on the runtime runs in a cross-origin isolated page: the same page again with `?isolated=1`, which
      // next.config.ts answers with COOP and COEP. Its session then shares its files, which terminals open on, and
      // Vite 8's Rolldown needs (lib/project.ts needsIsolation).
      if (onRuntime && !crossOriginIsolated) {
        const here = new URL(location.href)
        if (here.searchParams.get('isolated') !== '1') {
          here.searchParams.set('isolated', '1')
          return location.replace(here)
        }
        throw new Error("This project runs on the Node runtime, which needs a cross-origin isolated page, and this one isn't")
      }
      const host = `project-${Array.from(hash.subarray(0, 12), (n) => n.toString(16).padStart(2, '0')).join('')}${onRuntime ? '--node' : ''}`
      // A subdomain of the demo's own host (lib/hosts.ts).
      const baseURL = `${location.protocol}//${host}.${location.host}/`
      const url = sample && onRuntime ? sample.siteURL
        : onRuntime ? baseURL : `${baseURL}?parentOrigin=${encodeURIComponent(location.origin)}`
      if (!cancelled) setLoaded({ project, files, url, snapshotError })
    })().catch((error) => { if (!cancelled) setError(error.message) })
    return () => { cancelled = true }
  }, [name, sample])
  if (!loaded) return <main className="page"><Link href="/">← Projects</Link><p role={error ? 'alert' : 'status'}>{error || cloning || 'Opening project…'}</p></main>
  return <Workspace key={loaded.project.id} {...loaded} initialFile={initialFile} />
}

function Workspace({ project, files: initialFiles, url, initialFile, snapshotError }: {
  project: Project; files: ProjectFiles; url: string; initialFile?: string; snapshotError?: string
}) {
  const files = useRef(initialFiles)
  // A Vite app the bundler builds (not on the runtime) has its own frame here; a runtime app's is the SDK's preview.
  const frame = useRef<HTMLIFrameElement>(null)
  const [appKey, setAppKey] = useState(0)
  const [status, setStatus] = useState('Building preview…')
  const [notice, setNotice] = useState('')
  const [committing, setCommitting] = useState(false)
  // The bundler's frame path: the address bar's. A runtime app's is the preview's.
  const [path, setPath] = useState('/')
  const kind = projectKind(initialFiles)
  const onRuntime = kind !== 'vite' || viteOnNode
  const origin = new URL(url).origin
  // Only `next dev` has nodefs-serve to read the sample's installed packages from disk; a deployment installs them,
  // as does a sample on another Next version.
  const fromDisk = project.sample && !project.sample.next && kind === 'next' && process.env.NODE_ENV === 'development'
  // The runtime's console, kept across restarts: this workspace is the project's for as long as it's open.
  const [logs] = useState(() => createLogBuffer())
  const runtime = useSession(url, () => runtimeFiles(files.current), onRuntime && !snapshotError, { install: onRuntime && !fromDisk, title: project.name, logs })
  const runtimeRef = useRef(runtime)
  runtimeRef.current = runtime

  // A repo without an HTML entry is still editable. Server apps need the Node runtime integration.
  const previewIssue = snapshotError ?? (!onRuntime && typeof initialFiles['/index.html'] !== 'string'
    ? 'No app entry point found. Use a root package.json with Next.js or a dev script, or an index.html for a frontend app.' : null)

  useEffect(() => {
    if (onRuntime || previewIssue) return
    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type === 'repogo-bundler-ready') {
        frame.current.contentWindow?.postMessage({ type: 'repogo-files', files: files.current }, origin)
      } else if (event.data?.type === 'repogo-bundle') { setStatus(`Bundled in ${event.data.bundleMS} ms`); setPainted(true) }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [origin, onRuntime, previewIssue])

  // The project's files as they change: a terminal adds and removes them, and the editor follows.
  const [paths, setPaths] = useState(project.paths)
  const externalChanges = useRef(new Set<(path: string) => void>())

  const source = useMemo(() => ({
    ...project,
    paths,
    watch(listener: (path: string) => void) {
      externalChanges.current.add(listener)
      return () => { externalChanges.current.delete(listener) }
    },
    async write(path: string, text: string) {
      await project.write(path, text)
      files.current = { ...files.current, [`/${path}`]: text }
      setNotice(`saved ${path}`)
      try {
        // A Node server has no watcher: it starts again with the edit. A dev server (Next, Vite, Nuxt) takes it
        // through session.fs, and the preview updates itself (HMR, or a reload).
        if (onRuntime && !watchesFiles(files.current)) runtimeRef.current.restart()
        else if (onRuntime) await runtimeRef.current.session.current?.fs.writeFile(path, text)
        else {
          setStatus('Rebuilding preview…')
          frame.current?.contentWindow?.postMessage({ type: 'repogo-files', files: files.current }, origin)
        }
      } catch (error) { setNotice(`Saved ${path}, but preview update failed: ${(error as Error).message}`) }
    },
  }), [project, paths, kind, onRuntime, origin])

  // A file the session changed (a terminal, or its dev server), already saved to the project (session-saver.ts):
  // the file tree and the editor follow it. A server without a watcher uses it when it next starts: a command can
  // write many files, too many to restart for.
  async function sessionChange({ kind, path }: ProjectChange) {
    if (!listed(path)) return
    if (kind === 'removed') {
      const inside = (one: string) => one === path || one.startsWith(`${path}/`)
      setPaths((current) => current.filter((one) => !inside(one)))
      files.current = Object.fromEntries(Object.entries(files.current).filter(([one]) => !inside(one.slice(1))))
    } else {
      setPaths((current) => current.includes(path) ? current : [...current, path].sort())
      const file = await project.file(path).catch(() => null)
      if (file === null) return
      files.current = { ...files.current, [`/${path}`]: file }
    }
    for (const listener of externalChanges.current) listener(path)
  }
  const sessionChangeRef = useRef(sessionChange)
  sessionChangeRef.current = sessionChange
  useEffect(() => {
    if (!runtime.current) return
    return saveSessionChanges(runtime.current, project.store, (change) => void sessionChangeRef.current(change))
  }, [runtime.current, project.store])

  async function reload() {
    try {
      files.current = await project.snapshot()
      setNotice('')
      setStatus('Building preview…')
      if (onRuntime) runtime.restart()
      else setAppKey((key) => key + 1)
    } catch (error) { setNotice((error as Error).message) }
  }

  // The changes' stats in a prompt for the message, then a commit as the signed-in GitHub account. It stays in
  // this browser: /git-proxy only fetches, so there's no push yet.
  async function commit() {
    const repo = project.git
    if (!repo || committing) return
    setCommitting(true)
    try {
      const git = await gitClient()
      const stats = await git.diffStats(repo.dir)
      if (!stats.length) return alert('There are no changes to commit.')
      const user = await (await gitHubAuth()).request('/user')
      if (!user.ok) return alert('Sign in to GitHub on Projects first: commits are made as your GitHub account.')
      const { login, id, name } = await user.json() as { login: string; id: number; name: string | null }
      const message = prompt(`${diffSummary(stats)}\n\nCommit message:`)
      if (!message?.trim()) return
      const made = await git.commit(repo.dir, { message, author: { name: name || login, email: `${id}+${login}@users.noreply.github.com` } })
      alert(`Committed ${made.oid.slice(0, 7)} to ${repo.branch ?? 'HEAD'}: ${made.message}\n\nIt's saved in this browser; pushing to GitHub isn't supported yet.`)
    } catch (error) {
      alert(`The commit failed: ${(error as Error).message}`)
    } finally {
      setCommitting(false)
    }
  }

  // The bundler's frame shows once it has built; a runtime app's preview once its page has content.
  const [bundled, setPainted] = useState(false)
  const painted = onRuntime ? runtime.preview.status === 'ready' : bundled
  const loading = previewIssue ? null : onRuntime ? runtime.status : status

  function navigate(address: string) {
    setNotice('')
    if (onRuntime) {
      try { runtime.session.current?.preview.go(address) } catch (error) { setNotice((error as Error).message) }
      return
    }
    let target: URL
    try { target = new URL(address.trim() || '/', `${origin}/`) } catch { return setNotice(`Not a URL: ${address}`) }
    if (target.origin !== origin) return setNotice(`The preview only opens pages on ${origin}`)
    const next = target.pathname + target.search + target.hash
    // The same path again loads it anew, as a browser's address bar does.
    if (next === path && frame.current) frame.current.src = withPath(url, next)
    else setPath(next)
  }

  const shown = runtime.preview
  const selected = initialFile?.replace(/^\//, '')
  const initialPath = selected && project.paths.includes(selected) ? selected : defaultFile(project.paths)
  return <WorkspaceShell name={project.name} url={onRuntime ? shown.url ?? `${origin}/` : `${origin}${path}`} onReload={reload}
    onNavigate={previewIssue ? undefined : navigate}
    history={onRuntime && !previewIssue ? {
      back: shown.canGoBack ? () => runtime.session.current?.preview.back() : undefined,
      forward: shown.canGoForward ? () => runtime.session.current?.preview.forward() : undefined } : undefined}
    actions={project.git && <button type="button" onClick={commit} disabled={committing}>{committing ? 'Committing…' : 'Commit'}</button>}
    editor={<Editor source={source} initialPath={initialPath} />}
    console={!snapshotError
      ? <TerminalPanel console={onRuntime && !previewIssue ? <ConsolePanel logs={logs} /> : undefined} session={runtime.current}
        unavailable={onRuntime ? undefined : 'The terminal runs on the Node runtime, and this project previews in the bundler.'} />
      : undefined}
    preview={<section className="preview" aria-label="Running app">
      <div className="status" role="status" hidden={!painted && !previewIssue}>{[previewIssue ? 'Preview unavailable' : loading, notice].filter(Boolean).join(' · ')}</div>
      {previewIssue ? <div className="preview-empty"><h2>{snapshotError ? 'Preview unavailable' : 'No supported entry point'}</h2><p>{previewIssue}</p></div> :
        <div className="preview-stage">
          {onRuntime ? <div ref={runtime.container} className="preview-app" />
            : <iframe key={appKey} ref={frame} title={project.name} className={painted ? 'painted' : undefined} aria-hidden={!painted}
              src={withPath(url, path)} sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
              onLoad={() => setTimeout(() => setPainted(true), 4000)} />}
          {!painted && (!onRuntime || runtime.failed) && <div className="preview-loader" aria-hidden="true"><span>{loading}</span></div>}
        </div>}
    </section>} />
}

/** `path` (with its query) on the app at `base`, keeping the query `base` carries, like a Vite app's parentOrigin. */
function withPath(base: string, path: string) {
  const target = new URL(path, base)
  for (const [name, value] of new URL(base).searchParams) if (!target.searchParams.has(name)) target.searchParams.set(name, value)
  return target.href
}

// As `git diff --stat` sums it up, then each file: "M  src/app/page.tsx  +10 −2".
function diffSummary(stats: ChangeStats[]) {
  const added = stats.reduce((sum, one) => sum + one.added, 0)
  const removed = stats.reduce((sum, one) => sum + one.removed, 0)
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
  const letter = { added: 'A', untracked: 'A', modified: 'M', deleted: 'D' } as const
  // Long lists get cut short by the browser's dialog.
  const shown = stats.slice(0, 15).map((one) => `${letter[one.status]}  ${one.path}  ${one.binary ? 'binary' : `+${one.added} −${one.removed}`}`)
  if (stats.length > shown.length) shown.push(`…and ${stats.length - shown.length} more`)
  return [`${plural(stats.length, 'file')} changed, ${plural(added, 'insertion')}(+), ${plural(removed, 'deletion')}(−)`, '', ...shown].join('\n')
}

function defaultFile(paths: readonly string[]) {
  return paths.find((path) => /^(src\/App|app\/page)\.\w+$/.test(path))
    ?? paths.find((path) => /^src\/(index|main)\.[jt]sx?$/.test(path))
    ?? paths.find((path) => /^readme(\.\w+)?$/i.test(path)) ?? paths[0]
}
