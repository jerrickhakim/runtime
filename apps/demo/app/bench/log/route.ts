// The bench's timings on their way to RepoGo's log server on this Mac (localhost:3939), with `?log=1`: a phone's
// Safari can't post to it itself, since the page is HTTPS (for cross-origin isolation) and the log server plain HTTP.
// Development only; a deployed demo's bench page posts here through a tunnel, so any origin may.
const logServer = process.env.REPOGO_LOG_SERVER || 'http://localhost:3939'

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' }

export function OPTIONS() {
  return new Response(null, { status: 204, headers: cors })
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === 'production') return new Response('Not found', { status: 404, headers: cors })
  const lines: unknown = await request.json().catch(() => null)
  if (!Array.isArray(lines)) return Response.json({ error: 'expected an array of lines' }, { status: 400, headers: cors })
  const userAgent = request.headers.get('user-agent') ?? ''
  const entries = lines.filter((line): line is string => typeof line === 'string').map((message) => ({
    source: 'app', category: 'safari-bench', level: 'info', message, metadata: { userAgent },
  }))
  const response = await fetch(`${logServer}/api/dev/logs`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entries),
  }).catch((error: Error) => Response.json({ error: error.message }, { status: 502 }))
  return new Response(await response.text(), { status: response.status, headers: { ...cors, 'content-type': 'application/json' } })
}
