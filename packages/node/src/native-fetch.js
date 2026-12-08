// The browser's own fetch, as it was when the runtime loaded, for the runtime's own requests (its NodeFS routes,
// the registry, its WebAssembly). A project may replace the global one: SvelteKit's dev server swaps in a fetch that
// refuses relative URLs during a render, which stopped the runtime reading /__repogo/node/fs/pack in that window.
const loaded = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null

export const nativeFetch = (input, init) => (loaded ?? globalThis.fetch)(input, init)
