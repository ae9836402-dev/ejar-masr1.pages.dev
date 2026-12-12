/**
 * Guard for Firestore REST paths.
 *
 * Paths are built by string concatenation (`units/${id}`), and the server talks to Firestore with a service account that BYPASSES the security rules.
 * So an id that carries a "/", "?", "#", "%" or a ".." segment is not just a bad id: the URL parser collapses "units/../users/X" into "users/X",
 * and "?" would add query parameters, which would point a request at a different document than the code meant. Endpoints validate the ids they
 * receive, but this check sits underneath every read and write, so a missed validation (now or in code written later) cannot turn into access to
 * another document.
 *
 * Deliberately permissive otherwise: Arabic slugs, "_" and "-" (e.g. `leaseId_1`, `lease_ID_req`) all pass.
 */

const MAX_SEGMENT = 1500 // Firestore's own limit for a document id

/** "/" is checked by the caller (it is the separator); the rest can never appear in a legitimate id of this app. */
function hasForbiddenChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || c === 127 || c === 35 /* # */ || c === 37 /* % */ || c === 63 /* ? */ || c === 92 /* \ */) return true
  }
  return false
}

/** One collection id or document id. */
export function isSafeFsSegment(s: unknown): s is string {
  return typeof s === 'string' && s.length > 0 && s.length <= MAX_SEGMENT && s !== '.' && s !== '..' && !/^__.*__$/.test(s) && !s.includes('/') && !hasForbiddenChar(s)
}

/**
 * Throws unless `path` is a well-formed Firestore path: a document path has an even number of segments (`units/abc`), a collection path an odd
 * number (`users/uid/favorites`). Throws a plain Error on purpose: reaching this means a caller skipped its own validation, which is a server-side
 * bug worth a log line, and errorResponse turns it into a generic 500 that tells the caller nothing.
 */
export function assertFsPath(path: string, kind: 'doc' | 'collection' = 'doc'): void {
  const parts = path.split('/')
  const parityOk = parts.length % 2 === (kind === 'doc' ? 0 : 1)
  if (!parityOk || !parts.every(isSafeFsSegment)) throw new Error(`unsafe firestore ${kind} path`)
}
