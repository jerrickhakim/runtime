
import { useEffect, useState, type FormEvent } from 'react'
import { card } from './styles'

type Todo = { id: number; text: string; done: boolean }

const button = 'rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-800'
const primary = 'rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accent/85 disabled:opacity-50'
// text-base: Safari on iOS zooms into a field whose text is smaller than 16px as it takes focus.
const field = 'min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-base dark:border-zinc-800 dark:bg-zinc-950'
const json = { 'content-type': 'application/json' }

// Both panels change the same list on the server; each tells the other when it has.
const changed = () => window.dispatchEvent(new Event('todos-changed'))

/** The todos, kept by the resource routes in app/routes/api.todos*: every change here is a request. */
export function Todos() {
  const [todos, setTodos] = useState<Todo[] | null>(null)
  const [draft, setDraft] = useState('')

  async function load() {
    setTodos(await (await fetch('/api/todos')).json())
  }
  useEffect(() => {
    load()
    window.addEventListener('todos-changed', load)
    return () => window.removeEventListener('todos-changed', load)
  }, [])

  async function change(path: string, method: string, body?: object) {
    await fetch(path, { method, headers: json, body: body && JSON.stringify(body) })
    changed()
  }

  // Shown at once, then sent: the list comes back from the server after.
  function toggle(id: number, done: boolean) {
    setTodos((todos) => todos && todos.map((todo) => todo.id === id ? { ...todo, done } : todo))
    change(`/api/todos/${id}`, 'PATCH', { done })
  }

  function remove(id: number) {
    setTodos((todos) => todos && todos.filter((todo) => todo.id !== id))
    change(`/api/todos/${id}`, 'DELETE')
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!draft.trim()) return
    await change('/api/todos', 'POST', { text: draft })
    setDraft('')
  }

  return (
    <section className={card} aria-labelledby="todos-title">
      <h2 id="todos-title" className="mb-1 flex items-baseline justify-between font-semibold">
        Todos <span className="text-sm font-normal text-zinc-500 dark:text-zinc-400">{todos && `${todos.filter((todo) => !todo.done).length} left`}</span>
      </h2>
      <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
        Kept by the server: every change here is a request to <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">/api/todos</code>.
      </p>
      <ul className="mb-3 grid gap-0.5" aria-label="Todos">
        {todos?.map((item) => (
          <li key={item.id} className="flex min-h-9 items-center gap-2 rounded-lg px-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
            <label className={`flex flex-1 items-center gap-2.5 ${item.done ? 'text-zinc-400 line-through dark:text-zinc-500' : ''}`}>
              <input type="checkbox" className="size-4 accent-accent" checked={item.done}
                onChange={(event) => toggle(item.id, event.target.checked)} />
              {item.text}
            </label>
            <button className="px-2 text-lg leading-none text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100" aria-label={`Delete ${item.text}`} title="Delete"
              onClick={() => remove(item.id)}>×</button>
          </li>
        ))}
        {todos?.length === 0 && <li className="text-sm text-zinc-500">Nothing to do.</li>}
      </ul>
      <form className="flex gap-2" onSubmit={add}>
        <input className={`${field} flex-1`} placeholder="Something to do" aria-label="Something to do" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className={primary} disabled={!todos}>Add</button>
      </form>
    </section>
  )
}

const presets: [string, string, object?][] = [
  ['GET', '/api/hello?name=you'],
  ['GET', '/api/todos'],
  ['POST', '/api/todos', { text: 'Sent from Try the API' }],
  ['PATCH', '/api/todos/1', { done: true }],
  ['DELETE', '/api/todos/1'],
]

