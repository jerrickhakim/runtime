// `session.preview`: the running app in a frame the SDK makes. The app's pages report to it through sw.js's
// scripts, `postMessage`d to this page: `repogo-location` (where the page is, and its title), `repogo-content-ready`
// (its shell has content to show) and `repogo-hmr` (its dev server's HMR socket is open). It asks a page to go back
// or forward (`repogo-history`), and to apply a rebuild it missed while hydrating (`repogo-hmr-catch-up`).
// Until the app has content, the frame shows the runtime's loader (loader.html, the page RepoGo's app shows), told
// what's happening by `repogo-loader` messages. A first page that hasn't shown after `stallAfter` turns the loader to
// say so, with a Reload it answers with `repogo-loader-reload`, so a stuck page is never a loader that spins forever.
import { RuntimeError } from './errors.js'
import type { Preview, PreviewEvents, PreviewOptions, PreviewStatus } from './types.js'

const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-modals'
const LOADER = '/__repogo/node/runtime/loader.html'
// A page's HMR socket opens as it hydrates, within seconds of its load. After this long without one it has none
// (no HMR, or its socket failed), and an edit loads the page again at once.
const HYDRATION_MS = 10_000
// A first page that hasn't shown by now is stuck more often than slow: a cold Next.js compile of a big app on a
// phone takes 10–30 s.
const STALL_MS = 45_000

/** What the loader shows, as loader.html takes it (it words it). */
export type LoaderState =
  | { phase: 'installing' }
  | { phase: 'starting'; command?: string; next?: boolean }
  | { phase: 'loading'; path: string; next?: boolean }
  | { phase: 'failed'; message: string }
  | { phase: 'stalled'; path: string; seconds: number; next?: boolean }

interface Shown {
  frame: HTMLIFrameElement
  /** The page's history in this frame: a new frame starts its own. */
  entries: { href: string; title: string }[]
  index: number
  loadedAt: number | null
  hmr: boolean
  connected: () => void
  hmrOpened: Promise<void>
}

export class SessionPreview implements Preview {
  #origin: string
  #base: string | null = null
  #target: Element | null = null
  #options: PreviewOptions = {}
  #shown: Shown | null = null
  /** A reload's frame, hidden until it has content. */
  #next: Shown | null = null
  #status: PreviewStatus = 'idle'
  /** The loader, until the first page has content. */
  #loader: HTMLIFrameElement | null = null
  #loaderState: LoaderState = { phase: 'starting' }
  #listeners: { [E in keyof PreviewEvents]: Set<(detail: PreviewEvents[E]) => void> } = { navigate: new Set(), update: new Set(), status: new Set(), stalled: new Set() }
  /** Runs when the first page has taken `stallAfter` without showing. */
  #stallTimer: ReturnType<typeof setTimeout> | null = null
  #listening = false

  constructor(origin: string) {
    this.#origin = origin
  }

  get frame() {
    return this.#shown?.frame ?? null
  }

