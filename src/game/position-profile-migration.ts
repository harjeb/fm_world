import type { GameState, Player, PlayerCard } from './types.ts'
import {
  DETAILED_POSITIONS,
  migrateGamePositions,
  migratePlayerPositions,
  normalizePitchPosition,
  readDetailedPositions,
} from './detailed-positions.ts'
import {
  backfillNaturalPlayer,
  naturalPositionProfile,
  normalizeSavedProfile,
  withPositionFloors,
  type PositionProfile,
} from './natural-positions.ts'

/** Explicit live-storage allowlist; never traverse active matches, PvE/cup snapshots or historical lineups. */
export function livePositionPlayers(game: GameState, options?: { skipFrozenShared?: boolean }): Player[] {
  const skipFrozen = options?.skipFrozenShared === true
  const aiPlayers = game.aiTeams.flatMap(t => (skipFrozen && t && Object.isFrozen(t)) ? [] : (t?.players ?? []))
  const reservePlayers = (skipFrozen && game.reserveStars && Object.isFrozen(game.reserveStars)) ? [] : (game.reserveStars ?? [])
  return [
    ...game.roster, ...aiPlayers, ...game.freeStars, ...reservePlayers,
    ...(game.market?.listings ?? []).map(l => l.player),
    ...Object.values(game.training ?? {}).map(s => s?.candidate), ...Object.values(game.candidates ?? {}),
    ...Object.values(game.aiClubs ?? {}).flatMap(c => c.signings ?? []),
    ...Object.values(game.world?.transferTeams ?? {}).flatMap(t => t?.players ?? []),
    ...(game.youth?.members ?? []).map(m => m.player), ...(game.youth?.intake.candidates ?? []).map(m => m.player),
  ].filter((p): p is Player => !!p?.positions)
}

/** Also restores server-owned profile metadata after ordinary browser saves, without erasing training gains. */
export function preservePositionProfiles(previous: GameState, incoming: GameState): void {
  const profiles = new Map<string, PositionProfile>()
  for (const player of livePositionPlayers(previous)) {
    const normalized = normalizeSavedProfile(player.positionProfile, (player.basePositions ?? player.positions).GK > 0, player)
    if (normalized) profiles.set(player.id, normalized)
  }
  for (const player of livePositionPlayers(incoming, { skipFrozenShared: true })) {
    const profile = profiles.get(player.id)
    if (profile) player.positionProfile = structuredClone(profile)
    else delete player.positionProfile
  }
}

export function migrateLivePlayerPositions(player: Player): boolean {
  const current = readDetailedPositions(player)
  const base = readDetailedPositions({ positions: player.basePositions ?? player.positions, detailedPositions: player.baseDetailedPositions, foot: player.foot, style: player.style })
  let changed = migratePlayerPositions(player)
  const nextCurrent = withPositionFloors(player.positions, player.detailedPositions, current)
  const nextBase = withPositionFloors(player.basePositions ?? player.positions, player.baseDetailedPositions, base)
  if (JSON.stringify(nextCurrent) !== JSON.stringify(player.detailedPositions ?? {})) { player.detailedPositions = nextCurrent; changed = true }
  if (JSON.stringify(nextBase) !== JSON.stringify(player.baseDetailedPositions ?? {})) { player.baseDetailedPositions = nextBase; changed = true }
  return backfillNaturalPlayer(player) || changed
}

/** 将旧版 FM 位置键从青训计划、显示位置偏好与阵容边界覆盖中平滑迁移到实况 13 位置。 */
function migrateAuxiliaryPositionKeys(game: GameState): boolean {
  let changed = false
  if (game.playerDisplayPositions) {
    const next: typeof game.playerDisplayPositions = {}
    for (const [id, raw] of Object.entries(game.playerDisplayPositions)) {
      const mapped = normalizePitchPosition(raw)
      if (mapped) {
        next[id] = mapped
        if (mapped !== raw) changed = true
      } else {
        changed = true
      }
    }
    if (changed) game.playerDisplayPositions = next
  }
  if (game.youth) {
    const rec = normalizePitchPosition(game.youth.recruitPosition)
    if (rec && rec !== game.youth.recruitPosition) {
      game.youth.recruitPosition = rec
      changed = true
    }
    for (const member of [...game.youth.members, ...game.youth.intake.candidates]) {
      const p0 = normalizePitchPosition(member.plan?.position)
      if (p0 && p0 !== member.plan.position) { member.plan.position = p0; changed = true }
      for (const entry of member.plans ?? []) {
        const mapped = normalizePitchPosition(entry.plan?.position)
        if (mapped && mapped !== entry.plan.position) { entry.plan.position = mapped; changed = true }
      }
      for (const entry of member.growth ?? []) {
        const mapped = normalizePitchPosition(entry.plan?.position)
        if (mapped && mapped !== entry.plan.position) { entry.plan.position = mapped; changed = true }
      }
    }
  }
  return changed
}

