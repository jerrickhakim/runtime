import type { GitStatus } from '@pierre/trees'

/** Where the editor's files come from and go to. Paths are from the project's root: "src/index.ts". */
export type EditorSource = {
  id: string
  /** Shown in the sidebar's title bar. */
  name: string
  paths: readonly string[]
  /** A file's text; null for a binary file. */
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<void>
  /** A file's text in the last commit; null when the commit doesn't have it. */
  readCommitted(path: string): Promise<string | null>
  /** The saved files that differ from the last commit. */
  changes(): Promise<{ path: string; status: GitStatus }[]>
  /** Hears each file saved somewhere else (a terminal); answers a function that stops. */
  watch?(listener: (path: string) => void): () => void
}

/** One opened file. */
export type Doc = {
  path: string
  /** A binary file isn't shown. */
  binary: boolean
  /** What the code surface was given when the file opened. Kept as it is: the editor owns the draft from there. */
  opened: string
  /** The text as edited, saved or not. */
  draft: string
  saved: string
  /** Counts the times it was read again after a change elsewhere: the code surface starts again from `opened`. */
  version: number
  /** The last commit's text; null when the file is new. */
  committed: string | null
}
