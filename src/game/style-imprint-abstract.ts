import { FORMATIONS } from './data/formations.ts'
import { hashString } from './rng.ts'
import { ensureAIStyleImprints, STYLE_IMPRINT_MAX_XP, STYLE_IMPRINT_SEASON, styleImprintRoute } from './style-imprint.ts'
import type { AITeam, Player, WorldState } from './types.ts'

/** Rehydrate the compact away-division ledger without mutating generated/cached player data. */
export function applyAbstractStyleImprint(world: Pick<WorldState, 'abstractStyleImprints'>, player: Player): Player {
  const imprint = world.abstractStyleImprints?.[player.id]
  if (!imprint || (player.styleImprint && (player.styleImprint.id !== imprint.id || player.styleImprint.xp >= imprint.xp))) return player
  return { ...player, styleImprint: { ...imprint } }
}

/** An abstract fixture has no action stream. Project deterministic starters/rotation minutes only. */
export function progressAbstractStyleImprints(world: Pick<WorldState, 'seasonIndex' | 'abstractStyleImprints'>, team: AITeam, round: number): void {
  if (world.seasonIndex < STYLE_IMPRINT_SEASON) return
  const ledger = (world.abstractStyleImprints ??= {})
  const slots = new Map(FORMATIONS[team.lineup.formationId].slots.map(s => [s.id, s.position]))
  const starters = new Map(team.lineup.starters.map(p => [p.playerId, slots.get(p.slotId)]))
  const players = new Map(team.players.map(p => [p.id, p]))
  const keeperId = team.lineup.starters.find(p => slots.get(p.slotId) === 'GK')?.playerId
  const rotates = (id: string) => (round + hashString(id)) % 6 === 0
  const backupKeeper = keeperId && rotates(keeperId) ? team.lineup.bench.find(id => (players.get(id)?.positions.GK ?? 0) > 0) : undefined
  const outfieldBench = team.lineup.bench.filter(id => players.get(id)?.positions.GK === 0).sort((a, b) => hashString(a) - hashString(b))
  const offset = outfieldBench.length ? round % outfieldBench.length : 0
  const usedBench = new Set([...outfieldBench.slice(offset), ...outfieldBench.slice(0, offset)].slice(0, 4))
  for (const player of team.players) {
    let copy = applyAbstractStyleImprint(world, player)
    if (!copy.styleImprint) {
      copy = { ...copy }
      ensureAIStyleImprints([copy], world.seasonIndex)
    }
    const imprint = copy.styleImprint
    if (!imprint) continue
    const keeper = styleImprintRoute(imprint.id).keeper
    const starter = starters.get(player.id)
    // Regular starters rotate one round out of six; four bench outfielders see 5–44 minutes.
    const delta = starter !== undefined ? (keeper === (starter === 'GK') && !rotates(player.id) ? 8 : 0)
      : keeper && backupKeeper === player.id ? 8 : !keeper && usedBench.has(player.id) ? 5 : 0
    const xp = Math.min(STYLE_IMPRINT_MAX_XP, imprint.xp + delta)
    if (ledger[player.id]?.id !== imprint.id || ledger[player.id].xp !== xp) ledger[player.id] = { id: imprint.id, xp }
  }
}
