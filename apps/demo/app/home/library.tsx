'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Drawer } from 'vaul'
import type { Example } from '@/lib/examples'
import { techs } from '@/lib/stack'
import { StackIcon } from './stack-icon'

/** The running example's panel's width on a desktop, which the page makes room for (`.home` in globals.css). */
const panelWidth = 'min(50vw, 760px)'

/**
 * The examples as a grid of tiles under the hero, two rows on a desktop. Run one and it opens beside the page on a
 * desktop, pushing the page left, or as a sheet from the bottom on a phone (vaul's Drawer, swiped down to close): framed from /embed/<name> and started only
 * then, so nothing boots until it's asked for. One runs at a time; Stop, or running another, drops its frame and its
 * runtime.
 */
export function Library({ examples }: { examples: Example[] }) {
  const [running, setRunning] = useState<string | null>(null)
  const open = examples.find((example) => example.name === running)

  // An example that needs an isolated page (Vite 8, Astro 7) runs after this page reloads with `?isolated=1`, which
  // next.config.ts answers with COOP and COEP, and `?run=<name>`, which starts it here. A bundler example goes back
  // to a page that isn't: its frame, on another origin, doesn't send COEP, so an isolated page can't load it.
  function run(name: string | null) {
    const example = examples.find((example) => example.name === name)
    if (example && (example.isolated ? !crossOriginIsolated : example.engine === 'bundler' && crossOriginIsolated)) {
      const here = new URL(location.href)
      if (example.isolated) here.searchParams.set('isolated', '1')
      else here.searchParams.delete('isolated')
      here.searchParams.set('run', example.name)
      here.hash = 'library'
      return location.replace(here)
    }
    setRunning(name)
  }
  useEffect(() => {
    const name = new URLSearchParams(location.search).get('run')
    if (name && examples.some((example) => example.name === name)) setRunning(name)
  }, [examples])

  // A desktop has the side panel; anything narrower, the sheet.
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)')
    const change = () => setWide(query.matches)
    change()
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])

  // The sheet locks the page and closes on Escape itself; the panel needs both done here.
  useEffect(() => {
    if (!open || !wide) return
    const root = document.documentElement
    root.style.setProperty('--run-panel', panelWidth)
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setRunning(null)
    addEventListener('keydown', close)
    return () => {
      root.style.removeProperty('--run-panel')
      removeEventListener('keydown', close)
    }
  }, [open, wide])

  return (
    <section id="library" aria-labelledby="library-heading" className="@container mx-auto max-w-[1180px] scroll-mt-16 px-6 pb-20">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <h2 id="library-heading" className="m-0 text-2xl font-semibold tracking-tight">Run a project</h2>
        <p className="m-0 text-sm text-muted">Each runs right on this page. Pick one to start it, or ↗ to edit it.</p>
      </div>

      <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 @lg:grid-cols-3 @2xl:grid-cols-4 @5xl:grid-cols-8">
        {examples.map((example) => {
          const on = example.name === running
          const lead = example.stack[0]
          return (
            <li key={example.name} className="group relative min-w-0">
              <button type="button" onClick={() => run(on ? null : example.name)} aria-pressed={on}
                aria-label={`Run ${example.name}`} title={example.description}
                className={`flex h-full w-full cursor-pointer flex-col items-center gap-2 rounded-2xl border bg-card px-3 pb-3 pt-5 text-center text-fg transition hover:-translate-y-0.5 hover:shadow-lg ${
                  on ? 'border-fg' : 'border-line hover:border-fg/25'}`}>
                <span className="grid size-12 place-items-center rounded-xl border border-line bg-bg">
                  {lead && <StackIcon id={lead} size={28} />}
                </span>
                <span className="w-full truncate text-sm font-semibold tracking-tight">
                  {lead ? techs[lead].name : example.name}
                </span>
                <code className="-mt-2 w-full truncate text-[11px] text-muted">{example.name}</code>
                <span className={`mt-auto rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  on ? 'bg-fg text-bg' : 'bg-bg text-muted group-hover:text-fg'}`}>
                  {on ? 'Running' : 'Run ▸'}
                </span>
              </button>
              <Link href={`/examples/${example.name}`} aria-label={`Open ${example.name} in the editor`}
                title="Open in the editor"
                className="absolute right-2 top-2 grid size-6 place-items-center rounded-md text-xs text-muted opacity-0 transition hover:bg-bg hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
                ↗
              </Link>
            </li>
          )
        })}
      </ul>

      {open && wide && (
        <aside aria-label={`${open.name} running`} style={{ '--run-panel': panelWidth } as React.CSSProperties}
          className="fixed inset-y-0 right-0 z-50 flex w-(--run-panel) animate-run-panel flex-col border-l border-line bg-card shadow-2xl motion-reduce:animate-none">
          <Running example={open} stop={() => setRunning(null)} />
        </aside>
      )}
      {/* On a phone, the page behind the sheet dims; a tap on it, or a swipe down on the handle or header, closes it.
          The frame takes its own touches, so scrolling the example doesn't drag the sheet. */}
      <Drawer.Root open={!!open && !wide} onOpenChange={(next) => !next && setRunning(null)}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-40 bg-black/40" />
          <Drawer.Content aria-describedby={undefined}
            className="fixed inset-x-0 bottom-0 z-50 flex h-[88dvh] flex-col rounded-t-2xl border-t border-line bg-card shadow-2xl outline-none">
            <Drawer.Handle className="mt-2 shrink-0 !bg-line" />
            <Drawer.Title className="sr-only">{open ? `${open.name} running` : 'Example'}</Drawer.Title>
            {open && !wide && <Running example={open} stop={() => setRunning(null)} />}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </section>
  )
}

/** The running example's header and its frame, in the desktop panel or the phone sheet. */
function Running({ example, stop }: { example: Example; stop: () => void }) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-bg">
          {example.stack[0] && <StackIcon id={example.stack[0]} size={22} />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 truncate text-base font-semibold tracking-tight">
            {example.stack[0] ? techs[example.stack[0]].name : example.name} <code className="text-xs font-normal text-muted">{example.name}</code>
          </h3>
          <p className="m-0 truncate text-sm text-muted">{example.description}</p>
        </div>
        <span className="hidden rounded-full border border-line px-2.5 py-0.5 text-[11px] font-medium text-muted sm:inline">
          {example.engine === 'bundler' ? 'Bundler' : 'Node runtime'}
        </span>
        <Link href={`/examples/${example.name}`} className="button hidden sm:inline-flex">Open editor</Link>
        <button type="button" className="button" onClick={stop} aria-label={`Stop ${example.name}`}>Stop</button>
      </div>
      {/* Keyed so switching examples drops the old frame and its runtime, while the panel stays put (no slide). */}
      <iframe key={example.name} title={`${example.name} running`} src={`/embed/${example.name}${crossOriginIsolated ? '?isolated=1' : ''}`} className="block min-h-0 w-full flex-1 border-0 bg-bg" />
    </>
  )
}
