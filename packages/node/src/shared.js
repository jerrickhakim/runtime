// Folders every runtime of a session shares through the disk, kept in no runtime's memory or cache: each thread has
// a memory of its own (memory.js), and Vite 8's optimizer has Rolldown write its pre-bundled dependencies from its
// worker threads while Vite reads them on the main one. Reads and writes there go straight to the disk.
const SHARED_FOLDERS = ['/node_modules/.vite/']

export function isShared(path) {
  return SHARED_FOLDERS.some((folder) => `${path}/`.includes(folder))
}
