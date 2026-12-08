<script setup lang="ts">
import { computed, ref } from 'vue'

type Todo = { id: number; text: string; done: boolean }

let nextId = 1
const todo = (text: string): Todo => ({ id: nextId++, text, done: false })

const count = ref(0)
const todos = ref<Todo[]>([todo('Click the counter'), todo('Edit src/App.vue and save it'), todo('Check this one off')])
const draft = ref('')
const left = computed(() => todos.value.filter((todo) => !todo.done).length)

function add() {
  if (!draft.value.trim()) return
  todos.value.push(todo(draft.value.trim()))
  draft.value = ''
}

function remove(id: number) {
  todos.value = todos.value.filter((todo) => todo.id !== id)
}
</script>

<template>
  <main class="page">
    <header class="hero">
      <div class="logos">
        <svg viewBox="0 0 256 221" role="img" aria-label="Vue">
          <path d="M204.8 0H256L128 220.8 0 0h97.92L128 51.2 157.44 0h47.36Z" fill="#41B883" />
          <path d="m0 0 128 220.8L256 0h-51.2L128 132.48 50.56 0H0Z" fill="#41B883" />
          <path d="M50.56 0 128 133.12 204.8 0h-47.36L128 51.2 97.92 0H50.56Z" fill="#35495E" />
        </svg>
        <span class="plus" aria-hidden="true">+</span>
        <span class="runtime-mark" role="img" aria-label="Runtime"></span>
      </div>
      <h1>Vue in the browser</h1>
      <p class="lead">A Vue app compiled and running in this tab: no server, no install.</p>
    </header>

    <section class="card" aria-labelledby="counter-title">
      <h2 id="counter-title">Counter</h2>
      <div class="row">
        <button type="button" class="primary" @click="count++">Count {{ count }}</button>
        <button type="button" :disabled="count === 0" @click="count = 0">Reset</button>
      </div>
    </section>

    <section class="card" aria-labelledby="todos-title">
      <h2 id="todos-title">Todos <span class="muted">{{ left }} left</span></h2>
      <ul class="todos" aria-label="Todos">
        <li v-for="item in todos" :key="item.id" :class="{ done: item.done }">
          <label><input v-model="item.done" type="checkbox" /> {{ item.text }}</label>
          <button type="button" class="remove" :aria-label="`Delete ${item.text}`" title="Delete" @click="remove(item.id)">×</button>
        </li>
        <li v-if="!todos.length" class="empty">Nothing to do.</li>
      </ul>
      <form class="row" @submit.prevent="add">
        <input v-model="draft" placeholder="Something to do" aria-label="Something to do" />
        <button class="primary">Add</button>
      </form>
    </section>

    <section class="card" aria-labelledby="about-title">
      <h2 id="about-title">About</h2>
      <dl>
        <dt>Framework</dt><dd>Vue 3, single-file components in TypeScript</dd>
        <dt>Runs on</dt><dd>Runtime, in this tab</dd>
        <dt>Edit</dt><dd><code>src/App.vue</code>: save it and the page builds again</dd>
      </dl>
    </section>
  </main>
</template>
