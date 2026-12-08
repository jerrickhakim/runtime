import { readFile } from 'node:fs/promises'
import { listFiles, resolveFile } from '@/lib/examples'
import type { BenchFiles } from './runtime-bench'

// An example's own files (not node_modules or hidden ones): UTF-8 text as it is, anything else base64.
export async function exampleFiles(root: string): Promise<BenchFiles> {
  const files: BenchFiles = { text: {}, binary: {} }
  for (const name of await listFiles(root)) {
    const file = await resolveFile(root, name.slice(1).split('/'))
    if (!file) continue
    const bytes = await readFile(file)
    try {
      files.text[name] = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      files.binary[name] = bytes.toString('base64')
    }
  }
  return files
}