  get url() {
    const shown = this.#shown
    return shown?.entries[shown.index]?.href ?? (this.#base ? this.#shown?.frame.src ?? this.#base : null)
  }

  get title() {
    const shown = this.#shown
    return shown?.entries[shown.index]?.title ?? ''
  }

  get canGoBack() {
    return (this.#shown?.index ?? 0) > 0
  }

  get canGoForward() {
    const shown = this.#shown
    return shown ? shown.index < shown.entries.length - 1 : false
  }

  get status() {
    return this.#status
  }

  attach(target: Element | string, options: PreviewOptions = {}) {
    const element = typeof target === 'string' ? document.querySelector(target) : target
    if (!element) throw new RuntimeError('unsupported-operation', `No element matches ${String(target)} to show the preview in`)
    this.detach()
    this.#target = element
    this.#options = options
    if (!this.#listening) {
      addEventListener('message', this.#receive)
      this.#listening = true
    }
    this.#showLoader()
    if (this.#base) this.#show(this.#start())
  }

  detach() {
    this.#clearStall()
    for (const shown of [this.#shown, this.#next]) shown?.frame.remove()
    this.#loader?.remove()
    this.#loader = null
    this.#shown = null
    this.#next = null
    this.#target = null
    if (this.#listening) removeEventListener('message', this.#receive)
    this.#listening = false
    this.#setStatus(this.#base ? 'loading' : 'idle')
  }

  go(path: string) {
    const shown = this.#shown
    if (!shown || !this.#base) return
    let target: URL
    try {
      target = new URL(path.trim() || '/', this.#base)
    } catch {
      throw new RuntimeError('unsupported-operation', `Not a URL: ${path}`)
    }
    if (target.origin !== this.#origin) throw new RuntimeError('unsupported-operation', `The preview only opens pages on ${this.#origin}`)
    shown.frame.src = target.href
  }

  back() {
    this.#history(-1)
  }

  forward() {
    this.#history(1)
  }

  reload() {
    if (!this.#base || !this.#target) return
    const url = this.url ?? this.#base
    if (this.#loader && this.#loaderState.phase === 'stalled') {
      const { path, next } = this.#loaderState
      this.progress({ phase: 'loading', path, next: next === true })
    }
    // Nothing has shown yet: the stuck frame goes, and the new one is the first, so two loads don't compete.
    if (this.#loader) {
      for (const shown of [this.#shown, this.#next]) shown?.frame.remove()
      this.#shown = null
      this.#next = null
    }
    this.#show(url)
  }

  on<E extends keyof PreviewEvents>(event: E, listener: (detail: PreviewEvents[E]) => void): () => void {
    this.#listeners[event].add(listener)
    return () => this.#listeners[event].delete(listener)
  }

  // MARK: the session's side

  /** What's happening before the app has content, for the loader. */
  progress(state: LoaderState) {
    this.#loaderState = state
    this.#tellLoader()
  }

  /** The dev server listens at `url`. */
  serverReady(url: string) {
    this.#base = url
    const next = 'next' in this.#loaderState && this.#loaderState.next === true
    this.progress({ phase: 'loading', path: new URL(this.#start()).pathname, next })
    if (this.#target) this.#show(this.#start())
    else this.#setStatus('loading')
  }

  // The first page's URL: `path` on the app's origin, or its root.
  #start() {
    const base = this.#base!
    try {
      const url = new URL(this.#options.path ?? '/', base)
      return url.origin === this.#origin ? url.href : base
    } catch {
      return base
    }
  }

  /**
   * A file was edited and the dev server's watcher has it. A page with HMR updates itself. One still hydrating gets
   * its socket shortly, and is then asked to apply the rebuild it missed. Any other loads again.
   */
  async edited() {
    const shown = this.#shown
    if (!shown || this.#status !== 'ready') return
    if (!shown.hmr) {
      const hydrating = shown.loadedAt === null ? HYDRATION_MS : HYDRATION_MS - (performance.now() - shown.loadedAt)
      if (hydrating > 0) await Promise.race([shown.hmrOpened, new Promise((resolve) => setTimeout(resolve, hydrating))])
      if (shown !== this.#shown) return
      if (!shown.hmr) {
        this.reload()
        return this.#emit('update', { kind: 'reload' })
      }
      shown.frame.contentWindow?.postMessage({ type: 'repogo-hmr-catch-up' }, this.#origin)
    }
    this.#emit('update', { kind: 'hmr' })
  }

  dispose() {
    this.detach()
    for (const set of Object.values(this.#listeners)) set.clear()
  }

  // MARK: frames

  // The loader, in the frame's place until the first page has content.
  #showLoader() {
    const target = this.#target
    if (!target || this.#loader || this.#status === 'ready') return
    const frame = document.createElement('iframe')
    frame.title = `Loading ${this.#options.title ?? 'the app'}`
    frame.dataset.repogoLoader = ''
    // It needs only its script, and a message from this page.
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.addEventListener('load', () => this.#tellLoader())
    frame.src = `${this.#origin}${LOADER}`
    this.#loader = frame
    target.append(frame)
  }

  #tellLoader() {
    // Its sandbox gives it an opaque origin; what it's told is only what it shows.
    this.#loader?.contentWindow?.postMessage({ type: 'repogo-loader', state: this.#loaderState }, '*')
  }

  // A frame at `url`. The first shows once it has content; a later one waits hidden, and replaces the one on
  // screen when it has content, so a reload never shows a blank page.
  #show(url: string) {
    const target = this.#target
    if (!target) return
    this.#next?.frame.remove()
    const frame = document.createElement('iframe')
    frame.title = this.#options.title ?? 'Running app'
    frame.setAttribute('sandbox', this.#options.sandbox ?? SANDBOX)
    let connected = () => {}
    const hmrOpened = new Promise<void>((resolve) => { connected = resolve })
    const shown: Shown = { frame, entries: [], index: 0, loadedAt: null, hmr: false, connected, hmrOpened }
    if (this.#shown) {
      frame.style.display = 'none'
      this.#next = shown
    } else {
      // Hidden until it has content: out of the layout while the loader holds its place.
      if (this.#loader) frame.style.display = 'none'
      else frame.style.visibility = 'hidden'
      this.#shown = shown
      this.#setStatus('loading')
    }
    frame.addEventListener('load', () => {
      shown.loadedAt = performance.now()
      this.#reveal(shown)
    })
    frame.src = url
    target.append(frame)
    if (this.#loader) this.#watchStall(url)
  }

  // While the loader holds the first page's place: after `stallAfter`, it says the page is stuck.
  #watchStall(url: string) {
    this.#clearStall()
    const after = this.#options.stallAfter ?? STALL_MS
    if (after <= 0) return
    const started = performance.now()
    this.#stallTimer = setTimeout(() => {
      this.#stallTimer = null
      if (!this.#loader || this.#status === 'ready') return
      const path = new URL(url).pathname
      const seconds = Math.round((performance.now() - started) / 1000)
      const next = 'next' in this.#loaderState && this.#loaderState.next === true
      this.progress({ phase: 'stalled', path, seconds, next })
      this.#emit('stalled', { path, seconds })
    }, after)
  }

  #clearStall() {
    if (this.#stallTimer) clearTimeout(this.#stallTimer)
    this.#stallTimer = null
  }

  #reveal(shown: Shown) {
    if (shown === this.#next) {
      this.#shown?.frame.remove()
      this.#shown = shown
      this.#next = null
      shown.frame.style.display = ''
      const at = shown.entries[shown.index]
      if (at) this.#emit('navigate', { url: at.href, title: at.title })
    }
    if (shown !== this.#shown) return
    this.#clearStall()
    if (this.#loader) {
      this.#loader.remove()
      this.#loader = null
      shown.frame.style.display = ''
    }
    shown.frame.style.visibility = ''
    this.#setStatus('ready')
  }

  #history(delta: number) {
    this.#shown?.frame.contentWindow?.postMessage({ type: 'repogo-history', delta }, this.#origin)
  }

  #receive = (event: MessageEvent) => {
    if (this.#loader && event.source === this.#loader.contentWindow) {
      if ((event.data as { type?: string })?.type === 'repogo-loader-reload') this.reload()
      return
    }
    if (event.origin !== this.#origin) return
    const shown = [this.#shown, this.#next].find((one) => one && event.source === one.frame.contentWindow)
    if (!shown) return
    const data = event.data as { type?: string; kind?: string; href?: string; title?: string }
    if (data?.type === 'repogo-content-ready') return this.#reveal(shown)
    if (data?.type === 'repogo-hmr') {
      shown.hmr = true
      return shown.connected()
    }
    if (data?.type !== 'repogo-location' || typeof data.href !== 'string') return
    const at = { href: data.href, title: data.title ?? '' }
    const { entries, index } = shown
    if (!entries.length) {
      shown.entries = [at]
    } else if (data.kind === 'title' || data.kind === 'replace') {
      entries[index] = at
    } else if (data.kind === 'pop' && entries[index - 1]?.href === at.href) {
      shown.index = index - 1
      entries[shown.index] = at
    } else if (data.kind === 'pop' && entries[index + 1]?.href === at.href) {
      shown.index = index + 1
      entries[shown.index] = at
    } else {
      shown.entries = [...entries.slice(0, index + 1), at]
      shown.index = shown.entries.length - 1
    }
    if (shown === this.#shown) this.#emit('navigate', { url: at.href, title: at.title })
  }

  #setStatus(status: PreviewStatus) {
    if (status === this.#status) return
    this.#status = status
    this.#emit('status', { status })
  }

  #emit<E extends keyof PreviewEvents>(event: E, detail: PreviewEvents[E]) {
    for (const listener of this.#listeners[event]) listener(detail)
  }
}
