// https://docs.astro.build/en/reference/configuration-reference/
import { defineConfig } from 'astro/config';

export default defineConfig({
	// Rendered on request, so the page and the endpoints read the todos the server keeps.
	output: 'server',
	devToolbar: { enabled: false },
	telemetry: false,
});
