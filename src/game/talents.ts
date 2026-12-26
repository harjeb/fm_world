import { caOf } from './ca.ts'
import { applyTalentGrant } from './talent-caps.ts'
import { advanceTalent, createTalentAssignment, type TalentAssignment } from './talent-rules.ts'
import type { GameState, MatchRecord, Player } from './types.ts'

type Source = 'market' | 'academy'
type Entry = { source: Source; count: number; assignment: TalentAssignment }
export type TalentLedger = {
  version: 1
  season: number
  clubs: number
  marketDay?: number
  coached?: Record<string, number>
  generated: number
  academyWindow: number
  entries: Record<string, Entry>
}

type Draw = () => number

// Independent of the public match seed and of the player's generation stream.
function privateDraw(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
}

export function startTalentSeason(previous: TalentLedger | undefined, season: number, clubs: number): TalentLedger {
  if (previous && previous.season === season && previous.clubs > 0) return previous
  return {
    version: 1, season, clubs: Math.max(0, Math.min(80, clubs)),
    generated: 0, academyWindow: 0, entries: previous?.entries ?? {},
    coached: previous?.season === season ? previous.coached : undefined,
    marketDay: previous?.marketDay,
  }
}

export function talentEligible(player: Player): boolean {
  const age = player.age ?? 0
  return Number.isInteger(age) && age >= 16 && age <= 19 && !player.generation &&
    !player.starKey && !player.talentGrants?.length && player.basePositions.GK <= 0 &&
    caOf(player.baseAttrs, false) <= 220
}

// Draw without replacement. More young players and useful but fallible reports,
// without increasing the number of winners in a given cohort.
function takeWeighted(pool: Player[], draw: Draw): Player {
  const weight = (p: Player) => (20 - p.age!) * (p.talentWatch ? 3 : 1)
  let threshold = draw() * pool.reduce((sum, p) => sum + weight(p), 0)
  let index = 0
  while (index < pool.length - 1 && (threshold -= weight(pool[index])) >= 0) index++
  return pool.splice(index, 1)[0]
}

function allocate(ledger: TalentLedger, pool: Player[], amount: number, source: Source, draw: Draw): void {
  const stock = Object.values(ledger.entries)
  let top = stock.filter(e => e.count >= 3).length
  let elite = stock.filter(e => e.count === 4).length
  while (amount > 0 && pool.length) {
    const player = takeWeighted(pool, draw)
    if (ledger.entries[player.id]) continue
    const roll = draw()
    let count = roll < 0.60 ? 1 : roll < 0.88 ? 2 : roll < 0.98 ? 3 : 4
    if (count === 4 && elite >= Math.ceil(ledger.clubs / 16)) count = 3
    if (count >= 3 && top >= Math.ceil(ledger.clubs / 4)) count = 2
    const assignment = createTalentAssignment(player, count, draw)
    if (!assignment) continue
    count = assignment.talents.length
    ledger.entries[player.id] = { source, count, assignment }
    if (count >= 3) top++
    if (count === 4) elite++
    if (source === 'market') ledger.generated++
    amount--
  }
}

export function drawMarketTalents(
  ledger: TalentLedger, day: number, fresh: Player[], draw: Draw = privateDraw, hint: Draw = privateDraw,
): void {
  if (ledger.season < 7 || (ledger.marketDay ?? -Infinity) >= day) return
  ledger.marketDay = day
  const pool = fresh.filter(p => p.marketDay === day && !p.youthOrigin && talentEligible(p))
  const live = Object.values(ledger.entries).filter(e => e.source === 'market').length
  const limit = Math.ceil(ledger.clubs * 0.75)
  // Taper new supply as retained prospects accumulate, before a hard stop.
  const space = Math.max(0, limit - live)
  const chance = 0.25 * Math.min(1, space / Math.max(1, limit - Math.floor(ledger.clubs * 0.4)))
  let hits = 0
  for (const player of pool) {
    if (hint() < 0.08) player.talentWatch = true
    if (draw() < chance) hits++
  }
  const amount = Math.min(hits, Math.ceil(ledger.clubs * 0.6) - ledger.generated, space)
  allocate(ledger, pool, amount, 'market', draw)
}

export function academyWindow(clubs: number, completedRound: number): number {
  return completedRound >= 38 ? 2 : clubs > 40 && completedRound >= 19 ? 1 : 0
}

