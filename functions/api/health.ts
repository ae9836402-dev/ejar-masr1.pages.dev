import type { Env } from '../_lib/env'
import { overLimit } from '../_lib/edgeLimit'
import { json } from '../_lib/http'
import { accessToken } from '../_lib/google'

// GET /api/health — public on purpose, for uptime monitoring: ONLY whether the service account works and matches the project.
// Which secrets exist is deliberately not shown here (reconnaissance); admins get that from POST /api/admin-health.
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  // Public on purpose (first thing to open after a deploy), but each call can cost a token exchange with Google: cap it per visitor.
  if (await overLimit(`health:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 30, 600)) return json({ error: 'rate' }, 429)
  let serviceAccount: 'ok' | 'failed' | 'missing' = 'missing'
  let serviceAccountProject = ''
  if (env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      serviceAccountProject = String((JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as { project_id?: string }).project_id ?? '')
      await accessToken(env)
      serviceAccount = 'ok'
    } catch { serviceAccount = 'failed' }
  }
  const projectMatches = Boolean(env.FIREBASE_PROJECT_ID) && (!serviceAccountProject || serviceAccountProject === env.FIREBASE_PROJECT_ID)
  return json({ serviceAccount, projectMatches })
}
