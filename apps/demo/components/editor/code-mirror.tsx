'use client'

import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting, type LanguageSupport } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t, type Tag } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import tokens from '@/lib/syntax-tokens.json'

type Pair = { light: string; dark: string }
type Role = keyof typeof tokens.roles

// Each color follows the page's color scheme by itself, so the editor needs no reconfiguring when it changes.
const color = ({ light, dark }: Pair) => `light-dark(${light}, ${dark})`

// A Lezer adapter for lib/syntax-tokens.json: which tags each
// palette role colors, grouped as in the VS Code theme the palette came from.
const roleTags: Partial<Record<Role, Tag[]>> = {
  keyword: [t.keyword, t.operatorKeyword, t.modifier, t.color, t.constant(t.name), t.standard(t.name), t.standard(t.tagName),
    t.special(t.brace), t.atom, t.bool, t.special(t.variableName)],
  controlKeyword: [t.controlKeyword, t.moduleKeyword],
  variable: [t.name, t.deleted, t.character, t.macroName, t.propertyName, t.variableName, t.labelName, t.definition(t.name)],
  type: [t.typeName, t.className, t.tagName, t.changed, t.annotation, t.self, t.namespace],
  function: [t.function(t.variableName), t.function(t.propertyName)],
  number: [t.number],
  operator: [t.operator, t.punctuation, t.separator, t.url, t.escape],
  regexp: [t.regexp],
  string: [t.special(t.string), t.processingInstruction, t.string, t.inserted],
  angleBracket: [t.angleBracket],
  comment: [t.meta, t.comment],
}

const highlight = HighlightStyle.define([
  ...Object.entries(roleTags).map(([role, tag]) => ({ tag: tag!, color: color(tokens.roles[role as Role]) })),
  { tag: t.heading, color: color(tokens.roles.heading), fontWeight: 'bold' },
  { tag: t.link, color: color(tokens.roles.link), textDecoration: 'underline' },
  { tag: t.invalid, color: color(tokens.roles.invalid) },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
])

// The palette's editor colors, except the backgrounds: the pane has no fill, only its outline.
const { editor } = tokens
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: color(editor.foreground) },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '13px', lineHeight: '1.6' },
  '.cm-content': { caretColor: color(editor.caret) },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: color(editor.caret) },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: color(editor.selection) },
  '.cm-selectionMatch': { backgroundColor: color(editor.selectionMatch) },
  '.cm-activeLine': { backgroundColor: color(editor.lineHighlight) },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: color(editor.gutterForeground) },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg)' },
})

function language(path: string): LanguageSupport | [] {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  if (['js', 'mjs', 'cjs', 'jsx'].includes(extension)) return javascript({ jsx: true })
  if (['ts', 'mts', 'cts', 'tsx'].includes(extension)) return javascript({ jsx: extension === 'tsx', typescript: true })
  if (['css', 'scss', 'less'].includes(extension)) return css()
  if (['html', 'htm', 'svg', 'xml', 'vue', 'svelte'].includes(extension)) return html()
  if (['json', 'jsonc', 'lock'].includes(extension)) return json()
  if (['md', 'mdx'].includes(extension)) return markdown()
  return []
}

// A file's editor state by `stateKey`, kept when its tab is left so the draft and undo history come back with it.
const states = new Map<string, EditorState>()

/** One file in CodeMirror. `text` is where it starts; after that the editor owns the draft and reports it. */
export function CodeMirrorFile({ stateKey, path, text, onChange }: {
  stateKey: string; path: string; text: string; onChange(text: string): void
}) {
  const host = useRef<HTMLDivElement>(null)
  const changed = useRef(onChange)
  changed.current = onChange
  const start = useRef({ path, text })

  useEffect(() => {
    const extensions: Extension[] = [basicSetup, language(start.current.path), syntaxHighlighting(highlight), theme,
      EditorView.contentAttributes.of({ 'aria-label': start.current.path })]
    const view = new EditorView({
      parent: host.current!,
      state: states.get(stateKey) ?? EditorState.create({ doc: start.current.text, extensions }),
      dispatchTransactions(transactions, view) {
        view.update(transactions)
        if (transactions.some((transaction) => transaction.docChanged)) changed.current(view.state.doc.toString())
      },
    })
    return () => {
      states.set(stateKey, view.state)
      view.destroy()
    }
  }, [stateKey])

  return <div ref={host} style={{ height: '100%' }} />
}
