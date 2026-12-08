'use client'

import type { FileContents } from '@pierre/diffs'
import { MultiFileDiff, Virtualizer } from '@pierre/diffs/react'
import { useMemo } from 'react'
import { CodeMirrorFile } from './code-mirror'
import type { Doc } from './types'
import styles from './editor.module.css'

export type View = 'code' | 'changes'

// Options stay the same objects across renders, as the surfaces expect.
const theme = { dark: 'pierre-dark', light: 'pierre-light' } as const
const diffOptions = { theme, disableFileHeader: true, diffStyle: 'unified' as const }

type Props = {
  projectId: string
  doc: Doc
  view: View
  onDraft(path: string, text: string): void
}

/** One file: editable code in CodeMirror, or its draft against the last commit. */
export function CodePane({ projectId, doc, view, onDraft }: Props) {
  const committed = useMemo<FileContents>(
    () => ({ name: doc.path, contents: doc.committed ?? '' }),
    [doc.path, doc.committed],
  )
  const draft = useMemo<FileContents>(() => ({ name: doc.path, contents: doc.draft }), [doc.path, doc.draft])

  const stateKey = `${projectId}:${doc.path}:${doc.version}`
  if (doc.binary) return <p className={styles.hint}>{doc.path} is a binary file.</p>

  // The editor owns the draft once the file opens, so it starts from `opened`; the state key keeps the draft and
  // undo history when the tab is left and come back to, until the file is read again (`version`).
  if (view === 'code') return (
    <div className={styles.code}>
      <CodeMirrorFile key={stateKey} stateKey={stateKey} path={doc.path} text={doc.opened} onChange={(text) => onDraft(doc.path, text)} />
    </div>
  )
  return (
    <Virtualizer className={styles.code}>
      <MultiFileDiff oldFile={committed} newFile={draft} options={diffOptions} />
    </Virtualizer>
  )
}
