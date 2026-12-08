<script lang="ts">
  import type { Snippet } from 'svelte'

  // $props replaces `export let`. Snippets replace slots: `header` and `children` are content the parent passes in,
  // and `title` is $bindable, so a parent can bind:title to it.
  let { title = $bindable(''), header, children }: { title?: string; header?: Snippet<[string]>; children: Snippet } = $props()
</script>

<section class="card">
  <header>
    {#if header}{@render header(title)}{:else}<h2>{title}</h2>{/if}
    <input aria-label="Panel title" bind:value={title} />
  </header>
  {@render children()}
</section>

<style>
  header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  header :global(h2) {
    flex: 1;
  }
  input {
    width: 8rem;
    padding: 0 8px;
    font-size: 16px;
    color: var(--muted);
  }
</style>
