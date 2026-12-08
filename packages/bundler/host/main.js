// Editor shell. On iOS this whole file is replaced by the native bridge: the
// app owns the file map and posts it in. Everything below the `bundle()` call
// is already platform-agnostic.
// `?fixture=tailwind` picks a different built-in sample; the tests use it.
// The pattern guard keeps a hand-typed URL from reaching outside fixtures/.
const name = new URLSearchParams(location.search).get("fixture") ?? "react-ts";
const fixtureName = /^[\w-]+$/.test(name) ? name : "react-ts";
const { files: fixture } = await import(
  new URL(`../fixtures/${fixtureName}.js`, import.meta.url).href
);

const SANDBOX_URL =
  location.port === "5173"
    ? location.origin.replace(":5173", ":5174")
    : new URL("../sandbox/index.html", import.meta.url).href;
const SANDBOX_ORIGIN = new URL(SANDBOX_URL).origin;
const $ = (id) => document.getElementById(id);
const [tabs, editor, statusEl, consoleEl] = [
  "tabs",
  "editor",
  "status",
  "console",
].map($);

// `node scripts/server.mjs ../my-app` exposes a real project here; otherwise fixture.
const loaded = await fetch("/project")
  .then((r) => r.json())
  .catch(() => null);
if (loaded?.error) throw new Error(loaded.error);
const files = loaded?.files ?? fixture;

const EDITABLE = Object.keys(files)
  .filter(
    (p) => typeof files[p] === "string" && /\.(tsx?|jsx?|css|html)$/.test(p),
  )
  .sort(
    (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
  );
let active = EDITABLE.find((p) => /App\.[jt]sx$/.test(p)) ?? EDITABLE[0];

function log(text, cls = "") {
  const line = document.createElement("div");
  line.className = cls;
  line.textContent = text;
  consoleEl.appendChild(line);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

function setStatus(text, cls = "") {
  statusEl.textContent = text;
  statusEl.className = cls;
}

// --- worker ----------------------------------------------------------------
let worker;
let seq = 0;

function spawnWorker() {
  worker?.terminate();
  worker = new Worker(new URL("./worker.js", import.meta.url), {
    type: "module",
  });
  worker.onmessage = ({ data }) => {
    if (data.id !== seq) return; // a stale build finished after a newer one started
    if (data.ok) {
      setStatus(`built in ${data.ms}ms`, "ok");
      render(data.js, data.css, data.twCss);
    } else {
      setStatus("build failed", "err");
      data.errors.forEach((e) => log(e, "error"));
    }
  };
  // If the wasm build dies (OOM on device is the realistic cause), don't wedge.
  worker.onerror = (e) => {
    setStatus("worker crashed — restarting", "err");
    log(e.message ?? "worker error", "error");
    spawnWorker();
  };
}

// --- preview ---------------------------------------------------------------
// Public assets aren't served anywhere, so references to them are inlined.
// (Vite serves public/ off the dev server; we have no server in the iframe.)
const MIME = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
};

function inlinePublicAssets(html) {
  for (const [path, content] of Object.entries(files)) {
    if (!path.startsWith("/public/")) continue;
    const type =
      MIME[path.split(".").pop().toLowerCase()] ?? "application/octet-stream";
    const url =
      typeof content === "string"
        ? `data:${type};charset=utf-8,${encodeURIComponent(content)}`
        : `data:${type};base64,${content.b64}`;
    html = html.split(`"${path.slice("/public".length)}"`).join(`"${url}"`);
  }
  return html;
}

function bodyFromHtml() {
  const body =
    files["/index.html"].match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ??
    '<div id="root"></div>';
  // Drop the entry <script>; esbuild's output replaces it.
  return inlinePublicAssets(
    body.replace(/<script[^>]*type=["']module["'][\s\S]*?<\/script>/gi, ""),
  );
}

// A fresh iframe per build is the "full reload". No HMR: esbuild rebuilds are
// fast enough that a reload is cheaper to ship than a hot-update protocol.
// The cost is component state loss on every edit — the tradeoff we accepted.
let frame = null;
let payload = null;

// One listener for the life of the page. Registering per-build leaks a
// listener per keystroke, which on a long editing session is real memory.
window.addEventListener("message", (e) => {
  if (e.origin !== SANDBOX_ORIGIN || e.source !== frame?.contentWindow) return;
  const { type, level, text, stack } = e.data;
  if (type === "boot") {
    frame.contentWindow.postMessage(payload, SANDBOX_ORIGIN);
  } else if (type === "console") {
    log(text, level === "error" ? "error" : level === "warn" ? "warn" : "");
  } else if (type === "error") {
    log(stack ?? text, "error");
  }
});

function render(js, css, twCss) {
  // The app at its root, as a site serves it (boot.js sends the page's path): a router matches "/", not the
  // sandbox page's own path.
  payload = { body: bodyFromHtml(), url: "/", css, twCss, js };
  const next = document.createElement("iframe");
  next.id = "preview";
  next.title = "preview";
  next.src = SANDBOX_URL;
  $("preview").replaceWith(next);
  frame = next; // set last: the guard above must reject the outgoing frame
}

// --- build loop ------------------------------------------------------------
function build() {
  consoleEl.replaceChildren();
  setStatus("building…");
  ++seq;
  worker.postMessage({ id: seq, files });
}

let timer;
const scheduleBuild = () => {
  clearTimeout(timer);
  // Debounced so typing doesn't reload the preview on every keystroke.
  timer = setTimeout(build, 300);
};

// --- editor ----------------------------------------------------------------
function renderTabs() {
  tabs.replaceChildren(
    ...EDITABLE.map((path) => {
      const b = document.createElement("button");
      b.textContent = path.replace(/^\/(src\/)?/, "");
      b.ariaSelected = String(path === active);
      b.onclick = () => {
        active = path;
        editor.value = files[path];
        renderTabs();
      };
      return b;
    }),
  );
}

editor.addEventListener("input", () => {
  files[active] = editor.value;
  scheduleBuild();
});

editor.value = files[active];
renderTabs();
spawnWorker();
log("first build downloads react from esm.sh and caches it", "meta");
build();
