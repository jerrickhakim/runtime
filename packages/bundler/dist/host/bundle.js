// Bundler core. Deliberately free of Worker/DOM/network globals so it runs
// identically in a browser Worker, in Node (see test/unit.mjs), and — later — under
// a native bridge. The caller supplies an initialized esbuild and a cache.
const CDN = 'https://esm.sh';
const REACT_VERSION = '19.1.0';

// --- React dedup -----------------------------------------------------------
// The #1 failure mode: two copies of React => "invalid hook call" on every
// hook. Every react entry point resolves to ONE pinned URL, and every other
// package is fetched with ?external=react,react-dom so esm.sh emits bare
// `import ... from "react"` instead of inlining its own copy. Those bare
// imports come back through onResolve and land on the same pinned URL.
// `?dev` matters more than it looks: without it esm.sh serves production React,
// which strips hook warnings, component stacks and readable error messages —
// exactly the things a sandbox user needs and can't get from a phone devtools.
export const pinnedReact = (dev) => {
  const q = dev ? '?dev' : '';
  return {
    react: `${CDN}/react@${REACT_VERSION}${q}`,
    'react/jsx-runtime': `${CDN}/react@${REACT_VERSION}/jsx-runtime${q}`,
    'react/jsx-dev-runtime': `${CDN}/react@${REACT_VERSION}/jsx-dev-runtime${q}`,
    'react-dom': `${CDN}/react-dom@${REACT_VERSION}${q}`,
    'react-dom/client': `${CDN}/react-dom@${REACT_VERSION}/client${q}`,
  };
};
// esm.sh's `?external` is what keeps a dependency from inlining its own copy of
// a framework — the React dedup above, extended to Svelte and Vue so
// `svelte-routing` or `vue-router` bind to the app's copy instead of shipping a
// second runtime. A package is never external to itself.
const EXTERNALS = ['react', 'react-dom', 'svelte', 'vue', 'preact', 'solid-js', '@builder.io/qwik'];

// --- Which framework owns JSX ----------------------------------------------
// esbuild's automatic JSX runtime has exactly one import source, so guessing
// wrong is not a degraded build, it is a silent wrong one: Solid's render() is
// handed a React element ("Unrecognized value. Skipped inserting") and Preact's
// renders nothing at all, with no error. tsconfig's jsxImportSource is the
// real answer when a project states it — every Vite starter for these two does
// — and the dependency list covers the projects that don't.
const JSX_SOURCE_TO_FRAMEWORK = {
  react: 'react',
  preact: 'preact',
  'solid-js': 'solid',
  '@builder.io/qwik': 'qwik',
};
// Qwik 2 renamed the package and has not shipped stable; its optimizer is not
// the one loaded below, so say that rather than guess at the new one.
const UNSUPPORTED_FRAMEWORKS = {
  '@qwik.dev/core': 'Qwik 2 (@qwik.dev/core)',
};

export function detectFramework(files) {
  const deps = dependencies(files);
  for (const [dep, name] of Object.entries(UNSUPPORTED_FRAMEWORKS)) {
    if (deps[dep]) {
      throw new Error(
        `${name} is not supported. Qwik 1 (@builder.io/qwik) is.`
      );
    }
  }
  for (const key of Object.keys(files)) {
    if (!/^\/tsconfig[\w.-]*\.json$/.test(key)) continue;
    const source = tsconfig(files, key)?.compilerOptions?.jsxImportSource;
    const framework = JSX_SOURCE_TO_FRAMEWORK[source];
    if (framework) return framework;
  }
  if (deps['@builder.io/qwik']) return 'qwik';
  if (deps['solid-js']) return 'solid';
  if (deps.preact) return 'preact';
  return 'react';
}

// Preact's own JSX runtime renders Preact vnodes; preact/compat is what makes a
// dependency that imports "react" bind to the same renderer instead of dragging
// in React. Both halves are needed — the runtime alone still breaks any library
// that imports react, and compat alone leaves the app's own JSX on React.
const PREACT_ALIASES = {
  react: 'preact/compat',
  'react-dom': 'preact/compat',
  'react-dom/client': 'preact/compat/client',
  'react-dom/test-utils': 'preact/test-utils',
  'react/jsx-runtime': 'preact/jsx-runtime',
  'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
};

