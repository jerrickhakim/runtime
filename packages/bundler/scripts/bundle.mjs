import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Into dist/, which the demo serves. The WebRuntime package shipped these
// files to apps up to 0.1.62; apps now run Vite apps in the Node runtime.
// A project's own npm packages come from esm.sh on the first build, into the
// IndexedDB cache.
//
// The demo serves these files `public, max-age=31536000, immutable`, so a changed
// runtime has to arrive at a new URL or the stale one wins. The `version` file
// written beside them is a hash of their contents, and the URL carries it.
const destinations = [resolve(root, "dist")];

const assets = [
  ["boot.js", "boot.js"],
  ["project-sw.js", "project-sw.js"],
  ["host/index.html", "host/index.html"],
  ["host/main.js", "host/main.js"],
  ["host/worker.js", "host/worker.js"],
  ["host/bundle.js", "host/bundle.js"],
  ["host/cache.js", "host/cache.js"],
  ["sandbox/index.html", "sandbox/index.html"],
  ["sandbox/runtime.js", "sandbox/runtime.js"],
  ["fixtures/react-ts.js", "fixtures/react-ts.js"],
  ["fixtures/tailwind.js", "fixtures/tailwind.js"],
  ["node_modules/esbuild-wasm/esm/browser.js", "vendor/esbuild.js"],
  ["node_modules/esbuild-wasm/esbuild.wasm", "vendor/esbuild.wasm"],
  [
    "node_modules/@tailwindcss/browser/dist/index.global.js",
    "vendor/tailwind.js",
  ],
];

// Validate every input before replacing any last known-good bundle.
await Promise.all(assets.map(([source]) => stat(join(root, source))));

const hash = createHash("sha256");
for (const [source, destination] of assets) {
  hash.update(destination).update("\0").update(await readFile(join(root, source)));
}
const version = hash.digest("hex").slice(0, 12);

for (const output of destinations) {
  await mkdir(dirname(output), { recursive: true });

  const staging = await mkdtemp(join(dirname(output), ".bundler-"));
  try {
    for (const [source, destination] of assets) {
      const target = join(staging, destination);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(root, source), target);
    }
    await writeFile(join(staging, "version"), version);

    await rm(output, { recursive: true, force: true });
    await rename(staging, output);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }

  console.log(`Published Vite browser runtime ${version} to ${output}`);
}
