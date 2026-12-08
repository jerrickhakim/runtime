'use client'

import type { FileContents } from '@pierre/diffs'
import { Editor, type EditorOptions, type EditorType } from '@pierre/diffs/edit'
import { EditProvider } from '@pierre/diffs/react'
import { FILE_TREE_DENSITY_PRESETS } from '@pierre/trees'
import { useFileTree } from '@pierre/trees/react'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { ProjectFiles } from '@/lib/project'
import { TreeApp, type TreeAppTheme } from './tree-app'
import styles from './files-panel.module.css'
import './tree-app.css'

// The project's files in trees.software's TreeApp, set up the way its home page sets it up
// (apps/docs/app/(trees)/_components/DemoTreeAppClient.tsx in pierrecomputer/pierre): compact rows, search, drag and
// drop, rename, a right-click menu, and the dark theme with its light toggle. Cmd/Ctrl+S hands the file to `onSave`;
// moves, renames and deletes stay in the panel.

const density = 'compact' as const

const treeStyle = {
  dark: { colorScheme: 'dark', '--trees-search-bg-override': '#1f2631' } as CSSProperties,
  light: { colorScheme: 'light' } as CSSProperties,
}

const treeClassName = {
  dark: 'dark h-full min-h-0 overflow-auto',
  light: 'h-full min-h-0 overflow-auto',
}

const fileOptions = {
  dark: { disableFileHeader: true, theme: 'pierre-dark', themeType: 'dark', overflow: 'wrap', enableLineSelection: true },
  light: { disableFileHeader: true, theme: 'pierre-light', themeType: 'light', overflow: 'wrap', enableLineSelection: true },
} as const

const composition = { contextMenu: { enabled: true, triggerMode: 'right-click' } } as const

// Hides the search field until the header's toggle opens it, as the home page does.
const unsafeCSS = `
  [data-file-tree-search-container][data-open='false'] {
    display: none;
  }
`

// The file a project opens on: its entry page or component if it has one, else its README or package.json.
const firstFiles = [
  /^app\/page\.[jt]sx?$/, /^src\/app\/page\.[jt]sx?$/, /^src\/routes\/\+page\.svelte$/, /^app\/root\.tsx$/,
  /^src\/App\.[jt]sx?$/, /^src\/App\.(vue|svelte)$/, /^app\.vue$/, /^src\/main\.[jt]sx?$/, /^src\/index\.[jt]sx?$/,
  /^index\.[jt]s$/, /^server\.[jt]s$/, /^README\.md$/i, /^package\.json$/,
]

// The editor TreeApp's File edits with, as the docs site's root layout provides it (apps/docs/components/AppEditProvider.tsx).
function createEditor<EType extends EditorType, LAnnotation, Caret>(editorType: EType,
  options: EditorOptions<EType, LAnnotation, Caret>, editStateKey?: string) {
  return new Editor(editorType, options, editStateKey)
}

function parents(path: string) {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => `${parts.slice(0, index + 1).join('/')}/`)
}

export function FilesPanel({ name, files, onSave }: {
  name: string, files: ProjectFiles, onSave: (path: string, contents: string) => void
}) {
  // The tree's paths don't start with a slash; the project's do. Binary files show as a note.
  const contents = useMemo(() => Object.fromEntries(Object.entries(files).map(([path, file]) => {
    const relative = path.replace(/^\//, '')
    const text = typeof file === 'string' ? file : '(binary file)'
    return [relative, { name: relative.split('/').pop()!, contents: text } satisfies FileContents]
  })), [files])
  const paths = useMemo(() => Object.keys(contents).sort(), [contents])
  const initialActivePath = useMemo(() => {
    for (const pattern of firstFiles) {
      const found = paths.find((path) => pattern.test(path))
      if (found) return found
    }
    return paths[0] ?? null
  }, [paths])

  const [theme, setTheme] = useState<TreeAppTheme>('dark')
  const [filesByPath, setFilesByPath] = useState<Readonly<Record<string, FileContents>>>(contents)
  const [portal, setPortal] = useState<HTMLDivElement | null>(null)

  const treeOptions = useMemo(() => ({
    composition,
    dragAndDrop: true as const,
    fileTreeSearchMode: 'hide-non-matches' as const,
    flattenEmptyDirectories: true,
    id: `scratch-files-${name}`,
    initialExpandedPaths: initialActivePath ? parents(initialActivePath) : [],
    initialSelectedPaths: initialActivePath ? [initialActivePath] : [],
    density,
    paths,
    renaming: true as const,
    search: true as const,
    unsafeCSS,
    initialVisibleRowCount: 720 / FILE_TREE_DENSITY_PRESETS[density].itemHeight,
  }), [initialActivePath, name, paths])
  const { model } = useFileTree(treeOptions)

  // A move or rename takes the file's contents along to its new path.
  useEffect(() => model.onMutation('*', (event) => {
    const moves = event.operation === 'move' ? [event]
      : event.operation === 'batch' ? event.events.filter((entry) => entry.operation === 'move') : []
    if (!moves.length) return
    setFilesByPath((current) => {
      let next = current
      for (const { from, to } of moves) {
        const prefix = from.endsWith('/') ? from : `${from}/`
        next = Object.fromEntries(Object.entries(next).map(([path, file]) => {
          const moved = path === from ? to : path.startsWith(prefix) ? `${to}${path.slice(from.length)}` : path
          return [moved, moved === path ? file : { ...file, name: moved.split('/').pop()! }]
        }))
      }
      return next
    })
  }), [model])

  return (
    <div className={`${styles.panel} ${theme}`}>
      <EditProvider createEditor={createEditor}>
        <TreeApp
          contextMenuPortalContainer={portal}
          fileOptions={fileOptions}
          files={filesByPath}
          initialActivePath={initialActivePath}
          model={model}
          onSave={(path, file) => {
            setFilesByPath((current) => ({ ...current, [path]: file }))
            onSave(path, file.contents)
          }}
          onThemeChange={setTheme}
          projectName={name}
          searchEnabled
          showThemeToggle
          theme={theme}
          treeClassName={treeClassName}
          treeStyle={treeStyle}
        />
      </EditProvider>
      {/* The right-click menu's portal, inside the theme's class. */}
      <div ref={setPortal} />
    </div>
  )
}
