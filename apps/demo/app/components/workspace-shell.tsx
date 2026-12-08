'use client'

import Link from 'next/link'
import { motion, type Variants } from 'framer-motion'
import { useId, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'

const pages = ['editor', 'preview'] as const
type Page = (typeof pages)[number]
const titles: Record<Page, string> = { editor: 'Editor', preview: 'Preview' }

// Rocko AI's onboarding slide: the page coming in moves 24px on a spring as it fades and grows from 98%. Both
// pages stay mounted, so edits and the running app survive a switch; the one out of view is hidden once it's gone.
const slideTransition = { type: 'spring', stiffness: 400, damping: 40, mass: 0.8, duration: 0.4 } as const
const slide: Variants = {
  center: { zIndex: 1, x: 0, opacity: 1, scale: 1, visibility: 'visible' },
  before: { zIndex: 0, x: -24, opacity: 0, scale: 0.98, transitionEnd: { visibility: 'hidden' } },
  after: { zIndex: 0, x: 24, opacity: 0, scale: 0.98, transitionEnd: { visibility: 'hidden' } },
}

/**
 * Shared chrome: the editor and the running app side by side, split by a draggable handle; on a phone, two pages
 * switched by the tabs or the dots. The panes are the same elements either way, so nothing reloads on a resize.
 */
export function WorkspaceShell({ name, url, editor, preview, console: logs, onReload, onNavigate, history, actions }: {
  name: string; url: string; editor: ReactNode; preview: ReactNode; onReload?: () => void
  /** The app's console, below the preview and split from it by a handle dragged up and down; a button shows it. */
  console?: ReactNode
  /** Makes the address editable: Enter loads what's typed, a path or a URL on the app's origin, in the preview. */
  onNavigate?: (address: string) => void
  /** Back and forward buttons; each is disabled while its function is missing. */
  history?: { back?: () => void; forward?: () => void }
  actions?: ReactNode
}) {
  const [address, setAddress] = useState(url)
  const [shown, setShown] = useState(url)
  if (url !== shown) { setShown(url); setAddress(url) }
  const phone = usePhone()
  const [page, setPage] = useState<Page>(onReload ? 'preview' : 'editor')
  const [width, setWidth] = useState(50)
  const [dragging, setDragging] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const id = useId()
  const current = pages.indexOf(page)
  const resize = (value: number) => setWidth(Math.max(20, Math.min(80, value)))
  const [consoleShown, setConsoleShown] = useState(true)

  function show(next: Page, focus = false) {
    setPage(next)
    if (focus) document.getElementById(`${id}-${next}-tab`)?.focus()
  }

  const pane = (view: Page, index: number) => (
    <motion.section key={view} id={`${id}-${view}`} role={phone ? 'tabpanel' : 'region'} aria-labelledby={phone ? `${id}-${view}-tab` : undefined}
      aria-label={phone ? undefined : titles[view]} className={`pane browser pane-${view}`} inert={phone && page !== view}
      variants={slide} initial={false} transition={slideTransition}
      animate={!phone || index === current ? 'center' : index < current ? 'before' : 'after'}>
      {view === 'preview' && <form className="browser-address" onSubmit={(event) => { event.preventDefault(); onNavigate?.(address) }}>{history && <><button type="button" onClick={history.back} disabled={!history.back} aria-label="Back">←</button><button type="button" onClick={history.forward} disabled={!history.forward} aria-label="Forward">→</button></>}<button type="button" onClick={onReload} disabled={!onReload} aria-label="Reload">↻</button><input aria-label="Project URL" value={address} readOnly={!onNavigate} spellCheck={false} onChange={(event) => setAddress(event.target.value)} onFocus={(event) => event.target.select()} /><a href={url} target="_blank" rel="noreferrer" aria-label="Open in new tab">↗</a>{logs && <button type="button" className="console-toggle" aria-pressed={consoleShown} onClick={() => setConsoleShown((shown) => !shown)} aria-label={consoleShown ? 'Hide console' : 'Show console'} title="Console"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3M13 15h4" /></svg></button>}</form>}
      <div className="browser-panel">{view === 'editor' ? editor : logs ? <PreviewSplit preview={preview} console={logs} shown={consoleShown} /> : preview}</div>
    </motion.section>
  )

  return (
    <main className="studio">
      <header className="studio-header">
        <Link href="/" className="studio-back" aria-label="Back to projects"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7" /></svg></Link>
        <h1>{name}</h1>
        {phone && <div className="studio-tabs" role="tablist" aria-label="Workspace view">
          {pages.map((view) => (
            <button key={view} id={`${id}-${view}-tab`} role="tab" aria-selected={page === view} aria-controls={`${id}-${view}`} tabIndex={page === view ? 0 : -1}
              onClick={() => show(view)}
              onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); show(view === 'editor' ? 'preview' : 'editor', true) } }}>
              {page === view && <motion.span layoutId={`${id}-tab`} className="studio-tab-indicator" transition={slideTransition} />}
              <span>{titles[view]}</span>
            </button>
          ))}
        </div>}
        <div className="studio-actions">{actions}</div>
      </header>
      <div ref={container} className={phone ? 'pager' : `studio-split${dragging ? ' resizing' : ''}`} style={{ '--editor-width': `${width}%` } as CSSProperties}>
        {[
          pane('editor', 0),
          !phone && <div key="handle" className="resize-handle" role="separator" tabIndex={0} aria-label="Resize editor" aria-orientation="vertical" aria-controls={`${id}-editor`} aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(width)}
            onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setDragging(true) }}
            onPointerMove={(event) => { if (dragging && container.current) { const box = container.current.getBoundingClientRect(); resize((event.clientX - box.left) / box.width * 100) } }}
            onPointerUp={(event) => { event.currentTarget.releasePointerCapture(event.pointerId); setDragging(false) }}
            onLostPointerCapture={() => setDragging(false)}
            onDoubleClick={() => setWidth(50)}
            onKeyDown={(event) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); resize(event.key === 'Home' ? 20 : event.key === 'End' ? 80 : width + (event.key === 'ArrowLeft' ? -2 : 2)) } }} />,
          pane('preview', 1),
        ]}
      </div>
      {phone && <nav className="pager-dots" aria-label="Pages">
        {pages.map((view) => (
          <button key={view} type="button" aria-label={`Show ${titles[view].toLowerCase()}`} aria-current={page === view ? 'page' : undefined} onClick={() => show(view)}>
            <motion.span animate={{ width: page === view ? 18 : 6, opacity: page === view ? 1 : 0.35 }} transition={slideTransition} />
          </button>
        ))}
      </nav>}
    </main>
  )
}

