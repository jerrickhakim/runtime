// A terminal shown with xterm.js: `@repogo/runtime/xterm`, apart from the SDK's main entry so only a page that
// shows a terminal loads xterm. It brings xterm's stylesheet with it (xterm-css.ts), so nothing else is imported.
import { FitAddon } from '@xterm/addon-fit'
import { Terminal as XTerm, type ITerminalOptions, type ITheme } from '@xterm/xterm'
import { xtermCSS } from './xterm-css.js'
import type { Terminal } from './types.js'

export interface AttachedXterm {
  /** The xterm.js terminal, for its options and addons. */
  readonly xterm: XTerm
  focus(): void
  /** Removes the view. The terminal goes on: attach it again, or close() it. */
  detach(): void
}

/** The colors a terminal has without a `theme` of its own, light or dark as the page's color scheme is. */
export const themes: { light: ITheme; dark: ITheme } = {
  light: { background: '#ffffff', foreground: '#111111', cursor: '#111111', selectionBackground: '#b4d5fe' },
  dark: { background: '#141414', foreground: '#e5e5e5', cursor: '#e5e5e5', selectionBackground: '#3a4a63' },
}

/**
 * Shows `terminal` in `element`, sized to fill it as it resizes (while it's hidden, it keeps its last size). Keys
 * typed there go to the terminal, and what it shows from then on comes here. Without a `theme` in `options`, its
 * colors follow the page's light or dark scheme as it changes.
 */
export function attachXterm(terminal: Terminal, element: HTMLElement, options: ITerminalOptions = {}): AttachedXterm {
  addStylesheet(element.ownerDocument)
  const scheme = element.ownerDocument.defaultView?.matchMedia('(prefers-color-scheme: dark)')
  const xterm = new XTerm({
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, cursorBlink: true,
    theme: scheme?.matches ? themes.dark : themes.light, ...options,
  })
  const fit = new FitAddon()
  xterm.loadAddon(fit)
  xterm.open(element)

  const followScheme = () => { xterm.options.theme = scheme?.matches ? themes.dark : themes.light }
  if (!options.theme) scheme?.addEventListener('change', followScheme)
  const input = xterm.onData((data) => terminal.write(data))
  const resized = xterm.onResize(({ cols, rows }) => terminal.resize(cols, rows))
  const fitted = () => {
    if (element.offsetParent) fit.fit()
  }
  const observer = new ResizeObserver(fitted)
  observer.observe(element)
  fitted()
  terminal.resize(xterm.cols, xterm.rows)

  const reading = new AbortController()
  terminal.output
    .pipeTo(new WritableStream({ write: (data) => xterm.write(data) }), { signal: reading.signal, preventCancel: true })
    .catch(() => {})

  return {
    xterm,
    focus: () => xterm.focus(),
    detach() {
      reading.abort()
      scheme?.removeEventListener('change', followScheme)
      observer.disconnect()
      input.dispose()
      resized.dispose()
      xterm.dispose()
    },
  }
}

// Once per document, first in its head, so the page's own rules can override it.
function addStylesheet(document: Document) {
  if (document.querySelector('style[data-repogo-xterm]')) return
  const style = document.createElement('style')
  style.dataset.repogoXterm = ''
  style.textContent = xtermCSS
  document.head.prepend(style)
}
