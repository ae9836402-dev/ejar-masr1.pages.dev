import { DEFAULT_SITE_URL } from '../../src/lib/brand'

export interface Env {
  ASSETS: Fetcher
  FIREBASE_PROJECT_ID: string
  FIREBASE_SERVICE_ACCOUNT: string
  CLOUDINARY_CLOUD_NAME: string
  CLOUDINARY_API_KEY: string
  CLOUDINARY_API_SECRET: string
  SITE_URL?: string
  /** Optional, comma-separated previous domains (e.g. "old.example.com,https://other.pages.dev"): links to them inside articles are shown with the current domain. */
  OLD_SITE_URLS?: string
  /** Optional: model tried once when AI_MODEL is overloaded (503/429/500). Default for Gemini: gemini-2.5-flash. */
  AI_FALLBACK_MODEL?: string
  /** Model for the sourced-research step (Gemini + Google Search). Default gemini-2.5-flash. */
  AI_RESEARCH_MODEL?: string
  PAYMOB_SECRET_KEY?: string
  PAYMOB_PUBLIC_KEY?: string
  PAYMOB_INTEGRATION_IDS?: string // comma-separated card/wallet integration ids
  PAYMOB_HMAC_SECRET?: string
  /** Optional: IndexNow key (8-128 letters/digits/dashes). Enables instant "new page" pings to Bing/Yandex and serves /indexnow-key.txt. */
  INDEXNOW_KEY?: string
  /** Secret: 32 random bytes in base64 (`openssl rand -base64 32`). Encrypts ID photos at rest; without it new ID submissions are refused. */
  ID_ENC_KEY?: string
  CRON_SECRET?: string // protects POST /api/sweep (daily job)
  AD_LIMIT_ENFORCEMENT?: string // 'off' stops the daily job from hiding ads above a member's plan limit (anything else = on)
  /** Optional: extra secret text mixed into the one-way network fingerprints of the invitation system (falls back to FIREBASE_PROJECT_ID). Changing it only resets "same network" detection. */
  REFERRAL_SALT?: string
  /** Phone notifications (Web Push). Generate the pair once with `node scripts/generate-vapid.mjs`. The public key is not secret; the private key is. Without them push is simply off. */
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  /** Optional contact the push services can reach if we misbehave: `mailto:you@example.com` or the site address. Defaults to the site address. */
  VAPID_SUBJECT?: string
  RESEND_API_KEY?: string // transactional email (resend.com free tier)
  EMAIL_FROM?: string // e.g. "إيجار مصر <noreply@your-domain.com>"
  ANTHROPIC_API_KEY?: string // article writer (Claude): best Arabic quality, pay per use
  GEMINI_API_KEY?: string // article writer (Google Gemini): has a free tier
  PEXELS_API_KEY?: string // free stock photos for articles (pexels.com/api, free key). Without it articles simply get no stock photos
  AI_PROVIDER?: string // 'anthropic' | 'gemini' (default: whichever key is set, Gemini first)
  AI_MODEL?: string
  /** Optional, Gemini only: how much the model may "think" before answering. A level name (minimal | low | medium | high) or a token budget number (0 = off). Unset = the model's own default. */
  AI_THINKING?: string
  /** Optional: seconds to wait for the AI to write one article (default 85, allowed 30-280). Raise it for slower, higher-quality models. */
  AI_TIMEOUT_SECONDS?: string
}
/**
 * Public address of the site. Tolerates a SITE_URL typed without "https://" (e.g. "ejar-masr1.pages.dev") or with a trailing slash:
 * a scheme-less value used to produce an invalid "Sitemap:" line in robots.txt and broken canonical / Open Graph URLs.
 */
export const siteUrl = (env: Env): string => {
  const raw = (env.SITE_URL ?? '').trim().replace(/\/+$/, '')
  if (!raw) return DEFAULT_SITE_URL
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

/** Every address the site used to have: the built-in default plus OLD_SITE_URLS. Used to keep old links inside articles pointing at the current domain. */
export const previousSiteUrls = (env: Env): string[] => [DEFAULT_SITE_URL, ...(env.OLD_SITE_URLS ?? '').split(',')].map((x) => x.trim()).filter(Boolean)
