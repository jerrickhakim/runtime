// Signing in to GitHub in the browser with the device flow, as `gh auth login --web` does: the user opens
// github.com/login/device and types a code. The token stays in this browser's IndexedDB, encrypted with a key
// the page can use but never read out, and goes with clones and API requests while signed in.

/** gh's own scopes, so the token can clone and push private repositories and read the user's organizations. */
const scopes = 'repo read:org gist workflow'

export type GitHubAccount = { login: string; avatarURL: string | null }

/** A sign-in under way: the code the user types at `url`, and the wait that ends it. */
export type GitHubSignIn = {
  userCode: string
  url: string
  expiresAt: number
  /** The account once the user approves; rejects when they deny it or it expires, and with an AbortError when cancelled. */
  done: Promise<GitHubAccount>
  cancel(): void
}

export type GitHubAuthOptions = {
  /**
   * The server that speaks for the OAuth app, since GitHub doesn't send CORS headers on its OAuth endpoints:
   * `${proxy}/device` and `${proxy}/token` forward to github.com/login/device/code and login/oauth/access_token
   * with the app's client id, and `${proxy}/revoke` deletes a token with the app's secret, when it has one.
   */
  proxy: string
  /** The IndexedDB database the sign-in is kept in. */
  name?: string
}

export type GitHubAuth = {
  /** The signed-in account, or null when signed out. */
  account(): Promise<GitHubAccount | null>
  /** The saved token, or null when signed out. */
  token(): Promise<string | null>
  signIn(): Promise<GitHubSignIn>
  /**
   * Signs in with a token from elsewhere: one copied from another browser's token(), or a personal access token.
   * GitHub checks it first; it needs the `repo` scope to clone private repositories.
   */
  signInWithToken(token: string): Promise<GitHubAccount>
  /** Revokes the token on GitHub when the server can, then forgets it here either way. */
  signOut(): Promise<{ revoked: boolean }>
  /** GitHub refused the saved token: it's deleted, so the page asks to sign in again. */
  refused(): Promise<void>
  /** A request to api.github.com ("/user/repos"), with the token while signed in. */
  request(path: string, init?: RequestInit): Promise<Response>
}

type Saved = { token: string; login: string; avatarURL: string | null }

export function createGitHubAuth({ proxy, name = 'repogo-github' }: GitHubAuthOptions): GitHubAuth {
  const vault = openVault(name)

  async function token(): Promise<string | null> {
    return (await vault.read())?.token ?? null
  }

  async function refused(): Promise<void> {
    await vault.clear()
  }

  return {
    token,
    refused,

    async account() {
      const saved = await vault.read()
      return saved ? { login: saved.login, avatarURL: saved.avatarURL } : null
    },

    async signIn() {
      const reply = await post(`${proxy}/device`, { scope: scopes })
      const deviceCode = text(reply.device_code)
      const userCode = text(reply.user_code)
      const url = text(reply.verification_uri)
      if (!deviceCode || !userCode || !url) {
        throw new Error(`GitHub did not start a sign-in: ${text(reply.error_description) ?? 'no code'}`)
      }
      const expiresAt = Date.now() + (seconds(reply.expires_in) ?? 900) * 1000
      const cancelled = new AbortController()
      const done = (async () => {
        let interval = seconds(reply.interval) ?? 5
        while (Date.now() < expiresAt) {
          await wait(interval, cancelled.signal)
          const grant = await poll(`${proxy}/token`, {
            device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          })
          if (!grant) continue
          const token = text(grant.access_token)
          if (token) {
            const account = await user(token)
            await vault.write({ token, ...account })
            return account
          }
          switch (grant.error) {
            case 'authorization_pending': continue
            // GitHub asks for a longer wait and names it; five seconds more is its documented minimum.
            case 'slow_down': interval = seconds(grant.interval) ?? interval + 5; continue
            default: throw new Error(`GitHub sign-in ended: ${text(grant.error_description) ?? text(grant.error) ?? 'unknown'}`)
          }
        }
        throw new Error('GitHub sign-in expired; start again')
      })()
      return { userCode, url, expiresAt, done, cancel: () => cancelled.abort() }
    },

    async signInWithToken(pasted) {
      const token = pasted.trim()
      if (!token) throw new Error('There is no token to sign in with')
      const account = await user(token).catch(() => { throw new Error("GitHub didn't accept that token") })
      await vault.write({ token, ...account })
      return account
    },

    async signOut() {
      const saved = await token()
      // A failed revoke still signs out here: the page shouldn't stay signed in because GitHub was unreachable.
      const reply: Record<string, unknown> = saved ? await post(`${proxy}/revoke`, { access_token: saved }).catch(() => ({})) : {}
      await vault.clear()
      return { revoked: reply.revoked === true }
    },

    async request(path, init = {}) {
      const headers = new Headers(init.headers)
      headers.set('accept', headers.get('accept') ?? 'application/vnd.github+json')
      const saved = await token()
      if (saved) headers.set('authorization', `Bearer ${saved}`)
      const response = await fetch(`https://api.github.com${path}`, { ...init, headers })
      if (response.status === 401 && saved) await refused()
      return response
    },
  }
}

async function user(token: string): Promise<GitHubAccount> {
  const response = await fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  const login = text(body.login)
  if (!response.ok || !login) throw new Error(`GitHub accepted the sign-in but did not say whose it is (${response.status})`)
  return { login, avatarURL: text(body.avatar_url) ?? null }
}

async function post(url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  })
  return (await response.json().catch(() => ({}))) as Record<string, unknown>
}

/** One poll. A network failure answers null so the wait asks again; only GitHub's own answer ends a sign-in. */
async function poll(url: string, fields: Record<string, string>): Promise<Record<string, unknown> | null> {
  try {
    return await post(url, fields)
  } catch (error) {
    if (error instanceof TypeError) return null
    throw error
  }
}

function wait(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, seconds * 1000)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    }, { once: true })
  })
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** A seconds value servers send as a number or a numeric string. */
function seconds(value: unknown): number | undefined {
  const number = typeof value === 'string' ? Number(value.trim()) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined
}

// MARK: The vault

/**
 * The saved sign-in, AES-GCM encrypted under a non-extractable key. Both live in IndexedDB: the key can encrypt
 * and decrypt in this origin but can't be exported, so a copy of the browser's files doesn't carry a usable
 * token. Script running in the page can still use it, as with any browser storage.
 */
function openVault(name: string) {
  const store = 'signins'
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(store)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })

  async function run<T>(mode: IDBTransactionMode, body: (objects: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await database
    return new Promise((resolve, reject) => {
      const request = body(db.transaction(store, mode).objectStore(store))
      request.onsuccess = () => resolve(request.result as T)
      request.onerror = () => reject(request.error)
    })
  }

  async function key(): Promise<CryptoKey> {
    const saved = await run<CryptoKey | undefined>('readonly', (objects) => objects.get('key'))
    if (saved) return saved
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await run('readwrite', (objects) => objects.put(made, 'key'))
    return made
  }

  return {
    async read(): Promise<Saved | null> {
      const sealed = await run<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>('readonly', (objects) => objects.get('github'))
      if (!sealed) return null
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, await key(), sealed.data)
        return JSON.parse(new TextDecoder().decode(plain)) as Saved
      } catch {
        // Sealed under a key that's gone (its database was cleared in part): signed out.
        return null
      }
    },

    async write(saved: Saved): Promise<void> {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(JSON.stringify(saved)))
      await run('readwrite', (objects) => objects.put({ iv, data }, 'github'))
    },

    async clear(): Promise<void> {
      await run('readwrite', (objects) => objects.delete('github'))
    },
  }
}
