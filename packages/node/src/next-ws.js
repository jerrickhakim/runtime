// next-ws, WebSockets in a Next.js app's routes (an `UPGRADE` export). On a computer it runs from a patch its
// `prepare` script writes into Next (`next-ws patch`): Next's server constructor calls `setupWebSocketServer`,
// which finds the HTTP server among the options `next start` and `next dev` pass. Here the install runs no
// scripts and the worker makes the HTTP server itself, so this does the patch's part: it gives next-ws that
// server, then sets it up on Next's server. Next's own upgrade handler isn't attached here (the runtime's request
// sockets have no `server`), so nothing closes the routes' sockets as the patch's other step stops Next doing.
// Answers whether the project uses next-ws.
export async function attachNextWS(runtime, app, server, { directory = runtime.process.cwd(), log = () => {} } = {}) {
  let nextWS
  try {
    nextWS = runtime.require(runtime.require.resolve('next-ws/server', { paths: [directory] }))
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') return false
    throw error
  }
  nextWS.setHttpServer(server)
  // next() answers a wrapper; the server the patch's constructor call gets is the one it wraps.
  const nextServer = await (app.server?.getServer?.() ?? app.getServer?.())
  const adapter = nextWS.getAdapter?.()
  nextWS.setupWebSocketServer(nextServer, adapter ? { adapter } : undefined)
  log(`next-ws: routes' UPGRADE handlers answer WebSockets (${server.listenerCount('upgrade')} upgrade listener)`)
  return true
}
