// The OAuth app @repogo/git's GitHub sign-in speaks to: GitHub doesn't send CORS headers on its OAuth endpoints,
// so the page can't reach them itself. This adds the app's client id, so it can't sign in to some other app.
// With GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET set, it's that app, and sign-out revokes the token on GitHub.
// Without them it's GitHub CLI's app, whose secret we don't have: sign-out only forgets the token in the browser.

const ghClientID = '178c6fc778ccc68e1d6a'
const clientID = process.env.GITHUB_CLIENT_ID || ghClientID
const clientSecret = clientID === ghClientID ? undefined : process.env.GITHUB_CLIENT_SECRET

const targets: Record<string, string> = {
  device: 'https://github.com/login/device/code',
  token: 'https://github.com/login/oauth/access_token',
}

export async function POST(request: Request, context: RouteContext<'/github-login/[step]'>) {
  const { step } = await context.params
  const fields = new URLSearchParams(await request.text())
  if (step === 'revoke') return revoke(fields.get('access_token'))
  const target = targets[step]
  if (!target) return new Response('Not allowed', { status: 403 })

  fields.set('client_id', clientID)
  const upstream = await fetch(target, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: fields,
  })
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

/** Deletes one token, so the user's other sign-ins to the app keep working. */
async function revoke(token: string | null) {
  if (!token || !clientSecret) return Response.json({ revoked: false })
  const upstream = await fetch(`https://api.github.com/applications/${clientID}/token`, {
    method: 'DELETE',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Basic ${btoa(`${clientID}:${clientSecret}`)}`,
    },
    body: JSON.stringify({ access_token: token }),
  })
  return Response.json({ revoked: upstream.status === 204 })
}
