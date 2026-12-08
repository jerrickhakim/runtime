import { exampleRoot, exampleSite, findExample, readProject } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { projectKind } from '@/lib/project'

// An example as the dashboard boots it: its files as JSON (text, or base64 `binary`), its kind, and the origin it
// runs on, the same one /embed/<name> uses.
export async function GET(request: Request, context: RouteContext<'/scratch/files/[name]'>) {
  const { name } = await context.params
  const example = await findExample(name)
  if (!example) return Response.json({ error: `No example called ${name}` }, { status: 404 })
  const files = await readProject(exampleRoot(name))
  const origin = siteOrigin(exampleSite(example, files), request.headers.get('host') ?? 'localhost:3000',
    request.headers.get('x-forwarded-proto') ?? 'http')
  return Response.json({ name, kind: projectKind(files), siteURL: `${origin}/`, files })
}
