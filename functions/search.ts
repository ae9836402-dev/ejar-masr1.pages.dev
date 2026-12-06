import type { Env } from './_lib/env'
import { renderSearchPage } from './_lib/staticPages'

// GET /search: its own title, description and canonical, plus links into every governorate page (see _lib/staticPages.ts)
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => renderSearchPage(request, env)
