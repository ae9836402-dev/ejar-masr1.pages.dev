/**
 * Security headers for every response served by Pages Functions (see functions/_middleware.ts).
 * Static files get the same values from public/_headers, because Cloudflare does not apply _headers to Function responses and does not run Functions for static assets.
 * THE TWO MUST STAY IDENTICAL: nothing checks it for you, so when you change the policy here, change the Content-Security-Policy line in public/_headers the same way.
 *
 * The CSP is ENFORCED. It was first written from reading the code and shipped as report-only; it was then tried in a real browser (Chrome) against the built app:
 * sign-in, ad search/page, favourites, dashboard, notifications, phone reveal, the map and the service worker all ran with ZERO violations, and a control showed that an
 * outside script, an inline script, an outside connection and an outside image ARE blocked. What could not be tried in a browser: the real Google sign-in popup,
 * reCAPTCHA (App Check), image upload to Cloudinary and the payment page; their hosts are in the policy as the vendors document them.
 *
 * TO ROLL BACK if something third-party breaks: set CSP_HEADER below to 'Content-Security-Policy-Report-Only' AND the same header name in public/_headers (both, or static
 * pages and function pages will disagree). Then read the browser console: each blocked thing is named, and the fix is adding that host to the right directive.
 *
 * Cross-Origin-Opener-Policy is deliberately NOT set: "same-origin" breaks the Google sign-in popup.
 */

/** sha256 of the inline theme script in index.html (it prevents a dark-mode flash). If that script in index.html is edited, recompute with:
 *  node -e "const s=require('fs').readFileSync('index.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];console.log('sha256-'+require('crypto').createHash('sha256').update(s).digest('base64'))"
 * and put the result here AND in public/_headers; otherwise the browser blocks that script. */
const THEME_SCRIPT_HASH = "'sha256-vBxvsvGPYDDjNR9jdf4PGZGDtTdXGI5bsi7UF2K+L7k='"

/** The header that carries the policy: 'Content-Security-Policy' enforces it, 'Content-Security-Policy-Report-Only' only reports. public/_headers must use the same name. */
const CSP_HEADER = 'Content-Security-Policy'

const CSP = [
  "default-src 'self'",
  `script-src 'self' ${THEME_SCRIPT_HASH} https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://static.cloudflareinsights.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://res.cloudinary.com https://tile.openstreetmap.org https://*.basemaps.cartocdn.com https://*.googleusercontent.com",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://api.cloudinary.com https://nominatim.openstreetmap.org https://cloudflareinsights.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://apis.google.com https://www.google.com/recaptcha/ https://recaptcha.google.com https://www.youtube-nocookie.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000',
}

/** Returns a copy of the response with the security headers added (existing headers set by a handler are never overwritten). */
export function withSecurityHeaders(res: Response): Response {
  const h = new Headers(res.headers)
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!h.has(k)) h.set(k, v)
  if ((h.get('Content-Type') ?? '').includes('text/html') && !h.has(CSP_HEADER)) h.set(CSP_HEADER, CSP)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h })
}
