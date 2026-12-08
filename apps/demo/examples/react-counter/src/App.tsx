import { useState, type FormEvent } from 'react'

type Todo = { id: number; text: string; done: boolean }

let nextId = 1
const todo = (text: string): Todo => ({ id: nextId++, text, done: false })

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
    <main className="page">
      <header className="hero">
        <div className="logos">
          <svg viewBox="-11.5 -10.23 23 20.46" role="img" aria-label="React" style={{ color: 'var(--accent)' }}>
            <circle r="2.05" fill="currentColor" />
            <g fill="none" stroke="currentColor">
              <ellipse rx="11" ry="4.2" />
              <ellipse rx="11" ry="4.2" transform="rotate(60)" />
              <ellipse rx="11" ry="4.2" transform="rotate(120)" />
            </g>
          </svg>
          <span className="plus" aria-hidden="true">+</span>
          <span className="runtime-mark" role="img" aria-label="Runtime" />
        </div>
        <h1>React in the browser</h1>
        <p className="lead">A React app built and running in this tab: no server, no install.</p>
      </header>

      <section className="card" aria-labelledby="counter-title">
        <h2 id="counter-title">Counter</h2>
        <div className="row">
          <button className="primary" onClick={() => setCount((count) => count + 1)}>Count {count}</button>
          <button onClick={() => setCount(0)} disabled={count === 0}>Reset</button>
        </div>
      </section>

      <section className="card" aria-labelledby="todos-title">
        <h2 id="todos-title">Todos <span className="muted">{left} left</span></h2>
        <ul className="todos" aria-label="Todos">
          {todos.map((item) => (
            <li key={item.id} className={item.done ? 'done' : ''}>
              <label>
                <input type="checkbox" checked={item.done}
                  onChange={(event) => setTodos((todos) => todos.map((one) => one.id === item.id ? { ...one, done: event.target.checked } : one))} />
                {item.text}
              </label>
              <button className="remove" aria-label={`Delete ${item.text}`} title="Delete"
                onClick={() => setTodos((todos) => todos.filter((one) => one.id !== item.id))}>×</button>
            </li>
          ))}
          {todos.length === 0 && <li className="empty">Nothing to do.</li>}
        </ul>
        <form className="row" onSubmit={add}>
          <input placeholder="Something to do" aria-label="Something to do" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button className="primary">Add</button>
        </form>
      </section>

      <section className="card" aria-labelledby="about-title">
        <h2 id="about-title">About</h2>
        <dl>
          <dt>Framework</dt><dd>React 19, in TypeScript</dd>
          <dt>Runs on</dt><dd>Runtime, in this tab</dd>
          <dt>Edit</dt><dd><code>src/App.tsx</code>: save it and the page builds again</dd>
        </dl>
      </section>
    </main>
  )
}
