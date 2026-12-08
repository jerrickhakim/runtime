'use client'

import { useEffect, useState } from 'react'
import { useCounter } from './store'

export function Counter() {
  const { count, increment, reset } = useCounter()
  // Disabled until React hydrates: a click on the server-rendered button would do nothing.
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={!hydrated}
        onClick={increment}
        className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-wait disabled:opacity-50"
      >
        Count {count}
      </button>
      <button
        type="button"
        disabled={!hydrated || count === 0}
        onClick={reset}
        className="rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-800"
      >
        Reset
      </button>
    </div>
  )
}

/** The Open Graph image for the current count, rendered by /api/og: the dark one when the page is dark. */
export function OgPreview() {
  const count = useCounter((state) => state.count)
  const src = `/api/og?title=${encodeURIComponent(`Count ${count}`)}`
  return (
    <a href={src} className="mt-4 block">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={`${src}&theme=dark`} />
        <img src={src} alt={`Open Graph image: Count ${count}`} width={1200} height={630} className="h-auto w-full rounded-lg ring-1 ring-zinc-200 dark:ring-zinc-800" />
      </picture>
      <span className="mt-2 block font-mono text-xs text-zinc-500 dark:text-zinc-400">{src}</span>
    </a>
  )
}
