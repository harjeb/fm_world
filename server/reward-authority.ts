import type { GameState } from '../src/game/types.ts'

/** Shared matches may have copied an injury into other accounts before it was treated. */
export function discardHealedInjuries(
  injuries: GameState['injuries'],
  healed: Readonly<Record<string, number>> | undefined,
  now: number,
  current?: Readonly<Record<string, number>>,
): boolean {
  if (!injuries || !healed) return false
  let changed = false
  for (const [key, until] of Object.entries(healed)) {
    const saved = injuries[key]
    if (until > now && saved !== undefined && saved <= until && saved !== current?.[key]) {
      delete injuries[key]
      changed = true
    }
  }
  return changed
}

export function preserveRewardAuthority(previous: GameState, incoming: GameState, now: number, healed?: Readonly<Record<string, number>>): void {
  incoming.shop = structuredClone(previous.shop)
  incoming.youthEliteGuidanceTickets = previous.youthEliteGuidanceTickets
  incoming.youthRefreshTickets = previous.youthRefreshTickets
  incoming.minorInjuryHealTickets = previous.minorInjuryHealTickets
  incoming.cosmetics = structuredClone(previous.cosmetics)
  const injuries = { ...incoming.injuries }
  discardHealedInjuries(injuries, healed, now)
  for (const [key, until] of Object.entries(previous.injuries ?? {})) {
    if (until > now) injuries[key] = Math.max(injuries[key] ?? 0, until)
  }
  incoming.injuries = injuries
}
