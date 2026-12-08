import { notFound } from 'next/navigation'
import { ClaudeTerminal } from '@/app/components/claude-terminal'
import { ProjectWorkspace } from '@/app/components/project-workspace'

/** The demo's own top-level pages, which a GitHub owner of the same name can't take over. */
const reserved = new Set(['bench', 'embed', 'examples', 'git-proxy', 'github-login', 'repos', 'site'])
const namePattern = /^[\w.-]+$/

/**
 * A GitHub URL with the demo's domain in place of github.com opens that repo in the editor, cloned first if this
 * browser doesn't have it: /owner/repo, or a file's /owner/repo/blob/<branch>/<path>, opened at that file.
 * /owner/repo/claude runs Claude Code on the repo's files instead, in a terminal.
 */
export default async function GitHubPath(props: PageProps<'/[owner]/[repo]/[[...rest]]'>) {
  const { owner, repo, rest = [] } = await props.params
  const name = repo.replace(/\.git$/, '')
  if (reserved.has(owner) || !namePattern.test(owner) || !namePattern.test(name)) notFound()
  if (rest.length === 1 && rest[0] === 'claude') return <ClaudeTerminal name={`${owner}/${name}`} />
  const { file } = await props.searchParams
  const blob = rest[0] === 'blob' && rest.length > 2 ? rest.slice(2).map(decodeURIComponent).join('/') : undefined
  return <ProjectWorkspace name={`${owner}/${name}`} initialFile={blob ?? (typeof file === 'string' ? file : undefined)} />
}
