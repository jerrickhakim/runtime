// Verifies the bundler core against the untouched Vite react-ts template.
// Same code path the browser Worker uses — only esbuild's host and the cache
// differ. Run: node test/unit.mjs
import * as esbuild from 'esbuild-wasm';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createBundler, detectFramework } from '../host/bundle.js';
import { files } from '../fixtures/react-ts.js';
import { files as twFiles } from '../fixtures/tailwind.js';

const CACHE = new URL('../.cache.json', import.meta.url);
const store = await readFile(CACHE, 'utf8').then(JSON.parse).catch(() => ({}));
const cache = {
  get: async (k) => store[k],
  set: async (k, v) => {
    store[k] = v;
  },
};

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  console.log(`  ${cond ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${name}${detail && !cond ? `\n      ${detail}` : ''}`);
  cond ? pass++ : fail++;
};

// In Node, esbuild-wasm locates its own wasm; wasmURL/wasmModule are
// browser-only. The browser Worker passes wasmURL instead (see worker.js).
await esbuild.initialize({});

const bundle = createBundler({ esbuild, cache });

console.log('\nbuilding untouched vite react-ts template…\n');
const { js, css, ms } = await bundle(files);
await writeFile(CACHE, JSON.stringify(store));
await mkdir('out', { recursive: true }).catch(() => {});
await writeFile('out/bundle.js', js);
await writeFile('out/bundle.css', css);

console.log(`  built in ${ms}ms — ${(js.length / 1024) | 0}kb js, ${(css.length / 1024) | 0}kb css\n`);

check('produced js output', js.length > 10000);
check('produced css output', css.length > 500);
check('bundled App.tsx source', js.includes('count is'));
check('compiled JSX (no raw tags left)', !js.includes('<StrictMode>'));
check('used automatic dev JSX runtime', /jsxDEV:\s*\w+/.test(js) || js.includes('jsxDEV'));
check('inlined index.css', css.includes('font-synthesis'));
check('inlined App.css', css.includes('read-the-docs'));
check('svg import became a data url', js.includes('data:image/svg+xml'));
check('root-absolute /vite.svg resolved from public/', (js.match(/data:image\/svg\+xml/g) ?? []).length >= 2);
check('import.meta.env replaced', !js.includes('import.meta.env'));
check('no bare import survived (self-contained IIFE)', !/^\s*import\s.+from\s/m.test(js));
check('inline sourcemap present', js.includes('sourceMappingURL=data:application/json'));

