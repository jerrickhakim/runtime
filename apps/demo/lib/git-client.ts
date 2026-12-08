import type { Git, GitHubAuth } from '@repogo/git'

let git: Promise<Git> | null = null
let github: Promise<GitHubAuth> | null = null

/**
 * The page's one git client. Loaded in the browser only: it opens IndexedDB as it starts. Its requests go
 * through the demo's /git-proxy, since git hosts don't answer pages, with the GitHub token while signed in.
 */
export function gitClient(): Promise<Git> {
  git ??= Promise.all([import('@repogo/git'), gitHubAuth()])
    .then(([{ createGit }, github]) => createGit({ corsProxy: `${location.origin}/git-proxy`, github }))
  return git
}

/** The page's GitHub sign-in. Its OAuth requests go through the demo's /github-login. */
export function gitHubAuth(): Promise<GitHubAuth> {
  github ??= import('@repogo/git/github').then(({ createGitHubAuth }) => createGitHubAuth({ proxy: `${location.origin}/github-login` }))
  return github
}
