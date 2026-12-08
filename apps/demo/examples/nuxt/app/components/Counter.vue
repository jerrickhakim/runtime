<script setup lang="ts">
const count = ref(0)
</script>

<template>
  <div class="flex items-center gap-2">
    <button type="button" class="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-accent/85" @click="count++">
      Count {{ count }}
    </button>
    <button type="button" :disabled="count === 0"
      class="rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-800"
      @click="count = 0">
      Reset
    </button>
  </div>
</template>
