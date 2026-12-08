'use client'

import type { GitStatusEntry } from '@pierre/trees'
import { AnimatePresence, motion, type Variants } from 'framer-motion'
import { useMemo, useState } from 'react'
import styles from './editor.module.css'

type Props = {
  name: string
  paths: readonly string[]
  gitStatus: readonly GitStatusEntry[]
  active: string | null
  /** The tree starts in this file's folder. */
  initialPath?: string
  onOpen(path: string): void
}

type Folder = { folders: string[]; files: string[] }
type Direction = 'forward' | 'backward'

// Rocko AI's file list: a quick slide and fade, from the right going into a folder and from the left coming back.
const transition = { duration: 0.07, ease: 'easeInOut' } as const
const slide: Variants = {
  enter: (direction: Direction) => ({ x: direction === 'forward' ? 10 : -10, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (direction: Direction) => ({ x: direction === 'forward' ? -10 : 10, opacity: 0 }),
}

/** The project's files a folder at a time: a folder opens in place of its parent, and back goes up a level. */
export function EditorFileTree({ name, paths, gitStatus, active, initialPath, onOpen }: Props) {
  const tree = useMemo(() => folders(paths), [paths])
  const [dir, setDir] = useState(() => {
    const start = parent(initialPath ?? '')
    return tree.has(start) ? start : ''
  })
  const [direction, setDirection] = useState<Direction>('forward')
  const changed = useMemo(() => gitStatus.map((entry) => entry.path), [gitStatus])
  // The folder can go away under a reload: back to the root then.
  const here = tree.has(dir) ? dir : ''
  const { folders: subfolders, files } = tree.get(here)!

  function go(next: string, way: Direction) {
    setDirection(way)
    setDir(next)
  }

  return (
    <nav className={styles.files} aria-label="Files">
      {here && <header className={styles.titlebar}>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div key={here || '/'} className={styles.titleRow} custom={direction} variants={slide} initial="enter" animate="center" exit="exit" transition={transition}>
            <button type="button" className={styles.up} onClick={() => go(parent(here), 'backward')} aria-label={`Back to ${parent(here) ? baseName(parent(here)) : name}`}>
              <ArrowLeft />
            </button>
            <strong title={here}>{baseName(here)}</strong>
          </motion.div>
        </AnimatePresence>
      </header>}
      <div className={styles.fileList}>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.ul key={here || '/'} custom={direction} variants={slide} initial="enter" animate="center" exit="exit" transition={transition}>
            {subfolders.map((folder) => {
              const { folders: inner, files: innerFiles } = tree.get(folder)!
              const modified = changed.some((path) => path.startsWith(`${folder}/`))
              return (
                <li key={folder}>
                  <button type="button" className={styles.fileRow} onClick={() => go(folder, 'forward')}>
                    <FolderIcon />
                    <span className={styles.fileName}>{baseName(folder)}</span>
                    {modified && <span className={styles.modified} aria-label="has changes" />}
                    <span className={styles.fileMeta}>{inner.length + innerFiles.length} items</span>
                    <Chevron />
                  </button>
                </li>
              )
            })}
            {files.map((path) => (
              <li key={path}>
                <button type="button" className={styles.fileRow} aria-current={path === active ? 'true' : undefined} onClick={() => onOpen(path)}>
                  <FileIcon />
                  <span className={styles.fileName}>{baseName(path)}</span>
                  {changed.includes(path) && <span className={styles.modified} aria-label="changed" />}
                </button>
              </li>
            ))}
            {subfolders.length + files.length === 0 && <li className={styles.hint}>This folder is empty</li>}
          </motion.ul>
        </AnimatePresence>
      </div>
    </nav>
  )
}

/** Each folder ("" is the root) with its folders and files, folders first, both by name. */
function folders(paths: readonly string[]) {
  const tree = new Map<string, Folder>([['', { folders: [], files: [] }]])
  const folder = (dir: string): Folder => {
    let entry = tree.get(dir)
    if (!entry) {
      entry = { folders: [], files: [] }
      tree.set(dir, entry)
      folder(parent(dir)).folders.push(dir)
    }
    return entry
  }
  for (const path of paths) folder(parent(path)).files.push(path)
  const byName = (a: string, b: string) => baseName(a).localeCompare(baseName(b))
  for (const entry of tree.values()) {
    entry.folders.sort(byName)
    entry.files.sort(byName)
  }
  return tree
}

function parent(path: string) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

const icon = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

export function ArrowLeft() {
  return <svg {...icon}><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
}

function Chevron() {
  return <svg {...icon} className={styles.chevron}><path d="m9 18 6-6-6-6" /></svg>
}

function FolderIcon() {
  return <svg {...icon} className={styles.folderIcon}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>
}

function FileIcon() {
  return <svg {...icon} className={styles.fileIcon}><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></svg>
}
