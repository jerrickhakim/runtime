// isomorphic-git reads Node's Buffer as a global, which browsers don't have. Imported before it, so the global
// is there when its modules run.
import { Buffer } from 'buffer'

const scope = globalThis as { Buffer?: typeof Buffer }
scope.Buffer ??= Buffer
