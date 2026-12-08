import { ProjectWorkspace } from '@/app/components/project-workspace'

export default async function RepoPage(props: PageProps<'/repos/[owner]/[repo]'>) {
  const { owner, repo } = await props.params
  const { file } = await props.searchParams
  return <ProjectWorkspace name={`${owner}/${repo}`} initialFile={typeof file === 'string' ? file : undefined} />
}