/** Any request to the app's API routes, with its status, time and body. */
export function TryTheApi() {
  const [method, setMethod] = useState('GET')
  const [path, setPath] = useState('/api/hello?name=you')
  const [body, setBody] = useState('')
  const [response, setResponse] = useState<{ status: string; detail: string; body: string } | null>(null)
  const hasBody = method === 'POST' || method === 'PATCH'

  async function send(method: string, path: string, body: string) {
    const started = performance.now()
    try {
      const reply = await fetch(path, { method, headers: json, body: method === 'POST' || method === 'PATCH' ? body : undefined })
      const text = await reply.text()
      let pretty = text
      try { pretty = JSON.stringify(JSON.parse(text), null, 2) } catch {}
      setResponse({ status: `${reply.status} ${reply.statusText}`, body: pretty,
        detail: `${Math.round(performance.now() - started)} ms · ${reply.headers.get('content-type') ?? 'no content type'}` })
    } catch (error) {
      setResponse({ status: 'Failed', detail: '', body: (error as Error).message })
    }
    if (method !== 'GET') changed()
  }

  return (
    <section className={card} aria-labelledby="api-title">
      <h2 id="api-title" className="mb-3 font-semibold">Try the API</h2>
      <div className="mb-2.5 flex flex-wrap gap-1.5">
        {presets.map(([method, path, body]) => (
          <button key={`${method} ${path}`} type="button" className="rounded-full border border-zinc-200 px-2.5 py-0.5 font-mono text-xs hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
            onClick={() => {
              const text = body ? JSON.stringify(body, null, 2) : ''
              setMethod(method); setPath(path); setBody(text)
              send(method, path, text)
            }}>
            {method} {path}
          </button>
        ))}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); send(method, path, body) }}>
        <div className="flex gap-2">
          <select className={field} aria-label="Method" value={method} onChange={(event) => setMethod(event.target.value)}>
            {['GET', 'POST', 'PATCH', 'DELETE'].map((one) => <option key={one}>{one}</option>)}
          </select>
          <input className={`${field} flex-1`} aria-label="Path" value={path} onChange={(event) => setPath(event.target.value)} />
          <button className={primary}>Send</button>
        </div>
        {hasBody && <textarea className={`${field} mt-2 w-full font-mono`} rows={3} aria-label="Body" value={body} onChange={(event) => setBody(event.target.value)} />}
      </form>
      {response && (
        <div className="mt-3" aria-live="polite">
          <div className="text-sm text-zinc-500 dark:text-zinc-400"><strong className="text-zinc-900 dark:text-zinc-100">{response.status}</strong> · {response.detail}</div>
          <pre className="mt-1.5 overflow-x-auto rounded-lg bg-zinc-100 px-3 py-2.5 text-xs dark:bg-zinc-800/60">{response.body}</pre>
        </div>
      )}
    </section>
  )
}

/** Runtime's mark, as on the demo's home page. */
export function RuntimeMark() {
  return (
    <span role="img" aria-label="Runtime" className="block size-10 rounded-[11px] shadow-[inset_0_0_0_10px_var(--color-zinc-50)] outline outline-zinc-200 dark:shadow-[inset_0_0_0_10px_var(--color-zinc-950)] dark:outline-zinc-800"
      style={{ background: 'conic-gradient(from 210deg, #ff3e00, #f7df1e, #41b883, #61dafb, #8b5cf6, #ff3e00)' }} />
  )
}

// Reads /api/stream as it arrives and shows when each chunk got here: one by one, half a second apart, if the
// response streams; all at once after about 2.5 s if it's delivered whole.
export function Stream() {
  const [chunks, setChunks] = useState<string[]>([]);
  const [abort, setAbort] = useState<AbortController | null>(null);

  async function stream() {
    const controller = new AbortController();
    setAbort(controller);
    setChunks([]);
    const started = performance.now();
    let reader: ReadableStreamDefaultReader<string> | undefined;
    try {
      reader = (await fetch("/api/stream", { signal: controller.signal })).body!.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const { chunk } = JSON.parse(line);
          const at = Math.round(performance.now() - started);
          setChunks((chunks) => [...chunks, `chunk ${chunk} arrived at ${at} ms`]);
        }
      }
    } catch (error) {
      setChunks((chunks) => [...chunks, (error as Error).name === "AbortError" ? "Stopped" : (error as Error).message]);
    } finally {
      await reader?.cancel().catch(() => {});
      setAbort(null);
    }
  }

  return (
    <section className={card} aria-labelledby="stream-title">
      <h2 id="stream-title" className="mb-1 font-semibold">Stream</h2>
      <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400"><code>/api/stream</code> answers with a web stream: five chunks, half a second apart.</p>
      <div className="flex gap-2">
        <button id="stream" type="button" className={primary} disabled={!!abort} onClick={stream}>Stream</button>
        <button id="cancel-stream" type="button" className={button} disabled={!abort} onClick={() => abort?.abort()}>Stop</button>
      </div>
      <ol id="chunks" className="mt-3 list-decimal pl-5 text-sm tabular-nums">
        {chunks.map((chunk, index) => <li key={index}>{chunk}</li>)}
      </ol>
    </section>
  );
}
