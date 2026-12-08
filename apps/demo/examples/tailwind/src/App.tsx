import { useState, type FormEvent } from 'react'

type Todo = { id: number; text: string; done: boolean }

let nextId = 1
const todo = (text: string): Todo => ({ id: nextId++, text, done: false })

const card = 'rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900'
const button = 'rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 disabled:hover:bg-transparent dark:border-zinc-800 dark:hover:bg-zinc-800'
const primary = 'rounded-lg bg-sky-500 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-sky-400'

export default function App() {
  const [count, setCount] = useState(0)
  const [todos, setTodos] = useState(() => [todo('Click the counter'), todo('Edit src/App.tsx and save it'), todo('Check this one off')])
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
          <svg viewBox="0 0 54 33" role="img" aria-label="Tailwind CSS" className="size-11">
            <path fill="#38bdf8" fillRule="evenodd" d="M27 0c-7.2 0-11.7 3.6-13.5 10.8 2.7-3.6 5.85-4.95 9.45-4.05 2.054.513 3.522 2.004 5.147 3.653C30.744 13.09 33.808 16.2 40.5 16.2c7.2 0 11.7-3.6 13.5-10.8-2.7 3.6-5.85 4.950-9.45 4.05-2.054-.513-3.522-2.004-5.147-3.653C36.756 3.11 33.692 0 27 0zM13.5 16.2C6.3 16.2 1.8 19.8 0 27c2.7-3.6 5.85-4.95 9.45-4.05 2.054.514 3.522 2.004 5.147 3.653C17.244 29.29 20.308 32.4 27 32.4c7.2 0 11.7-3.6 13.5-10.8-2.7 3.6-5.85 4.95-9.45 4.05-2.054-.513-3.522-2.004-5.147-3.653C23.256 19.31 20.192 16.2 13.5 16.2z" clipRule="evenodd" />
          </svg>
          <span className="text-2xl font-light text-zinc-500" aria-hidden="true">+</span>
          {/* Runtime's mark, as on the demo's home page. */}
          <span role="img" aria-label="Runtime" className="block size-10 rounded-[11px] shadow-[inset_0_0_0_10px_var(--color-zinc-50)] outline outline-zinc-200 dark:shadow-[inset_0_0_0_10px_var(--color-zinc-950)] dark:outline-zinc-800"
            style={{ background: 'conic-gradient(from 210deg, #ff3e00, #f7df1e, #41b883, #61dafb, #8b5cf6, #ff3e00)' }} />
        </div>
        <h1 className="mt-4 mb-1.5 text-3xl font-bold tracking-tight">Tailwind in the browser</h1>
        <p className="mx-auto max-w-md text-zinc-500 dark:text-zinc-400">React styled by Tailwind CSS v4, compiled and running in this tab: no server, no install.</p>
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
          <dt className="text-zinc-500 dark:text-zinc-400">Framework</dt><dd>React 19 and Tailwind CSS v4</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Runs on</dt><dd>Runtime, in this tab</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Edit</dt>
          <dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">src/App.tsx</code>: a class nobody has used yet compiles as you save</dd>
        </dl>
      </section>
    </main>
  )
}
