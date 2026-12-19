/**
 * What to do with this device's phone-notification subscription when a member is signed in. Pure (no browser calls), so the shared-phone rules are easy to follow.
 *  - 'none'    : no subscription on this device (nothing to link or release)
 *  - 'relink'  : the signed-in member is the one who enabled it: make sure the server still has it linked to them
 *  - 'release' : set up by somebody else, or by nobody we know of: cut it loose, so that person's notifications stop arriving on this screen
 *  - 'forget'  : it was this member's, but they took the permission away in the browser: just forget the local marker
 */
type LoginAction = 'none' | 'relink' | 'release' | 'forget'
export function decideOnLogin(input: { deviceOwner: string | null; uid: string; hasSubscription: boolean; permission: string }): LoginAction {
  if (!input.hasSubscription) return 'none'
  if (input.deviceOwner !== input.uid) return 'release'
  if (input.permission !== 'granted') return 'forget'
  return 'relink'
}
