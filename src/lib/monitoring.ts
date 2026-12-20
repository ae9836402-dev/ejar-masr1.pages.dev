// Error reporting with Sentry (free "Developer" plan: 5,000 errors per month).
// - Does NOTHING unless the build has VITE_SENTRY_DSN, and only in the production build (never in dev or in CI).
// - Sentry is downloaded AFTER the page has loaded and the browser is idle, so it cannot slow the first paint or lower the PageSpeed score.
// - Errors that happen before Sentry is ready are kept (at most 10) and sent as soon as it is.
// - Privacy (Sentry sends no personal data unless asked to): no cookies, no IP, no session replay, no performance tracing, no console logs, and the address is sent without ?query and #hash.

type SentryModule = typeof import('./sentryClient')

const DSN = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim()
const MAX_QUEUE = 10

let sentry: SentryModule | null = null
let started = false
const queue: unknown[] = []

const enabled = (): boolean => import.meta.env.PROD && !!DSN
const stripUrl = (u: string | undefined): string | undefined => u?.split('?')[0].split('#')[0]

/** Sends an error to Sentry (used by the ErrorBoundary). Safe to call anywhere: it does nothing when reporting is off. */
export function reportError(error: unknown, context?: Record<string, unknown>): void {
  if (!enabled()) return
  if (sentry) { sentry.captureException(error, context ? { extra: context } : undefined); return }
  if (queue.length < MAX_QUEUE) queue.push(error)
}

const early = (e: ErrorEvent | PromiseRejectionEvent): void => reportError('reason' in e ? e.reason : (e.error ?? e.message))

async function load(): Promise<void> {
  const S = await import('./sentryClient')
  S.init({
    dsn: DSN,
    environment: 'production',
    // Errors only. No tracing and no replay: they use the free quota fast and they record more about visitors.
    tracesSampleRate: 0,
    maxBreadcrumbs: 20,
    // Only errors from our own scripts (not Google/reCAPTCHA scripts or browser extensions).
    allowUrls: [window.location.origin],
    denyUrls: [/^chrome-extension:\/\//i, /^moz-extension:\/\//i, /^safari-(web-)?extension:\/\//i],
    // Noise that is not a bug in the site: slow/offline phones, browser quirks, and the stale-tab case ErrorBoundary already fixes by reloading.
    ignoreErrors: [
      'ResizeObserver loop',
      'Non-Error promise rejection captured',
      /Failed to fetch/i, /NetworkError/i, /Load failed/i, /network-request-failed/i,
      /dynamically imported module/i, /Importing a module script failed/i, /Loading chunk/i,
    ],
    beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
    beforeSend(event) {
      if (event.request) {
        event.request.url = stripUrl(event.request.url)
        delete event.request.query_string
        delete event.request.cookies
      }
      for (const b of event.breadcrumbs ?? []) {
        const d = b.data as Record<string, unknown> | undefined
        if (d && typeof d.to === 'string') d.to = stripUrl(d.to)
        if (d && typeof d.from === 'string') d.from = stripUrl(d.from)
        if (d && typeof d.url === 'string') d.url = stripUrl(d.url)
      }
      return event
    },
  })
  sentry = S
  window.removeEventListener('error', early)
  window.removeEventListener('unhandledrejection', early)
  for (const e of queue.splice(0)) S.captureException(e)
}

/** Call once at startup (src/main.tsx). */
export function initMonitoring(): void {
  if (!enabled() || started) return
  started = true
  window.addEventListener('error', early)
  window.addEventListener('unhandledrejection', early)
  const start = (): void => {
    const go = (): void => { load().catch(() => undefined) }
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(go, { timeout: 4000 })
    else setTimeout(go, 2000)
  }
  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start, { once: true })
}
