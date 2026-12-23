/** Ejar Masr emblem: the gold-ringed badge (public/logo.png, a circle on a transparent background). */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  // Small WebP copies (76px for the 34-38px header badge = 2x screens, 192px up to 96px, then the PNG) instead of the 512px / 71 KB PNG.
  const src = size <= 38 ? '/logo-76.webp' : size <= 48 ? '/logo-96.webp' : size <= 96 ? '/logo-192.webp' : '/logo.png'
  return <img src={src} alt="إيجار مصر" width={size} height={size} className={className} decoding="async" style={{ width: size, height: size, objectFit: 'contain' }} />
}
