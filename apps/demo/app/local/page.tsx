import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { readProject } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { LocalProject } from './client'

export const metadata = { title: 'Local folder' }

// /local?path=/absolute/project: a folder on this Mac, run in the runtime. The server walks the folder into a JSON
// file tree (lib/examples.ts readProject: text by path, binaries as base64, no node_modules or hidden files), and the
// client hands it to @repogo/runtime, which installs its packages in the browser and runs its dev script.
export default async function LocalPage(props: PageProps<'/local'>) {
  // It reads any folder the server can, so only under `next dev`, never deployed.
  if (process.env.NODE_ENV !== 'development') notFound()
  const { path } = await props.searchParams
  if (typeof path !== 'string' || !path) return <Message>Add the folder to the address: <code>/local?path=/absolute/project</code></Message>
  if (!(await stat(path).catch(() => null))?.isDirectory()) return <Message>No folder at <code>{path}</code></Message>

  const files = await readProject(path)
  // Its own origin, as a project's: project-<24 hex>--node.<demo host>, which lib/node-site.ts serves the runtime on.
  const id = createHash('sha256').update(path).digest('hex').slice(0, 24)
  const requestHeaders = await headers()
  const origin = siteOrigin(`project-${id}--node`, requestHeaders.get('host') ?? 'localhost:3000',
    requestHeaders.get('x-forwarded-proto') ?? 'http')
  return <LocalProject path={path} siteURL={`${origin}/`} files={files} />
}

function Message({ children }: { children: React.ReactNode }) {
  return <main style={{ font: '14px system-ui, sans-serif', margin: '2rem' }}>{children}</main>
}
