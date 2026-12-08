<script lang="ts">
	import { onMount } from 'svelte';

	// The todos, kept by the endpoints in src/routes/api/todos: every change here is a request.
	type Todo = { id: number; text: string; done: boolean };

	let { initial }: { initial: Todo[] } = $props();
	let todos = $state(structuredClone(initial));
	let draft = $state('');
	const left = $derived(todos.filter((todo) => !todo.done).length);
	const json = { 'content-type': 'application/json' };

	async function load() {
		todos = await (await fetch('/api/todos')).json();
	}

	// Try the API changes the same list; it says so.
	onMount(() => {
		window.addEventListener('todos-changed', load);
		return () => window.removeEventListener('todos-changed', load);
	});

	async function change(path: string, method: string, body?: object) {
		await fetch(path, { method, headers: json, body: body && JSON.stringify(body) });
		await load();
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		if (!draft.trim()) return;
		await change('/api/todos', 'POST', { text: draft });
		draft = '';
	}

	// Shown at once, then sent: the list comes back from the server after.
	function remove(id: number) {
		todos = todos.filter((todo) => todo.id !== id);
		change(`/api/todos/${id}`, 'DELETE');
	}
</script>

<section class="card" aria-labelledby="todos-title">
	<h2 id="todos-title">Todos <span class="muted">{left} left</span></h2>
	<p class="muted">Kept by the server: every change here is a request to <code>/api/todos</code>.</p>
	<ul class="todos" aria-label="Todos">
		{#each todos as item (item.id)}
			<li class:done={item.done}>
				<label>
					<input type="checkbox" bind:checked={item.done} onchange={() => change(`/api/todos/${item.id}`, 'PATCH', { done: item.done })} />
					{item.text}
				</label>
				<button type="button" class="remove" aria-label="Delete {item.text}" title="Delete" onclick={() => remove(item.id)}>×</button>
			</li>
		{:else}
			<li class="empty">Nothing to do.</li>
		{/each}
	</ul>
	<form class="row" onsubmit={add}>
		<input placeholder="Something to do" aria-label="Something to do" bind:value={draft} />
		<button class="primary">Add</button>
	</form>
</section>
