import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { exampleRoot, exampleSite, findExample, readProject } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { nextVersion, nextVersionSample, withNextVersion } from '@/lib/next-version'
import { ProjectWorkspace } from '@/app/components/project-workspace'

export default async function ExamplePage(props: PageProps<'/examples/[name]'>) {
  const { name } = await props.params
  const { file, next } = await props.searchParams
  const example = await findExample(name)
  if (!example) notFound()
  // `?next=<version>`: a Next.js sample on another Next (lib/next-version.ts), as a project of its own.
  const version = example.kind === 'next' && typeof next === 'string' ? next.toLowerCase() : undefined
  if (version && !nextVersion.test(version)) notFound()
  const sample = await readProject(exampleRoot(name))
  const files = version ? withNextVersion(sample, version) : sample
  const project = version ? nextVersionSample(name, version) : name
  const requestHeaders = await headers()
  const host = requestHeaders.get('host') ?? 'localhost:3000'
  const site = version ? project : exampleSite(example, files)
  return <ProjectWorkspace name={project} initialFile={typeof file === 'string' ? file : undefined}
    sample={{ kind: example.kind, files, next: version, siteURL: `${siteOrigin(site, host, requestHeaders.get('x-forwarded-proto') ?? 'http')}/` }} />
}
