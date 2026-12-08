// /__repogo/node/fetch on a runtime example's origin: the requests its server code makes to other sites, made here
// since the browser holds the runtime's own to CORS (@repogo/runtime/server). The session asks with its token
// (`boot({ outbound: true })`), from a page of the example's own origin. In development any public site is
// reached; deployed, only the ones listed, so the demo isn't a proxy for anyone's requests.
// Claude Code in the runtime (/<owner>/<repo>/claude) asks api.anthropic.com: with the mock key, the scripted model
// answers (lib/claude-mock.ts), in development only, unless the server has ANTHROPIC_API_KEY: then that key goes in
// its place, added here, so it never reaches the page.
import { createFetchHandler } from '@repogo/runtime/server'
import { MOCK_KEY, mockMessages } from './claude-mock'

const deployedHosts = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])
const development = process.env.NODE_ENV === 'development'
const anthropicKey = process.env.ANTHROPIC_API_KEY

export const outboundResponse = createFetchHandler({
  authorize: (request, url) => Boolean(request.headers.get('x-repogo-fetch-token'))
    && request.headers.get('sec-fetch-site') === 'same-origin'
    && (development || deployedHosts.has(url.hostname)),
  headers: ({ url, headers }) => anthropicKey && url.hostname === 'api.anthropic.com' && headers.get('x-api-key') === MOCK_KEY
    ? { 'x-api-key': anthropicKey }
    : undefined,
  fetch: (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (development && url.hostname === 'api.anthropic.com' && new Headers(init?.headers).get('x-api-key') === MOCK_KEY) {
      return mockMessages(url, init?.body instanceof Uint8Array ? init.body : null)
    }
    return fetch(input, init)
  },
})
