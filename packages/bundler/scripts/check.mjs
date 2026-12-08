// Point this at any Vite React app to find out whether this bundler can run it.
//   node scripts/check.mjs ../my-app
// Builds it, then boots it in a real browser and asserts it actually mounted.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as esbuild from 'esbuild-wasm';
import { readProject } from './project.mjs';
import { createBundler, httpPlugin } from '../host/bundle.js';

const dir = resolve(process.argv[2] ?? '.');
const g = (s) => `\x1b[32m${s}\x1b[0m`;
const r = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[90m${s}\x1b[0m`;

console.log(`\nchecking ${dir}\n`);

// --- 1. read -----------------------------------------------------------------
const { files, skipped } = await readProject(dir);
const counts = Object.keys(files).reduce((acc, p) => {
  const e = p.split('.').pop();
  acc[e] = (acc[e] ?? 0) + 1;
  return acc;
}, {});
console.log(`  ${Object.keys(files).length} files ${dim(
  Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([e, n]) => `${n} .${e}`).join('  ')
)}`);
if (skipped.length) console.log(`  ${dim(`skipped (too large): ${skipped.join(', ')}`)}`);

// Flag the things we know we don't support, before the build fails confusingly.
const warn = [];
const config = files['/vite.config.ts'] ?? files['/vite.config.js'] ?? '';
const plugins = [...config.matchAll(/^import\s+\w+\s+from\s+['"]([^'"]+)['"]/gm)]
  .map((m) => m[1])
  .filter((p) => p !== 'vite' && !p.startsWith('.') && p !== 'path' && p !== 'node:path');
// @tailwindcss/vite isn't run either, but it doesn't need to be: the sandbox
// compiles Tailwind in-page instead. Don't report it as a missing plugin.
// The framework plugins are ignored safely too — .svelte/.vue/Solid JSX are
// compiled by the bundler itself, so the plugin has nothing left to contribute
// but HMR.
const handledPlugins = new Set([
  '@vitejs/plugin-react', '@vitejs/plugin-react-swc', '@tailwindcss/vite',
  '@sveltejs/vite-plugin-svelte', '@vitejs/plugin-vue',
  'vite-plugin-solid', '@preact/preset-vite', '@builder.io/qwik/optimizer',
]);
const unsupported = plugins.filter((p) => !handledPlugins.has(p));
if (unsupported.length) warn.push(`vite plugins not supported: ${unsupported.join(', ')}`);

// Only v4 works. v3's directives are translated so utilities still generate,
// but its JS config — custom theme, plugins, safelist — is never read.
const twConfig = Object.keys(files).find((p) => /^\/tailwind\.config\.[cm]?[jt]s$/.test(p));
if (twConfig) warn.push(`${twConfig.slice(1)} is not applied — only Tailwind v4's CSS-first config works`);
const twMajor = Number(
  files['/package.json']?.match(/"tailwindcss"\s*:\s*"[^\d"]*(\d+)/)?.[1]
);
if (twMajor && twMajor < 4) {
  warn.push(`tailwind v${twMajor} detected — utilities will generate via the v4 engine, but v${twMajor} theme/plugins will not`);
}
warn.forEach((w) => console.log(`  ${r('!')} ${w}`));

// --- 2. build ----------------------------------------------------------------
await esbuild.initialize({});
const store = {};
const cache = { get: async (k) => store[k], set: async (k, v) => void (store[k] = v) };

// The Svelte/Vue compilers live on the CDN, and Node's ESM loader refuses an
// https import. Bundle each one through the same http plugin the graph already
// uses and hand it back as a data URL. The browser needs none of this — its
// module loader does exactly this natively, which is the default.
const importModule = async (url) => {
  const built = await esbuild.build({
    entryPoints: [url],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'esnext',
    logLevel: 'silent',
    plugins: [
      {
        name: 'cdn',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (/^https?:/.test(args.path)) return { path: args.path, namespace: 'http' };
            if (args.namespace !== 'http') return null;
            const relative = args.path.startsWith('.') || args.path.startsWith('/');
            return {
              path: relative
                ? new URL(args.path, args.importer).href
                : `https://esm.sh/${args.path}`,
              namespace: 'http',
            };
          });
        },
      },
      httpPlugin(cache, fetch),
    ],
  });
  const code = Buffer.from(built.outputFiles[0].text);
  return import(`data:text/javascript;base64,${code.toString('base64')}`);
};

const bundle = createBundler({ esbuild, cache, importModule });

let built;
try {
  built = await bundle(files);
} catch (err) {
  console.log(`\n  ${r('build failed')}\n`);
  (err.errors?.length ? err.errors.map((e) => (e.location ? `${e.location.file}:${e.location.line}  ${e.text}` : e.text)) : [err.message])
    .slice(0, 15)
    .forEach((e) => console.log(`    ${e}`));
  process.exit(1);
}
console.log(`\n  ${g('build ok')}  ${built.ms}ms cold, ${(built.js.length / 1024) | 0}kb js, ${(built.css.length / 1024) | 0}kb css`);
if (built.twCss) console.log(`  ${g('tailwind entry extracted')} ${dim(`${built.twCss.length}b — compiled in the sandbox, not here`)}`);

// Two copies of a framework runtime is the failure mode that costs the most to
// diagnose from inside the app ("invalid hook call", or a Vue app that silently
// renders nothing), so it gets checked for whichever one the project uses.
for (const name of ['react', 'svelte', 'vue', 'preact', 'solid-js']) {
  const urls = new Set(
    [...built.js.matchAll(
      new RegExp(`${name}@[\\d.]+/[^"'\\s]*/${name}(\\.development|\\.production)?\\.mjs`, 'g')
    )].map((m) => m[0]));
  if (!urls.size) continue;
  console.log(urls.size > 1
    ? `  ${r(`DUPLICATE ${name}`)}: ${[...urls].join(', ')}`
    : `  ${g(`single ${name} copy`)}`);
}

// --- 3. run ------------------------------------------------------------------
const server = spawn('node', [new URL('./server.mjs', import.meta.url).pathname, dir], { stdio: 'ignore' });
process.on('exit', () => server.kill());
await sleep(600);

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => /built in|failed/.test(document.getElementById('status').textContent), { timeout: 180000 });

// Vite's React template mounts into #root, Svelte's and Vue's into #app. Take
// the containers from the project's own index.html rather than guessing.
const mountTargets =
  [...(files['/index.html'] ?? '').matchAll(/<div\b[^>]*\bid=["']([^"']+)["']/g)]
    .map((m) => `#${m[1]}`)
    .join(', ') || '#root';

let mounted = false;
try {
  await page.frameLocator('#preview')
    .locator(mountTargets.split(', ').map((s) => `${s} > *`).join(', '))
    .first().waitFor({ timeout: 30000 });
  mounted = true;
} catch {
  /* reported below */
}
const text = await page.frameLocator('#preview').locator(mountTargets).first().textContent().catch(() => '');
await page.screenshot({ path: 'out/check.png', fullPage: true }).catch(() => {});

console.log(mounted ? `  ${g('app mounted')} ${dim(text.trim().slice(0, 60).replace(/\s+/g, ' '))}` : `  ${r('app did NOT mount')}`);
if (errors.length) {
  console.log(`  ${r(`${errors.length} runtime error(s)`)}`);
  errors.slice(0, 5).forEach((e) => console.log(`    ${e.split('\n')[0]}`));
} else {
  console.log(`  ${g('no runtime errors')}`);
}
console.log(`\n  screenshot: out/check.png\n`);

await browser.close();
server.kill();
process.exit(mounted && !errors.length ? 0 : 1);
