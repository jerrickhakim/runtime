import type { Doc } from './types'
import styles from './editor.module.css'

type Props = {
  tabs: readonly string[]
  active: string | null
  docs: Record<string, Doc>
  onSelect(path: string): void
  onClose(path: string): void
}

export function EditorTabs({ tabs, active, docs, onSelect, onClose }: Props) {
  return (
    <div className={styles.tabs} role="tablist">
      {tabs.map((path) => {
        const doc = docs[path]
        const unsaved = doc != null && doc.draft !== doc.saved
        return (
          <div key={path} className={styles.tab} role="tab" aria-selected={path === active} title={path}>
            <button type="button" className={styles.tabName} onClick={() => onSelect(path)}>
              {path.split('/').at(-1)}
            </button>
            <button type="button" className={styles.tabClose} onClick={() => onClose(path)} aria-label={`Close ${path}`}>
              <span className={styles.unsavedDot} data-unsaved={unsaved || undefined} aria-hidden="true" />
              <span className={styles.closeMark} aria-hidden="true">×</span>
            </button>
          </div>
        )
      })}
    </div>
  )
}
