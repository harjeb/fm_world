import type { GameState, Player } from '../src/game/types.ts'
import { readStyleImprint, type StyleImprint } from '../src/game/style-imprint.ts'

/** PUT /api/game may move a player into a listing or release them. Progress comes from the
 * authoritative player, not the client copy of their old or new roster. */
export function preserveStyleImprints(previous: GameState, incoming: GameState, market: readonly Player[]): boolean {
  const known = new Map<string, StyleImprint | undefined>()
  for (const player of market) if (player.styleImprint) known.set(player.id, readStyleImprint(player.styleImprint))
  for (const player of previous.freeStars) known.set(player.id, readStyleImprint(player.styleImprint))
  for (const { player } of previous.market?.listings ?? []) known.set(player.id, readStyleImprint(player.styleImprint))
  for (const player of previous.roster) known.set(player.id, readStyleImprint(player.styleImprint))

  let changed = false
  const restore = (player: Player | undefined) => {
    if (!player || typeof player !== 'object') return
    const imprint = known.get(player.id)
    const submitted = readStyleImprint(player.styleImprint)
    if (submitted?.id !== imprint?.id || submitted?.xp !== imprint?.xp || (!imprint && Object.hasOwn(player, 'styleImprint'))) changed = true
    if (imprint) player.styleImprint = { ...imprint }
    else delete player.styleImprint
  }
  incoming.roster.forEach(restore)
  incoming.freeStars.forEach(restore)
  for (const listing of incoming.market?.listings ?? []) restore(listing?.player)
  for (const candidate of Object.values(incoming.candidates ?? {})) restore(candidate)
  for (const session of Object.values(incoming.training)) restore(session?.candidate)
  return changed
}
