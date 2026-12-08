// Thin wrapper: wires the browser's esbuild-wasm + IndexedDB cache into the
// shared bundler core. Runs in a Worker so a runaway build can be terminated
// and restarted without taking the app down (matters on iOS, where WKWebView
// gets jetsam-killed well before desktop would OOM).
import * as esbuild from "../vendor/esbuild.js";
import { cache } from "./cache.js";
import { createBundler } from "./bundle.js";

let bundle;
let initMS = null; // esbuild's start, reported with the first build
const initializing = performance.now();
const ready = esbuild
  .initialize({
    wasmURL: new URL("../vendor/esbuild.wasm", import.meta.url).href,
  })
  .then(() => {
    initMS = Math.round(performance.now() - initializing);
    bundle = createBundler({ esbuild, cache });
  });

self.onmessage = async ({ data }) => {
  try {
    await ready;
    const { js, css, twCss, ms } = await bundle(data.files);
    self.postMessage({ id: data.id, ok: true, js, css, twCss, ms, initMS });
    initMS = null;
  } catch (err) {
    const errors = err.errors?.length
      ? err.errors.map((e) =>
          e.location
            ? `${e.location.file}:${e.location.line}  ${e.text}`
            : e.text,
        )
      : [err.message];
    self.postMessage({ id: data.id, ok: false, errors });
  }
};