// The dedup check that actually matters: React must appear exactly once.
// createRoot + useState both resolving into one copy is what prevents
// "invalid hook call" at runtime.
const reactCopies = (js.match(/react@19\.1\.0\/[^"'\s]*\/react\.mjs/g) ?? []).length;
check('exactly one React copy in the bundle', reactCopies <= 1, `found ${reactCopies}`);
check('react-dom client present', js.includes('createRoot'));
check('pulled DEV react, not production', js.includes('react.development') && !js.includes('react.production'));

// --- tailwind ----------------------------------------------------------------
// The entry stylesheet must leave the esbuild graph intact and arrive at the
// browser engine in a shape it can actually compile — it resolves only
// `tailwindcss*` imports and throws on everything else.
console.log('\nbuilding vite + react + tailwind v4 template…\n');
const tw = await bundle(twFiles);
await writeFile(CACHE, JSON.stringify(store));
await writeFile('out/tailwind.css', tw.twCss);

console.log(`  built in ${tw.ms}ms — ${(tw.js.length / 1024) | 0}kb js, ${tw.twCss.length}b tailwind css\n`);

check('extracted a tailwind entry stylesheet', tw.twCss.length > 0);
check('kept the tailwindcss import for the engine', tw.twCss.includes('@import "tailwindcss"'));
check('hoisted that import to the top', /^@import "tailwindcss";/.test(tw.twCss.trim()));
check('inlined the local @import', tw.twCss.includes('--color-brand'), tw.twCss);
check('dropped the remote font @import', !tw.twCss.includes('fonts.googleapis.com'));
check('dropped @plugin (no module loader in the browser build)', !tw.twCss.includes('@plugin'));
check('kept plain css from the entry file', tw.twCss.includes('.brand-note'));
// If any of these leaked into esbuild's stylesheet the build would either fail
// on a CDN fetch of "tailwindcss" or emit at-rules that silently do nothing.
check('entry css did NOT reach the esbuild stylesheet', !tw.css.includes('@import') && !tw.css.includes('@theme'));
// @apply in a non-entry file: v4 marks these with @reference, and missing that
// marker leaves the @apply sitting in the output stylesheet doing nothing.
check('@reference file routed to the engine', tw.twCss.includes('.stack'));
check('its @apply is intact for the engine', tw.twCss.includes('@apply flex flex-col'));
check('@reference itself stripped (it cannot sit mid-stylesheet)', !tw.twCss.includes('@reference'));
check('@apply did NOT leak into the esbuild stylesheet', !tw.css.includes('@apply'), tw.css);
// A project using @reference and nothing else still needs the import.
const refOnly = await bundle({
  ...twFiles,
  '/src/index.css': '.plain { color: red; }',
});
check('@reference-only project still gets a tailwind import', /^@import "tailwindcss";/.test(refOnly.twCss.trim()), refOnly.twCss);
check('tailwind build still produced js', tw.js.includes('Vite + Tailwind'));
check('react is still deduped with tailwind on', (tw.js.match(/react@19\.1\.0\/[^"'\s]*\/react\.mjs/g) ?? []).length <= 1);
// v3 syntax has no config support, but the directives should still compile.
const v3 = await bundle({
  ...twFiles,
  '/src/index.css': '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n',
});
check('v3 @tailwind directives translate to the v4 entry', /^@import "tailwindcss";/.test(v3.twCss.trim()), v3.twCss);
check('…and collapse to a single import', (v3.twCss.match(/@import "tailwindcss"/g) ?? []).length === 1);

// A plain stylesheet's Google Fonts @import is CSS behind an extensionless URL;
// fetched, it was parsed as JS and failed the build, so it stays for the browser.
const fonts = await bundle({
  ...files,
  '/src/index.css': "@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap');\n:root { color: red; }\n",
});
check('remote font @import kept for the browser', fonts.css.includes('@import "https://fonts.googleapis.com/css2?'), fonts.css);
check('…and the rest of the stylesheet still bundled', fonts.css.includes('color: red'));

// A project with no tailwind must be completely unaffected.
check('non-tailwind project reports no tailwind css', (await bundle(files)).twCss === '');

// --- which framework owns JSX ------------------------------------------------
// Getting this wrong is silent: Solid's render() rejects a React element with
// "Unrecognized value. Skipped inserting", and Preact's renders nothing at all.
console.log('\nframework detection\n');
const pkg = (deps) => ({ '/package.json': JSON.stringify({ dependencies: deps }) });
const ts = (source) =>
  ({ '/tsconfig.app.json': JSON.stringify({ compilerOptions: { jsxImportSource: source } }) });

check('plain project is react', detectFramework(files) === 'react');
check('tsconfig jsxImportSource: solid-js', detectFramework(ts('solid-js')) === 'solid');
check('tsconfig jsxImportSource: preact', detectFramework(ts('preact')) === 'preact');
// Vite's templates state it in tsconfig.app.json, but a project that dropped
// TypeScript still has to land on the right runtime.
check('solid-js dependency with no tsconfig', detectFramework(pkg({ 'solid-js': '^1.9.0' })) === 'solid');
check('preact dependency with no tsconfig', detectFramework(pkg({ preact: '^10.29.0' })) === 'preact');
// preact/compat means the app is written in React and rendered by Preact, so
// tsconfig wins over the dependency list.
check('tsconfig beats the dependency list',
  detectFramework({ ...pkg({ preact: '^10.29.0' }), ...ts('react') }) === 'react');
check('malformed tsconfig falls back to deps',
  detectFramework({ ...pkg({ 'solid-js': '^1.9.0' }), '/tsconfig.json': '{ oops' }) === 'solid');

check('qwik dependency', detectFramework(pkg({ '@builder.io/qwik': '^1.20.0' })) === 'qwik');
check('tsconfig jsxImportSource: @builder.io/qwik', detectFramework(ts('@builder.io/qwik')) === 'qwik');
// Qwik 2 renamed the package; its optimizer is not the one the loader fetches,
// so it has to say so rather than silently build against the wrong compiler.
check('qwik 2 fails with a named reason',
  (() => {
    try { detectFramework(pkg({ '@qwik.dev/core': '^2.0.0' })); return false; }
    catch (e) { return /Qwik 2 .* is not supported/.test(e.message); }
  })());


console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
