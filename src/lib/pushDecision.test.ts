import { describe, expect, it } from 'vitest'
import { decideOnLogin } from './pushDecision'

const base = { deviceOwner: 'alice', uid: 'alice', hasSubscription: true, permission: 'granted' }
describe('shared phones: who may keep receiving notifications on this device', () => {
  it('the member who turned it on keeps it (and the server link is refreshed)', () => { expect(decideOnLogin(base)).toBe('relink') })
  it('when somebody else signs in, the previous person is cut loose first', () => {
    expect(decideOnLogin({ ...base, uid: 'bob' })).toBe('release')
  })
  it('a subscription nobody claimed (storage cleared, older install) is released too: never delivered to whoever happens to sign in', () => {
    expect(decideOnLogin({ ...base, deviceOwner: null })).toBe('release')
    expect(decideOnLogin({ ...base, deviceOwner: null, permission: 'denied' })).toBe('release')
  })
  it('permission taken away in the browser settings: forget the marker, do not relink', () => {
    for (const permission of ['denied', 'default']) expect(decideOnLogin({ ...base, permission })).toBe('forget')
  })
  it('no subscription means nothing to do, whoever the owner marker says', () => {
    for (const deviceOwner of ['alice', 'bob', null]) expect(decideOnLogin({ ...base, deviceOwner, hasSubscription: false })).toBe('none')
  })
})
