// An example's running app alone, without the editor, for the home page to frame: the same runtime and origin as
// /examples/<name>, from the example's files on disk (not the copy saved in this browser).
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { exampleRoot, exampleSite, findExample, readProject } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { projectKind } from '@/lib/project'
import { ExamplePreview } from './example-preview'

export default async function EmbedPage(props: PageProps<'/embed/[name]'>) {
  const { name } = await props.params
  const example = await findExample(name)
  if (!example) notFound()
  const files = await readProject(exampleRoot(name))
  const requestHeaders = await headers()
  const origin = siteOrigin(exampleSite(example, files), requestHeaders.get('host') ?? 'localhost:3000',
    requestHeaders.get('x-forwarded-proto') ?? 'http')
  return <ExamplePreview name={name} kind={projectKind(files)} files={files} siteURL={`${origin}/`} />
}
