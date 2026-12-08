<script lang="ts">
  import Panel from './lib/Panel.svelte'
  import { createTodos } from './lib/todos.svelte'

  // Runes: $state for state, $derived for what follows from it, $effect for side effects (no more `$:`).
  let count = $state(0)
  const doubled = $derived(count * 2)
  $effect(() => {
    document.title = `Svelte 5 · ${count}`
  })

  const todos = createTodos(['Read "Svelte 5 is alive"', 'Try runes', 'Replace a slot with a snippet'])
  let draft = $state('')
  let panelTitle = $state('Todos')

  // Event handlers are props now: onsubmit, onclick and oninput instead of on:submit and friends.
  function add(event: SubmitEvent) {
    event.preventDefault()
    if (!draft.trim()) return
    todos.add(draft.trim())
    draft = ''
  }
</script>

<!-- A snippet: markup with parameters, rendered with {@render} here and passed to Panel below. -->
{#snippet row(todo: { id: number; text: string; done: boolean })}
  <li class:done={todo.done}>
    <label><input type="checkbox" bind:checked={todo.done} /> {todo.text}</label>
  </li>
{/snippet}

<main class="page">
  <header class="hero">
    <div class="logos">
      <svg viewBox="0 0 256 308" role="img" aria-label="Svelte"><path d="M239.682 40.707C211.113-.182 154.69-12.301 113.895 13.69L42.247 59.356a82.198 82.198 0 0 0-37.135 55.056 86.566 86.566 0 0 0 8.536 55.576 82.425 82.425 0 0 0-12.296 30.719 87.596 87.596 0 0 0 14.964 66.244c28.574 40.893 84.997 53.007 125.787 27.016l71.648-45.664a82.182 82.182 0 0 0 37.135-55.057 86.601 86.601 0 0 0-8.53-55.577 82.409 82.409 0 0 0 12.29-30.718 87.573 87.573 0 0 0-14.963-66.244" fill="#FF3E00"/><path d="M106.889 270.841c-23.102 6.007-47.497-3.036-61.103-22.648a52.685 52.685 0 0 1-9.003-39.85 49.978 49.978 0 0 1 1.713-6.693l1.35-4.115 3.671 2.697a92.447 92.447 0 0 0 28.036 14.007l2.663.808-.245 2.659a16.067 16.067 0 0 0 2.89 10.656 17.143 17.143 0 0 0 18.397 6.828 15.786 15.786 0 0 0 4.403-1.935l71.67-45.672a14.922 14.922 0 0 0 6.734-9.977 15.923 15.923 0 0 0-2.713-12.011 17.156 17.156 0 0 0-18.404-6.832 15.78 15.78 0 0 0-4.396 1.933l-27.35 17.434a52.298 52.298 0 0 1-14.553 6.391c-23.101 6.007-47.497-3.036-61.101-22.649a52.681 52.681 0 0 1-9.004-39.849 49.428 49.428 0 0 1 22.34-33.114l71.664-45.677a52.218 52.218 0 0 1 14.563-6.398c23.101-6.007 47.497 3.036 61.101 22.648a52.685 52.685 0 0 1 9.004 39.85 50.559 50.559 0 0 1-1.713 6.692l-1.35 4.116-3.67-2.693a92.373 92.373 0 0 0-28.037-14.013l-2.664-.809.246-2.658a16.099 16.099 0 0 0-2.89-10.656 17.143 17.143 0 0 0-18.398-6.828 15.786 15.786 0 0 0-4.402 1.935l-71.67 45.674a14.898 14.898 0 0 0-6.73 9.975 15.9 15.9 0 0 0 2.709 12.012 17.156 17.156 0 0 0 18.404 6.832 15.841 15.841 0 0 0 4.402-1.935l27.345-17.427a52.147 52.147 0 0 1 14.552-6.397c23.101-6.006 47.497 3.037 61.102 22.65a52.681 52.681 0 0 1 9.003 39.848 49.453 49.453 0 0 1-22.34 33.12l-71.664 45.673a52.218 52.218 0 0 1-14.563 6.398" fill="#FFF"/></svg>
      <span class="plus" aria-hidden="true">+</span>
      <span class="runtime-mark" role="img" aria-label="Runtime"></span>
    </div>
    <h1>Svelte 5 is alive</h1>
    <p class="lead">Runes, snippets and event attributes, compiled and running in this tab: no server, no install.</p>
  </header>

  <Panel title="Counter">
    <div class="row">
      <button type="button" class="primary" onclick={() => count++}>Count {count}</button>
      <span class="muted">doubled is {doubled}</span>
    </div>
  </Panel>

  <Panel bind:title={panelTitle}>
    {#snippet header(title)}
      <h2>{title} <span class="muted">{todos.remaining} left</span></h2>
    {/snippet}
    <ul class="todos" aria-label="Todos">
      {#each todos.items as todo (todo.id)}
        {@render row(todo)}
      {/each}
    </ul>
    <form class="row" onsubmit={add}>
      <input placeholder="Something to do" aria-label="Something to do" bind:value={draft} />
      <button type="submit" class="primary">Add</button>
      <button type="button" onclick={todos.clearDone}>Clear done</button>
    </form>
  </Panel>

  <Panel title="About">
    <dl>
      <dt>Framework</dt><dd>Svelte 5: <code>$state</code>, <code>$derived</code>, <code>$effect</code>, <code>$props</code> and snippets</dd>
      <dt>Runs on</dt><dd>Runtime, in this tab</dd>
      <dt>Edit</dt><dd><code>src/App.svelte</code>, <code>src/lib/</code>: save and the page builds again</dd>
      <dt>Try</dt><dd>Rename a panel: its title is a <code>$bindable</code> prop</dd>
    </dl>
  </Panel>
</main>
