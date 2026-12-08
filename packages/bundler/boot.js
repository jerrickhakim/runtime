// The card a site shows when its build fails, so the failure reads as a page,
// not a blank frame.
const errorStyles = `
:root {
  color-scheme: light dark;
  --bg: #fafafa;
  --fg: #111;
  --muted: #6b7280;
  --card: #ffffff;
  --border: #e5e7eb;
  --accent: #ef4444;
  --shadow: 0 1px 2px rgba(0,0,0,0.04), 0 8px 32px rgba(0,0,0,0.08);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0a0a0a;
    --fg: #f5f5f5;
    --muted: #9ca3af;
    --card: #141414;
    --border: #262626;
    --accent: #f87171;
    --shadow: 0 1px 2px rgba(0,0,0,0.4), 0 8px 32px rgba(0,0,0,0.4);
  }
}
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "Segoe UI", Roboto, system-ui, sans-serif;
  background: var(--bg);
  color: var(--fg);
  display: grid;
  place-items: center;
  padding: 24px;
  -webkit-font-smoothing: antialiased;
}
main.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 36px 36px 32px;
  max-width: 460px;
  width: 100%;
  box-shadow: var(--shadow);
}
.status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  margin: 0 0 14px;
}
.status::before {
  content: "";
  display: inline-block;
  width: 8px; height: 8px;
  border-radius: 50%;
  background: var(--accent);
}
h1.title {
  font-size: 22px;
  font-weight: 600;
  line-height: 1.3;
  margin: 0 0 12px;
  letter-spacing: -0.01em;
}
p.desc {
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--muted);
  margin: 0;
  line-height: 1.55;
}
footer {
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--border);
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 0.04em;
  opacity: 0.7;
}
@media (max-width: 480px) {
  main.card { padding: 28px 24px 24px; border-radius: 12px; }
  h1.title { font-size: 20px; }
}
`;

const showError = (title, description) => {
  const style = document.createElement("style");
  style.textContent = errorStyles;

  const card = document.createElement("main");
  card.className = "card";

  const status = document.createElement("p");
  status.className = "status";
  status.textContent = "Build · Failed";

  const heading = document.createElement("h1");
  heading.className = "title";
  heading.textContent = title;

  const desc = document.createElement("p");
  desc.className = "desc";
  desc.textContent = description;

  const footer = document.createElement("footer");
  footer.textContent = "In-browser bundler";

  card.append(status, heading, desc, footer);
  document.head.append(style);
  document.body.replaceChildren(card);
};