const packageName = (spec) => {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};
const externalsFor = (spec) => {
  const self = packageName(spec);
  return EXTERNALS.filter((name) => name !== self).join(',');
};

// --- Single-file components -------------------------------------------------
// Svelte and Vue components are not JavaScript, so esbuild cannot load them.
// Vite runs a plugin; we fetch the compiler from the CDN and run it here.
//
// The version comes from the project's own package.json rather than being
// pinned in this file, because compiled component output calls straight into
// its runtime's internals — a v4 component against a v5 `svelte/internal` fails
// in ways that read as a bug in the user's code. Pinning here would also force
// one Svelte major on every project forever.
const COMPILED_FRAMEWORKS = ['svelte', 'vue'];
// Same reasoning as the compiled pair, for the runtimes we resolve rather than
// compile: `preact/hooks` must come from the same release as `preact`.
const VERSIONED_FRAMEWORKS = [...COMPILED_FRAMEWORKS, 'preact', 'solid-js', '@builder.io/qwik'];

function dependencies(files) {
  let pkg = {};
  try {
    pkg = JSON.parse(files['/package.json']) ?? {};
  } catch {
    // No package.json, or an unparseable one: fall through to esm.sh's latest.
  }
  return { ...pkg.devDependencies, ...pkg.dependencies };
}

function frameworkVersions(files) {
  const deps = dependencies(files);
  const out = {};
  for (const name of VERSIONED_FRAMEWORKS) {
    const range = deps[name];
    // The range goes to esm.sh verbatim — it resolves semver, and the compiler
    // and the runtime are asked for the same string, so they always agree.
    // Narrowing "^5.0.0" to "5.0.0" here would pin every project to the oldest
    // release in its own range. Anything that isn't a plain range (`workspace:*`,
    // a git URL, `latest`) is left off and esm.sh serves its own latest.
    out[name] = typeof range === 'string' && /^[~^]?\d/.test(range)
      ? encodeURIComponent(range)
      : '';
  }
  return out;
}

// Both compilers are published as browser ESM builds — the same ones their
// official playgrounds run — so neither drags in a node-only dependency.
const compilerURL = {
  svelte: (v) => `${CDN}/svelte${v ? `@${v}` : ''}/compiler`,
  vue: (v) => `${CDN}/@vue/compiler-sfc${v ? `@${v}` : ''}/dist/compiler-sfc.esm-browser.js`,
};

const scopeId = (path) => {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
};

// Vue hands back a stylesheet as a string. It can't ride esbuild's CSS graph —
// the component is loaded as JS — so it injects itself on import, which also
// gets scoped-style ordering right for free.
const styleInjection = (css) =>
  `(() => { const el = document.createElement("style"); el.textContent = ${JSON.stringify(css)}; document.head.appendChild(el); })();`;

