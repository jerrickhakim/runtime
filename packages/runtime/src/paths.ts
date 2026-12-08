import { RuntimeError } from './errors.js'
import type { FileTree } from './types.js'

/** A project-relative path as the runtime names it: absolute from the project root, "app/page.tsx" → "/app/page.tsx". */
export function projectPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) {
    throw new RuntimeError('path-outside-project', `"${path}" is not a file inside the project`)
  }
  return '/' + parts.join('/')
}

/** The tree with every path made a project path. Two keys naming the same file are refused, not silently merged. */
export function normalizeTree(tree: FileTree): FileTree {
  const normalized: FileTree = {}
  for (const [path, contents] of Object.entries(tree)) {
    const key = projectPath(path)
    if (key in normalized) throw new RuntimeError('path-outside-project', `"${path}" names ${key} twice`)
    normalized[key] = contents
  }
  return normalized
}
