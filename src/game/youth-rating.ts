/**
 * Stable five-star academy scale, independent of first-team cards or roster changes.
 * High tiers map cleanly by 10 CA per 0.5★:
 * 5.0★ >= 230 (cap 240), 4.5★ 220–230, 4.0★ 210–220, 3.5★ 200–210, 3.0★ 190–200;
 * lower CAs (< 190) scale smoothly across 0.5★–2.5★ for young trainees' current ability.
 */
export function youthStars(ca: number): number {
  if (!Number.isFinite(ca) || ca <= 0) return 0
  const c = ca + 1e-6
  if (c >= 230) return 5
  if (c >= 190) return 3 + Math.floor((c - 190) / 10) * 0.5
  return Math.max(0.5, Math.min(2.5, Math.floor(c / 38) * 0.5 + 0.5))
}
