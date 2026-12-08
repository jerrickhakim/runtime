'use client'

import '@xterm/xterm/css/xterm.css'
import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { boot, type Session } from '@repogo/runtime'
import type { Terminal } from '@xterm/xterm'
import { openRepo, type Project } from '@/lib/projects'
import { runtimeFiles } from '@/lib/project'
import { MOCK_KEY } from '@/lib/claude-mock'
import styles from './claude-terminal.module.css'

// Claude Code's last JavaScript build: later releases ship only a native binary (experiments/claude-code).
const VERSION = '2.1.100'
const PACKAGE = 'node_modules/@anthropic-ai/claude-code'
const CLI = `https://cdn.jsdelivr.net/npm/@anthropic-ai/claude-code@${VERSION}/cli.js`
const KEY = 'claude-terminal:api-key'
// Its config (~/.claude, ~/.claude.json) in the project, the only place the runtime can write.
const HOME = '.claude-home'

const color = { dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', cyan: '\x1b[36m', bold: '\x1b[1m', reset: '\x1b[0m' }
// Its config, the package, and the temporary files it writes a file through (`<file>.tmp.<pid>.<time>`, renamed).
const ignored = (path: string) => path === HOME || path.startsWith(`${HOME}/`) || path.startsWith('node_modules/') || /\.tmp\.\d+\.\d+$/.test(path)
// What the runtime says of the process itself, beside what it prints: shown dim.
const runtimeLine = /^(Running node |The process exited with )/

/**
 * Claude Code (2.1.100's cli.js) as a `node` process on the runtime, on a repo's files: /owner/repo/claude. Each
 * prompt runs `claude -p` (`--resume` after the first) with its stream-json shown in xterm.js. Its edits go back
 * into the project, so the editor (/owner/repo) has them. The demo's server makes its requests to api.anthropic.com
 * (lib/outbound.ts): with the key typed here, or with none, its own ANTHROPIC_API_KEY, or else the scripted model
 * (lib/claude-mock.ts).
 */
export function ClaudeTerminal({ name }: { name: string }) {
  const screen = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const session = useRef<Session | null>(null)
  // A session's page runs one process (a spawn waits on its first server), so each turn has a session of its own,
  // started from the last one's files (Claude's transcript in .claude-home among them, which --resume reads).
  const next = useRef<((files: Files) => Promise<void>) | null>(null)
  // The conversation so far, resumed by id: `--continue` leaves out sessions `-p` made.
  const conversation = useRef<string | null>(null)
  const [status, setStatus] = useState('Opening project…')
  const [ready, setReady] = useState(false)
  const [running, setRunning] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [apiKey, setApiKey] = useState('')
  useEffect(() => {
    try { setApiKey(localStorage.getItem(KEY) ?? '') } catch {}
  }, [])

  useEffect(() => {
    let ended = false
    let stopWatch: (() => void) | undefined
    let disposeTerminal: (() => void) | undefined
    ;(async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
      if (ended || !screen.current) return
      const dark = matchMedia('(prefers-color-scheme: dark)').matches
      const term = new Terminal({ convertEol: true, fontSize: 13, cursorBlink: false, disableStdin: true,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        theme: dark ? { background: '#0a0a0a', foreground: '#e5e5e5' } : { background: '#ffffff', foreground: '#111111', cursor: '#111111' } })
      const fit = new FitAddon()
      term.loadAddon(fit)
      term.open(screen.current)
      fit.fit()
      const resize = new ResizeObserver(() => fit.fit())
      resize.observe(screen.current)
      disposeTerminal = () => { resize.disconnect(); term.dispose() }
      terminal.current = term
      const say = (text: string) => term.writeln(text)

      say(`${color.bold}Claude Code ${VERSION}${color.reset} ${color.dim}on the Node runtime, in this tab${color.reset}`)
      setStatus(`Cloning ${name}…`)
      const project = await openRepo(name, ({ phase, loaded, total }) => {
        if (!ended) setStatus(`Cloning ${name} · ${phase}${total ? ` ${Math.round((loaded / total) * 100)}%` : ''}`)
      })
      const files = await project.snapshot()
      setStatus(`Loading Claude Code ${VERSION}…`)
      const cli = await fetch(CLI, { cache: 'force-cache' }).then((answer) => {
        if (!answer.ok) throw new Error(`Claude Code's cli.js didn't load (${answer.status})`)
        return answer.text()
      })
      if (ended) return
      setStatus('Starting the runtime…')
      const runtime = boot({ origin: await claudeOrigin(project), outbound: true })
      const pkg = JSON.stringify({ name: '@anthropic-ai/claude-code', version: VERSION, type: 'module', bin: { claude: 'cli.js' } })
      next.current = async (files) => {
        stopWatch?.()
        const created = await runtime.create({ files: { ...files, [`${PACKAGE}/cli.js`]: cli, [`${PACKAGE}/package.json`]: pkg } })
        if (ended) return void created.dispose()
        session.current = created
        stopWatch = watchEdits(created, project, say)
      }
      await next.current(runtimeFiles(files))
      if (ended) return
      const count = Object.keys(files).length
      say(`${color.dim}${name}: ${count} files at /project. Edits Claude makes are saved to the project (open /${name} to see them).${color.reset}`)
      say(`${color.dim}Read, Write and Edit work; Bash, Grep and Glob don't yet (no shell or ripgrep in the browser).${color.reset}\r\n`)
      setStatus('')
      setReady(true)
    })().catch((error: Error) => {
      if (ended) return
      terminal.current?.writeln(`${color.red}${error.message}${color.reset}`)
      setStatus(error.message)
    })
    return () => {
      ended = true
      stopWatch?.()
      next.current = null
      session.current?.dispose()
      session.current = null
      disposeTerminal?.()
      terminal.current = null
    }
  }, [name])

  async function run(event: FormEvent) {
    event.preventDefault()
    const term = terminal.current
    const text = prompt.trim()
    const current = session.current
    if (!term || !current || running || !text) return
    try { localStorage.setItem(KEY, apiKey) } catch {}
    setPrompt('')
    setRunning(true)
    term.writeln(`${color.bold}> ${text}${color.reset}`)
    const args = [`${PACKAGE}/cli.js`, '-p', text, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
      ...(conversation.current ? ['--resume', conversation.current] : [])]
    try {
      const process = await current.spawn('node', args, { env: {
        HOME: `/project/${HOME}`,
        ANTHROPIC_API_KEY: apiKey.trim() || MOCK_KEY,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      } })
      const shown = new StreamView((line) => term.writeln(line), (id) => { conversation.current = id })
      await Promise.all([
        process.stdout.pipeTo(new WritableStream({ write: (line) => shown.take(line) })),
        process.stderr.pipeTo(new WritableStream({ write: (line) => term.writeln(`${color.red}${line}${color.reset}`) })),
      ])
      const code = await process.exited
      if (code !== 0) term.writeln(`${color.red}claude exited with ${code}${color.reset}`)
    } catch (error) {
      term.writeln(`${color.red}${(error as Error).message}${color.reset}`)
    }
    try {
      const files = await filesOf(current)
      session.current = null
      await current.dispose()
      await next.current?.(files)
    } catch (error) {
      term.writeln(`${color.red}The next session didn't start: ${(error as Error).message}${color.reset}`)
    } finally {
      term.writeln('')
      setRunning(false)
    }
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Link href={`/${name}`}>← {name}</Link>
      <span className={styles.title}>Claude Code in the browser</span>
      <input className={styles.key} type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)}
        placeholder="Anthropic API key (empty: the server's, or a scripted model)" aria-label="Anthropic API key" autoComplete="off" />
    </header>
    <div className={styles.screen} ref={screen} />
    <form className={styles.prompt} onSubmit={run}>
      <input value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={!ready || running}
        placeholder={status || (running ? 'Claude is working…' : 'Ask Claude about this repo')} aria-label="Prompt" autoFocus />
      <button type="submit" disabled={!ready || running || !prompt.trim()}>{running ? 'Running…' : 'Send'}</button>
    </form>
  </main>
}

type Files = Record<string, string | Uint8Array>

/** Every file in a session, as bytes: what the next session starts from (readdir leaves out node_modules). */
async function filesOf(session: Session): Promise<Files> {
  const files: Files = {}
  for (const entry of await session.fs.readdir('', { recursive: true })) {
    if (entry.kind === 'file') files[entry.path] = await session.fs.readFile(entry.path)
  }
  return files
}

/** Its own origin beside the project's preview (`--node`), since a session runs one per origin. */
async function claudeOrigin(project: Project) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(project.id)))
  const host = `project-${Array.from(hash.subarray(0, 12), (n) => n.toString(16).padStart(2, '0')).join('')}--claude`
  return `${location.protocol}//${host}.${location.host}/`
}

