// Serves a runtime example's origin (Next.js, Express, Hono) for @repogo/runtime: the shipped Node runtime under
// /__repogo/node/runtime/, including the session page the SDK frames and sw.js, which needs
// `Service-Worker-Allowed: /` to serve the whole origin. The demo page hands the session the example's files
// (app/components/project-workspace.tsx), so only installed packages
// are read from disk: proxy.ts sends /__repogo/node/fs/ under /node_modules to nodefs-serve. Every other request
// reaches the server only before sw.js runs, or after the session that served the origin ended, except the
// runtime's requests to other sites (/__repogo/node/fetch, lib/outbound.ts).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveFile } from './examples'
import { demoOrigin } from './hosts'
import { FETCH_PATH } from '@repogo/runtime/server'
import { outboundResponse } from './outbound'

// The shipped runtime, not packages/node, so the demo runs what apps ship.
const runtimeFolder = path.join(process.cwd(), '..', '..', 'Sources', 'WebRuntime', 'Runtime', 'node')
const runtimePrefix = '/__repogo/node/runtime/'

const contentTypes: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  wasm: 'application/wasm',
}

/** Answers one request for a runtime example's origin; `parts` is the request path split on "/". */
export async function nodeSiteResponse(request: Request, name: string, parts: string[]): Promise<Response> {
  const requestPath = '/' + parts.join('/')
  if (requestPath === FETCH_PATH) return outboundResponse(request)
  if (request.method !== 'GET') return text(405, 'Method not allowed')
  if (requestPath.startsWith(runtimePrefix)) return runtimeFile(requestPath.slice(runtimePrefix.length))
  if (requestPath.startsWith('/__repogo/')) return text(404, 'Not found')
  const editorPath = name.startsWith('project-') ? '/' : `/examples/${name}`
  return new Response(`<!doctype html><meta charset="utf-8"><title>${name}</title>
<p style="font: 14px system-ui, sans-serif; margin: 2rem">This example runs in your browser from the demo page:
<a href="${demoOrigin(new URL(request.url))}${editorPath}">open it there</a>. While it runs,
this address shows it too.</p>`, { status: 503, headers: { 'Content-Type': contentTypes.html, 'Cache-Control': 'no-store' } })
}

async function runtimeFile(name: string): Promise<Response> {
  if (!name || name.includes('/')) return text(404, 'Not found')
  const file = await resolveFile(runtimeFolder, [name])
  if (!file) return text(404, 'Not found')
  // COEP and CORP let a cross-origin isolated page frame the session page and run its workers;
  // require-corp, not credentialless, which WebKit doesn't take;
  // a page that isn't isolated frames it as before.
  const headers: Record<string, string> = { 'Content-Type': contentType(file), 'Cache-Control': 'no-cache',
    'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'cross-origin' }
  if (name === 'sw.js') headers['Service-Worker-Allowed'] = '/'
  return new Response(await readFile(file), { headers })
}

function contentType(file: string): string {
  return contentTypes[path.extname(file).slice(1)] ?? 'application/octet-stream'
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
