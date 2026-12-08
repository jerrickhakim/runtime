// Dev server. Two ports on purpose:
//   5173 = host page (editor, esbuild worker)
//   5174 = sandbox page (runs user code)
// Different port => different origin => user code cannot touch the host,
// but it still has a REAL origin, so history.pushState and localStorage work.
// A srcdoc/blob iframe would break both. On iOS this maps to two custom
// scheme hosts (app:// and sandbox://) registered with WKURLSchemeHandler.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProject } from './project.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOST_PORT = 5173;
const SANDBOX_PORT = 5174;

// `node scripts/server.mjs ../my-app` serves that project instead of the fixture.
const PROJECT = process.argv[2] ? resolve(process.argv[2]) : null;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

// Requests outside these roots are rejected, so a stray `../` can't read the repo.
const ALLOW = ['host/', 'sandbox/', 'fixtures/', 'vendor/'];

const VENDOR = {
  'vendor/esbuild.js': 'node_modules/esbuild-wasm/esm/browser.js',
  'vendor/esbuild.wasm': 'node_modules/esbuild-wasm/esbuild.wasm',
  // Tailwind's in-page compiler, loaded by the sandbox. ~280kb — vendored
  // rather than CDN'd because the iOS build has to work offline.
  'vendor/tailwind.js': 'node_modules/@tailwindcss/browser/dist/index.global.js',
};

async function send(res, rel, extraHeaders = {}) {
  const file = VENDOR[rel] ?? rel;
  try {
    const body = await readFile(join(ROOT, file));
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(`not found: ${rel}`);
  }
}

function serve(entry, port, label) {
  createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '');
    // Give the document its real directory URL so its relative module imports
    // work unchanged when the same files are served under /__repogo/bundler/<version>/.
    if (path === '' || path === 'index.html') {
      // The query goes along: `?fixture=tailwind` picks the sample.
      res.writeHead(302, { Location: `/${entry}${url.search}`, 'Cache-Control': 'no-store' });
      return res.end();
    }

    // Re-read on every request so editing files on disk and hitting reload
    // picks them up, without a watcher.
    if (path === 'project') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      if (!PROJECT) return res.end('null');
      try {
        const { files, skipped } = await readProject(PROJECT);
        return res.end(JSON.stringify({ files, skipped, root: PROJECT }));
      } catch (err) {
        return res.end(JSON.stringify({ error: err.message }));
      }
    }

    if (!ALLOW.some((p) => path.startsWith(p))) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('forbidden');
    }
    return send(res, path);
  }).listen(port, () => console.log(`  ${label.padEnd(8)} http://localhost:${port}`));
}

serve('host/index.html', HOST_PORT, 'host');
serve('sandbox/index.html', SANDBOX_PORT, 'sandbox');
console.log(`  project  ${PROJECT ?? 'fixtures/react-ts (built-in)'}`);
// The default fixture is the stock Vite template, which has no Tailwind in it —
// so Tailwind classes typed into it do nothing, which reads as a broken
// bundler. Point at the fixture that actually exercises it.
if (!PROJECT) {
  console.log(`  tailwind http://localhost:${HOST_PORT}/?fixture=tailwind`);
}
console.log('\n  open the host URL in Safari.\n');
