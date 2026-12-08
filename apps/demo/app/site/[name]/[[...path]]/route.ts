// Reached only through proxy.ts, which rewrites every request to an example's origin, <name>.<demo host>, here. A
// Vite example also has <name>--node.<demo host>, where real Vite runs on the Node runtime instead of the bundler, and
// a Next.js one <name>--next-<version>.<demo host>, on another version of Next.
import { exampleRoot, findExample } from '@/lib/examples'
import { nodeSiteResponse } from '@/lib/node-site'
import { projectSiteResponse, siteResponse } from '@/lib/site'

type Context = RouteContext<'/site/[name]/[[...path]]'>

export async function GET(request: Request, context: Context) {
  return respond(request, context)
}

// Only a runtime example's requests to other sites (lib/outbound.ts) are POSTs; the rest answer 405.
export async function POST(request: Request, context: Context) {
  const { path = [] } = await context.params
  if (path.join('/') !== '__repogo/node/fetch') return new Response('Method not allowed', { status: 405 })
  return respond(request, context)
}

async function respond(request: Request, context: Context) {
  const { name: site, path = [] } = await context.params
  // A project's own runtime origin, its Claude Code session's and its terminals' (the runtime runs one session per origin).
  if (/^project-[a-f0-9]{24}--(node|claude|term\d{1,3})$/.test(site)) return nodeSiteResponse(request, site, path)
  if (/^project-[a-f0-9]{24}$/.test(site)) return projectSiteResponse(request, path)
  const [name, engine] = site.split('--')
  const example = await findExample(name)
  // <name>--next-<version>: a Next.js example on another Next (lib/next-version.ts), installed, so never from disk.
  const otherNext = example?.kind === 'next' && /^next-[0-9a-z-]+$/.test(engine ?? '')
  if (!example || (engine !== undefined && engine !== 'node' && !otherNext)) return new Response(`No example is called "${site}".`, { status: 404 })
  if (example.kind !== 'vite' || engine === 'node') return nodeSiteResponse(request, name, path)
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
  return siteResponse(exampleRoot(name), path)
}
