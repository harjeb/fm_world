import type { AttrKey, GameState, Player } from '../src/game/types.ts'

function preservePlayerBreakthroughCounts(
  previous: Pick<Player, 'attrBreakthroughCounts' | 'attrBreakthroughBonus'> | undefined,
  incoming: Pick<Player, 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
): void {
  const prev = previous?.attrBreakthroughCounts
  if (prev) {
    const next = { ...incoming.attrBreakthroughCounts }
    let changed = false
    for (const [key, count] of Object.entries(prev) as [AttrKey, number][]) {
      if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue
      const cur = typeof next[key] === 'number' && Number.isFinite(next[key]) ? Math.floor(next[key]!) : 0
      if (cur < Math.floor(count)) {
        next[key] = Math.floor(count)
        changed = true
      }
    }
    if (changed) incoming.attrBreakthroughCounts = next
  }
  const prevBonus = previous?.attrBreakthroughBonus
  if (prevBonus) {
    const nextBonus = { ...incoming.attrBreakthroughBonus }
    let changed = false
    for (const [key, amount] of Object.entries(prevBonus) as [AttrKey, number][]) {
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) continue
      const cur = typeof nextBonus[key] === 'number' && Number.isFinite(nextBonus[key]) ? nextBonus[key]! : 0
      if (cur < amount) {
        nextBonus[key] = amount
        changed = true
      }
    }
    if (changed) incoming.attrBreakthroughBonus = nextBonus
  }
}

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
  incoming.proMedicalTeamTickets = previous.proMedicalTeamTickets
  incoming.attrBreakthroughBooks = previous.attrBreakthroughBooks ? { ...previous.attrBreakthroughBooks } : undefined
  incoming.cosmetics = structuredClone(previous.cosmetics)
  const prevById = new Map((previous.roster ?? []).map((player) => [player.id, player]))
  for (const player of incoming.roster ?? []) {
    preservePlayerBreakthroughCounts(prevById.get(player.id), player)
  }
  for (const [id, session] of Object.entries(incoming.training ?? {})) {
    if (!session?.candidate) continue
    preservePlayerBreakthroughCounts(previous.training?.[id]?.candidate ?? prevById.get(id), session.candidate)
  }
  const injuries = { ...incoming.injuries }
  discardHealedInjuries(injuries, healed, now)
  for (const [key, until] of Object.entries(previous.injuries ?? {})) {
    if (until > now) injuries[key] = Math.max(injuries[key] ?? 0, until)
  }
  incoming.injuries = injuries
}
