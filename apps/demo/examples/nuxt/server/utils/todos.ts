export type Todo = { id: number; text: string; done: boolean }

type Store = { nextId: number; todos: Todo[] }

// Kept in memory on globalThis, so a handler Nitro reloads finds the same list. server/utils is auto-imported.
const global = globalThis as typeof globalThis & { todoStore?: Store }
const store = (global.todoStore ??= { nextId: 1, todos: [] })

export const todos = store.todos

export function addTodo(text: string): Todo {
  const todo = { id: store.nextId++, text: text.trim(), done: false }
  todos.push(todo)
  return todo
}

if (!todos.length) {
  addTodo('Edit app/pages/index.vue and save it')
  addTodo('Send a request from Try the API')
}
