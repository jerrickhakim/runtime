'use client'

import { useEffect, useRef, useState } from 'react'
import type { Session, Terminal as RuntimeTerminal } from '@repogo/runtime'
import type { AttachedXterm } from '@repogo/runtime/xterm'
import styles from './terminal.module.css'

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`
const welcome = [
  "A shell on the project's files: pipes, redirects, globs, grep, sed, jq, find, and help for the rest.",
  "node, npm, npx and the project's packages' commands run on the Node runtime; their output can't be piped yet.",
]

export type TerminalProps = {
  /** The project's running session, which the terminal opens on; null while it starts. */
  session: Session | null
  /** Why there's no session to open on, when there won't be one. */
  unavailable?: string
  /** Whether it's on screen, so it takes the keys when shown. */
  shown: boolean
}

/** A terminal on the project's session (session.openTerminal), shown with xterm.js. A session restarting opens a new one. */
export function Terminal({ session, unavailable, shown }: TerminalProps) {
  const screen = useRef<HTMLDivElement>(null)
  const view = useRef<AttachedXterm | null>(null)
  const [failed, setFailed] = useState('')

  useEffect(() => {
    if (!session || !screen.current) return
    let ended = false
    let terminal: RuntimeTerminal | null = null
    ;(async () => {
      const [{ attachXterm }, opened] = await Promise.all([import('@repogo/runtime/xterm'), session.openTerminal()])
      terminal = opened
      if (ended || !screen.current) return void opened.close()
      view.current = attachXterm(opened, screen.current)
      for (const line of welcome) view.current.xterm.writeln(dim(line))
      view.current.focus()
      const code = await opened.exited
      if (!ended) view.current?.xterm.writeln(dim(`\r\nThe terminal ended with ${code}. Close it, or open another with +.`))
    })().catch((error: Error) => { if (!ended) setFailed(error.message) })
    return () => {
      ended = true
      setFailed('')
      view.current?.detach()
      view.current = null
      void terminal?.close()
    }
  }, [session])

  useEffect(() => { if (shown) view.current?.focus() }, [shown])

  const note = failed || (session ? '' : unavailable ?? 'The terminal opens once the project is running…')
  return (
    <div className={styles.screen}>
      {note && <p className={styles.note} role={failed ? 'alert' : 'status'}>{note}</p>}
      <div className={styles.xterm} ref={screen} />
    </div>
  )
}
