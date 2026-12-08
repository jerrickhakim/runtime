// The CORS proxy @repogo/git clones through: git hosts don't send CORS headers, so the page can't reach them
// itself. isomorphic-git asks for /git-proxy/github.com/owner/repo.git/info/refs?service=git-upload-pack, then
// POSTs to .../git-upload-pack. Only those two, and only to known hosts: it reads repositories, it can't push,
// and it isn't an open proxy. A signed-in user's GitHub token rides along to github.com only, and isn't kept.

type Context = RouteContext<'/git-proxy/[...path]'>

const hosts = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])
const requestHeaders = ['accept', 'content-type', 'git-protocol']
const responseHeaders = ['content-type', 'cache-control']

export async function GET(request: Request, context: Context) {
  return forward(request, context, (path, search) =>
    path.endsWith('/info/refs') && new URLSearchParams(search).get('service') === 'git-upload-pack')
}

export async function POST(request: Request, context: Context) {
  return forward(request, context, (path) => path.endsWith('/git-upload-pack'))
}

async function forward(request: Request, context: Context, allowed: (path: string, search: string) => boolean) {
  const [host, ...rest] = (await context.params).path
  const path = '/' + rest.map(encodeURIComponent).join('/')
  const { search } = new URL(request.url)
  if (!host || !hosts.has(host) || !allowed(path, search)) return new Response('Not allowed', { status: 403 })

  const headers = new Headers()
  for (const name of requestHeaders) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const authorization = request.headers.get('authorization')
  if (authorization && host === 'github.com') headers.set('authorization', authorization)
  // GitHub turns away git requests without a git user agent.
  headers.set('user-agent', 'git/isomorphic-git')
  const upstream = await fetch(`https://${host}${path}${search}`, {
    method: request.method,
    headers,
    body: request.method === 'POST' ? request.body : null,
    redirect: 'follow',
    // A streamed request body needs this.
    ...(request.method === 'POST' ? { duplex: 'half' } : {}),
  } as RequestInit)

  const out = new Headers()
  for (const name of responseHeaders) {
    const value = upstream.headers.get(name)
    if (value) out.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers: out })
}
