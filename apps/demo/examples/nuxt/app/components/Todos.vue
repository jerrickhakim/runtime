<script setup lang="ts">
// The todos, kept by the API routes in server/api/todos: every change here is a request.
type Todo = { id: number; text: string; done: boolean }

const json = { 'content-type': 'application/json' }
// Rendered on the server with the list (useFetch waits for it there), then kept up to date in the page.
const { data: todos, refresh } = useFetch<Todo[]>('/api/todos', { default: () => [] })
const draft = ref('')
const left = computed(() => todos.value.filter((todo) => !todo.done).length)

// Try the API changes the same list; it says so.
const changed = () => refresh()
onMounted(() => window.addEventListener('todos-changed', changed))
onUnmounted(() => window.removeEventListener('todos-changed', changed))

async function change(path: string, method: string, body?: object) {
  await fetch(path, { method, headers: json, body: body && JSON.stringify(body) })
  await refresh()
}

// Shown at once, then sent: the list comes back from the server after.
function toggle(todo: Todo, done: boolean) {
  todo.done = done
  change(`/api/todos/${todo.id}`, 'PATCH', { done })
}

function remove(id: number) {
  todos.value = todos.value.filter((todo) => todo.id !== id)
  change(`/api/todos/${id}`, 'DELETE')
}

async function add() {
  if (!draft.value.trim()) return
  await change('/api/todos', 'POST', { text: draft.value })
  draft.value = ''
}
</script>

<template>
  <section class="rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900" aria-labelledby="todos-title">
    <h2 id="todos-title" class="mb-1 flex items-baseline justify-between font-semibold">
      Todos <span class="text-sm font-normal text-zinc-500 dark:text-zinc-400">{{ left }} left</span>
    </h2>
    <p class="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
      Kept by the server: every change here is a request to <code class="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">/api/todos</code>.
    </p>
    <ul class="mb-3 grid gap-0.5" aria-label="Todos">
      <li v-for="item in todos" :key="item.id" class="flex min-h-9 items-center gap-2 rounded-lg px-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
        <label class="flex flex-1 items-center gap-2.5" :class="{ 'text-zinc-400 line-through dark:text-zinc-500': item.done }">
          <input type="checkbox" class="size-4 accent-accent" :checked="item.done" @change="toggle(item, ($event.target as HTMLInputElement).checked)" />
          {{ item.text }}
        </label>
        <button type="button" class="px-2 text-lg leading-none text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100" :aria-label="`Delete ${item.text}`" title="Delete" @click="remove(item.id)">×</button>
      </li>
      <li v-if="!todos.length" class="text-sm text-zinc-500">Nothing to do.</li>
    </ul>
    <form class="flex gap-2" @submit.prevent="add">
      <input v-model="draft" class="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-base dark:border-zinc-800 dark:bg-zinc-950" placeholder="Something to do" aria-label="Something to do" />
      <button class="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-accent/85">Add</button>
    </form>
  </section>
</template>
