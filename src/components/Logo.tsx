/** Ejar Masr emblem: the gold-ringed badge (public/logo.png, a circle on a transparent background). */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  // Small WebP copies (96px / 192px, enough for 2x screens) instead of the 512px / 71 KB PNG for a 34-38px badge.
  const src = size <= 48 ? '/logo-96.webp' : size <= 96 ? '/logo-192.webp' : '/logo.png'
  return <img src={src} alt="إيجار مصر" width={size} height={size} className={className} decoding="async" style={{ width: size, height: size, objectFit: 'contain' }} />
}
