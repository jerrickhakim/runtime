import { NextResponse, type NextRequest } from 'next/server'
import { exampleRoot, findExample } from './lib/examples'
import { siteName } from './lib/hosts'
import { nodeFSOrigin } from './lib/nodefs-serve'

const nodeFSPrefix = '/__repogo/node/fs/'

/**
 * Each example runs on its own origin, a subdomain of the demo's (lib/hosts.ts): <name>, or <name>--node for a
 * Vite example run by real Vite on the Node runtime. Its code can't reach the demo page.
 * Those requests are rewritten to the site route; the demo's own origin can't reach that route directly.
 * A runtime example's file routes go straight to its nodefs-serve: startup makes hundreds of them. The runtime is
 * handed the example's own files, so it may read only installed packages there: anything outside /node_modules
 * is refused, which keeps the demo honest about where the project comes from.
 */
export async function proxy(request: NextRequest) {
  const hostname = (request.headers.get('host') ?? '').split(':')[0]
  const name = siteName(hostname)
  const { pathname, search } = request.nextUrl

  if (name) {
    const example = name.includes('--') ? null : await findExample(name)
    if (pathname.startsWith(nodeFSPrefix) && example && example.kind !== 'vite') {
      const filePath = request.nextUrl.searchParams.get('path') ?? ''
      if (filePath !== '/node_modules' && !filePath.startsWith('/node_modules/')) {
        return NextResponse.json({ code: 'EACCES' }, { status: 403 })
      }
      return NextResponse.rewrite(new URL(pathname + search, await nodeFSOrigin(exampleRoot(name))))
    }
    const sitePath = pathname === '/' ? '' : pathname
    return NextResponse.rewrite(new URL(`/site/${name}${sitePath}${search}`, request.url))
  }
  if (pathname === '/site' || pathname.startsWith('/site/')) {
    return new NextResponse('Not found', { status: 404 })
  }
  return NextResponse.next()
}
