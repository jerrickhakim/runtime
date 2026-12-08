export type Todo = { id: number; text: string; done: boolean }

type Store = { nextId: number; todos: Todo[] }

// Kept in memory on globalThis: each route is its own module in next dev, and all of them share this one list.
const global = globalThis as typeof globalThis & { todoStore?: Store }
const store = (global.todoStore ??= { nextId: 1, todos: [] })

export const todos = store.todos

export function add(text: string): Todo {
  const todo = { id: store.nextId++, text: text.trim(), done: false }
  todos.push(todo)
  return todo
}

if (!todos.length) {
  add('Edit app/page.tsx and save it')
  add('Send a request from Try the API')
}
