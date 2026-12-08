// Serves an example the way RepoGo's iPhone app served a Vite project up to runtime 0.1.62 (LocalSites.swift): the
// page at the root of its own origin, with its module entry swapped for the bundler's boot.js, and the routes boot.js
// asks for under /__repogo/. Apps now run Vite apps in the Node runtime; the demo keeps the bundler.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { listFiles, resolveFile } from './examples'
import { demoOrigin, isDemoOrigin } from './hosts'

// The built bundler (`bun run ship` writes it), not its sources.
const runtimeFolder = path.join(process.cwd(), '..', '..', 'packages', 'bundler', 'dist')

const textExtensions = new Set(['html', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'svelte', 'vue', 'css', 'json', 'svg'])
const binaryExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'mp3', 'mp4', 'webm',
  'woff', 'woff2', 'ttf', 'otf'])

const contentTypes: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  wasm: 'application/wasm',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
}

const moduleScript = String.raw`<script\b(?=[^>]*\btype\s*=\s*["']module["'])(?=[^>]*\bsrc\s*=\s*["'][^"']+["'])[^>]*>`
const moduleEntry = new RegExp(moduleScript + String.raw`\s*</script\s*>`, 'gis')
const securityPolicy = /<meta\b(?=[^>]*\bhttp-equiv\s*=\s*["']content-security-policy["'])[^>]*>/gi

/** Answers one GET for the example in `root`; `parts` is the request path split on "/". */
export async function siteResponse(root: string, parts: string[]): Promise<Response> {
  if (parts.some((part) => part.startsWith('.'))) return text(404, 'Not found')
  const prefix = await bundlerPrefix()
  const requestPath = '/' + parts.join('/')

  if (requestPath.startsWith(prefix + '/')) return runtimeFile(requestPath.slice(prefix.length + 1).split('/'))
  if (requestPath === '/__repogo/files') return sourceMap(root)
  if (requestPath === '/__repogo/sandbox') return html(sandboxPage(prefix))

  const extensionless = path.extname(requestPath) === ''
  let file = parts.length === 0 ? null : await resolveFile(root, parts)
  file ??= await resolveFile(root, ['public', ...parts])
  if (!file && extensionless && parts.length > 0) {
    file = await resolveFile(root, [...parts.slice(0, -1), parts[parts.length - 1] + '.html'])
  }

  const index = await resolveFile(root, ['index.html'])
  if (!file && extensionless) file = index
  if (!file) return text(404, 'Not found')
  if (file === index) {
    const page = await readFile(index, 'utf8')
    if (!new RegExp(moduleScript, 'i').test(page)) return text(404, 'index.html has no module entry')
    return html(rewriteIndex(page, prefix))
  }
  return new Response(await readFile(file), {
    headers: { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' },
  })
}

/** "/__repogo/bundler/<version>", from the hash `bun run ship` writes to the runtime's version file. */
async function bundlerPrefix(): Promise<string> {
  const version = (await readFile(path.join(runtimeFolder, 'version'), 'utf8')).trim()
  if (!/^[a-z0-9]+$/i.test(version)) throw new Error(`The bundler's version file holds "${version}"`)
  return `/__repogo/bundler/${version}`
}

async function runtimeFile(parts: string[]): Promise<Response> {
  const file = await resolveFile(runtimeFolder, parts)
  if (!file) return text(404, 'Not found')
  // Immutable: a changed runtime has a new version in its path.
  return new Response(await readFile(file), {
    headers: { 'Content-Type': contentType(file), 'Cache-Control': 'public, max-age=31536000, immutable',
      ...(parts.join('/') === 'project-sw.js' ? { 'Service-Worker-Allowed': '/' } : {}) },
  })
}

/** The page with its module entry and any CSP removed, loading the bundler's boot.js instead. */
function rewriteIndex(page: string, prefix: string): string {
  const boot = [
    '<script type="application/json" id="__repogo_boot">{"schemaVersion":1,"filesURL":"/__repogo/files","sandboxURL":"/__repogo/sandbox"}</script>',
    `<script type="module" src="${prefix}/boot.js"></script>`,
  ].join('\n')
  const stripped = page.replace(moduleEntry, '').replace(securityPolicy, '')
  const end = stripped.toLowerCase().lastIndexOf('</body>')
  if (end === -1) return `${stripped}\n${boot}\n`
  return `${stripped.slice(0, end)}${boot}\n${stripped.slice(end)}`
}

function sandboxPage(prefix: string): string {
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" /></head>',
    `<body><script type="module" src="${prefix}/sandbox/runtime.js"></script></body></html>`,
  ].join('\n')
}

/** The sources the bundler reads: `"/src/App.vue": "…"`, binary files as `{"b64": "…"}`. */
async function sourceMap(root: string): Promise<Response> {
  const files: Record<string, string | { b64: string }> = {}
  for (const key of await listFiles(root)) {
    // The bundler takes packages from esm.sh, so a lockfile (there for the runtime's installs) is only weight.
    if (key.startsWith('/dist/') || key === '/package-lock.json') continue
    const extension = path.extname(key).slice(1).toLowerCase()
    const binary = binaryExtensions.has(extension)
    if (!binary && !textExtensions.has(extension)) continue
    const file = await resolveFile(root, key.split('/').slice(1))
    if (!file) continue
    const data = await readFile(file)
    if (binary) {
      files[key] = { b64: data.toString('base64') }
      continue
    }
    try {
      files[key] = new TextDecoder('utf-8', { fatal: true }).decode(data)
    } catch {
      return Response.json({ error: `${key} is not UTF-8 text` }, { status: 422 })
    }
  }
  return Response.json(files, { headers: { 'Cache-Control': 'no-store' } })
}

function contentType(file: string): string {
  return contentTypes[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream'
}

function html(body: string): Response {
  return new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}

/** A generic project origin serves only the bundler; the parent sends its IndexedDB snapshot. */
export async function projectSiteResponse(request: Request, parts: string[]): Promise<Response> {
  const prefix = await bundlerPrefix()
  const pathname = '/' + parts.join('/')
  if (pathname.startsWith(prefix + '/')) return runtimeFile(pathname.slice(prefix.length + 1).split('/'))
  if (pathname === '/__repogo/sandbox') return html(sandboxPage(prefix))
  if (pathname.startsWith('/__repogo/') || parts.some((part) => part.startsWith('.'))) return text(404, 'Not found')
  const url = new URL(request.url)
  const parentOrigin = url.searchParams.get('parentOrigin') ?? demoOrigin(url)
  let parent: URL
  try { parent = new URL(parentOrigin) } catch { return text(400, 'Invalid editor origin') }
  if (!isDemoOrigin(parent, url)) return text(400, 'Invalid editor origin')
  const config = JSON.stringify({ schemaVersion: 1, project: true, parentOrigin: parent.origin,
    filesURL: '/__repogo/project-files', sandboxURL: '/__repogo/sandbox' }).replaceAll('<', '\\u003c')
  return html(`<!doctype html><html><head><meta charset="utf-8"><title>Project preview</title></head><body>
<p style="font:14px system-ui;padding:24px">Preparing preview…</p>
<script type="application/json" id="__repogo_boot">${config}</script>
<script type="module" src="${prefix}/boot.js"></script></body></html>`)
}
