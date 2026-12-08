<script lang="ts">
	// Reads /api/stream as it arrives and shows when each chunk got here: one by one, half a second apart, if the
	// response streams; all at once after about 2.5 s if it's delivered whole.
	let chunks = $state<string[]>([]);
	let abort = $state<AbortController | null>(null);

	async function stream() {
		const controller = new AbortController();
		abort = controller;
		chunks = [];
		const started = performance.now();
		let reader: ReadableStreamDefaultReader<string> | undefined;
		try {
			reader = (await fetch('/api/stream', { signal: controller.signal })).body!.pipeThrough(new TextDecoderStream()).getReader();
			let pending = '';
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				pending += value;
				const lines = pending.split('\n');
				pending = lines.pop()!;
				for (const line of lines.filter(Boolean)) {
					const { chunk } = JSON.parse(line);
					chunks.push(`chunk ${chunk} arrived at ${Math.round(performance.now() - started)} ms`);
				}
			}
		} catch (error) {
			chunks.push((error as Error).name === 'AbortError' ? 'Stopped' : (error as Error).message);
		} finally {
			await reader?.cancel().catch(() => {});
			abort = null;
		}
	}
</script>

<section class="card" aria-labelledby="stream-title">
	<h2 id="stream-title">Stream</h2>
	<p class="muted"><code>/api/stream</code> answers with a web stream: five chunks, half a second apart.</p>
	<div class="row">
		<button id="stream" type="button" class="primary" disabled={!!abort} onclick={stream}>Stream</button>
		<button id="cancel-stream" type="button" disabled={!abort} onclick={() => abort?.abort()}>Stop</button>
	</div>
	<ol class="chunks" id="chunks">
		{#each chunks as chunk, index (index)}
			<li>{chunk}</li>
		{/each}
	</ol>
</section>
