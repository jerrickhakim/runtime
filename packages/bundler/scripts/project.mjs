// Reads a real Vite project off disk into the in-memory file map the bundler
// expects. Node-only — on iOS the native side produces this same shape.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';

const SKIP = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.vercel',
  'coverage', '.cache', '.turbo', 'ios', 'android',
]);

// Anything not text gets base64'd; the bundler turns it into a data URL.
const BINARY = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.webm',
]);

const TEXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.scss', '.sass',
  '.less', '.json', '.html', '.svg', '.txt', '.md', '.env', '.svelte', '.vue',
]);

const MAX_FILE = 4 * 1024 * 1024;

export async function readProject(dir) {
  const files = {};
  const skipped = [];

  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') && entry.name !== '.env') continue;
      if (SKIP.has(entry.name)) continue;

      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }

      const ext = extname(entry.name).toLowerCase();
      if (!TEXT.has(ext) && !BINARY.has(ext)) continue;

      const { size } = await stat(full);
      if (size > MAX_FILE) {
        skipped.push(`${relative(dir, full)} (${(size / 1e6).toFixed(1)}MB)`);
        continue;
      }

      const key = '/' + relative(dir, full).split(/[\\/]/).join('/');
      files[key] = BINARY.has(ext)
        ? { b64: (await readFile(full)).toString('base64') }
        : await readFile(full, 'utf8');
    }
  }

  await walk(dir);
  if (!files['/index.html']) {
    throw new Error(`No index.html at the root of ${dir} — is that a Vite project?`);
  }
  return { files, skipped };
}
