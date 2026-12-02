import type { Env } from '../_lib/env'
import { getDocument } from '../_lib/firestore'
import { HttpError, errorResponse, json, readJson, requireUser } from '../_lib/http'
import { overLimit } from '../_lib/edgeLimit'
import { pingIndexNow } from '../_lib/indexnow'
import { isExpiredDate, isValidDocId } from '../_lib/logic'
import { govById } from '../_lib/seo'
import { withPanelSettings } from '../_lib/systemSettings'

const TYPE_ID = /^[a-z0-9_-]{1,40}$/

/**
 * POST /api/index-ping { unitId }   signed-in members
 * Right after a member publishes (or edits) an ad, the browser calls this. If the ad is really live and belongs to the caller (or the caller is an admin),
 * the ad page and the governorate pages that list it are announced through IndexNow (Bing, Yandex and the engines that follow them), instead of waiting
 * for them to find the page by themselves. Google does not take part in IndexNow: it learns about new pages from sitemap.xml and links (see docs/SEO.md).
 * Best effort: with no IndexNow key it does nothing, and it can never announce a page that is not public or not the caller's.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env: rawEnv }) => {
  try {
    const user = await requireUser(request, rawEnv)
    const body = await readJson<Record<string, unknown>>(request)
    if (!isValidDocId(body.unitId)) throw new HttpError(400, 'bad-request', 'الإعلان غير صحيح')
    const unit = await getDocument(rawEnv, `units/${body.unitId}`)
    if (!unit || (unit.data.ownerId !== user.uid && !user.isAdmin)) throw new HttpError(404, 'not-found', 'الإعلان غير موجود في حسابك')
    const live = unit.data.status === 'active' && unit.data.hiddenByAdmin !== true && !isExpiredDate(unit.data.expiresAt instanceof Date ? unit.data.expiresAt : null)
    if (!live) return json({ ok: true, status: null }) // not public (hidden, rented, expired): nothing to announce
    if (await overLimit(`idxping:${user.uid}`, 30, 3600)) return json({ ok: true, status: null })
    const env = await withPanelSettings(rawEnv) // the IndexNow key set in the admin panel wins over the Cloudflare variable
    const gov = govById(unit.data.governorateId)
    const type = typeof unit.data.typeId === 'string' && TYPE_ID.test(unit.data.typeId) ? unit.data.typeId : ''
    const paths = [`/unit/${unit.id}`, ...(gov ? [`/rent/${gov.slug}`, ...(type ? [`/rent/${gov.slug}/${type}`] : [])] : [])]
    return json({ ok: true, status: await pingIndexNow(env, paths) })
  } catch (e) { return errorResponse(e) }
}
