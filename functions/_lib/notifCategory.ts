/**
 * Which kind of thing a notification is about. Pure and shared: the server uses it to decide what a person muted, the browser to filter the
 * notifications page. Server-written notifications carry the kind in their id prefix (type is always 'system'); the few written by the browser
 * (saved-search, favorite) carry it in `type`.
 */
export type NotifCategory = 'rentals' | 'ads' | 'favorites' | 'search' | 'invites' | 'account'

export const CATEGORY_LABEL: Record<NotifCategory, string> = {
  rentals: 'العقود والمدفوعات', ads: 'إعلاناتي', favorites: 'المفضلة', search: 'البحث المحفوظ', invites: 'الدعوات', account: 'الحساب والإدارة',
}
/** The kinds a person may switch off (their phone stops buzzing and the browser stops creating them). Contracts, money, identity, promotion decisions and admin actions are never optional. */
export const MUTABLE: NotifCategory[] = ['ads', 'favorites', 'search', 'invites']

const INVITE_KEY = /^ref_[^_]+_(join|won|gift)$/

export function categoryOf(key: string, type = ''): NotifCategory {
  if (type === 'saved-search') return 'search'
  if (type === 'favorite') return 'favorites'
  if (type === 'duration' || type === 'report') return 'ads'
  if (INVITE_KEY.test(key)) return 'invites'
  if (/^(lease|pay|dep|mov|rem|ref)_/.test(key)) return 'rentals'
  if (key.startsWith('exp_') || key.startsWith('lim_') || key.startsWith('adm_unit') || key.startsWith('adm_duration')) return 'ads'
  if (key.startsWith('fav_')) return 'favorites'
  return 'account'
}

/** True when this particular notification may be muted by the person. Admin actions and money are not. */
export function isMutable(key: string, type = ''): boolean {
  if (key.startsWith('adm_') || key.startsWith('lim_')) return false // admin actions and "your ads were hidden" are never optional
  return MUTABLE.includes(categoryOf(key, type))
}
