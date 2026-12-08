import { createFileRoute } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

export const Route = createFileRoute('/')({ component: Home })

type Todo = { id: number; text: string; done: boolean }

let nextId = 1
const todo = (text: string): Todo => ({ id: nextId++, text, done: false })

const card = 'rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900'
const button = 'rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 disabled:hover:bg-transparent dark:border-zinc-800 dark:hover:bg-zinc-800'
const primary = 'rounded-lg bg-sky-500 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-sky-400'

function Home() {
  const [count, setCount] = useState(0)
  const [todos, setTodos] = useState(() => [todo('Click the counter'), todo('Edit src/routes/index.tsx and save it'), todo('Check this one off')])
  const [draft, setDraft] = useState('')
  const left = todos.filter((todo) => !todo.done).length

  function add(event: FormEvent) {
    event.preventDefault()
    if (!draft.trim()) return
    setTodos((todos) => [...todos, todo(draft.trim())])
    setDraft('')
  }

  return (
    <main className="mx-auto grid max-w-[38rem] grid-cols-1 gap-4 px-5 pt-12 pb-16">
      <header className="pb-2 text-center">
        <div className="inline-flex items-center gap-3.5">
          <svg viewBox="0 0 64.04 83.84" role="img" aria-label="TanStack Router" className="size-11 fill-zinc-900 dark:fill-white">
            <path d="M32.02 0c23.15 0 32.020 14.33 32.02 41.92s-8.87 41.92-32.02 41.92S0 69.53 0 41.92C0 14.33 8.87 0 32.02 0m10.59 61.08c-3.01 0-4.65.82-5.97 1.48-1.14.57-2.03 1.02-4.01 1.02s-2.87-.45-4.01-1.02c-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97 1.48c-1.14.57-2.03 1.02-4.01 1.02v4.37c3.01 0 4.65-.82 5.97-1.48 1.14-.57 2.03-1.02 4.01-1.02s2.87.45 4.01 1.02c1.32.66 2.96 1.48 5.97 1.48s4.65-.82 5.970-1.48c1.14-.57 2.03-1.02 4.01-1.02s2.87.45 4.01 1.02c1.32.66 2.96 1.48 5.97 1.48v-4.37c-1.97 0-2.87-.45-4.01-1.02-1.32-.66-2.96-1.48-5.97-1.48m1.43-43.79c2.27-2.05 0-5.76-2.84-4.64-1.57.63-3.05 1.53-4.37 2.72-2.06 1.87-3.45 4.22-4.2 6.78-.75-2.56-2.14-4.91-4.2-6.78-1.32-1.18-2.8-2.09-4.37-2.72-2.84-1.12-5.11 2.59-2.84 4.64l8.33 7.52c-2.72-1.84-6-2.93-9.54-2.93-1.93 0-3.78.31-5.52.91-2.92.99-2.11 5.35.96 5.35h11.62c-2.56.49-4.990 1.63-7.03 3.45a14.1 14.1 0 0 0-3.14 4.07c-1.41 2.71 2.05 5.34 4.32 3.31l9.38-8.45-.7 23.250c0 .28-.16.55-.37.78-.3-.13-.58-.27-.9-.43-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97 1.48c-1.14.57-2.03 1.02-4.01 1.02v4.37c3.01 0 4.65-.82 5.97-1.48 1.14-.57 2.03-1.02 4.01-1.02s2.87.45 4.01 1.02c1.32.66 2.96 1.48 5.97 1.48s4.65-.82 5.97-1.48c1.14-.57 2.03-1.02 4.01-1.02s2.87.45 4.01 1.02c1.32.66 2.96 1.48 5.97 1.48v-4.37c-1.97 0-2.87-.45-4.01-1.02v-.02c-1.32-.66-2.96-1.48-5.97-1.48s-4.65.82-5.97 1.48c-.34.16-.66.33-.99.46-.25-.22-.4-.51-.42-.81l-.7-23.37 9.51 8.58c2.27 2.05 5.73-.58 4.32-3.31-.78-1.5-1.82-2.89-3.14-4.07-2.03-1.84-4.46-2.96-7.03-3.45h11.62c3.08 0 3.87-4.35.96-5.35a17.4 17.4 0 0 0-5.52-.91c-3.53 0-6.8 1.09-9.54 2.93l8.33-7.52Z" />
          </svg>
          <span className="text-2xl font-light text-zinc-500" aria-hidden="true">+</span>
          {/* Runtime's mark, as on the demo's home page. */}
          <span role="img" aria-label="Runtime" className="block size-10 rounded-[11px] shadow-[inset_0_0_0_10px_var(--color-zinc-50)] outline outline-zinc-200 dark:shadow-[inset_0_0_0_10px_var(--color-zinc-950)] dark:outline-zinc-800"
            style={{ background: 'conic-gradient(from 210deg, #ff3e00, #f7df1e, #41b883, #61dafb, #8b5cf6, #ff3e00)' }} />
        </div>
        <h1 className="mt-4 mb-1.5 text-3xl font-bold tracking-tight">TanStack Router in the browser</h1>
        <p className="mx-auto max-w-md text-zinc-500 dark:text-zinc-400">File-based routes and Tailwind CSS, served by real Vite on the Node runtime in this tab.</p>
      </header>

      <section className={card} aria-labelledby="counter-title">
        <h2 id="counter-title" className="mb-3 font-semibold">Counter</h2>
        <div className="flex items-center gap-2">
          <button className="rounded-xl bg-sky-500 px-6 py-1.5 text-sm font-medium text-white hover:bg-sky-400" onClick={() => setCount((count) => count + 1)}>
            Count {count}
          </button>
          <button className={button} onClick={() => setCount(0)} disabled={count === 0}>Reset</button>
        </div>
      </section>

      <section className={card} aria-labelledby="todos-title">
        <h2 id="todos-title" className="mb-3 flex items-baseline justify-between font-semibold">
          Todos <span className="text-sm font-normal text-zinc-500 dark:text-zinc-400">{left} left</span>
        </h2>
        <ul className="mb-3 grid gap-0.5" aria-label="Todos">
          {todos.map((item) => (
            <li key={item.id} className="flex min-h-9 items-center gap-2 rounded-lg px-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
              <label className={`flex flex-1 items-center gap-2.5 ${item.done ? 'text-zinc-400 line-through dark:text-zinc-500' : ''}`}>
                <input type="checkbox" className="size-4 accent-sky-500" checked={item.done}
                  onChange={(event) => setTodos((todos) => todos.map((one) => one.id === item.id ? { ...one, done: event.target.checked } : one))} />
                {item.text}
              </label>
              <button className="px-2 text-lg leading-none text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100" aria-label={`Delete ${item.text}`} title="Delete"
                onClick={() => setTodos((todos) => todos.filter((one) => one.id !== item.id))}>×</button>
            </li>
          ))}
          {todos.length === 0 && <li className="text-sm text-zinc-500">Nothing to do.</li>}
        </ul>
        <form className="flex gap-2" onSubmit={add}>
          <input className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-base dark:border-zinc-800 dark:bg-zinc-950"
            placeholder="Something to do" aria-label="Something to do" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button className={primary}>Add</button>
        </form>
      </section>

      <section className={card} aria-labelledby="about-title">
        <h2 id="about-title" className="mb-3 font-semibold">About</h2>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-zinc-500 dark:text-zinc-400">Framework</dt><dd>TanStack Router, React 19 and Tailwind CSS v4</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Runs on</dt><dd>Vite 7 on the Node runtime, in this tab</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Edit</dt>
          <dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">src/routes/index.tsx</code>: Vite updates the page as you save</dd>
        </dl>
      </section>
    </main>
  )
}
