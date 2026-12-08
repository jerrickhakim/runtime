export type RuntimeErrorCode =
  | 'unsupported-command'
  | 'install-failed'
  | 'process-crashed'
  | 'server-unavailable'
  | 'disposed'
  | 'path-outside-project'
  | 'unsupported-operation'
  | 'session-unavailable'

/** Node's codes for what `session.fs` refuses. */
export type FSErrorCode = 'ENOENT' | 'EEXIST' | 'ENOTDIR' | 'EISDIR' | 'ENOTEMPTY' | 'EACCES'

/** Every error the session API raises: `code` is for programs, the message for people. */
export class RuntimeError extends Error {
  readonly code: RuntimeErrorCode | FSErrorCode

  constructor(code: RuntimeErrorCode | FSErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RuntimeError'
    this.code = code
  }
}

/** A file call refused, as Node refuses it: `code` is Node's, `path` the one it was given. */
export class FSError extends RuntimeError {
  declare readonly code: FSErrorCode
  readonly path: string

  constructor(code: FSErrorCode, path: string, message: string, options?: ErrorOptions) {
    super(code, message, options)
    this.name = 'FSError'
    this.path = path
  }
}

export const fsErrorCodes: ReadonlySet<string> = new Set<FSErrorCode>(['ENOENT', 'EEXIST', 'ENOTDIR', 'EISDIR', 'ENOTEMPTY', 'EACCES'])
