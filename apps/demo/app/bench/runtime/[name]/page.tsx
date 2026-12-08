// Any example on the Node runtime, installed in the browser and run by its `dev` script: a Vite example by real
// Vite (on its `--node` origin, as /bench/vite), Next.js, or a Node server. scripts/bench.mjs opens it.
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { exampleRoot, findExample } from '@/lib/examples'
import { siteOrigin } from '@/lib/hosts'
import { exampleFiles } from '../../example-files'
import { RuntimeBench } from '../../runtime-bench'

export default async function RuntimeBenchPage(props: PageProps<'/bench/runtime/[name]'>) {
  const { name } = await props.params
  const example = await findExample(name)
  if (!example) notFound()
  const requestHeaders = await headers()
  const site = example.kind === 'vite' ? `${name}--node` : name
  const origin = siteOrigin(site, requestHeaders.get('host') ?? 'localhost:3000', requestHeaders.get('x-forwarded-proto') ?? 'http')
  return <RuntimeBench name={name} siteURL={`${origin}/`} files={await exampleFiles(exampleRoot(name))} edit={example.kind !== 'node'} />
}
