<script setup lang="ts">
// Reads /api/stream as it arrives and shows when each chunk got here: one by one, half a second apart, if the
// response streams; all at once after about 2.5 s if it's delivered whole.
const chunks = ref<string[]>([])
const abort = shallowRef<AbortController | null>(null)

async function stream() {
  const controller = new AbortController()
  abort.value = controller
  chunks.value = []
  const started = performance.now()
  let reader: ReadableStreamDefaultReader<string> | undefined
  try {
    reader = (await fetch('/api/stream', { signal: controller.signal })).body!.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        const { chunk } = JSON.parse(line)
        chunks.value.push(`chunk ${chunk} arrived at ${Math.round(performance.now() - started)} ms`)
      }
    }
  } catch (error) {
    chunks.value.push((error as Error).name === 'AbortError' ? 'Stopped' : (error as Error).message)
  } finally {
    await reader?.cancel().catch(() => {})
    abort.value = null
  }
}
</script>

<template>
  <section class="rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900" aria-labelledby="stream-title">
    <h2 id="stream-title" class="mb-1 font-semibold">Stream</h2>
    <p class="mb-3 text-sm text-zinc-500 dark:text-zinc-400"><code>/api/stream</code> answers with a web stream: five chunks, half a second apart.</p>
    <div class="flex gap-2">
      <button id="stream" type="button" class="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-accent/85 disabled:opacity-50" :disabled="!!abort" @click="stream">Stream</button>
      <button id="cancel-stream" type="button" class="rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-800" :disabled="!abort" @click="abort?.abort()">Stop</button>
    </div>
    <ol id="chunks" class="mt-3 list-decimal pl-5 text-sm tabular-nums">
      <li v-for="(chunk, index) in chunks" :key="index">{{ chunk }}</li>
    </ol>
  </section>
</template>
