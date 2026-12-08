// End-to-end: boots the real dev server, drives the real host page in a real
// browser, and asserts the React app mounted, is interactive, and rebuilds on
// edit. Building is not the same as running — this checks running.
// Run: node test/e2e.mjs, in Chromium; BROWSER=webkit for WebKit, the engine closest to the phone.
import * as playwright from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const server = spawn('node', [new URL('../scripts/server.mjs', import.meta.url).pathname], { stdio: 'ignore' });
const cleanup = () => server.kill();
process.on('exit', cleanup);
await sleep(600);

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  console.log(`  ${cond ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${name}${detail && !cond ? `\n      ${detail}` : ''}`);
  cond ? pass++ : fail++;
};

const engine = process.env.BROWSER ?? 'chromium';
console.log(`\n${engine}`);
const browser = await playwright[engine].launch();
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

console.log('\nloading host page…\n');
await page.goto('http://localhost:5173', { waitUntil: 'domcontentloaded' });

// First build downloads all of React from esm.sh.
await page.waitForFunction(() => /built in|failed/.test(document.getElementById('status').textContent), { timeout: 120000 });
const status = await page.textContent('#status');
check('build succeeded in browser', status.includes('built in'), status);

const frame = page.frameLocator('#preview');
await frame.locator('#root h1').waitFor({ timeout: 30000 });

check('React mounted in sandbox', (await frame.locator('#root h1').textContent()) === 'Vite + React');
check('CSS applied', (await frame.locator('.read-the-docs').evaluate((el) => getComputedStyle(el).color)) === 'rgb(136, 136, 136)');
check('svg assets rendered', (await frame.locator('img.logo').count()) === 2);
check('public/ asset resolved', (await frame.locator('img[alt="Vite logo"]').getAttribute('src')).startsWith('data:image/svg+xml'));

// The real hook test: useState working proves there is one React copy.
// Two copies throw "invalid hook call" here, not at build time.
const button = frame.locator('button');
check('initial state rendered', (await button.textContent()) === 'count is 0');
await button.click();
await button.click();
check('useState works after clicks (single React copy)', (await button.textContent()) === 'count is 2');

check('no uncaught page errors', pageErrors.length === 0, pageErrors.join('\n      '));

// Sandbox must be a different origin, or user code could reach the host.
const frameOrigin = await page.locator('#preview').getAttribute('src');
check('sandbox is cross-origin from host', frameOrigin.includes(':5174'));

// history/localStorage must work — they throw on srcdoc/blob opaque origins.
const storageOk = await page.frames().find((f) => f.url().includes('5174'))
  .evaluate(() => {
    try {
      localStorage.setItem('t', '1');
      history.pushState({}, '', '/deep/route');
      return localStorage.getItem('t') === '1' && location.pathname === '/deep/route';
    } catch (e) {
      return String(e);
    }
  });
check('localStorage + history.pushState work in sandbox', storageOk === true, String(storageOk));

// Incremental rebuild: edit a file, confirm the preview reflects it.
console.log('\nediting App.tsx…\n');
const t0 = Date.now();
await page.locator('#editor').fill(
  (await page.locator('#editor').inputValue()).replace('Vite + React', 'Edited Live')
);
// Wait on the rendered output, not the status text — status still reads
// "built in …" from the previous build, so it resolves instantly and proves
// nothing. This also covers the 300ms input debounce.
await page.frameLocator('#preview').locator('#root h1:text("Edited Live")').waitFor({ timeout: 60000 });
check('edit rebuilt and re-rendered', (await page.frameLocator('#preview').locator('#root h1').textContent()) === 'Edited Live');
check('no errors after rebuild', pageErrors.length === 0, pageErrors.join('\n      '));

const rebuildMs = (await page.textContent('#status')).match(/(\d+)ms/)?.[1];
console.log(`\n  warm rebuild: ${rebuildMs}ms (round trip incl. reload: ${Date.now() - t0}ms)`);

// --- tailwind ----------------------------------------------------------------
// Building is not styling: twCss can be perfectly extracted and still produce
// nothing, because the compiling happens in the sandbox at runtime. Only
// computed styles prove it.
console.log('\nloading the tailwind fixture…\n');
const twPage = await browser.newPage();
const twErrors = [];
twPage.on('pageerror', (e) => twErrors.push(e.message));
await twPage.goto('http://localhost:5173/?fixture=tailwind', { waitUntil: 'domcontentloaded' });
await twPage.waitForFunction(() => /built in|failed/.test(document.getElementById('status').textContent), { timeout: 120000 });
check('tailwind project built', (await twPage.textContent('#status')).includes('built in'));

const tw = twPage.frameLocator('#preview');
await tw.locator('#root h1').waitFor({ timeout: 30000 });

// The engine compiles asynchronously after mount, so poll rather than read once.
const styleOf = (sel, prop) =>
  tw.locator(sel).evaluate((el, p) => getComputedStyle(el)[p], prop);
const settle = async (sel, prop, want) => {
  for (let i = 0; i < 60; i++) {
    if (want(await styleOf(sel, prop))) return true;
    await sleep(250);
  }
  return false;
};

// v4 emits oklch(), which Chromium reports back verbatim rather than as rgb —
// so match on "an opaque colour got applied", not on a literal channel triple.
check('utility class compiled in-browser (bg-red-500)',
  await settle('button', 'backgroundColor',
    (c) => /^(oklch|rgb|color)\(/.test(c) && c !== 'rgba(0, 0, 0, 0)'),
  await styleOf('button', 'backgroundColor'));
check('typography scale applied (text-4xl)',
  await settle('#root h1', 'fontSize', (s) => parseFloat(s) >= 30),
  await styleOf('#root h1', 'fontSize'));
check('preflight reset applied (body margin)',
  (await tw.locator('body').evaluate((el) => getComputedStyle(el).marginTop)) === '0px');
// Proves the local @import survived flattening: --color-brand lives in theme.css.
check('@theme variable from an inlined @import resolved',
  await settle('.brand-note', 'color', (c) => c !== 'rgb(0, 0, 0)' && c !== ''),
  await styleOf('.brand-note', 'color'));

// .stack is @apply flex flex-col in App.css, which only reaches the engine
// because @reference is recognised. Unresolved, this stays `display: block`.
check('@apply from an @reference stylesheet resolved',
  await settle('.stack', 'flexDirection', (d) => d === 'column'),
  `${await styleOf('.stack', 'display')} / ${await styleOf('.stack', 'flexDirection')}`);

// A class that did not exist at first paint. This is the whole reason the
// engine watches the DOM instead of being compiled once at build time.
await tw.locator('button').click();
check('class added after mount gets compiled (MutationObserver)',
  await settle('.brand-note', 'fontStyle', (s) => s === 'italic'),
  await styleOf('.brand-note', 'fontStyle'));

// Motion, on top of Tailwind, in the same app. It is hook-heavy enough that a
// duplicated React throws "invalid hook call" on mount rather than degrading —
// so this is also the dedup check for a real third-party package.
check('motion mount animation settled',
  await settle('#root h1', 'opacity', (o) => o === '1'),
  await styleOf('#root h1', 'opacity'));
// The bar is driven off `count`, and the click above already bumped it.
check('motion drives state-driven styles',
  await settle('[data-testid="bar"]', 'width', (w) => parseFloat(w) > 0),
  await styleOf('[data-testid="bar"]', 'width'));

check('no uncaught errors in the tailwind preview', twErrors.length === 0, twErrors.join('\n      '));

await browser.close();
server.kill();
console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