export function drawAcademyTalents(
  ledger: TalentLedger, round: number, players: Player[], draw: Draw = privateDraw,
): void {
  const window = academyWindow(ledger.clubs, round)
  if (ledger.season < 7 || window <= ledger.academyWindow || !ledger.clubs) return
  const live = Object.values(ledger.entries).filter(e => e.source === 'academy').length
  const pool = [...new Map(players.map(p => [p.id, p])).values()].filter(p => {
    const origin = p.youthOrigin
    if (!origin || origin.promotedAt === undefined || origin.talentSeason !== ledger.season ||
        origin.talentWindow === undefined || origin.talentWindow <= ledger.academyWindow ||
        origin.talentWindow > window || !talentEligible(p)) return false
    return !!origin.aiIntake || (origin.development?.targetCa ?? Infinity) <= 220
  })
  ledger.academyWindow = window
  if (live < Math.ceil(ledger.clubs * 0.15)) allocate(ledger, pool, 1, 'academy', draw)
}

export function pruneTalents(ledger: TalentLedger, live: Set<string>): void {
  for (const id of Object.keys(ledger.entries)) if (!live.has(id)) delete ledger.entries[id]
}

// The ledger is durable even when an account is temporarily offline or a loan ends.
export function syncTalentGrants(ledger: TalentLedger | undefined, players: Player[]): boolean {
  if (!ledger) return false
  let changed = false
  for (const player of players) {
    const entry = ledger.entries[player.id]
    if (!entry?.assignment) continue
    for (const grant of entry.assignment.grants) {
      if (applyTalentGrant(player, grant)) changed = true
    }
  }
  return changed
}

const officialCups = new Set(['season-community', 'season-league', 'season-champions', 'season-cross',
  'season-legend', 'season-promotion', 'season-d1-promotion'])

export function settleTalentMatch(
  ledger: TalentLedger | undefined, record: MatchRecord, home: Player[], away: Player[],
): boolean {
  if (!ledger || record.classicCupSide || !record.playerStats?.length) return false
  if (!record.isLeague && (record.mode !== 'cup' || !record.cupFixtureId || !officialCups.has(record.cupId ?? ''))) return false
  let awarded = false
  for (const [team, players] of [[record.homeId, home], [record.awayId, away]] as const) {
    for (const player of players) {
      const entry = ledger.entries[player.id]
      if (!entry?.assignment || !player.age || !entry.assignment.talents.some(t => t.status === 'pending')) continue
      const grants = advanceTalent(entry.assignment, record, team, player.age, player.id)
      if (grants.length) awarded = true
    }
  }
  return awarded
}


export function localTalentLedger(game: GameState): TalentLedger | undefined {
  if (game.shared || !game.world || game.world.seasonIndex < 7) return
  return game.localTalents = startTalentSeason(game.localTalents, game.world.seasonIndex, game.world.clubs.length)
}

export function localTalentPlayers(game: GameState): Player[] {
  return [...game.roster, ...game.aiTeams.flatMap(team => team.players),
    ...Object.values(game.world?.transferTeams ?? {}).flatMap(team => team.players),
    ...Object.values(game.aiClubs ?? {}).flatMap(ai => [...ai.signings, ...(ai.academyGraduates ?? [])]),
    ...game.freeStars, ...(game.reserveStars ?? []), ...(game.market?.listings.map(l => l.player) ?? [])]
}

export function localAcademyDraw(game: GameState, round: number): void {
  if (round !== 19 && round !== 38) return
  const ledger = localTalentLedger(game)
  if (ledger) drawAcademyTalents(ledger, round, localTalentPlayers(game))
}

export function deliverTalentNews(game: GameState, ledger: TalentLedger | undefined): boolean {
  if (!ledger) return false
  const names = new Map(game.roster.map(p => [p.id, p.name]))
  for (const loan of game.transferLedger?.activeLoans ?? []) names.set(loan.playerId, loan.playerName)
  const news = [...(game.talentNews ?? [])]
  let changed = false
  for (const [playerId, player] of names) {
    for (const grant of ledger.entries[playerId]?.assignment?.grants ?? []) {
      const id = playerId + '/' + grant.id
      if (grant.seasonIndex !== game.season.index || grant.at < game.season.startedAt || news.some(n => n.id === id)) continue
      news.push({ id, player, name: grant.name, at: grant.at })
      changed = true
    }
  }
  if (changed) game.talentNews = news.filter(n => n.at >= game.season.startedAt)
  return changed
}

export function settleLocalTalents(game: GameState, record: MatchRecord): void {
  if (game.shared || !game.localTalents) return
  const roster = (id: string) => id === 'player' ? game.roster : game.aiTeams.find(t => t.id === id)?.players ?? []
  if (settleTalentMatch(game.localTalents, record, roster(record.homeId), roster(record.awayId))) {
    syncTalentGrants(game.localTalents, localTalentPlayers(game))
    deliverTalentNews(game, game.localTalents)
  }
}