export function migratePositionProfiles(game: GameState, trustedStored = true): boolean {
  let changed = migrateAuxiliaryPositionKeys(game)
  const players = livePositionPlayers(game, { skipFrozenShared: true })
  // Preserve effective legacy values even when schema-v2 inference would otherwise lower an absent entry.
  const before = new Map(players.map(p => [p, {
    current: readDetailedPositions(p),
    base: readDetailedPositions({ positions: p.basePositions ?? p.positions, detailedPositions: p.baseDetailedPositions, foot: p.foot, style: p.style }),
  }]))
  const oldCards = new Map((game.cards ?? []).filter(c => c.positions).map(c => [c, readDetailedPositions(c)]))
  if (migrateGamePositions(game, { skipFrozenShared: true })) changed = true
  const profileById = new Map<string, PositionProfile>()
  // Prefer roster identities over auxiliary copies, and explicit academy intake roles over generic fallbacks.
  // A browser PUT already received the server's saved profiles; only trusted storage may refresh
  // curated profiles from the player's identity fields.
  for (const player of [...players].reverse()) {
    const isGk = (player.basePositions ?? player.positions).GK > 0
    const normalized = normalizeSavedProfile(player.positionProfile, isGk, player)
    if (normalized) profileById.set(player.id, trustedStored ? naturalPositionProfile(player) : normalized)
  }
  for (const member of [...(game.youth?.members ?? []), ...(game.youth?.intake.candidates ?? [])]) {
    if (!profileById.has(member.player.id)) {
      const intake = member.growth[0]?.plan ?? member.plans[0]?.plan ?? member.plan
      const intakePos = normalizePitchPosition(intake?.position)
      profileById.set(member.player.id, naturalPositionProfile(member.player, intakePos))
    }
  }
  for (const player of players) if (!profileById.has(player.id)) profileById.set(player.id, naturalPositionProfile(player))
  for (const player of players) {
    const old = before.get(player)!
    const current = withPositionFloors(player.positions, player.detailedPositions, old.current)
    const base = withPositionFloors(player.basePositions ?? player.positions, player.baseDetailedPositions, old.base)
    if (JSON.stringify(player.detailedPositions ?? {}) !== JSON.stringify(current)) { player.detailedPositions = current; changed = true }
    if (JSON.stringify(player.baseDetailedPositions ?? {}) !== JSON.stringify(base)) { player.baseDetailedPositions = base; changed = true }
    if (backfillNaturalPlayer(player, profileById.get(player.id)!)) changed = true
  }
  for (const card of game.cards ?? []) {
    const profile = profileById.get(card.playerId)
    if (!profile || !card.positions) continue
    let detail = withPositionFloors(card.positions, card.detailedPositions, oldCards.get(card) ?? {})
    detail = withPositionFloors(card.positions, detail, profile.floors)
    if (JSON.stringify(detail) !== JSON.stringify(card.detailedPositions ?? {}) || card.detailedPositionsVersion !== 2) {
      card.detailedPositions = detail
      card.detailedPositionsVersion = 2
      changed = true
    }
  }
  const cards = new Map((game.cards ?? []).map(c => [c.id, c]))
  for (const player of players) {
    const card: PlayerCard | undefined = player.equippedCardId ? cards.get(player.equippedCardId) : undefined
    if (!card || card.playerId !== player.id) continue
    // Trusted old storage may have a divergent equipped copy: preserve positions from both.
    // A browser PUT must NOT inject live-copy increases into a canonical immutable card.
    if (trustedStored) {
      const union = withPositionFloors(card.positions, card.detailedPositions, readDetailedPositions(player))
      if (JSON.stringify(union) !== JSON.stringify(card.detailedPositions ?? {})) { card.detailedPositions = union; changed = true }
    }
    if (DETAILED_POSITIONS.some(pos => readDetailedPositions(player)[pos] !== readDetailedPositions(card)[pos])) {
      player.detailedPositions = { ...card.detailedPositions }
      player.detailedPositionsVersion = 2
      changed = true
    }
  }
  return changed
}
