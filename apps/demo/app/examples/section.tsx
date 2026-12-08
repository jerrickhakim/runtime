import type { ReactNode } from 'react'

/** The panel's lists: a rounded box of rows, each a name and its actions, which wrap under it on a narrow screen. */
export const list = 'm-0 list-none divide-y divide-line overflow-hidden rounded-xl border border-line bg-bg p-0'
export const row = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 hover:bg-fg/[0.03] sm:px-5'
export const heading = 'm-0 text-[15px] font-semibold tracking-tight'
export const empty = 'm-0 rounded-xl border border-dashed border-line px-5 py-6 text-sm text-muted'

/** One part of the clone panel: a heading, a line under it, and its list or form. */
export function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <header>
        <h3 className={heading}>{title}</h3>
        {note && <p className="m-0 mt-0.5 text-sm text-muted">{note}</p>}
      </header>
      {children}
    </section>
  )
}
