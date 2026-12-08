import { useCallback, useRef, useState } from 'react'
import type { Doc, EditorSource } from './types'

/** The opened files by path, read on first open, with their drafts and what was saved. */
export function useDocs(source: EditorSource) {
  const [docs, setDocs] = useState<Record<string, Doc>>({})
  const loading = useRef(new Set<string>())

  const load = useCallback(
    async (path: string) => {
      if (loading.current.has(path)) return
      loading.current.add(path)
      const [text, committed] = await Promise.all([source.read(path), source.readCommitted(path)]).catch((error) => {
        loading.current.delete(path)
        throw error
      })
      const contents = text ?? ''
      setDocs((current) => ({
        ...current,
        [path]: { path, binary: text === null, opened: contents, draft: contents, saved: contents, version: 0, committed },
      }))
    },
    [source],
  )

  // An open file saved somewhere else is read again, unless it has edits not saved: those aren't thrown away.
  const refresh = useCallback(
    async (path: string) => {
      if (!loading.current.has(path)) return
      const text = await source.read(path)
      setDocs((current) => {
        const doc = current[path]
        if (!doc || doc.draft !== doc.saved || text === null || text === doc.saved) return current
        return { ...current, [path]: { ...doc, opened: text, draft: text, saved: text, version: doc.version + 1 } }
      })
    },
    [source],
  )

  const setDraft = useCallback((path: string, draft: string) => {
    setDocs((current) => {
      const doc = current[path]
      return doc && doc.draft !== draft ? { ...current, [path]: { ...doc, draft } } : current
    })
  }, [])

  const save = useCallback(
    async (path: string) => {
      const doc = docs[path]
      if (!doc || doc.binary || doc.draft === doc.saved) return
      await source.write(path, doc.draft)
      setDocs((current) => ({ ...current, [path]: { ...current[path]!, saved: doc.draft } }))
    },
    [docs, source],
  )

  return { docs, load, refresh, setDraft, save }
}
