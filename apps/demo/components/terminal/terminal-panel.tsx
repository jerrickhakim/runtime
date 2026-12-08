'use client'

import dynamic from 'next/dynamic'
import { useState, type ReactNode } from 'react'
import type { TerminalProps } from './terminal'
import styles from './terminal.module.css'

const Terminal = dynamic(() => import('./terminal').then((module) => module.Terminal), { ssr: false })

type Tab = 'console' | number

/**
 * The console and the terminals, in tabs: + adds a terminal, × removes one (stopping what it runs). Every terminal
 * opens on the project's running session, beside its dev server.
 */
export function TerminalPanel({ console: logs, session, unavailable }: Pick<TerminalProps, 'session' | 'unavailable'> & {
  console?: ReactNode
}) {
  const [terminals, setTerminals] = useState<number[]>(logs ? [] : [1])
  const [next, setNext] = useState(logs ? 1 : 2)
  const [active, setActive] = useState<Tab>(logs ? 'console' : 1)

  function add() {
    setTerminals((current) => [...current, next])
    setActive(next)
    setNext(next + 1)
  }

  function remove(id: number) {
    const index = terminals.indexOf(id)
    const rest = terminals.filter((one) => one !== id)
    setTerminals(rest)
    if (active === id) setActive(rest[Math.min(index, rest.length - 1)] ?? 'console')
  }

  return (
    <section className={styles.panel} aria-label="Console and terminals">
      <div className={styles.tabs} role="tablist" aria-label="Console and terminals">
        {logs && <button type="button" role="tab" aria-selected={active === 'console'} onClick={() => setActive('console')}>Console</button>}
        {terminals.map((id) => (
          <span key={id} className={styles.tab} data-selected={active === id || undefined}>
            <button type="button" role="tab" aria-selected={active === id} onClick={() => setActive(id)}>Terminal {id}</button>
            <button type="button" className={styles.close} aria-label={`Close terminal ${id}`} title="Close" onClick={() => remove(id)}>×</button>
          </span>
        ))}
        <button type="button" className={styles.add} aria-label="New terminal" title="New terminal" onClick={add}>+</button>
      </div>
      <div className={styles.views}>
        {logs && <div className={styles.view} hidden={active !== 'console'}>{logs}</div>}
        {terminals.map((id) => (
          <div key={id} className={styles.view} hidden={active !== id} role="tabpanel" aria-label={`Terminal ${id}`}>
            <Terminal session={session} unavailable={unavailable} shown={active === id} />
          </div>
        ))}
        {!logs && !terminals.length && <p className={styles.empty}>No terminals. <button type="button" onClick={add}>Open one</button></p>}
      </div>
    </section>
  )
}