/** Each file Claude changes, said in the terminal and saved to the project (text files; its own config left out). */
function watchEdits(session: Session, project: Project, say: (text: string) => void) {
  return session.fs.watch('', ({ kind, path }) => {
    const relative = path.replace(/^\//, '')
    if (ignored(relative)) return
    say(`${color.dim}  ${kind} ${relative}${color.reset}`)
    if (kind === 'deleted') return
    session.fs.stat(relative).then(async ({ kind }) => {
      if (kind === 'file') await project.write(relative, await session.fs.readFile(relative, 'utf8'))
    }).catch((error: Error & { code?: string }) => {
      if (error.code !== 'ENOENT') say(`${color.red}  couldn't save ${relative}: ${error.message}${color.reset}`)
    })
  })
}

type Event = {
  type: string
  subtype?: string
  model?: string
  message?: { content?: ({ type: string; text?: string; name?: string; input?: Record<string, unknown>; content?: unknown; is_error?: boolean })[] }
  result?: string
  is_error?: boolean
  duration_ms?: number
  total_cost_usd?: number
  num_turns?: number
  session_id?: string
}

/** Claude Code's stream-json, one event a line, as a terminal shows a session: its text, tool calls and results. */
class StreamView {
  constructor(private write: (line: string) => void, private resumable: (sessionId: string) => void) {}

  take(line: string) {
    let event: Event
    try { event = JSON.parse(line) } catch { return this.write(runtimeLine.test(line) ? `${color.dim}${line}${color.reset}` : line) }
    if (event.type === 'result' && event.session_id) this.resumable(event.session_id)
    if (event.type === 'system' && event.subtype === 'init') return this.write(`${color.dim}model ${event.model}${color.reset}`)
    if (event.type === 'assistant') {
      for (const part of event.message?.content ?? []) {
        if (part.type === 'text' && part.text) this.write(part.text)
        if (part.type === 'tool_use') this.write(`${color.cyan}● ${part.name}${color.reset}${color.dim}(${summary(part.input)})${color.reset}`)
      }
    }
    if (event.type === 'user') {
      for (const part of event.message?.content ?? []) {
        if (part.type !== 'tool_result') continue
        const text = typeof part.content === 'string' ? part.content
          : Array.isArray(part.content) ? part.content.map((item: { text?: string }) => item.text ?? '').join('\n') : ''
        const lines = text.split('\n')
        const shown = lines.slice(0, 4).map((one, index) => `${index ? '    ' : '  ⎿ '}${one.slice(0, 160)}`)
        if (lines.length > 4) shown.push(`    … ${lines.length - 4} more lines`)
        this.write(`${part.is_error ? color.red : color.dim}${shown.join('\n')}${color.reset}`)
      }
    }
    if (event.type === 'result') {
      const done = `${event.num_turns} turns · ${((event.duration_ms ?? 0) / 1000).toFixed(1)} s · $${(event.total_cost_usd ?? 0).toFixed(4)}`
      this.write(event.is_error ? `${color.red}✗ ${event.result ?? event.subtype}${color.reset}` : `${color.green}✓ ${done}${color.reset}`)
    }
  }
}

function summary(input: Record<string, unknown> = {}) {
  const value = input.file_path ?? input.command ?? input.pattern ?? input.path ?? Object.values(input)[0] ?? ''
  return String(value).slice(0, 120)
}
