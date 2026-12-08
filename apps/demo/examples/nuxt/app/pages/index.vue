<script setup lang="ts">
const card = 'rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900'
const code = 'rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800'
</script>

<template>
  <main class="mx-auto grid max-w-[38rem] grid-cols-1 gap-4 px-5 pt-12 pb-16">
    <header class="pb-2 text-center">
      <div class="inline-flex items-center gap-3.5">
        <svg viewBox="0 0 256 168" role="img" aria-label="Nuxt" class="w-14">
          <path fill="#00DC82" d="M143.618 167.029h95.166c3.023 0 5.992-.771 8.61-2.237a16.963 16.963 0 0 0 6.302-6.115 16.324 16.324 0 0 0 2.304-8.352c0-2.932-.799-5.811-2.312-8.35L189.778 34.6a16.966 16.966 0 0 0-6.301-6.113 17.626 17.626 0 0 0-8.608-2.238c-3.023 0-5.991.772-8.609 2.238a16.964 16.964 0 0 0-6.3 6.113l-16.342 27.473-31.95-53.724a16.973 16.973 0 0 0-6.304-6.112A17.638 17.638 0 0 0 96.754 0c-3.022 0-5.992.772-8.61 2.237a16.973 16.973 0 0 0-6.303 6.112L2.31 141.975A16.302 16.302 0 0 0 0 150.325c0 2.932.793 5.813 2.304 8.352a16.964 16.964 0 0 0 6.302 6.115 17.628 17.628 0 0 0 8.61 2.237h59.737c23.669 0 41.123-10.084 53.134-29.758l29.159-48.983 15.618-26.215 46.874 78.742h-62.492l-15.628 26.214Zm-67.64-26.24-41.688-.01L96.782 35.796l31.181 52.492-20.877 35.084c-7.976 12.765-17.037 17.416-31.107 17.416Z" />
        </svg>
        <span class="text-2xl font-light text-zinc-500" aria-hidden="true">+</span>
        <RuntimeMark />
      </div>
      <h1 class="mt-4 mb-1.5 text-3xl font-bold tracking-tight">Nuxt in the browser</h1>
      <p class="mx-auto max-w-md text-zinc-500 dark:text-zinc-400">
        Rendered on the server, then hydrated, by nuxt dev on the Node runtime in this tab. Nitro answers its API.
      </p>
    </header>

    <section :class="card" aria-labelledby="counter-title">
      <h2 id="counter-title" class="mb-3 font-semibold">Counter</h2>
      <Counter />
    </section>

    <Todos />
    <TryTheApi />
    <StreamChunks />

    <section :class="card" aria-labelledby="about-title">
      <h2 id="about-title" class="mb-3 font-semibold">About</h2>
      <dl class="grid grid-cols-[max-content_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-4 gap-y-1.5 text-sm">
        <dt class="text-zinc-500 dark:text-zinc-400">Framework</dt><dd>Nuxt 4, Vue 3 and Tailwind CSS</dd>
        <dt class="text-zinc-500 dark:text-zinc-400">Runs on</dt><dd>Vite 7 and Nitro on the Node runtime, in this tab</dd>
        <dt class="text-zinc-500 dark:text-zinc-400">Server</dt><dd><code :class="code">server/api/</code>: a handler per route and method</dd>
        <dt class="text-zinc-500 dark:text-zinc-400">Edit</dt><dd><code :class="code">app/pages/index.vue</code>: Vite updates the page as you save</dd>
      </dl>
    </section>
  </main>
</template>
