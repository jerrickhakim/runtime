// Variant 2: memory.js's write with geometric capacity on append, applied to a snapshot of packages/node/src at
// build time (the repo's file is untouched). An entry's `bytes` stays a view of exactly the file's length; `spare`
// is the block behind it when this layer allocated it, so only blocks nobody else holds are written past the end.
// An overwrite allocates exactly, as before; renames and reads from below keep the old copying path.
export const before = `      const before = append && existing ? bytesAt(path) : new Uint8Array(0)
      const joined = new Uint8Array(before.length + bytes.length)
      joined.set(before)
      joined.set(bytes, before.length)
      entries.set(path, { mode: existing?.mode ?? S_IFREG | 0o644, bytes: joined, mtimeMs: Date.now() })`

export const after = `      const old = append && existing ? entries.get(path) : null
      if (old?.spare && old.bytes.length + bytes.length <= old.spare.length) {
        old.spare.set(bytes, old.bytes.length)
        // A new entry, as before, so a pending static-file copy (copyToDisk's settle) sees it changed.
        entries.set(path, { ...old, bytes: old.spare.subarray(0, old.bytes.length + bytes.length), mtimeMs: Date.now() })
        removed.delete(path)
        return ok({})
      }
      const before = append && existing ? bytesAt(path) : new Uint8Array(0)
      const length = before.length + bytes.length
      const spare = append ? new Uint8Array(2 ** Math.ceil(Math.log2(Math.max(length, 2 * before.length, 16)))) : null
      const joined = spare ? spare.subarray(0, length) : new Uint8Array(length)
      joined.set(before)
      joined.set(bytes, before.length)
      entries.set(path, { mode: existing?.mode ?? S_IFREG | 0o644, bytes: joined, spare, mtimeMs: Date.now() })`
