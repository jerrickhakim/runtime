// Times a Vite example run by real Vite on the Node runtime, against which the bundler's times (`bundle {json}`)
// compare: scripts/time-vite.mjs --runtime reads what this page logs.
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { exampleRoot, findExample } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { exampleFiles } from '../../example-files'
import { RuntimeBench } from '../../runtime-bench'

export default async function ViteBenchPage(props: PageProps<'/bench/vite/[name]'>) {
  const { name } = await props.params
  const example = await findExample(name)
  if (!example || example.kind !== 'vite') notFound()
  const requestHeaders = await headers()
  const origin = siteOrigin(`${name}--node`, requestHeaders.get('host') ?? 'localhost:3000', requestHeaders.get('x-forwarded-proto') ?? 'http')
  return <RuntimeBench name={name} siteURL={`${origin}/`} files={await exampleFiles(exampleRoot(name))} />
}
