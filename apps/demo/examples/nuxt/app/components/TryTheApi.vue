<script setup lang="ts">
// Any request to the app's API routes, with its status, time and body.
const presets: [string, string, object?][] = [
  ['GET', '/api/hello?name=you'],
  ['GET', '/api/todos'],
  ['POST', '/api/todos', { text: 'Sent from Try the API' }],
  ['PATCH', '/api/todos/1', { done: true }],
  ['DELETE', '/api/todos/1'],
]
const method = ref('GET')
const path = ref('/api/hello?name=you')
const body = ref('')
const response = ref<{ status: string; detail: string; body: string } | null>(null)
const hasBody = computed(() => method.value === 'POST' || method.value === 'PATCH')
// text-base: Safari on iOS zooms into a field whose text is smaller than 16px as it takes focus.
const field = 'min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-base dark:border-zinc-800 dark:bg-zinc-950'

function preset([one, to, data]: [string, string, object?]) {
  method.value = one
  path.value = to
  body.value = data ? JSON.stringify(data, null, 2) : ''
  send()
}

async function send() {
  const started = performance.now()
  try {
    const reply = await fetch(path.value, { method: method.value, headers: { 'content-type': 'application/json' }, body: hasBody.value ? body.value : undefined })
    const text = await reply.text()
    let pretty = text
    try { pretty = JSON.stringify(JSON.parse(text), null, 2) } catch {}
    response.value = { status: `${reply.status} ${reply.statusText}`, body: pretty,
      detail: `${Math.round(performance.now() - started)} ms · ${reply.headers.get('content-type') ?? 'no content type'}` }
  } catch (error) {
    response.value = { status: 'Failed', detail: '', body: (error as Error).message }
  }
  if (method.value !== 'GET') window.dispatchEvent(new Event('todos-changed'))
}
</script>

<template>
  <section class="rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900" aria-labelledby="api-title">
    <h2 id="api-title" class="mb-3 font-semibold">Try the API</h2>
    <div class="mb-2.5 flex flex-wrap gap-1.5">
      <button v-for="one in presets" :key="`${one[0]} ${one[1]}`" type="button"
        class="rounded-full border border-zinc-200 px-2.5 py-0.5 font-mono text-xs hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800" @click="preset(one)">
        {{ one[0] }} {{ one[1] }}
      </button>
    </div>
    <form @submit.prevent="send">
      <div class="flex gap-2">
        <select v-model="method" :class="field" aria-label="Method">
          <option v-for="one in ['GET', 'POST', 'PATCH', 'DELETE']" :key="one">{{ one }}</option>
        </select>
        <input v-model="path" :class="[field, 'flex-1']" aria-label="Path" />
        <button class="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-accent/85">Send</button>
      </div>
      <textarea v-if="hasBody" v-model="body" :class="[field, 'mt-2 w-full font-mono']" rows="3" aria-label="Body" />
    </form>
    <div v-if="response" class="mt-3" aria-live="polite">
      <div class="text-sm text-zinc-500 dark:text-zinc-400"><strong class="text-zinc-900 dark:text-zinc-100">{{ response.status }}</strong> · {{ response.detail }}</div>
      <pre class="mt-1.5 overflow-x-auto rounded-lg bg-zinc-100 px-3 py-2.5 text-xs dark:bg-zinc-800/60">{{ response.body }}</pre>
    </div>
  </section>
</template>