const boot = async () => {
  const configElement = document.getElementById("__repogo_boot");
  if (!configElement) throw new Error("Missing the bundler's boot config");

  const config = JSON.parse(configElement.textContent ?? "{}");
  if (config.schemaVersion !== 1) {
    throw new Error(
      `Unsupported boot config schema: ${config.schemaVersion}`,
    );
  }

  // Projects are handed over by their editor; standalone previews read the last saved snapshot.
  let projectWorker;
  if (config.project) {
    await navigator.serviceWorker.register(new URL('./project-sw.js', import.meta.url), { scope: '/' });
    const registration = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    });
    projectWorker = registration.active;
  }
  const cacheFiles = (files) => !projectWorker ? Promise.resolve() : new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Preview file storage timed out')); }, 15000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      channel.port1.close();
      data.error ? reject(new Error(data.error)) : resolve();
    };
    projectWorker.postMessage({ type: 'repogo-project-cache', files }, [channel.port2]);
  });
  const fromParent = (event) => event.source === window.parent &&
    (!config.parentOrigin || event.origin === config.parentOrigin) && event.data?.type === 'repogo-files';
  const fetchFiles = async () => {
    const response = await fetch(config.filesURL, { cache: 'no-store' });
    if (!response.ok) throw new Error(config.project
      ? 'Open this project in the editor first to build its preview.'
      : `${response.status} loading project files`);
    return response.json();
  };
  const files = config.project && window.parent !== window
    ? await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { window.removeEventListener('message', receive); reject(new Error('The editor did not send project files. Reload Preview to retry.')); }, 30000);
      function receive(event) {
        if (!fromParent(event)) return;
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        resolve(event.data.files);
      }
      window.addEventListener('message', receive);
      window.parent.postMessage({ type: 'repogo-bundler-ready' }, config.parentOrigin);
    }) : await fetchFiles();
  await cacheFiles(files);

  // Rebuilt from each build's own files: an edit to `index.html` has to move
  // the shell too, not just the bundle.
  const shellFrom = (map) => {
    const doc = new DOMParser().parseFromString(
      map["/index.html"] ??
        '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
      "text/html",
    );
    doc.querySelectorAll('script[type="module"]').forEach((n) => n.remove());
    return doc;
  };
  let sourceDocument = shellFrom(files);

  const workerModuleURL = new URL("./host/worker.js", import.meta.url).href;
  const workerSource = `import ${JSON.stringify(workerModuleURL)};`;
  const workerBlobURL = URL.createObjectURL(
    new Blob([workerSource], { type: "text/javascript" }),
  );

  let frame;
  let payload;
  window.addEventListener("message", (event) => {
    if (
      event.origin !== location.origin ||
      event.source !== frame?.contentWindow
    )
      return;
    if (event.data?.type === "boot") {
      frame.contentWindow.postMessage(payload, location.origin);
    }
  });

  let seq = 0;
  const worker = new Worker(workerBlobURL, { type: "module" });

  // Rebuild with the project's current files, reusing the warm worker — esbuild
  // stays initialized, so this is the ~220ms path rather than a page reload.
  // The app calls it when a project file changes.
  window.__repogoReload = async () => {
    const map = await fetchFiles();
    sourceDocument = shellFrom(map);
    worker.postMessage({ id: ++seq, files: map });
  };

  // An editor framing this page can hand it the files instead, in the same shape (path → text, or { b64 }),
  // to rebuild with edits that aren't on disk.
  let updates = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (!fromParent(event)) return;
    const id = ++seq;
    updates = updates.then(async () => {
      await cacheFiles(event.data.files);
      if (id !== seq) return;
      sourceDocument = shellFrom(event.data.files);
      worker.postMessage({ id, files: event.data.files });
    }).catch((error) => showError('Preview update failed', error.message));
  });
  // Tells the editor it listens: a reloaded page builds from the server's files until handed its own.
  if (window.parent !== window) window.parent.postMessage({ type: "repogo-bundler-ready" }, config.parentOrigin || "*");

  // Each build's time, to the console as `bundle {json}` and to the page framing this one: `bundleMS` is the
  // bundler's (packages fetched or read from its cache included), `esbuildInitMS` esbuild's start before the first
  // build, and `sinceLoadMS` the time from this page's start to the build, for the first.
  let builds = 0;
  const report = (data) => {
    const timing = { build: ++builds, bundleMS: data.ms, ...(data.initMS != null ? { esbuildInitMS: data.initMS } : {}),
      ...(builds === 1 ? { sinceLoadMS: Math.round(performance.now()) } : {}) };
    console.log(`bundle ${JSON.stringify(timing)}`);
    if (window.parent !== window) window.parent.postMessage({ type: "repogo-bundle", ...timing }, "*");
  };

  worker.onmessage = ({ data }) => {
    // Ignore all but the newest build: a burst of edits can land several
    // results, and an older one would replace the newer frame.
    if (data.id !== seq) return;
    if (!data.ok) {
      showError(
        "Build failed",
        (data.errors ?? ["The bundler returned no error detail."]).join("\n\n"),
      );
      return;
    }

    report(data);
    payload = {
      head: sourceDocument.head.innerHTML,
      body: sourceDocument.body.innerHTML,
      url: `${location.pathname}${location.search}${location.hash}`,
      js: data.js,
      css: data.css,
      twCss: data.twCss,
    };

    frame = document.createElement("iframe");
    frame.title = "Vite app";
    frame.src = config.sandboxURL;
    frame.style.cssText =
      "position:fixed;inset:0;width:100%;height:100%;border:0;background:white;";
    document.body.replaceChildren(frame);
  };
  worker.onerror = (event) =>
    showError(
      "Bundler crashed",
      event.message || "The bundler's worker stopped unexpectedly.",
    );
  worker.postMessage({ id: ++seq, files });
};

boot().catch((error) =>
  showError("The app failed to start", error?.message ?? String(error)),
);
