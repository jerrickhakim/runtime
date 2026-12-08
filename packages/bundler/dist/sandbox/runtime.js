// The dev shell serves this on its isolated :5174 origin. The injected preview
// uses a same-origin iframe because its parent contains no privileged editor UI.
//
// The whole runtime is "write the document, run one script tag" — there is no
// module registry or require() shim, because esbuild already produced a single
// self-contained IIFE.
const HOST_ORIGIN =
  location.port === "5174"
    ? location.origin.replace(":5174", ":5173")
    : location.origin;

const send = (msg) => parent.postMessage(msg, HOST_ORIGIN);

// Surface everything the user would otherwise only see in a devtools console
// they don't have on a phone.
window.addEventListener("error", (e) =>
  send({ type: "error", text: e.message, stack: e.error?.stack }),
);
window.addEventListener("unhandledrejection", (e) =>
  send({
    type: "error",
    text: String(e.reason?.message ?? e.reason),
    stack: e.reason?.stack,
  }),
);

for (const level of ["log", "warn", "error", "info"]) {
  const original = console[level];
  console[level] = (...args) => {
    original.apply(console, args);
    send({
      type: "console",
      level,
      text: args
        .map((a) => {
          if (typeof a === "string") return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a); // cyclic or exotic — don't let logging throw
          }
        })
        .join(" "),
    });
  };
}

// Tailwind v4's browser engine compiles in-page and watches the DOM for class
// names, so it needs no config and no build step — but it must be running
// before user code paints, or the first frame is unstyled. It is vendored, not
// pulled from a CDN: on iOS there may be no network at all.
const loadTailwind = (css) =>
  new Promise((resolve) => {
    const style = document.createElement("style");
    style.type = "text/tailwindcss"; // the engine finds its input by this type
    style.textContent = css;
    document.head.appendChild(style);

    const script = document.createElement("script");
    script.src = new URL("../vendor/tailwind.js", import.meta.url).href;
    // Never block the preview on Tailwind: unstyled beats blank.
    script.onload = script.onerror = resolve;
    document.head.appendChild(script);
  });

window.addEventListener("message", async (e) => {
  if (e.origin !== HOST_ORIGIN) return; // never trust an unverified sender
  const { head, body, url, css, twCss, js } = e.data;

  if (url) history.replaceState({}, "", url);
  if (head) document.head.innerHTML = head;

  document.body.innerHTML = body ?? '<div id="root"></div>';

  if (css) {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
  }

  if (twCss) await loadTailwind(twCss);

  // A script *element* (not eval) so syntax errors and stack traces report with
  // real line numbers against the inline sourcemap.
  const script = document.createElement("script");
  script.textContent = js;
  document.body.appendChild(script);

  send({ type: "ready" });
});

send({ type: "boot" });
