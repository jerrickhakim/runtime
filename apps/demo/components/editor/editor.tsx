'use client'

import type { GitStatusEntry } from '@pierre/trees'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CodePane, type View } from './code-pane'
import { ArrowLeft, EditorFileTree } from './file-tree'
import { EditorTabs } from './tabs'
import type { EditorSource } from './types'
import { useDocs } from './use-docs'
import styles from './editor.module.css'

export type { EditorSource } from './types'

/** A file tree, tabs, and code that can be edited, saved (⌘S) and compared with the last commit. */
export function Editor({ source, initialPath }: { source: EditorSource; initialPath?: string }) {
  const sessionId = useId()
  const { docs, load, refresh, setDraft, save } = useDocs(source)
  const [tabs, setTabs] = useState<string[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [view, setView] = useState<View>('code')
  const [error, setError] = useState('')
  const [committedChanges, setCommittedChanges] = useState<GitStatusEntry[]>([])
  // On a phone the files and the open file take turns on the screen.
  const [screen, setScreen] = useState<'files' | 'file'>('files')

  const open = useCallback(
    (path: string) => {
      setTabs((current) => (current.includes(path) ? current : [...current, path]))
      setActive(path)
      setView('code')
      setError('')
      void load(path).catch((error) => setError(error.message))
    },
    [load],
  )

  function close(path: string) {
    const index = tabs.indexOf(path)
    const rest = tabs.filter((tab) => tab !== path)
    setTabs(rest)
    if (active === path) setActive(rest[Math.min(index, rest.length - 1)] ?? null)
  }

  const refreshChanges = useCallback(() => source.changes().then(setCommittedChanges), [source])
  useEffect(() => { void refreshChanges().catch((error) => setError(error.message)) }, [refreshChanges])

  // Once: the paths change as files come and go, and that mustn't take the user back to this file.
  const openedInitial = useRef(false)
  useEffect(() => {
    if (openedInitial.current || !initialPath || !source.paths.includes(initialPath)) return
    openedInitial.current = true
    open(initialPath)
  }, [initialPath, source.paths, open])

  useEffect(() => source.watch?.((path) => {
    void refresh(path).catch((error) => setError(error.message))
    void refreshChanges().catch((error) => setError(error.message))
  }), [source, refresh, refreshChanges])

  const saveActive = useCallback(async () => {
    if (!active) return
    try {
      setError('')
      await save(active)
      await refreshChanges()
    } catch (error) { setError((error as Error).message) }
  }, [active, save, refreshChanges])

  // ⌘S / Ctrl+S saves the open file, wherever focus is.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveActive()
      }
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [saveActive])

  // The tree marks what differs from the last commit: saved changes, and drafts not saved yet.
  const gitStatus = useMemo(() => {
    const entries = new Map(committedChanges.map((entry) => [entry.path, entry]))
    for (const doc of Object.values(docs)) {
      if (doc.draft !== doc.saved && !entries.has(doc.path)) entries.set(doc.path, { path: doc.path, status: 'modified' })
    }
    return [...entries.values()]
  }, [committedChanges, docs])

  const doc = active ? docs[active] : undefined
  const changed = doc != null && !doc.binary && doc.draft !== (doc.committed ?? '')
  const unsaved = doc != null && doc.draft !== doc.saved

  return (
    <div className={styles.editor} data-screen={screen}>
      <aside className={styles.sidebar}>
        <EditorFileTree name={source.name} paths={source.paths} gitStatus={gitStatus} active={active} initialPath={initialPath} onOpen={(path) => { open(path); setScreen('file') }} />
      </aside>

      <section className={styles.main}>
        <div className={styles.fileBar}>
          <button type="button" className={styles.up} onClick={() => setScreen('files')} aria-label="Back to files"><ArrowLeft /></button>
          <strong>Files</strong>
        </div>
        <EditorTabs tabs={tabs} active={active} docs={docs} onSelect={setActive} onClose={close} />
        {active && (
          <div className={styles.toolbar}>
            <span className={styles.path}>{active}</span>
            <div className={styles.segmented} role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'code'} onClick={() => setView('code')}>
                Code
              </button>
              <button type="button" aria-pressed={view === 'changes'} onClick={() => setView('changes')} disabled={!changed}>
                Changes
              </button>
            </div>
            <button type="button" className={styles.save} onClick={() => void saveActive()} disabled={!unsaved}>
              {unsaved ? 'Save' : 'Saved'}
            </button>
          </div>
        )}
        {error && <p className={styles.hint} role="alert">{error}</p>}
        {!active ? (
          <p className={styles.hint}>Choose a file in the tree.</p>
        ) : !doc ? (
          <p className={styles.hint}>Reading {active}…</p>
        ) : (
          <CodePane key={active} projectId={`${source.id}:${sessionId}`} doc={doc} view={changed ? view : 'code'} onDraft={setDraft} />
        )}
      </section>
    </div>
  )
}
