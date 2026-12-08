<script lang="ts">
	// Any request to the app's endpoints, with its status, time and body.
	const presets: [string, string, object?][] = [
		['GET', '/api/hello?name=you'],
		['GET', '/api/todos'],
		['POST', '/api/todos', { text: 'Sent from Try the API' }],
		['PATCH', '/api/todos/1', { done: true }],
		['DELETE', '/api/todos/1']
	];
	let method = $state('GET');
	let path = $state('/api/hello?name=you');
	let body = $state('');
	let response = $state<{ status: string; detail: string; body: string } | null>(null);
	const hasBody = $derived(method === 'POST' || method === 'PATCH');

	function preset([one, to, data]: [string, string, object?]) {
		method = one;
		path = to;
		body = data ? JSON.stringify(data, null, 2) : '';
		send();
	}

	async function send(event?: SubmitEvent) {
		event?.preventDefault();
		const started = performance.now();
		try {
			const reply = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: hasBody ? body : undefined });
			const text = await reply.text();
			let pretty = text;
			try {
				pretty = JSON.stringify(JSON.parse(text), null, 2);
			} catch {}
			response = {
				status: `${reply.status} ${reply.statusText}`,
				body: pretty,
				detail: `${Math.round(performance.now() - started)} ms · ${reply.headers.get('content-type') ?? 'no content type'}`
			};
		} catch (error) {
			response = { status: 'Failed', detail: '', body: (error as Error).message };
		}
		if (method !== 'GET') window.dispatchEvent(new Event('todos-changed'));
	}
</script>

<section class="card" aria-labelledby="api-title">
	<h2 id="api-title">Try the API</h2>
	<div class="presets">
		{#each presets as one (`${one[0]} ${one[1]}`)}
			<button type="button" onclick={() => preset(one)}>{one[0]} {one[1]}</button>
		{/each}
	</div>
	<form class="request" onsubmit={send}>
		<div class="row">
			<select aria-label="Method" bind:value={method}>
				{#each ['GET', 'POST', 'PATCH', 'DELETE'] as one (one)}<option>{one}</option>{/each}
			</select>
			<input aria-label="Path" bind:value={path} />
			<button class="primary">Send</button>
		</div>
		{#if hasBody}<textarea aria-label="Body" rows="3" bind:value={body}></textarea>{/if}
	</form>
	{#if response}
		<div class="response" aria-live="polite">
			<div class="status"><strong>{response.status}</strong> · {response.detail}</div>
			<pre>{response.body}</pre>
		</div>
	{/if}
</section>
