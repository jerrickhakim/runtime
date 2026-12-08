import path from 'node:path'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // A second dev server beside the usual one (the LAN demo, on another DEMO_DOMAIN) builds into a folder of its own.
  ...(process.env.NEXT_DIST_DIR && { distDir: process.env.NEXT_DIST_DIR }),
  // @repogo/runtime and @repogo/git are installed from packages/ as a folder of file symlinks, which Turbopack can't read
  // (it takes a symlinked package.json for a redirect). It loads each package's build from its own folder instead,
  // inside the root, which takes in the repo because Turbopack resolves nothing outside its root.
  turbopack: {
    root: path.join(import.meta.dirname, '..', '..'),
    resolveAlias: {
      '@repogo/runtime': './../../packages/runtime/dist/index.js',
      '@repogo/runtime/server': './../../packages/runtime/dist/server.js',
      '@repogo/runtime/xterm': './../../packages/runtime/dist/xterm.js',
      '@repogo/git': './../../packages/git/dist/index.js',
      '@repogo/git/github': './../../packages/git/dist/github.js',
    },
  },
  // The runtime's bench page is isolated only with `?isolated=1`: when scripts/bench.mjs opens a Vite 8 example. A project's page and the Vite bench page are isolated with `?isolated=1` too, for Vite 8 (lib/project.ts's
  // needsIsolation): the workspace reloads itself with it when its project needs it, as the home page does to run such
  // an example, framing /embed/<name> with it too. A framed page ignores COOP.
  async headers() {
    const isolated = { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' }
    return [
      // The scratch dashboard switches projects in place, Vite 8 ones among them, and loads nothing from other sites.
      { source: '/scratch', headers: [isolated, { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }] },
      ...['/', '/embed/:name', '/bench/runtime/:name', '/bench/vite/:name', '/examples/:name', '/repos/:owner/:repo', '/:owner/:repo/:rest*'].map((source) => ({ source,
        has: [{ type: 'query' as const, key: 'isolated', value: '1' }],
        headers: [isolated, { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }] })),
    ]
  },
  // The Node runtime copies Next's webpack cache to disk in chunks of up to 4 MB, through proxy.ts.
  experimental: { proxyClientMaxBodySize: 64 << 20 },
  // Deployed, the server reads the examples, the shipped runtime (Sources/WebRuntime/Runtime) and the built bundler
  // (packages/bundler/dist) from disk.
  outputFileTracingRoot: path.join(import.meta.dirname, '..', '..'),
  outputFileTracingIncludes: {
    '/*': ['./examples/**/*', '../../Sources/WebRuntime/Runtime/**/*', '../../packages/bundler/dist/**/*'],
  },
  outputFileTracingExcludes: {
    '/*': ['./examples/*/node_modules/**/*'],
  },
}

export default nextConfig
