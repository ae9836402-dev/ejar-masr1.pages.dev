import type { Env } from './_lib/env'
import { renderStaticPage } from './_lib/staticPages'

// GET /contact: the page's own title, description, canonical and text in the HTML (see _lib/staticPages.ts)
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => renderStaticPage('contact', request, env)