function createComponentCompiler({ esbuild, importModule, versions, dev }) {
  const loading = {};
  const compiler = (name) =>
    (loading[name] ??= importModule(compilerURL[name](versions[name])));

  // Svelte's compiler parses <script> as JavaScript; `lang="ts"` is a signal to
  // the preprocessor Vite would have run first. esbuild is already here, so run
  // that step ourselves. Svelte 4 chokes on the attribute, so it's dropped there;
  // Svelte 5 keeps it, since it then parses the markup's own TypeScript (a
  // snippet's typed parameter) natively, and the stripped script is valid TS.
  async function stripSvelteTypes(source, keepLang) {
    const blocks = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
      .filter(([, attributes]) => /\blang\s*=\s*["']ts["']/i.test(attributes));
    let out = source;
    for (const [whole, attributes, body] of blocks) {
      // Child components are referenced from the markup, never from the script,
      // so TypeScript's default "drop imports that look unused" deletes exactly
      // the imports the component needs — the compiled output then throws
      // `Header is not defined` at mount. verbatimModuleSyntax keeps them.
      const { code } = await esbuild.transform(body, {
        loader: 'ts',
        target: 'esnext',
        tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      });
      const cleaned = keepLang ? attributes : attributes.replace(/\s*\blang\s*=\s*["']ts["']/i, '');
      out = out.replace(whole, () => `<script${cleaned}>\n${code}</script>`);
    }
    return out;
  }

  async function compileSvelte(source, path) {
    const svelte = await compiler('svelte');
    // v5 renamed the target; passing the other spelling is a hard error either
    // way, so read the version off the compiler that actually loaded.
    const major = parseInt(svelte.VERSION ?? '5', 10);
    const { js } = svelte.compile(await stripSvelteTypes(source, major >= 5), {
      filename: path,
      dev,
      css: 'injected',
      generate: major >= 5 ? 'client' : 'dom',
    });
    return { contents: js.code, loader: 'js' };
  }

  // Runes outside a component (Svelte 5): a `.svelte.js` or `.svelte.ts` module, which Svelte compiles on its own
  // with compileModule, as vite-plugin-svelte does. TypeScript is stripped first, as for a component's script.
  async function compileSvelteModule(source, path) {
    const svelte = await compiler('svelte');
    const code = path.endsWith('.ts')
      ? (await esbuild.transform(source, {
        loader: 'ts',
        target: 'esnext',
        tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      })).code
      : source;
    const { js } = svelte.compileModule(code, { filename: path, dev, generate: 'client' });
    return { contents: js.code, loader: 'js' };
  }

  async function compileVue(source, path) {
    const sfc = await compiler('vue');
    const id = scopeId(path);
    const { descriptor, errors } = sfc.parse(source, { filename: path });
    if (errors.length) throw new Error(`${path}: ${errors[0].message}`);

    // <script setup> compiles the template into the setup function; a plain
    // <script> (or none) needs the template compiled separately and attached.
    const inlineTemplate = Boolean(descriptor.scriptSetup);
    const lang = descriptor.scriptSetup?.lang ?? descriptor.script?.lang ?? '';
    const scoped = descriptor.styles.some((style) => style.scoped);

    // A template-only SFC is perfectly legal and extremely common; compileScript
    // throws on one, so stand in the empty component it would have produced.
    let code = 'const __component__ = {};';
    if (descriptor.script || descriptor.scriptSetup) {
      const script = sfc.compileScript(descriptor, { id, inlineTemplate });
      code = sfc.rewriteDefault(
        script.content, '__component__', /^tsx?$/.test(lang) ? ['typescript'] : []);
    }

    if (!inlineTemplate && descriptor.template) {
      const template = sfc.compileTemplate({
        source: descriptor.template.content,
        filename: path,
        id,
        scoped,
        isProd: !dev,
      });
      code += `\n${template.code}\n__component__.render = render;`;
    }
    if (scoped) code += `\n__component__.__scopeId = "data-v-${id}";`;

    const css = descriptor.styles
      .map((style) =>
        sfc.compileStyle({ source: style.content, filename: path, id, scoped: style.scoped }).code)
      .join('\n');
    if (css) code += `\n${styleInjection(css)}`;

    code += `\n__component__.__file = ${JSON.stringify(path)};\nexport default __component__;`;
    // compileScript passes TypeScript through untouched, so esbuild strips it.
    return { contents: code, loader: 'ts' };
  }

  return { '.svelte': compileSvelte, '.svelte.js': compileSvelteModule, '.svelte.ts': compileSvelteModule, '.vue': compileVue };
}

// --- Solid ------------------------------------------------------------------
// Solid's JSX is not a runtime call, it is a compile target: the Babel preset
// turns each element into cloned template DOM plus fine-grained effects. Point
// esbuild's automatic runtime at solid-js instead and the app builds, mounts,
// and then never updates — the worst kind of wrong, because it looks right.
// So Solid gets the same treatment Svelte and Vue get: fetch its real compiler
// and run it in the load hook. Babel is ~3MB, cached after the first build, and
// only fetched for a project that actually uses Solid.
const SOLID_JSX = ['.jsx', '.tsx'];
// Qwik's optimizer must see every module, not only the ones containing JSX: a
// plain .ts file can export a `$()`-wrapped handler too.
const QWIK_JSX = ['.jsx', '.tsx', '.ts', '.js'];

function createSolidCompiler({ esbuild, importModule, version, dev }) {
  let loading;
  const load = () =>
    (loading ??= Promise.all([
      importModule(`${CDN}/@babel/standalone`),
      // babel-preset-solid ships in lockstep with solid-js, so the project's
      // own range asks for the preset that matches its runtime.
      importModule(`${CDN}/babel-preset-solid${version ? `@${version}` : ''}`),
    ]));

  const compile = async (source, path) => {
    const [babel, preset] = await load();
    // Babel's own TypeScript plugin is another dependency to fetch; esbuild is
    // already here, so it strips the types and leaves the JSX for Babel.
    const { code } = await esbuild.transform(source, {
      loader: ext(path) === '.tsx' ? 'tsx' : 'jsx',
      jsx: 'preserve',
      target: 'esnext',
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    });
    const out = (babel.default ?? babel).transform(code, {
      presets: [[preset.default ?? preset, { generate: 'dom', hydratable: false }]],
      filename: path,
      sourceMaps: 'inline',
      compact: !dev,
      babelrc: false,
      configFile: false,
    });
    return { contents: out.code, loader: 'js' };
  };

  return Object.fromEntries(SOLID_JSX.map((e) => [e, compile]));
}

// --- Qwik -------------------------------------------------------------------
// `$()` is not a function call, it is a marker: the Qwik optimizer rewrites
// every one into a QRL, and code that reaches the browser without that pass
// throws "Optimizer should replace all usages of $()" on first render. The
// optimizer is a Vite plugin wrapping a Rust binary — but it also publishes a
// wasm-bindgen build, and `createOptimizer({ binding })` takes that binding
// directly, skipping the plugin and the platform detection entirely.
//
// `entryStrategy: 'inline'` is what makes Qwik fit here at all. Its default
// strategy splits every QRL into its own chunk the runtime imports by URL,
// which needs a dev server or a manifest; inline emits `inlinedQrl` in the same
// module, so the output is one self-contained file like every other loader here.
// The cost is Qwik's whole point — lazy per-interaction loading — which a
// single-bundle preview could not have delivered anyway.
function createQwikCompiler({ importModule, fetch: fetchImpl, version, dev, entry }) {
  const at = version ? `@${version}` : '';
  const bindings = `${CDN}/@builder.io/qwik${at}/bindings`;
  const qwikloader = `${CDN}/@builder.io/qwik${at}/qwikloader.js`;
  let loading;
  const load = () =>
    (loading ??= (async () => {
      const binding = await importModule(`${bindings}/qwik.wasm.mjs`);
      // Left to itself wasm-bindgen resolves the .wasm against its own module
      // URL, which is only right when the module was loaded from one. Hand it
      // the compiled module instead, so the caller's fetch stays the only way
      // out to the network — the same rule the rest of this file follows.
      const wasm = await fetchImpl(`${bindings}/qwik_wasm_bg.wasm`);
      const module = await WebAssembly.compile(await wasm.arrayBuffer());
      // wasm-bindgen took the module positionally until it didn't. Current
      // builds still accept that spelling but log a deprecation, and the log
      // lands in the user's preview console — so ask for the new shape and fall
      // back to the old one for a Qwik pinned before the rename.
      try {
        await binding.default({ module_or_path: module });
      } catch {
        await binding.default(module);
      }
      const { createOptimizer } = await importModule(`${CDN}/@builder.io/qwik${at}/optimizer`);
      // Passing `binding` skips loadPlatformBinding, which would otherwise hunt
      // for a native .node file; `sys` is unused by transformModulesSync but
      // createOptimizer would go looking for a platform one without it.
      return createOptimizer({ binding, sys: { env: 'browsermain' } });
    })());

  const compile = async (source, path) => {
    const optimizer = await load();
    const { modules, diagnostics } = optimizer.transformModulesSync({
      input: [{ path, code: source }],
      srcDir: '/',
      entryStrategy: { type: 'inline' },
      minify: 'none',
      transpileTs: true,
      transpileJsx: true,
      mode: dev ? 'dev' : 'prod',
    });
    const fatal = diagnostics.find((d) => d.category === 'error');
    if (fatal) throw new Error(`${path}: ${fatal.message}`);
    // Qwik does not attach event listeners itself — qwikloader does, and Vite
    // injects it into the HTML. Nothing rewrites index.html here, so it rides
    // in as an import on the entry instead. It has to run BEFORE render(),
    // which is exactly what an import on the entry guarantees: qwikloader
    // installs `document.qwikevents`, and render() pushes each `on:` event it
    // meets onto it. Without it the app renders correctly and then ignores
    // every click, which is a much quieter bug than the one it replaces.
    const loader = path === entry ? `import ${JSON.stringify(qwikloader)};\n` : '';
    return { contents: loader + modules[0].code, loader: 'js' };
  };

  return Object.fromEntries(QWIK_JSX.map((e) => [e, compile]));
}

const LOADERS = {
  '.ts': 'ts', '.tsx': 'tsx', '.js': 'js', '.jsx': 'jsx', '.mjs': 'js', '.cjs': 'js',
  '.css': 'css', '.json': 'json',
  '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl',
  '.gif': 'dataurl', '.webp': 'dataurl', '.avif': 'dataurl', '.ico': 'dataurl',
  '.bmp': 'dataurl', '.mp3': 'dataurl', '.mp4': 'dataurl', '.webm': 'dataurl',
  '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.otf': 'dataurl',
};

// Binary files arrive as { b64 } so the map stays JSON-serialisable across the
// postMessage / native bridge. esbuild takes the bytes directly.
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// Real projects almost always alias "@/..." to src, declared in two places:
// tsconfig `paths` (plain data) and vite.config `resolve.alias` (executable
// code we deliberately don't run). We read both — tsconfig properly, and
// vite.config with a best-effort regex over the common spellings.
const toAbs = (base, p) =>
  new URL(p.replace(/\*$/, '').replace(/^\.\//, ''), base).pathname;

// tsconfig is JSON with comments; a malformed one shouldn't fail the build.
function tsconfig(files, key) {
  if (typeof files[key] !== 'string') return null;
  try {
    return JSON.parse(
      files[key].replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/.*$/gm, '$1')
    );
  } catch {
    return null;
  }
}

function tsconfigAliases(files) {
  const out = [];
  // Vite's current template splits config across tsconfig.app.json /
  // tsconfig.node.json and leaves the root file as bare `references`, so
  // reading only tsconfig.json finds nothing. Merge them all.
  for (const key of Object.keys(files)) {
    if (!/^\/tsconfig[\w.-]*\.json$/.test(key)) continue;
    const cfg = tsconfig(files, key);
    if (!cfg) continue;
    const { baseUrl = '.', paths = {} } = cfg.compilerOptions ?? {};
    const base = new URL(`${baseUrl.replace(/^\.\/?/, '')}/`, 'file:///');
    for (const [from, targets] of Object.entries(paths)) {
      if (Array.isArray(targets) && targets.length) {
        out.push({ from: from.replace(/\*$/, ''), to: toAbs(base, targets[0]) });
      }
    }
  }
  return out;
}

function viteConfigAliases(files) {
  const src = files['/vite.config.ts'] ?? files['/vite.config.js'] ?? '';
  if (typeof src !== 'string') return [];
  const start = src.search(/alias\s*:/);
  if (start === -1) return [];
  const block = src.slice(start, start + 600);
  const base = new URL('./', 'file:///');
  const out = [];
  // '@': path.resolve(__dirname, './src')  |  '@': new URL('./src', ...)
  const patterns = [
    /['"]([^'"]+)['"]\s*:\s*(?:\w+\.)?(?:resolve|join)\s*\([^)]*?['"]([^'"]+)['"]\s*\)/g,
    /['"]([^'"]+)['"]\s*:\s*(?:fileURLToPath\s*\(\s*)?new\s+URL\s*\(\s*['"]([^'"]+)['"]/g,
    // array form: { find: '@', replacement: path.resolve(__dirname, 'src') }
    /find\s*:\s*['"]([^'"]+)['"][\s\S]{0,80}?replacement\s*:[^,}]*?['"]([^'"]+)['"]/g,
  ];
  for (const re of patterns) {
    for (const [, from, to] of block.matchAll(re)) {
      out.push({ from, to: toAbs(base, to.replace(/\/?$/, '/')) });
    }
  }
  return out;
}

function readAliases(files) {
  // tsconfig first: it's parsed data, so it wins over the regex guesses.
  const all = [...tsconfigAliases(files), ...viteConfigAliases(files)];
  const seen = new Set();
  return all
    .filter((a) => a.from && !seen.has(a.from) && seen.add(a.from))
    // Longest prefix wins, so "@ui/" isn't shadowed by a bare "@".
    .sort((a, b) => b.from.length - a.from.length);
}
const EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json',
  '.svelte', '.vue',
  '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];

// --- Tailwind ---------------------------------------------------------------
// Tailwind is a PostCSS plugin, which we have no way to run. v4 has a second
// implementation, @tailwindcss/browser, that compiles in the page and scans the
// live DOM for class names — no config file, no `content` globs. So Tailwind
// entry stylesheets are pulled OUT of the esbuild CSS graph and handed to that
// engine in the sandbox instead. esbuild never sees `@import "tailwindcss"`,
// which it would otherwise try to fetch from the CDN.
// `@reference` counts too. v4 requires it in any stylesheet that uses @apply
// without importing tailwind itself — the extremely common `App.css` case. Miss
// it and the @apply passes through to the output verbatim, doing nothing.
const TAILWIND_ENTRY =
  /@import\s+["']tailwindcss["']|@tailwind\s+(?:base|components|utilities)\b|@reference\s+["']/;

export const isTailwindEntry = (source) =>
  typeof source === 'string' && TAILWIND_ENTRY.test(source);

// The browser engine resolves `tailwindcss` and `tailwindcss/*` imports from
// its own bundled copies and THROWS on anything else, so the entry stylesheet
// has to arrive already flattened: local @imports inlined, remote ones dropped.
// `@plugin`/`@config` are dropped for the same reason — the browser build has
// no module loader, and leaving them in fails the whole compile.
export function flattenTailwind(files, path, seen = new Set()) {
  if (seen.has(path)) return ''; // circular @import shouldn't hang the build
  seen.add(path);
  const source = files[path];
  if (typeof source !== 'string') return '';

  return source
    // v3 directives are the v4 entry import spelled three ways. Collapsing them
    // gets utilities generated; a v3 tailwind.config.js still won't be applied.
    .replace(/@tailwind\s+(?:base|components|utilities|variants|screens)\s*;/g, '@import "tailwindcss";')
    .replace(/@(?:plugin|config)\s+[^;]*;/g, '')
    // Every entry lands in one concatenated stylesheet, so the theme @reference
    // was pointing at is already there — and `@reference` mid-sheet would not
    // parse anyway, since it has to lead the file it appears in.
    .replace(/@reference\s+[^;]*;/g, '')
    .replace(/@import\s+(?:url\s*\()?\s*["']?https?:\/\/[^;]*;/g, '')
    .replace(/@import\s+["']([^"']+)["'][^;]*;/g, (whole, spec) => {
      if (spec === 'tailwindcss' || spec.startsWith('tailwindcss/')) return whole;
      const local = resolveLocal(files, spec, path);
      return local ? flattenTailwind(files, local, seen) : '';
    });
}

// CSS requires @import to come first, and inlining moves them into the middle.
// Hoist every tailwindcss import back to the top, in order, deduped.
function hoistImports(css) {
  const imports = [];
  const body = css.replace(/@import\s+["'](tailwindcss[^"']*)["'][^;]*;/g, (whole) => {
    if (!imports.includes(whole)) imports.push(whole);
    return '';
  });
  // A project can reach here on @reference alone, with nothing importing
  // tailwind. The engine guesses in that case; make it explicit instead.
  if (!imports.length) imports.push('@import "tailwindcss";');
  return `${imports.join('\n')}\n${body}`;
}

const ext = (p) => (p.split('?')[0].match(/\.[^./]+$/) ?? [''])[0].toLowerCase();
const isBare = (p) => !p.startsWith('.') && !p.startsWith('/') && !/^https?:/.test(p);

// Resolve a relative/absolute import the way Vite does, including the
// `/foo.svg` -> `public/foo.svg` fallback.
export function resolveLocal(files, spec, importer) {
  const base = spec.startsWith('/')
    ? spec
    : new URL(spec, `file://${importer || '/'}`).pathname;
  for (const candidate of [base, `/public${base}`]) {
    for (const e of EXTENSIONS) {
      if (files[candidate + e] !== undefined) return candidate + e;
    }
  }
  return null;
}

// Vite's entry is whatever index.html points at, not a hardcoded main.tsx.
export function entryFromHtml(files) {
  const src = files['/index.html']?.match(
    /<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/
  )?.[1];
  return resolveLocal(files, src ?? '/src/main.tsx', '/');
}

// `tailwind` is an out-param: the plugin pushes entry stylesheet paths onto it
// as esbuild loads them, which gives us real import order for free.
const virtualFs = ({ files, dev, tailwind = [], components, framework = 'react' }) => ({
  name: 'vfs',
  setup(build) {
    // Only React is version-pinned here. Preact and Solid come from the
    // project's own package.json like Svelte and Vue do, so their runtime
    // always matches the JSX the app was written against.
    const PINNED = framework === 'react' ? pinnedReact(dev) : {};
    const ALIASES = framework === 'preact' ? PREACT_ALIASES : {};
    const aliases = readAliases(files);
    const versions = frameworkVersions(files);

    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return { path: args.path, namespace: 'vfs' };

      // Aliases are checked before bare specifiers: "@/Button" looks bare but
      // must resolve locally, not be fetched from the CDN.
      if (args.namespace !== 'http') {
        const hit = aliases.find((a) => args.path.startsWith(a.from));
        if (hit) {
          // `@` -> `/src/` and `@/x` both produce `/src//x` without collapsing.
          const joined = (hit.to + args.path.slice(hit.from.length)).replace(/\/{2,}/g, '/');
          const local = resolveLocal(files, joined, '/');
          if (local) return { path: local, namespace: 'vfs' };
        }
      }

      // Bare specifiers go to the CDN no matter who imported them. This branch
      // must come first: esm.sh output (namespace 'http') re-imports "react"
      // bare, and that has to reach PINNED rather than be URL-resolved.
      if (isBare(args.path)) {
        const pinned = PINNED[args.path];
        if (pinned) return { path: pinned, namespace: 'http' };
        // A Preact app's own JSX and every dependency that imports "react" have
        // to land on one renderer, so react* is rewritten before resolution.
        const path = ALIASES[args.path] ?? args.path;
        // Compiled component output imports its own runtime. Version it from
        // package.json so the runtime matches the compiler that emitted it.
        const owner = VERSIONED_FRAMEWORKS.find(
          (name) => path === name || path.startsWith(`${name}/`));
        const version = owner ? versions[owner] : '';
        const spec = version
          ? path.replace(owner, `${owner}@${version}`)
          : path;
        const query = `?external=${externalsFor(path)}${dev ? '&dev' : ''}`;
        return { path: `${CDN}/${spec}${query}`, namespace: 'http' };
      }
      // A stylesheet's remote @import or url() (Google Fonts) is the browser's
      // to load, as in Vite: it is CSS with no extension, and its fonts are binary.
      if (/^https?:/.test(args.path) && (args.kind === 'import-rule' || args.kind === 'url-token')) {
        return { path: args.path, external: true };
      }
      if (/^https?:/.test(args.path)) return { path: args.path, namespace: 'http' };
      // A relative import inside CDN code stays on the CDN.
      if (args.namespace === 'http') {
        return { path: new URL(args.path, args.importer).href, namespace: 'http' };
      }

      const resolved = resolveLocal(files, args.path, args.importer);
      return resolved
        ? { path: resolved, namespace: 'vfs' }
        : { errors: [{ text: `Cannot resolve "${args.path}" from "${args.importer}"` }] };
    });

    build.onLoad({ filter: /.*/, namespace: 'vfs' }, async (args) => {
      const raw = files[args.path];

      // `counter.svelte.ts` is a Svelte module, not plain TypeScript: its compiler is the double extension's.
      const svelteModule = /\.svelte\.[jt]s$/.exec(args.path)?.[0];
      const compile = components[svelteModule ?? ext(args.path)];
      if (compile) {
        const { contents, loader } = await compile(raw, args.path);
        return { contents, loader, resolveDir: '/' };
      }

      // A Tailwind entry becomes an empty CSS module here: the import keeps
      // working, but the real content goes to the browser engine instead. If it
      // stayed, esbuild would try to resolve `tailwindcss` against the CDN and
      // would emit @apply/@theme into the stylesheet, where they do nothing.
      if (ext(args.path) === '.css' && isTailwindEntry(raw)) {
        if (!tailwind.includes(args.path)) tailwind.push(args.path);
        return { contents: '', loader: 'css', resolveDir: '/' };
      }

      return {
        contents: typeof raw === 'string' ? raw : bytes(raw.b64),
        loader: LOADERS[ext(args.path)] ?? 'text',
        resolveDir: '/',
      };
    });
  },
});

export const httpPlugin = (cache, fetchImpl) => ({
  name: 'http',
  setup(build) {
    build.onLoad({ filter: /.*/, namespace: 'http' }, async (args) => {
      let contents = await cache.get(args.path);
      // An empty entry is a fetch that went wrong, not a module: refetch it rather than build from nothing.
      if (!contents) {
        const res = await fetchImpl(args.path);
        if (!res.ok) return { errors: [{ text: `${res.status} fetching ${args.path}` }] };
        contents = await res.text();
        if (contents) await cache.set(args.path, contents);
      }
      return {
        contents,
        loader: ext(args.path) === '.css' ? 'css' : 'js',
        resolveDir: '/',
      };
    });
  },
});

export function createBundler({
  esbuild,
  cache,
  fetch: fetchImpl = fetch,
  // The component compilers are ES modules fetched at build time, not bytes, so
  // they come in through the module loader rather than the http plugin. Kept
  // injectable for the same reason everything else here is: the core stays free
  // of ambient globals, and a caller with no network can hand in its own.
  importModule = (url) => import(url),
  dev = true,
}) {
  return async function bundle(files) {
    const entry = entryFromHtml(files);
    if (!entry) throw new Error('No module entry found in index.html');

    const framework = detectFramework(files);
    const versions = frameworkVersions(files);
    const started = Date.now();
    const tailwind = [];
    const result = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      outdir: '/out',
      format: 'iife',
      target: 'safari16',
      platform: 'browser',
      jsx: 'automatic',
      // Solid's and Qwik's files never reach esbuild's JSX transform — their
      // own compilers have already handled it — so the import source only ever
      // names react or preact here, and both ship a jsx-dev-runtime.
      jsxImportSource: framework === 'preact' ? 'preact' : 'react',
      jsxDev: dev, // emits jsxDEV with file/line, so errors name real source
      sourcemap: 'inline',
      logLevel: 'silent',
      define: {
        // Defining the whole object (not each key) means any import.meta.env.FOO
        // access works, including spreads, without enumerating them here.
        'import.meta.env': JSON.stringify({
          MODE: dev ? 'development' : 'production',
          DEV: dev, PROD: !dev, SSR: false, BASE_URL: '/',
        }),
        'process.env.NODE_ENV': dev ? '"development"' : '"production"',
        // Vue's esm-bundler build expects these injected at build time and warns
        // in the console on every boot when they're missing. Same values Vite
        // defaults to, so the preview and a real build agree.
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      },
      plugins: [
        virtualFs({
          files,
          dev,
          tailwind,
          framework,
          components: {
            ...createComponentCompiler({ esbuild, importModule, versions, dev }),
            ...(framework === 'solid'
              ? createSolidCompiler({
                esbuild, importModule, version: versions['solid-js'], dev,
              })
              : {}),
            ...(framework === 'qwik'
              ? createQwikCompiler({
                importModule, fetch: fetchImpl, dev, entry,
                version: versions['@builder.io/qwik'],
              })
              : {}),
          },
        }),
        httpPlugin(cache, fetchImpl),
      ],
    });

    const out = (re) => result.outputFiles.find((f) => re.test(f.path))?.text ?? '';
    const twCss = tailwind.length
      ? hoistImports(tailwind.map((p) => flattenTailwind(files, p)).join('\n'))
      : '';
    return { js: out(/\.js$/), css: out(/\.css$/), twCss, ms: Date.now() - started };
  };
}
