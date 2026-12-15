/** Small browser checks shared by the "install the site" banner and the phone-notification settings (one definition, so they can never disagree). */

/** iPhone / iPad (including iPadOS, which reports itself as a Mac with a touch screen). */
export const isIos = (): boolean => typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

/** Opened as an installed app (home-screen icon) rather than in a browser tab. */
export const isStandalone = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as Navigator & { standalone?: boolean }).standalone === true)
