// @vitest-environment node
import { assertFsPath, isSafeFsSegment } from './fsPath'

describe('isSafeFsSegment', () => {
  it('accepts the ids this app really uses', () => {
    for (const ok of ['abc', 'Ab12Cd34Ef56Gh78Ij90', 'Ab12Cd34Ef56Gh78Ij90_3', 'lease_Ab12Cd34Ef56_req', 'شقق-للايجار-في-مدينة-نصر', 'main', 'ref_uid_1700000000000']) expect(isSafeFsSegment(ok)).toBe(true)
  })
  it('rejects anything that could change which document a request points at', () => {
    for (const bad of ['', '.', '..', 'a/b', '../users/x', '%2e%2e', 'x%2Fy', 'x?mask=1', 'x#y', 'x\\y', 'x\ny', 'x\u0000y', '__name__', '__anything__', 'a'.repeat(1501), undefined, null, 5, {}, ['a']]) expect(isSafeFsSegment(bad)).toBe(false)
  })
})

describe('assertFsPath', () => {
  it('accepts well-formed document and collection paths', () => {
    expect(() => assertFsPath('units/abc')).not.toThrow()
    expect(() => assertFsPath('users/uid/prefs/notifications', 'doc')).not.toThrow()
    expect(() => assertFsPath('users/uid/favorites', 'collection')).not.toThrow()
  })
  it('rejects traversal, query injection, empty segments and the wrong number of segments', () => {
    for (const bad of ['units/../users/victim', 'units/%2e%2e/users/victim', 'units/x?mask.fieldPaths=a', 'units//x', '/units/x', 'units/x/', 'units', 'units/a/b']) expect(() => assertFsPath(bad, 'doc')).toThrow('unsafe firestore')
    expect(() => assertFsPath('users/uid', 'collection')).toThrow('unsafe firestore')
  })
})