/**
 * The preview above the console, split by a handle dragged up and down (or moved with the arrow keys); the console
 * takes 30% at first, and between 10% and 80%. A hidden console stays mounted, so its lines and filters are kept.
 */
function PreviewSplit({ preview, console: logs, shown }: { preview: ReactNode; console: ReactNode; shown: boolean }) {
  const [height, setHeight] = useState(30)
  const [dragging, setDragging] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const id = useId()
  const resize = (value: number) => setHeight(Math.max(10, Math.min(80, value)))
  return (
    <div ref={container} className={`preview-split${dragging ? ' resizing-rows' : ''}${shown ? '' : ' console-hidden'}`} style={{ '--console-height': `${height}%` } as CSSProperties}>
      <div className="preview-split-top">{preview}</div>
      {shown && <div className="resize-handle-rows" role="separator" tabIndex={0} aria-label="Resize console" aria-orientation="horizontal" aria-controls={id} aria-valuemin={10} aria-valuemax={80} aria-valuenow={Math.round(height)}
        onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setDragging(true) }}
        onPointerMove={(event) => { if (dragging && container.current) { const box = container.current.getBoundingClientRect(); resize((box.bottom - event.clientY) / box.height * 100) } }}
        onPointerUp={(event) => { event.currentTarget.releasePointerCapture(event.pointerId); setDragging(false) }}
        onLostPointerCapture={() => setDragging(false)}
        onDoubleClick={() => setHeight(30)}
        onKeyDown={(event) => { if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) { event.preventDefault(); resize(event.key === 'Home' ? 80 : event.key === 'End' ? 10 : height + (event.key === 'ArrowUp' ? 2 : -2)) } }} />}
      <div id={id} className="preview-split-console" hidden={!shown}>{logs}</div>
    </div>
  )
}

const phoneQuery = '(max-width: 760px)'

/** Whether the screen is phone-sized; the server renders the desktop layout. */
export function usePhone() {
  return useSyncExternalStore(
    (changed) => { const query = matchMedia(phoneQuery); query.addEventListener('change', changed); return () => query.removeEventListener('change', changed) },
    () => matchMedia(phoneQuery).matches,
    () => false,
  )
}
