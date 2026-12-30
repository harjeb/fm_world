import { mainAttrsFor, playerEmbeddedCeilingBonus } from '../src/game/scale.ts'
import type { GameState, Player } from '../src/game/types.ts'

export function publicTalentPlayer(player: Player): Player {
  if (!player.talentGrants?.length) return player
  return {
    ...player,
    talentGrants: player.talentGrants.map(grant => Object.keys(grant.hidden).length
      ? { ...grant, hidden: {}, hiddenImproved: true }
      : grant),
  }
}

function restorePublicFields(player: Player, original?: Player): void {
  if (original?.talentWatch) player.talentWatch = true
  else delete player.talentWatch
  if (original?.talentGrants?.length) player.talentGrants = structuredClone(original.talentGrants)
  else delete player.talentGrants
  if (!original) return
  player.age = original.age
  if (!original.talentGrants?.length || !player.ceilings || !original.ceilings) return
  // Separate legitimate book gains from the server-owned personal baseline.
  for (const key of mainAttrsFor(original.basePositions.GK > 0)) {
    const before = original.ceilings[key]
    const embedded = playerEmbeddedCeilingBonus(original, key, before)
    const updated = playerEmbeddedCeilingBonus(player, key, before)
    player.ceilings[key] = before + Math.max(0, updated - embedded)
  }
}

export function preserveTalents(previous: GameState, incoming: GameState): void {
  delete incoming.localTalents
  delete incoming.chiefScoutIntel
  incoming.talentNews = previous.talentNews
  const originals = new Map([...previous.freeStars, ...previous.roster].map(p => [p.id, p]))
  for (const p of [...incoming.roster, ...(incoming.freeStars ?? []), ...(incoming.market?.listings.map(l => l.player) ?? [])]) {
    // A slim submission can reuse immutable projection objects.
    if (p && !Object.isFrozen(p) && originals.get(p.id) !== p) restorePublicFields(p, originals.get(p.id))
  }
  for (const [id, session] of Object.entries(incoming.training)) {
    if (!session?.candidate) continue
    const old = previous.training[id]
    const same = old && old.playerId === session.playerId && old.seed === session.seed && old.startedAt === session.startedAt
    restorePublicFields(session.candidate, same ? old.candidate : originals.get(session.playerId))
  }
  for (const p of Object.values(incoming.candidates ?? {})) {
    if (p) restorePublicFields(p, previous.candidates?.[p.id] ?? previous.training[p.id]?.candidate ?? originals.get(p.id))
  }
}
