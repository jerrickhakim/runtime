'use client'

import { ansiColor, ansiSpans, type AnsiSpan, type LogBuffer, type LogEntry } from '@repogo/runtime'
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import styles from './console-panel.module.css'

type Filter = 'all' | 'problems'
const none: readonly LogEntry[] = []

/**
 * The runtime's console, from a log buffer (@repogo/runtime's `createLogBuffer`): its lines with their colours,
 * newest at the bottom, following them while scrolled to the end. Warnings and errors can be shown alone; the
 * runtime's `lifecycle` metrics are hidden until asked for.
 */
export function ConsolePanel({ logs }: { logs: LogBuffer }) {
  const entries = useSyncExternalStore(logs.subscribe, () => logs.entries, () => none)
  const [filter, setFilter] = useState<Filter>('all')
  const [metrics, setMetrics] = useState(false)
  const [search, setSearch] = useState('')
  const list = useRef<HTMLDivElement>(null)
  // Whether the list was at its end before the last lines came: it stays there, unless scrolled up to read.
  const following = useRef(true)

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return entries.filter((entry) => (metrics || !entry.metric)
      && (filter === 'all' || entry.stream === 'stderr')
      && (!needle || entry.text.toLowerCase().includes(needle)))
  }, [entries, filter, metrics, search])
  const problems = useMemo(() => {
    let errors = 0
    let warnings = 0
    for (const entry of entries) {
      if (entry.level === 'error') errors++
      else if (entry.level === 'warn') warnings++
    }
    return { errors, warnings }
  }, [entries])

  useLayoutEffect(() => {
    if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [shown])

  return (
    <section className={styles.console} aria-label="Console">
      <div className={styles.toolbar}>
        <strong>Console</strong>
        <div className={styles.segmented} role="group" aria-label="Show">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          <button type="button" aria-pressed={filter === 'problems'} onClick={() => setFilter('problems')}>
            Problems{problems.errors + problems.warnings > 0 && <span className={problems.errors ? styles.errorCount : styles.warnCount}>{problems.errors + problems.warnings}</span>}
          </button>
        </div>
        <label className={styles.toggle}>
          <input type="checkbox" checked={metrics} onChange={(event) => setMetrics(event.target.checked)} />
          Metrics
        </label>
        <input className={styles.search} type="search" placeholder="Filter" aria-label="Filter lines" value={search} spellCheck={false}
          onChange={(event) => setSearch(event.target.value)} />
        <button type="button" className={styles.clear} onClick={() => logs.clear()} disabled={!entries.length}>Clear</button>
      </div>
      <div ref={list} className={styles.lines} role="log" aria-live="off" tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
        }}>
        {shown.length ? shown.map((entry) => <Line key={entry.id} entry={entry} />)
          : <p className={styles.empty}>{entries.length ? 'No lines match.' : 'Nothing logged yet.'}</p>}
      </div>
    </section>
  )
}

const Line = memo(function Line({ entry }: { entry: LogEntry }) {
  const spans = useMemo(() => ansiSpans(entry.text), [entry.text])
  return (
    <div className={styles.line} data-level={entry.level} data-note={entry.note || undefined} data-metric={entry.metric || undefined}>
      <time className={styles.time} dateTime={new Date(entry.time).toISOString()}>{clock(entry.time)}</time>
      <span className={styles.text}>{spans.map((span, index) => <span key={index} style={spanStyle(span)}>{span.text}</span>)}</span>
    </div>
  )
})

function spanStyle({ fg, bg, bold, dim, italic, underline }: AnsiSpan): CSSProperties | undefined {
  if (fg === undefined && bg === undefined && !bold && !dim && !italic && !underline) return undefined
  const color = (value: number | string) => ansiColor(value) ?? `var(--ansi-${value})`
  return {
    color: fg === undefined ? undefined : color(fg),
    background: bg === undefined ? undefined : color(bg),
    fontWeight: bold ? 600 : undefined,
    opacity: dim ? 0.6 : undefined,
    fontStyle: italic ? 'italic' : undefined,
    textDecoration: underline ? 'underline' : undefined,
  }
}

function clock(time: number) {
  const date = new Date(time)
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}
