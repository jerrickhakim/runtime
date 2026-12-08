// Runes outside a component: a .svelte.ts module is compiled by Svelte, so $state and $derived work here and the
// state stays reactive wherever it's used. A plain object comes back, with getters for what's derived.
export type Todo = { id: number; text: string; done: boolean }

export function createTodos(initial: string[]) {
  let nextId = 1
  // $state is deeply reactive: pushing to the array or flipping `done` updates whatever reads it.
  const items = $state<Todo[]>(initial.map((text) => ({ id: nextId++, text, done: false })))
  const remaining = $derived(items.filter((todo) => !todo.done).length)

  return {
    get items() {
      return items
    },
    get remaining() {
      return remaining
    },
    add(text: string) {
      items.push({ id: nextId++, text, done: false })
    },
    clearDone() {
      items.splice(0, items.length, ...items.filter((todo) => !todo.done))
    },
  }
}
