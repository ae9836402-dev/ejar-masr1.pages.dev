import { addDoc, collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { apiPost } from './api'
import { auth, db } from './firebase'

export async function logAudit(action: string, targetType: string, targetId: string, details: Record<string, unknown> = {}): Promise<void> {
  const u = auth.currentUser
  if (!u) return
  await addDoc(collection(db, 'auditLogs'), { adminId: u.uid, adminEmail: u.email ?? '', action, targetType, targetId, details, createdAt: serverTimestamp() })
}

export type AdminNoticeKind = 'unit-hidden' | 'unit-unhidden' | 'unit-removed' | 'user-banned' | 'user-unbanned' | 'duration' | 'duration-bulk'
export interface AdminNoticeItem { uid: string; unitId?: string; title?: string; until?: string; count?: number }

/** Tells members about an admin action. Sent through the server (/api/admin-notify) so it also reaches their phones, not only their inbox. At most 5 people per request; never throws (the admin action itself already succeeded). Returns false when some notices could not be sent. */
export async function notifyUsers(kind: AdminNoticeKind, items: AdminNoticeItem[]): Promise<boolean> {
  let ok = true
  for (let i = 0; i < items.length; i += 5) {
    try { await apiPost('/api/admin-notify', { kind, items: items.slice(i, i + 5) }) } catch { ok = false }
  }
  return ok
}

export { doc, writeBatch }
