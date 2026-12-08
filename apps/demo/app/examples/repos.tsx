'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import type { CloneProgress, GitHubAccount, GitHubSignIn } from '@repogo/git'
import { gitClient, gitHubAuth } from '@/lib/git-client'
import { listProjects, removeProject, type ProjectInfo } from '@/lib/projects'
import { TestedRepos } from './tested-repos'

export function Repos() {
  const [repos, setRepos] = useState<ProjectInfo[] | null>(null)
  const [url, setURL] = useState('')
  const [progress, setProgress] = useState<CloneProgress | null>(null)
  const [cloning, setCloning] = useState(false)
  const [error, setError] = useState('')
  const [account, setAccount] = useState<GitHubAccount | null | undefined>(undefined)

  useEffect(() => {
    listProjects().then(setRepos, (failure) => setError(message(failure)))
  }, [])

  async function clone(from: string) {
    setCloning(true)
    setError('')
    setProgress(null)
    try {
      const git = await gitClient()
      await git.clone(from, { onProgress: setProgress })
      setURL('')
      setRepos(await listProjects())
    } catch (failure) {
      setError(message(failure))
    } finally {
      setCloning(false)
      setProgress(null)
    }
  }

  async function remove(repo: ProjectInfo) {
    try {
      await removeProject(repo)
      setRepos(await listProjects())
    } catch (failure) {
      setError(message(failure))
    }
  }

  return (
    <>
      <h2>Clone a repo</h2>
      <p className="muted">Bring a repository into your workspace. Sign in to GitHub to clone your private ones.</p>
      <GitHub account={account} setAccount={setAccount} />
      <form className="clone" onSubmit={(event: FormEvent) => { event.preventDefault(); clone(url) }}>
        <input
          value={url}
          onChange={(event) => setURL(event.target.value)}
          placeholder="https://github.com/owner/repo or owner/repo"
          aria-label="Repository URL"
          disabled={cloning}
          required
        />
        <button type="submit" disabled={cloning}>
          {cloning ? 'Cloning…' : 'Clone'}
        </button>
      </form>
      <p className="clone-status" role="status">
        {error ? <span className="error">{error}</span> : progress ? describe(progress) : null}
      </p>
      {account && <GitHubRepos login={account.login} cloning={cloning} clone={clone} />}

      <TestedRepos />

      <h2>Your projects</h2>
      {repos === null ? (
        <p className="muted">Loading…</p>
      ) : repos.length === 0 ? (
        <p className="empty-projects">Your projects will appear here. Clones and samples stay saved in this browser.</p>
      ) : (
        <ul className="examples">
          {repos.map((repo) => (
            <li key={repo.id} className="repo">
              <div className="repo-row">
                <Link href={repo.href} className="repo-name">
                  <span className="name">{repo.name}</span>
                  <span className="description">
                    {repo.git ? repo.git.branch ?? 'no branch' : 'Local sample'}
                    {repo.git?.commit && ` · ${repo.git?.commit.oid.slice(0, 7)} ${repo.git?.commit.message.split('\n')[0]}`}
                  </span>
                </Link>
                <button type="button" onClick={() => remove(repo)} aria-label={`Remove ${repo.name}`}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function GitHub({ account, setAccount }: {
  account: GitHubAccount | null | undefined
  setAccount: (account: GitHubAccount | null) => void
}) {
  const [signIn, setSignIn] = useState<GitHubSignIn | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    gitHubAuth().then((github) => github.account()).then(setAccount, (failure) => setError(message(failure)))
  }, [])

  async function start() {
    setError('')
    setNote('')
    try {
      const started = await (await gitHubAuth()).signIn()
      setSignIn(started)
      setAccount(await started.done)
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(message(failure))
    } finally {
      setSignIn(null)
    }
  }

  // For moving a sign-in between browsers while testing: the token, copied here and pasted there.
  async function copyToken() {
    setError('')
    const token = await (await gitHubAuth()).token()
    if (!token) return setError('There is no saved token to copy')
    try {
      await navigator.clipboard.writeText(token)
      setNote('Token copied: anyone with it can act as you on GitHub. Signing out revokes it in every browser using it.')
    } catch (failure) { setError(message(failure)) }
  }

  async function pasteToken() {
    setError('')
    setNote('')
    const token = prompt('Paste a GitHub token, copied from another browser or a personal access token with the repo scope:')
    if (!token?.trim()) return
    try { setAccount(await (await gitHubAuth()).signInWithToken(token)) }
    catch (failure) { setError(message(failure)) }
  }

  async function signOut() {
    const { revoked } = await (await gitHubAuth()).signOut()
    setAccount(null)
    setNote(revoked ? 'Signed out, and the token is revoked on GitHub.'
      : 'Signed out of this browser. The token is still valid on GitHub until you revoke it there.')
  }

  if (account === undefined) return null
  return (
    <div className="github-signin">
      {account ? (
        <>
          <span>Signed in to GitHub as <strong>{account.login}</strong></span>
          <button type="button" onClick={copyToken}>Copy token</button>
          <button type="button" onClick={signOut}>Sign out</button>
        </>
      ) : signIn ? (
        <>
          <span>
            Enter <strong>{signIn.userCode}</strong> at{' '}
            <a href={signIn.url} target="_blank" rel="noreferrer">{signIn.url.replace(/^https:\/\//, '')}</a>
          </span>
          <button type="button" onClick={() => signIn.cancel()}>Cancel</button>
        </>
      ) : (
        <>
          <button type="button" onClick={start}>Sign in with GitHub</button>
          <button type="button" onClick={pasteToken}>Paste token</button>
        </>
      )}
      {error && <span className="error">{error}</span>}
      {note && <span className="muted">{note}</span>}
      <p className="github-token-notice">
        Your GitHub token stays in this browser: it's saved in IndexedDB, encrypted with a key this page can use but
        can't export. It goes only to GitHub: straight to its API, and with clones through this site's git proxy,
        which passes it on to github.com without keeping it. Sign out to delete it.
      </p>
    </div>
  )
}

type GitHubRepo = {
  id: number
  full_name: string
  description: string | null
  language: string | null
  private: boolean
  html_url: string
}

/** The languages a repo's main language must be for the list: what the runtime runs. */
const languages = new Set(['JavaScript', 'TypeScript'])
/** At most this many pages of 100, newest pushed first: enough for most accounts without a long wait. */
const pages = 5

/** The signed-in user's JavaScript and TypeScript repositories, by GitHub's guess at each one's main language. */
function GitHubRepos({ login, cloning, clone }: { login: string; cloning: boolean; clone: (url: string) => void }) {
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setRepos(null)
    setError('')
    ;(async () => {
      const github = await gitHubAuth()
      const found: GitHubRepo[] = []
      let path: string | null = '/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member'
      for (let page = 0; path && page < pages; page++) {
        const response = await github.request(path)
        if (!response.ok) throw new Error(`GitHub didn't list your repositories (${response.status})`)
        found.push(...((await response.json()) as GitHubRepo[]).filter((repo) => repo.language && languages.has(repo.language)))
        path = next(response.headers.get('link'))
      }
      return found
    })().then((found) => { if (!cancelled) setRepos(found) }, (failure) => { if (!cancelled) setError(message(failure)) })
    return () => { cancelled = true }
  }, [login])

  const shown = repos?.filter((repo) => repo.full_name.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <>
      <h2>Your JavaScript and TypeScript repos</h2>
      {error ? (
        <p className="clone-status"><span className="error">{error}</span></p>
      ) : repos === null ? (
        <p className="muted">Loading…</p>
      ) : repos.length === 0 ? (
        <p className="empty-projects">None of {login}'s repositories are mainly JavaScript or TypeScript.</p>
      ) : (
        <>
          <div className="clone github-repos-filter">
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter"
              aria-label="Filter your repositories" />
          </div>
          <ul className="examples github-repos">
            {shown!.map((repo) => (
              <li key={repo.id} className="repo">
                <div className="repo-row">
                  <a href={repo.html_url} target="_blank" rel="noreferrer" className="repo-name">
                    <span className="name">{repo.full_name}</span>
                    <span className="description">
                      {repo.language}{repo.private && ' · Private'}{repo.description && ` · ${repo.description}`}
                    </span>
                  </a>
                  <button type="button" disabled={cloning} onClick={() => clone(repo.full_name)}
                    aria-label={`Clone ${repo.full_name}`}>
                    Clone
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

/** The path of the next page from GitHub's Link header, or null on the last. */
function next(link: string | null): string | null {
  const url = link?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
  return url ? url.replace('https://api.github.com', '') : null
}

function describe({ phase, loaded, total }: CloneProgress): string {
  return total ? `${phase}: ${Math.round((loaded / total) * 100)}%` : `${phase}: ${loaded}`
}

function message(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}
