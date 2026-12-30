import { localAcademyDraw, settleLocalTalents } from './talents.ts'
import type { AITeam, Fixture, GameState, MatchContext, MatchRecord, SeasonState, SeasonTableRow } from './types.ts'
import { splitSeed } from './rng.ts'
import { buildMatchEngineForGame, createMatchRecord, fixtureScorers, preparePlayerMatch, simulateAIvsAIState } from './match/setup.ts'
import {
  effectiveTemperatureConditionScale,
  homeWeatherProtection,
  matchEnvironmentPhysics,
  seasonMatchEnvironment,
  type MatchEnvironment,
} from './match/environment.ts'
import type { GameEngine } from './pes/engine.ts'
import { ENERGY_RECOVERY_PER_GAME_DAY } from './training.ts'
import { RECENT_MATCHES } from './transfer-rules.ts'
import { settleSquadEnergy, shiftEnergyClock } from './energy.ts'
import { applyConditionLoss, settleConditions, shiftConditionClock } from './condition.ts'
import { conditioningConditionLossScale, conditioningRecoveryMultiplier } from './position-complex.ts'
import { settleYouth, recordYouthMatch, shiftYouthClock } from './youth.ts'
import { settleCompletedLiveSwissMatch } from './events/draft-cup.ts'
import { BRAWL_LIVE_CUP_ID, settleCompletedBrawlLiveMatch } from './events/mutation-brawl.ts'
import { type MatchPlanId } from './pes/match-plan.ts'
import { effectiveMatchConditionFactor } from './pes/tactical-plan.ts'
import { expireOffers, localMarketClubs, pendingOffers, runLocalTransfers, withdrawCompetingAIOffers } from './transfers.ts'
import { refreshLocalFreeMarket } from './free-market.ts'
import { awardSeasonPrize } from './economy.ts'
import { awardSeasonShopPoints } from './shop.ts'
import { squadLimitError } from './market.ts'
import { AVERAGE_ROUND_GAME_DAYS, DAY_MS, GAME_DAY_MS, KICKOFF_SCHEDULE, calendarStartForSeason, latestKickoffAt, elapsedGameDays, seasonEndAt, roundsKickedOff, roundGapGameDays } from './calendar.ts'
import { worldRoundsKickedOff } from './season-cups.ts'
import { legendCupMetaById } from './data/legend-cup-teams.ts'
import { injuryUntil, recordMatchInjuries } from './injury.ts'
import { scoutMarketGraceMs } from './scouting.ts'
import { hasPreMatchRotation } from './pre-match-rotation.ts'
import { consumeAutoSubDelegation, emptyAutoSubs } from './match/management.ts'
import { applyPveResult, ensurePve } from './pve.ts'
import { recordAIMatchAchievements, syncUnlockedAchievements } from './achievements.ts'
import { awardRoundIncome, economyOf } from './economy.ts'
import {
  FFP_START_SEASON,
  ensureFfpState,
  ffpClubContext,
  ffpDeductionsForTable,
  isFfpActive,
  migrateYouthLoyalty,
  recordLeagueMatchCa,
  resolveRegisteredIds,
  rollFfpForNextSeason,
  settleGameRoundFfp,
} from './ffp.ts'
import { playerMarketValue, settleMarket } from './market.ts'
import { settleSeasonTransferLedger } from './transfer-contracts-loans.ts'
import { LOGIC_MATCH_SECONDS } from './match/time.ts'
import { advanceWorldSeason, buildLeagueFixtures, ensurePromotionPlayoff, simulateOtherDivisions, syncPlayerDivision, payWorldWages } from './world.ts'
import { runAIClubs } from './ai-club.ts'
import { recordMatchDiscipline, serveSuspensions, suspendedPlayerIds } from './discipline.ts'
import { pruneChemistry, recordMatchChemistry } from './chemistry.ts'
import { awardStyleImprintXp, ensureAIStyleImprints } from './style-imprint.ts'
import { playerFixture, roundKickoffAt } from './lineup-lock.ts'
import { beijingDayIndex } from './calendar.ts'
import { buildLeagueEnvironmentPlan, leagueRoundEnvironment } from './match/official-environment.ts'
import { extractMatchPerfs, fixtureKickoffMs, recordOfflineMatchPerfs, refreshOfflineDailyBestXI } from './daily-best-xi.ts'
import { recordAwardMatch, refreshSeasonHonours } from './season-honours.ts'
import { ensureSatisfaction, settleSatisfactionForOfficialMatch, settleSatisfactionSeasonEnd } from './satisfaction-game.ts'
import { settleStaffSeasonSalaries } from './club-staff.ts'
import { findClassicDerby, resolveDerbyInfo } from './rivalry.ts'

export { LINEUP_LOCK_MS, lineupLockState, playerFixture, roundKickoffAt } from './lineup-lock.ts'

export const PLAYER_TEAM_ID = 'player'
export const ROUNDS = 38
export { AVERAGE_ROUND_GAME_DAYS, GAME_DAY_MS } from './calendar.ts'
export { LEAGUE_REALTIME_SECONDS } from './match/time.ts'
export const LEAGUE_MATCH_SECONDS = LOGIC_MATCH_SECONDS

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function createSeason(
  seed: number,
  aiTeams: AITeam[],
  clubName: string,
  startedAt = latestKickoffAt(Date.now()),
  clockShift = 0,
  /** 旧版无世界存档的单联赛：S5 起按世界种子 + 赛季号生成固定环境排期。 */
  official?: { index?: number; worldSeed?: number; divisionId?: string },
): SeasonState {
  const ids = [PLAYER_TEAM_ID, ...aiTeams.map((team) => team.id)]
  const index = official?.index ?? 1
  const fixtures = buildLeagueFixtures(ids, startedAt, {
    playerId: PLAYER_TEAM_ID,
    shift: clockShift,
    seed: splitSeed(seed, `season-${index}-${official?.divisionId ?? 'local'}-fixtures`),
  })
  const environmentPlan = buildLeagueEnvironmentPlan({
    worldSeed: official?.worldSeed ?? seed,
    seasonIndex: index,
    divisionId: official?.divisionId ?? 'local',
  })
  const season: SeasonState = {
    index,
    round: 1,
    fixtures,
    table: [],
    finished: false,
    champion: null,
    playerFinish: null,
    seed,
    startedAt,
    gameDayMs: GAME_DAY_MS,
    roundGameDays: AVERAGE_ROUND_GAME_DAYS,
    kickoffSchedule: KICKOFF_SCHEDULE,
    ...(clockShift ? { clockShift } : {}),
    ...(environmentPlan ? { environmentPlan } : {}),
  }
  const names = new Map<string, string>([[PLAYER_TEAM_ID, clubName], ...aiTeams.map((team) => [team.id, team.name] as [string, string])])
  season.table = computeTable(ids, fixtures, names)
  return season
}

/** Finish any pending final-round settlement before starting the next season. */
export function startNextSeason(game: GameState, now = Date.now()): { ok: boolean; error?: string } {
  if (game.world) {
    const result = advanceWorldSeason(game, now)
    if (result.ok) ensurePve(game)
    return result
  }
  if (game.activeMatch || !game.season?.finished) return { ok: false, error: '赛季尚未结束或比赛进行中' }
  const season = game.season
  if (!Number.isSafeInteger(season.index) || season.index < 1 || !Number.isSafeInteger(season.index + 1) ||
      !Array.isArray(season.fixtures) || !season.fixtures.length || season.fixtures.some(f => !f || f.played !== true) ||
      !Array.isArray(game.aiTeams) || game.aiTeams.some(team => !team || typeof team.id !== 'string' || typeof team.name !== 'string') ||
      !Number.isFinite(game.seed) || !Number.isFinite(now) ||
      (game.seasonHistory !== undefined && !Array.isArray(game.seasonHistory)) ||
      (game.economy != null && (typeof game.economy !== 'object' || Array.isArray(game.economy)))) return { ok: false, error: '赛季数据无效' }
  const market = game.market
  if (market !== undefined) {
    if (!market || !Array.isArray(market.listings) || !Number.isSafeInteger(market.lastSettledRound) || market.lastSettledRound < 0 ||
        !Array.isArray(game.roster) || !Array.isArray(game.freeStars)) return { ok: false, error: '市场数据无效' }
    const ids = new Set<string>()
    for (const player of [...game.roster, ...game.freeStars]) {
      if (!player || typeof player.id !== 'string' || !player.id || ids.has(player.id)) return { ok: false, error: '市场球员无效' }
      ids.add(player.id)
    }
    for (const listing of market.listings) {
      if (!listing || !listing.player || typeof listing.player.id !== 'string' || !listing.player.id || ids.has(listing.player.id) ||
          !Number.isSafeInteger(listing.price) || listing.price <= 0 ||
          (listing.listedRound !== undefined && (!Number.isSafeInteger(listing.listedRound) || listing.listedRound <= 0)) ||
          !playerMarketValue(listing.player)) return { ok: false, error: '市场挂牌无效' }
      ids.add(listing.player.id)
    }
  }
  const seasonRank = season.playerFinish
    ?? (() => {
      const index = season.table.findIndex((row) => row.teamId === 'player')
      return index >= 0 ? index + 1 : null
    })()
  settleSatisfactionSeasonEnd(game, {
    season: season.index,
    competitionId: 'league',
    rank: seasonRank,
    promoted: seasonRank === null ? null : false,
    relegated: seasonRank === null ? null : seasonRank > season.table.length - 3,
  })
  const index = season.index + 1
  // 老的单联赛存档：新赛季从（存档时钟）最近一个开赛时间点开始，跳过的时间继续算数；时间正常向后走时游戏日历跳到下一年 11/01。
  const nextStartedAt = latestKickoffAt(now, season.clockShift)
  const next = createSeason(splitSeed(game.seed, `season-${index}`), game.aiTeams, game.clubName, nextStartedAt, season.clockShift, {
    index,
    worldSeed: game.seed,
    divisionId: season.divisionId ?? 'local',
  })
  next.index = index
  if (nextStartedAt >= season.startedAt) {
    const nextCreatedAt = calendarStartForSeason(nextStartedAt, index)
    const offseasonDelta = Math.max(0, game.createdAt - nextCreatedAt)
    game.createdAt = Math.min(game.createdAt, nextCreatedAt)
    shiftInjuries(game, offseasonDelta, now)
  }
  const economy = economyOf(game)
  settleStaffSeasonSalaries(game, index)
  awardRoundIncome(game, season.round)
  settleGameRoundFfp(game, season.round)
  if (market) settleMarket(game, season.round)
  settleSeasonTransferLedger({ game, nextSeasonIndex: index, aiTeams: game.aiTeams, aiClubs: game.aiClubs, world: game.world })
  economy.lastIncomeRound = 0
  game.ffp = rollFfpForNextSeason(game.ffp, index, false).next
  migrateYouthLoyalty(game)
  if (market) {
    market.lastSettledRound = 0
    for (const listing of market.listings) listing.listedRound = 1
  }
  ;(game.seasonHistory ??= []).push(season)
  game.season = next
  ensurePve(game)
  return { ok: true }
}

export function teamName(game: GameState, id: string): string {
  if (id === PLAYER_TEAM_ID) return game.clubName
  return game.aiTeams.find((team) => team.id === id)?.name ?? legendCupMetaById(id)?.name ?? id
}

export function teamStrength(game: GameState, id: string): number {
  if (id === PLAYER_TEAM_ID) return 3
  return game.aiTeams.find((team) => team.id === id)?.strength ?? 1
}

function computeTable(ids: string[], fixtures: Fixture[], names: Map<string, string>, deductions?: ReadonlyMap<string, number>): SeasonTableRow[] {
  const rows = new Map<string, SeasonTableRow>()
  for (const id of ids) {
    rows.set(id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 })
  }
  for (const fixture of fixtures) {
    if (!fixture.played || !fixture.score) continue
    const home = rows.get(fixture.homeId)
    const away = rows.get(fixture.awayId)
    if (!home || !away) continue
    home.played++
    away.played++
    home.gf += fixture.score.home
    home.ga += fixture.score.away
    away.gf += fixture.score.away
    away.ga += fixture.score.home
    if (fixture.score.home > fixture.score.away) {
      home.won++
      home.points += 3
      away.lost++
    } else if (fixture.score.home < fixture.score.away) {
      away.won++
      away.points += 3
      home.lost++
    } else {
      home.drawn++
      away.drawn++
      home.points++
      away.points++
    }
  }
  if (deductions?.size) {
    for (const row of rows.values()) {
      const cut = Math.min(row.points, Math.max(0, Math.round(deductions.get(row.teamId) ?? 0)))
      if (cut > 0) {
        row.points -= cut
        row.pointsDeducted = cut
      }
    }
  }
  return [...rows.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points
    const gdA = a.gf - a.ga
    const gdB = b.gf - b.ga
    if (gdB !== gdA) return gdB - gdA
    if (b.gf !== a.gf) return b.gf - a.gf
    return (names.get(a.teamId) ?? a.teamId).localeCompare(names.get(b.teamId) ?? b.teamId, 'zh-CN')
  })
}

export function updateSeasonTable(game: GameState): void {
  const ids = [PLAYER_TEAM_ID, ...game.aiTeams.map((team) => team.id)]
  const names = new Map<string, string>([[PLAYER_TEAM_ID, game.clubName], ...game.aiTeams.map((team) => [team.id, team.name] as [string, string])])
  const squadKey = game.world?.clubs.find((c) => c.id === 'player')?.squadKey
  game.season.table = computeTable(
    ids,
    game.season.fixtures,
    names,
    ffpDeductionsForTable(game.world?.ffpDeductionsByClub, squadKey, game.ffp?.pointsDeducted),
  )
  syncPlayerDivision(game)
  const allPlayed = game.season.fixtures.every((fixture) => fixture.played)
  game.season.finished = allPlayed
  if (!game.shared) refreshSeasonHonours(game.season, names)
  if (allPlayed) {
    game.season.champion = game.season.table[0]?.teamId ?? null
    game.season.playerFinish = game.season.table.findIndex((row) => row.teamId === PLAYER_TEAM_ID) + 1
    // 常规赛一结束就把升级杯算好，赛后休整期间世界页能看到赛果。
    ensurePromotionPlayoff(game)
    // 排名奖金只发一次，靠 economy.prizeSeason 去重。
    awardSeasonPrize(game)
    awardSeasonShopPoints(game)
  }
}

export function currentRoundFixtures(game: GameState): Fixture[] {
  return game.season.fixtures.filter((fixture) => fixture.round === game.season.round)
}

export function isRoundComplete(game: GameState, round = game.season.round): boolean {
  return game.season.fixtures.filter((fixture) => fixture.round === round).every((fixture) => fixture.played)
}

export function dueRound(game: GameState, now = Date.now()): number {
  // 已经开过球的轮数（每天北京时间 12:00、20:00 各一轮）；赛季开始到第一轮开赛之间也算第 1 轮。
  const played = game.world?.seasonCups ? worldRoundsKickedOff(game.world, now) : roundsKickedOff(game.season.startedAt, now, game.season.clockShift)
  return Math.min(ROUNDS + 1, Math.max(1, played))
}

export function seasonDay(game: GameState, now = Date.now()): number {
  return elapsedGameDays(game.season.startedAt, now) + 1
}

/** 当前轮的结算时刻，也就是下一轮开赛的时刻。 */
export function nextMatchdayAt(game: GameState): number {
  return roundKickoffAt(game, game.season.round + 1)
}

/** 赛后休整还要多久（按真实时间显示）。 */
export function nextSeasonCountdown(game: GameState, now = Date.now()): string {
  const diff = Math.max(0, seasonEndAt(game.season.startedAt, game.season.clockShift) - now)
  const days = Math.floor(diff / DAY_MS)
  const hours = Math.floor((diff % DAY_MS) / 3_600_000)
  const minutes = Math.floor((diff % 3_600_000) / 60_000)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分钟`
}

/** 赛季结束后是否还在赛后休整窗口里（这期间只能踢友谊赛）。 */
export function inPostseason(game: GameState, now = Date.now()): boolean {
  return game.season.finished && now < seasonEndAt(game.season.startedAt, game.season.clockShift)
}

export function matchdayCountdown(game: GameState, now = Date.now()): string {
  if (game.season.finished) return '赛季结束'
  const diff = Math.max(0, nextMatchdayAt(game) - now)
  const hours = Math.floor(diff / 3_600_000)
  const minutes = Math.floor((diff % 3_600_000) / 60_000)
  return `${hours} 小时 ${minutes} 分`
}

/**
 * 一线队和电脑球队全部球员的体能恢复结算到 at（每小时 +5，见 condition.ts）。
 * 自动补算多轮比赛时按每轮的开球时间逐轮结算，再结算到现在，所以不会把比赛之后的休息算到比赛之前。
 */
export function settleGameConditions(game: GameState, at: number): boolean {
  const gameDayMs = game.season?.gameDayMs ?? GAME_DAY_MS
  const seasonIndex = game.season?.index ?? 1
  let rested = settleConditions(
    game.roster,
    at,
    gameDayMs,
    conditioningRecoveryMultiplier(game.economy?.positionComplex, seasonIndex),
  )
  for (const team of game.aiTeams) {
    if (!team?.players?.length) continue
    const aiMult = conditioningRecoveryMultiplier(game.aiClubs?.[team.id]?.economy?.positionComplex, seasonIndex)
    if (settleConditions(team.players, at, gameDayMs, aiMult)) rested = true
  }
  const youthChanged = !game.shared && settleYouth(game, at)
  return rested || youthChanged
}

/** 电脑球队的训练精力按轮间隔补（一线队的按时间连续恢复，见 energy.ts）。体能按时间结算，不在这里。 */
function recoverAIEnergy(game: GameState, gameDays: number): void {
  for (const player of game.aiTeams.flatMap((team) => team.players)) {
    player.energy = clamp((player.energy ?? 100) + gameDays * ENERGY_RECOVERY_PER_GAME_DAY, 0, 100)
  }
}

/* ---------- 离线存档：手动把日历快进到比赛日 ---------- */

/**
 * 把存档里的时间锚点一起往前挪 delta 毫秒，存档时钟（clockShift）同时往前拨 delta。
 * 赛季起点、每场比赛的开球时间、世界日历都要同时动，否则“第 N 轮”和“第几天”会再次错开；
 * 开赛时间点按存档时钟的 12:00 / 20:00 算，所以挪完以后赛程仍然对得上。
 */
function shiftCalendar(game: GameState, delta: number): void {
  if (!Number.isFinite(delta) || delta <= 0) return
  // 当前赛季就是世界里玩家那个分区；其他分区一起挪，各挪一次。
  for (const season of new Set([game.season, ...(game.world?.divisions ?? [])])) {
    season.startedAt -= delta
    season.clockShift = (season.clockShift ?? 0) + delta
    for (const fixture of season.fixtures ?? []) {
      if (typeof fixture.kickoffAt === 'number') fixture.kickoffAt -= delta
    }
  }
  if (game.world) {
    if (typeof game.world.calendarStartAt === 'number') game.world.calendarStartAt -= delta
    else game.createdAt -= delta
    game.world.seasonStartedAt -= delta
    game.world.clockShift = (game.world.clockShift ?? 0) + delta
  } else {
    // 没有世界数据的老存档：顶栏日期回退到建档时间。
    game.createdAt -= delta
  }
}

/** 时间往前跳了多久，伤病就愈合多久（伤病存的是绝对时间）。 */
function shiftInjuries(game: GameState, delta: number, now: number): void {
  if (!game.injuries) return
  for (const [key, until] of Object.entries(game.injuries)) {
    if (!Number.isFinite(until)) continue
    if (until - delta <= now) delete game.injuries[key]
    else game.injuries[key] = until - delta
  }
}

function skipCalendar(game: GameState, delta: number, now: number): { ok: boolean; gameDays: number } {
  if (!(delta > 0)) return { ok: true, gameDays: 0 }
  const gameDays = delta / game.season.gameDayMs
  // 先把精力结算到现在（没记过时间的从现在开始记），再把时钟往回拨跳过的时长，补上这段时间的恢复。
  settleSquadEnergy(game, now)
  // 体能同理：先结算到现在，再把结算时间往回拨，跳过的这段按休息恢复。
  settleGameConditions(game, now)
  shiftCalendar(game, delta)
  if (game.classicCup?.seasonIndex === game.season.index) {
    game.classicCup.startsAt -= delta
    game.classicCup.enrollmentCloses -= delta
    game.classicCup.kickoffs = game.classicCup.kickoffs.map(at => at - delta)
  }
  shiftYouthClock(game, delta)
  if (game.chemistry) {
    for (const [key, raw] of Object.entries(game.chemistry)) {
      const pair = Object.isFrozen(raw) ? { ...raw, players: [...raw.players] as [string, string] } : raw
      pair.lastAt -= delta
      if (pair.trainingAt !== undefined) pair.trainingAt -= delta
      pair.trainingToday = 0
      if (pair !== raw) game.chemistry[key] = pair
    }
  }
  pruneChemistry(game.chemistry, now, game.season.gameDayMs)
  shiftEnergyClock(game, delta)
  shiftConditionClock([...game.roster, ...game.aiTeams.flatMap((team) => team.players)], delta)
  // 未完成的报告及市场宽限期内的报告随游戏时间推进；过期历史报告保持原样。
  for (const report of game.scoutReports ?? []) {
    if (report.readyAt <= now && !(report.source === 'market' && now < report.readyAt + scoutMarketGraceMs(game.season.gameDayMs))) continue
    report.startedAt -= delta
    report.readyAt -= delta
  }
  // 球探外派任务（进行中或 12 小时查看窗口内）同步随游戏时间推进。
  for (const exp of game.scoutExpeditions ?? []) {
    if (exp.expiresAt <= now) continue
    exp.startedAt -= delta
    exp.readyAt -= delta
    exp.expiresAt -= delta
  }
  // 报价的回复期限也按游戏日算：时间往前跳，期限跟着往前挪。
  for (const offer of game.transferOffers ?? []) {
    if (offer.status !== 'pending') continue
    offer.createdAt -= delta
    offer.expiresAt -= delta
  }
  recoverAIEnergy(game, gameDays)
  settleGameConditions(game, now)
  settleSquadEnergy(game, now)
  shiftInjuries(game, delta, now)
  return { ok: true, gameDays }
}

/**
 * 离线存档：把游戏日历快进到本轮比赛日。
 * 「跳至比赛日」用的就是它：日期、赛程、体能和伤病一起按跳过的天数推进，
 * 避免只踢了 5 轮、日历还停在第 2 天。
 */
export function skipToMatchday(game: GameState, now = Date.now()): { ok: boolean; error?: string; gameDays: number } {
  if (game.season.finished) return { ok: false, error: '赛季已经结束', gameDays: 0 }
  if (game.activeMatch) return { ok: true, gameDays: 0 }
  return skipCalendar(game, roundKickoffAt(game, game.season.round) - now, now)
}

/** 离线存档：把赛后休整快进到结束，之后就能开始下一赛季。 */
export function skipToPostseasonEnd(game: GameState, now = Date.now()): { ok: boolean; error?: string; gameDays: number } {
  if (!game.season.finished) return { ok: false, error: '常规赛还没结束', gameDays: 0 }
  if (now >= seasonEndAt(game.season.startedAt, game.season.clockShift)) return { ok: true, gameDays: 0 }
  return skipCalendar(game, seasonEndAt(game.season.startedAt, game.season.clockShift) - now, now)
}

function updateContractPromises(game: GameState, stats: MatchRecord['playerStats']): void {
  const minutes = new Map<string, number>()
  for (const stat of stats) {
    const id = stat.sourceId ?? stat.playerId.split(':').slice(1).join(':')
    minutes.set(id, stat.minutes)
  }
  for (const player of game.roster) {
    const promise = player.contract?.promise
    if (!promise) continue
    promise.eligibleRounds = (promise.eligibleRounds ?? 0) + 1
    const mins = minutes.get(player.id) ?? 0
    if (mins >= 45 || (promise.role === 'rotation' && mins > 0)) {
      promise.playedRounds = (promise.playedRounds ?? 0) + 1
    }
  }
}

function unavailablePlayerIdsAt(game: GameState, at: number): Set<string> {
  const unavailable = suspendedPlayerIds(game)
  for (const player of game.roster) if (injuryUntil(game, player, at) !== null) unavailable.add(player.id)
  return unavailable
}

/**
 * 联赛踢完一场：两队整个名单各记一笔出场分钟（没进比赛名单、没上场记 0），只留最近 20 场。
 * 俱乐部判断放不放人时看这份记录（见 transfer-rules.ts）。
 */
function recordAppearances(game: GameState, homeId: string, awayId: string, stats: MatchRecord['playerStats']): void {
  updateContractPromises(game, stats)
  const minutes = new Map<string, number>()
  for (const stat of stats) minutes.set(stat.sourceId ?? stat.playerId.split(':').slice(1).join(':'), stat.minutes)
  const squads = [homeId, awayId].map((id) => (id === PLAYER_TEAM_ID ? game.roster : game.aiTeams.find((team) => team.id === id)?.players ?? []))
  const book = (game.appearances ??= {})
  for (const squad of squads) {
    for (const player of squad) book[player.id] = [...(book[player.id] ?? []), Math.round(minutes.get(player.id) ?? 0)].slice(-RECENT_MATCHES)
  }
  // 换赛季后旧名单的人不再出现：记录太多时只留当前还在名单上的。
  if (Object.keys(book).length > 2000) {
    const present = new Set([...game.roster, ...game.aiTeams.flatMap((team) => team.players)].map((player) => player.id))
    for (const id of Object.keys(book)) if (!present.has(id)) delete book[id]
  }
}

export function applyMatchConditions(
  game: GameState,
  stats: MatchRecord['playerStats'],
  teams?: readonly [
    { matchPlan?: MatchPlanId; planConditionFactor?: number; weatherStage?: number; weatherHomeAdvantage?: boolean; positionComplex?: Partial<Record<import('./types.ts').PositionFacilityId, number>> },
    { matchPlan?: MatchPlanId; planConditionFactor?: number; weatherStage?: number; weatherHomeAdvantage?: boolean; positionComplex?: Partial<Record<import('./types.ts').PositionFacilityId, number>> },
  ],
  environment?: MatchEnvironment | null,
): void {
  const all = new Map<string, { condition: number }>()
  for (const player of game.roster) all.set(player.id, player)
  for (const team of game.aiTeams) for (const player of team.players) all.set(player.id, player)
  const envCondBase = matchEnvironmentPhysics(environment).conditionLossScale
  const homeFactor = effectiveMatchConditionFactor(teams?.[0])
    * effectiveTemperatureConditionScale(envCondBase, teams?.[0]?.weatherStage, !!teams?.[0]?.weatherHomeAdvantage)
    * conditioningConditionLossScale(teams?.[0]?.positionComplex?.conditioning ?? 0)
  const awayFactor = effectiveMatchConditionFactor(teams?.[1])
    * effectiveTemperatureConditionScale(envCondBase, teams?.[1]?.weatherStage, !!teams?.[1]?.weatherHomeAdvantage)
    * conditioningConditionLossScale(teams?.[1]?.positionComplex?.conditioning ?? 0)
  for (const stat of stats) {
    const id = stat.sourceId ?? stat.playerId.split(':').slice(1).join(':')
    const player = all.get(id)
    if (!player) continue
    // 踢满 90 分钟基准掉 70 点（见 condition.ts），叠加比赛计划体能倍率。
    applyConditionLoss(player, stat.minutes, stat.side === 'home' ? homeFactor : awayFactor)
  }
}

function settleLocalStyleImprints(game: GameState, record: MatchRecord): void {
  if (game.shared) return
  for (const side of ['home', 'away'] as const) {
    const teamId = side === 'home' ? record.homeId : record.awayId
    const own = teamId === PLAYER_TEAM_ID
    const players = own ? game.roster : game.aiTeams.find(team => team.id === teamId)?.players
    if (!players) continue
    const gains = awardStyleImprintXp(players, record, side)
    if (own && gains.length) record.styleImprintGains = gains
  }
}

export function simulateFixture(game: GameState, fixture: Fixture, auto = false, now = auto ? fixture.kickoffAt ?? Date.now() : Date.now()): MatchRecord | null {
  if (fixture.played) return null
  const homeAI = fixture.homeId === PLAYER_TEAM_ID ? null : game.aiTeams.find((team) => team.id === fixture.homeId)
  const awayAI = fixture.awayId === PLAYER_TEAM_ID ? null : game.aiTeams.find((team) => team.id === fixture.awayId)
  if (!homeAI && fixture.homeId !== PLAYER_TEAM_ID) return null
  if (!awayAI && fixture.awayId !== PLAYER_TEAM_ID) return null
  if (!game.shared) for (const ai of [homeAI, awayAI]) if (ai) ensureAIStyleImprints(ai.players, game.season.index)
  const homeWeatherStage = fixture.homeId === PLAYER_TEAM_ID
    ? game.economy?.weather ?? 1
    : game.aiClubs?.[fixture.homeId]?.economy.weather ?? 1
  const plannedEnv = leagueRoundEnvironment(game.season, fixture.round)
  const environment = plannedEnv
    ? homeWeatherProtection(plannedEnv, homeWeatherStage)
    : seasonMatchEnvironment(
      game.season.seed,
      game.season.index,
      fixture.round,
      `${fixture.homeId}-${fixture.awayId}`,
      homeWeatherStage,
    )
  const context: MatchContext = {
    isLeague: true,
    round: fixture.round,
    opponentId: fixture.homeId === PLAYER_TEAM_ID ? fixture.awayId : fixture.homeId,
    opponentName: teamName(game, fixture.homeId === PLAYER_TEAM_ID ? fixture.awayId : fixture.homeId),
    seed: splitSeed(game.season.seed, `fixture-${fixture.round}-${fixture.homeId}-${fixture.awayId}`),
    homeAway: fixture.homeId === PLAYER_TEAM_ID ? 'home' : 'away',
    durationSeconds: LEAGUE_MATCH_SECONDS,
    offside: true,
    ...(environment ? { environment } : {}),
  }
  // 旧补赛流程由调用方结算体能；启用赛前轮换时，直接调用本函数也必须按开球时的体能判断。
  if (hasPreMatchRotation(game.autoSubs ?? emptyAutoSubs())) settleGameConditions(game, now)
  const unavailableAtKickoff = unavailablePlayerIdsAt(game, now)
  const prepared = preparePlayerMatch(game, context, now)
  const engine = buildMatchEngineForGame(game, context, homeAI ?? awayAI!, now, suspendedPlayerIds(game), auto ? 2 : undefined, prepared)
  const state = engine.simulate()
  recordMatchInjuries(game, state, now, auto)
  if (game.world) recordMatchDiscipline(game, state)
  const record = createMatchRecord({ season: game.season, lineup: prepared.lineup }, state, context)
  record.createdAt = now
  settleLocalStyleImprints(game, record)
  recordYouthMatch(game, record)
  settleLocalTalents(game, record)
  recordMatchChemistry(game, record.playerStats, now, game.season.gameDayMs)
  consumeAutoSubDelegation(game.autoSubs)
  if (auto) record.autoSimulated = true
  recordLocalAIAchievements(game, record, now)
  fixture.played = true
  fixture.score = { ...record.score }
  fixture.matchId = record.id
  if (state.teams[0].derby) fixture.derbyLabel = resolveDerbyInfo(game, context.opponentId)?.label
  const tally = fixtureScorers(state)
  fixture.scorers = tally.scorers
  fixture.assisters = tally.assisters
  if (auto) fixture.autoSimulated = true
  if (!game.shared) {
    const own = { name: game.clubName, lineup: prepared.lineup, players: game.roster }
    recordAwardMatch(game.season, fixture, record, homeAI ?? own, awayAI ?? own)
  }
  if (game.world && !game.shared && game.season.tier) {
    const kickoff = fixtureKickoffMs(game.season, fixture)
    const dayIndex = beijingDayIndex(kickoff + (game.season.clockShift ?? game.world.clockShift ?? 0))
    const ownColor = game.world.clubs.find((club) => club.id === PLAYER_TEAM_ID)?.color ?? '#34d399'
    const ownTeam = { id: PLAYER_TEAM_ID, name: game.clubName, color: ownColor, formationId: prepared.lineup.formationId, lineup: prepared.lineup, players: game.roster }
    const oppTeam = (homeAI ?? awayAI)!
    recordOfflineMatchPerfs(game.world, extractMatchPerfs({
      tier: game.season.tier,
      divisionId: game.season.divisionId ?? game.season.tier,
      round: fixture.round,
      dayIndex,
      homeTeam: fixture.homeId === PLAYER_TEAM_ID ? ownTeam : oppTeam,
      awayTeam: fixture.awayId === PLAYER_TEAM_ID ? ownTeam : oppTeam,
      score: record.score,
      playerStats: record.playerStats,
    }))
  }
  applyMatchConditions(game, record.playerStats, state.teams, state.environment)
  recordAppearances(game, fixture.homeId, fixture.awayId, record.playerStats)
  ensureSatisfaction(game)
  settleSatisfactionForOfficialMatch(game, {
    matchId: record.id,
    derby: state.teams[0].derby,
    competition: 'league',
    result: record.result,
    season: record.seasonIndex ?? game.season.index,
    lockedPlayers: game.roster,
    ownSide: context.homeAway,
    stats: record.playerStats,
    unavailableIds: unavailableAtKickoff,
    availableMinutes: record.playbackSeconds ? 120 : 90,
  })
  if (isFfpActive(game.world?.seasonIndex ?? game.season.index, game.season.tier)) {
    recordLeagueMatchCa(ensureFfpState(game), fixture.round, record.playerStats, game.roster, context.homeAway)
  }
  return record
}

function recordLocalAIAchievements(game: GameState, record: MatchRecord, now: number): void {
  if (game.shared) return
  for (const id of [record.homeId, record.awayId]) {
    if (id === PLAYER_TEAM_ID) continue
    const ai = game.aiClubs?.[id]
    if (ai) recordAIMatchAchievements(ai, id, record, now)
  }
}

export function simulateAIFixturesInRound(game: GameState, round = game.season.round, now = Date.now(), historical = false): void {
  for (let i = 0; i < game.season.fixtures.length; i++) {
    let fixture = game.season.fixtures[i]
    if (fixture.round !== round || fixture.played || fixture.isPlayer) continue
    const home = game.aiTeams.find((team) => team.id === fixture.homeId)
    const away = game.aiTeams.find((team) => team.id === fixture.awayId)
    if (!home || !away) continue
    if (!game.shared) for (const ai of [home, away]) ensureAIStyleImprints(ai.players, game.season.index)
    const seed = splitSeed(game.season.seed, `ai-${round}-${fixture.homeId}-${fixture.awayId}`)
    const homeStadiumStage = game.aiClubs?.[home.id]?.economy.stadium ?? 1
    const homeWeatherStage = game.aiClubs?.[home.id]?.economy.weather ?? 1
    const awayWeatherStage = game.aiClubs?.[away.id]?.economy.weather ?? 1
    const plannedEnv = leagueRoundEnvironment(game.season, round)
    const environment = plannedEnv
      ? homeWeatherProtection(plannedEnv, homeWeatherStage)
      : seasonMatchEnvironment(
        game.season.seed,
        game.season?.index ?? 1,
        round,
        `${fixture.homeId}-${fixture.awayId}`,
        homeWeatherStage,
      )
    const state = simulateAIvsAIState(
      home,
      away,
      seed,
      LEAGUE_MATCH_SECONDS,
      game.injuries,
      now,
      suspendedPlayerIds(game),
      true,
      game.chemistry,
      game.season.gameDayMs,
      homeStadiumStage,
      game.season?.index ?? 1,
      undefined,
      environment,
      { home: homeWeatherStage, away: awayWeatherStage },
      true,
    )
    recordMatchInjuries(game, state, now, historical)
    recordMatchDiscipline(game, state)
    if (Object.isFrozen(fixture)) {
      fixture = { ...fixture }
      game.season.fixtures[i] = fixture
    }
    fixture.score = { home: state.score.home, away: state.score.away }
    fixture.played = true
    if (state.teams[0].derby) fixture.derbyLabel = findClassicDerby(home, away)?.label
    const tally = fixtureScorers(state)
    fixture.scorers = tally.scorers
    fixture.assisters = tally.assisters
    const record = createMatchRecord(game, state, {
      isLeague: true,
      round,
      opponentId: home.id,
      opponentName: home.name,
      seed,
      homeAway: 'home',
      durationSeconds: LEAGUE_MATCH_SECONDS,
      ...(environment ? { environment } : {}),
    })
    record.autoSimulated = true
    record.createdAt = now
    settleLocalTalents(game, record)
    settleLocalStyleImprints(game, record)
    if (!game.shared) recordAwardMatch(game.season, fixture, record, home, away)
    recordLocalAIAchievements(game, record, now)
    if (game.world && !game.shared && game.season.tier) {
      const kickoff = fixtureKickoffMs(game.season, fixture)
      const dayIndex = beijingDayIndex(kickoff + (game.season.clockShift ?? game.world.clockShift ?? 0))
      recordOfflineMatchPerfs(game.world, extractMatchPerfs({
        tier: game.season.tier,
        divisionId: game.season.divisionId ?? game.season.tier,
        round,
        dayIndex,
        homeTeam: home,
        awayTeam: away,
        score: record.score,
        playerStats: record.playerStats,
      }))
    }
    recordMatchChemistry(game, record.playerStats, now, game.season.gameDayMs)
    consumeAutoSubDelegation(game.autoSubs)
    applyMatchConditions(game, record.playerStats, state.teams, state.environment)
    recordAppearances(game, fixture.homeId, fixture.awayId, record.playerStats)
  }
  updateSeasonTable(game)
}

function runLocalAIClubs(game: GameState, round: number, now: number): void {
  const clubsById = new Map(localMarketClubs(game).map((club) => [club.id, club]))
  runAIClubs(game, round, now, (club, state, player) => {
    if (!pendingOffers(game).some((offer) => offer.clubId === club.id)) return
    const marketClub = clubsById.get(club.id) ?? {
      id: club.id,
      name: club.name,
      tier: game.world?.clubs.find((item) => item.id === club.id)?.tier ?? club.tier ?? 'division2',
      team: club,
      state,
    }
    withdrawCompetingAIOffers(game, marketClub, club.id, game.season.index, now, { round, boughtPlayer: player })
  })
}

/** 真实时间推进：到点的轮次自动结算，包括玩家未进行的比赛。 */
export function catchUpSeason(game: GameState, now = Date.now()): { advanced: number; records: MatchRecord[]; rested: boolean } {
  const records: MatchRecord[] = []
  // 一线队精力按时间补算（比赛进行中、赛季结束后也照常恢复）。
  settleSquadEnergy(game, now)
  // 过期的报价（4 个游戏日没回复）按拒绝处理；买方已无名额/阵容满则直接撤回。
  expireOffers(game, now, game.world && game.aiClubs ? { clubs: localMarketClubs(game), season: game.season.index, round: game.season.round } : undefined)
  // 自由市场每个游戏日补到 200 人，前几天没人要的随机球员销毁（联机由服务器补）。
  refreshLocalFreeMarket(game, now)
  if (game.activeMatch || game.season.finished) {
    pruneChemistry(game.chemistry, now, game.season.gameDayMs)
    return { advanced: 0, records, rested: settleGameConditions(game, now) }
  }
  economyOf(game)
  const target = dueRound(game, now)
  let advanced = 0
  while (game.season.round < target && !game.season.finished) {
    const round = game.season.round
    // 体能先按休息结算到这一轮开球，再踢这一轮（补算多轮时不把之后的休息提前算进来）。
    settleGameConditions(game, Math.min(now, roundKickoffAt(game, round)))
    const playerMatch = playerFixture(game, round)
    if (playerMatch && !playerMatch.played) {
      const record = simulateFixture(game, playerMatch, true, roundKickoffAt(game, round))
      if (record) records.push(record)
    }
    simulateAIFixturesInRound(game, round, roundKickoffAt(game, round), true)
    updateSeasonTable(game)
    if (!isRoundComplete(game, round)) break
    localAcademyDraw(game, round)
    const current = records.at(-1)
    awardRoundIncome(game, round, undefined, current?.round === round ? current.playerStats : undefined)
    settleMarket(game, round)
    runLocalAIClubs(game, round, now)
    // AI 互相挖人、给玩家报价（单机；联机由服务器在共享名册上做）。
    runLocalTransfers(game, round, now)
    if (game.world) {
      simulateOtherDivisions(game, round, game.seed, roundKickoffAt(game, round))
      refreshOfflineDailyBestXI(game.world, Math.max(now, roundKickoffAt(game, round)))
      payWorldWages(game, round)
    }
    serveSuspensions(game, round)
    settleGameRoundFfp(game, round)
    advanced++
    if (round < ROUNDS && !game.season.finished) {
      game.season.round = round + 1
      recoverAIEnergy(game, roundGapGameDays(game.season.startedAt, round, game.season.clockShift))
    }
    updateSeasonTable(game)
  }
  const rested = settleGameConditions(game, now)
  for (const record of records) {
    if (record.isLeague && (record.homeId === PLAYER_TEAM_ID || record.awayId === PLAYER_TEAM_ID)) game.matchHistory.unshift(record)
  }
  pruneChemistry(game.chemistry, now, game.season.gameDayMs)
  return { advanced, records, rested }
}

/** 玩家比赛结束后推进：模拟同轮剩余 AI 比赛并进入下一轮。 */
export function advanceSeasonRound(game: GameState, now = Date.now()): { ok: boolean; error?: string } {
  if (game.season.finished) return { ok: false, error: '赛季已经结束' }
  economyOf(game)
  const round = game.season.round
  const playerMatch = playerFixture(game, round)
  if (playerMatch && !playerMatch.played) return { ok: false, error: '本轮玩家比赛还未进行' }
  settleGameConditions(game, now)
  simulateAIFixturesInRound(game, round, now)
  updateSeasonTable(game)
  if (!isRoundComplete(game, round)) return { ok: false, error: '本轮仍有比赛未完成' }
  localAcademyDraw(game, round)
  awardRoundIncome(game, round)
  settleMarket(game, round)
  runLocalAIClubs(game, round, now)
  runLocalTransfers(game, round, now)
  if (game.world) {
    simulateOtherDivisions(game, round, game.seed, now)
    refreshOfflineDailyBestXI(game.world, Math.max(now, roundKickoffAt(game, round)))
    payWorldWages(game, round)
  }
  serveSuspensions(game, round)
  settleGameRoundFfp(game, round)
  if (!game.season.finished && round < ROUNDS) {
    game.season.round = round + 1
    recoverAIEnergy(game, roundGapGameDays(game.season.startedAt, round, game.season.clockShift))
  }
  updateSeasonTable(game)
  return { ok: true }
}

/** 把毫秒差写成“X 天 X 小时 / X 小时 X 分 / X 分”。 */
export function shortCountdown(ms: number): string {
  const diff = Math.max(0, ms)
  const days = Math.floor(diff / 86_400_000)
  const hours = Math.floor((diff % 86_400_000) / 3_600_000)
  const minutes = Math.floor((diff % 3_600_000) / 60_000)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分`
}

/**
 * 下一场比赛倒计时始终指向固定开球时间；到点未结算时显示“即将开赛”，
 * 本轮结算后显示下一轮开球时间。
 */
export function nextMatchCountdown(game: GameState, now = Date.now()): string {
  if (game.shared) {
    const future = game.season.fixtures.filter((fixture) => fixture.isPlayer && !fixture.played && roundKickoffAt(game, fixture.round) > now)
      .sort((a, b) => a.round - b.round)[0]
    const leagueAt = future ? roundKickoffAt(game, future.round) : Infinity
    const clubId = game.world?.clubs.find(club => club.id === 'player')?.squadKey
    const cupAt = clubId ? game.world?.seasonCups?.cups.flatMap(cup => cup.rounds.flatMap(round => round.fixtures))
      .filter(fixture => !fixture.played && fixture.kickoffAt > now && (fixture.homeId === clubId || fixture.awayId === clubId))
      .map(fixture => fixture.kickoffAt).sort((a, b) => a - b)[0] : undefined
    const next = Math.min(leagueAt, cupAt ?? Infinity)
    if (Number.isFinite(next)) return shortCountdown(next - now)
    return game.season.finished ? '赛季结束' : '结果结算中'
  }
  const fixture = playerFixture(game, game.season.round)
  if (fixture && !fixture.played) {
    const kickoff = roundKickoffAt(game, game.season.round)
    // 还没到固定开球时间时不能提前结算。
    if (now < kickoff) return shortCountdown(kickoff - now)
    return '即将开赛'
  }
  return shortCountdown(roundKickoffAt(game, Math.min(ROUNDS, game.season.round + 1)) - now)
}

/**
 * 联机：到了开赛时间还没踢的当前轮比赛由服务器自动结算（用玩家已保存的阵容 / 战术 / 自动换人），
 * 玩家下次打开页面直接看到比分。更早的轮次由 catchUpSeason 补算；有进行中的比赛时不抢。
 */
export function settleDuePlayerMatch(game: GameState, now = Date.now()): MatchRecord | null {
  if (game.activeMatch || game.season.finished) return null
  const round = game.season.round
  if (now < roundKickoffAt(game, round)) return null
  const fixture = playerFixture(game, round)
  if (!fixture || fixture.played) return null
  const record = simulateFixture(game, fixture, true, roundKickoffAt(game, round))
  if (!record) return null
  game.matchHistory.unshift(record)
  updateSeasonTable(game)
  return record
}

export function startLeagueMatch(game: GameState, now = Date.now()): { ok: boolean; error?: string; context?: MatchContext } {
  if (game.activeMatch) return { ok: false, error: '已有进行中的比赛' }
  if (game.season.finished) return { ok: false, error: '赛季已经结束' }
  const overLimit = squadLimitError(game)
  if (overLimit) return { ok: false, error: overLimit }
  if (isFfpActive(game.world?.seasonIndex ?? game.season.index, game.season.tier) && game.roster.length > 25) {
    const ffp = ensureFfpState(game)
    const regSet = new Set(resolveRegisteredIds(game.roster, ffp.registeredIds, game.lineup, ffpClubContext(game)))
    const unregistered = [...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench].filter(id => !regSet.has(id))
    if (unregistered.length > 0) return { ok: false, error: '当前联赛比赛大名单中有未进入 FFP 25 人成年注册名单的球员，请先调整注册或换下该球员' }
  }
  const fixture = playerFixture(game)
  if (!fixture) return { ok: false, error: '本轮没有你的比赛' }
  if (fixture.played) return { ok: false, error: '本轮比赛已经完成' }
  const suspended = suspendedPlayerIds(game)
  const unavailable = game.lineup.starters.find((starter) => suspended.has(starter.playerId)) ?? (game.lineup.bench.map((id) => ({ playerId: id })).find((item) => suspended.has(item.playerId)))
  if (unavailable) return { ok: false, error: '首发或替补中有停赛球员，请调整阵容' }
  const opponentId = fixture.homeId === PLAYER_TEAM_ID ? fixture.awayId : fixture.homeId
  const ai = game.aiTeams.find((team) => team.id === opponentId)
  if (!ai) return { ok: false, error: '找不到对手' }
  const homeWeatherStage = fixture.homeId === PLAYER_TEAM_ID
    ? game.economy?.weather ?? 1
    : game.aiClubs?.[fixture.homeId]?.economy.weather ?? 1
  const plannedEnv = leagueRoundEnvironment(game.season, game.season.round)
  const environment = plannedEnv
    ? homeWeatherProtection(plannedEnv, homeWeatherStage)
    : seasonMatchEnvironment(
      game.season.seed,
      game.season.index,
      game.season.round,
      `${fixture.homeId}-${fixture.awayId}`,
      homeWeatherStage,
    )
  const context: MatchContext = {
    isLeague: true,
    round: game.season.round,
    opponentId: ai.id,
    opponentName: ai.name,
    seed: splitSeed(game.season.seed, `league-${game.season.round}-${ai.id}`),
    homeAway: fixture.homeId === PLAYER_TEAM_ID ? 'home' : 'away',
    durationSeconds: LEAGUE_MATCH_SECONDS,
    offside: true,
    ...(environment ? { environment } : {}),
  }
  if (!game.shared) ensureAIStyleImprints(ai.players, game.season.index)
  // 开球前把休息恢复的体能结算到现在，再生成本场阵容，不改变保存的默认阵容。
  settleGameConditions(game, now)
  const prepared = preparePlayerMatch(game, context, now)
  const engine = buildMatchEngineForGame(game, context, ai, now, undefined, undefined, prepared)
  const kickoff = engine.serialize()
  game.activeMatch = {
    context,
    engineState: kickoff,
    instructions: [],
    lineup: structuredClone(prepared.lineup),
    startedAt: now,
    coachPausesLeft: 3,
  }
  return { ok: true, context }
}

/** 任意一支球队的友谊赛；赛季休整期间也可以约世界里的其他球队。 */
export function startChallengeAgainstTeam(
  game: GameState,
  ai: AITeam,
  seed: number,
  now = Date.now(),
  mode: MatchContext['mode'] = 'friendly',
  stage?: number,
  recordKey?: string | number,
  extra?: Partial<MatchContext>,
): { ok: boolean; error?: string; context?: MatchContext } {
  if (game.activeMatch) return { ok: false, error: '已有进行中的比赛' }
  const overLimit = squadLimitError(game)
  if (overLimit) return { ok: false, error: overLimit }
  const context: MatchContext = {
    isLeague: false,
    mode,
    ...(stage ? { stage } : {}),
    ...(recordKey !== undefined ? { recordKey } : {}),
    opponentId: ai.id,
    opponentName: ai.name,
    seed,
    homeAway: 'home',
    durationSeconds: LEAGUE_MATCH_SECONDS,
    offside: true,
    ...extra,
  }
  // 开球前把休息恢复的体能结算到现在。
  settleGameConditions(game, now)
  const engine = buildMatchEngineForGame(game, context, ai, now)
  game.activeMatch = {
    context,
    engineState: engine.serialize(),
    instructions: [],
    lineup: structuredClone(game.lineup),
    startedAt: now,
    coachPausesLeft: 3,
  }
  return { ok: true, context }
}

/** 为友谊赛生成与现有 challengeHistory 不撞车的随机种子，避免达到 40 场上限后重复复用同一种子。 */
export function nextFriendlySeed(game: GameState, prefix: string, opponentId: string, now = Date.now()): number {
  const existingSeeds = new Set<number>()
  const existingIds = new Set<string>()
  for (const rec of game.challengeHistory) {
    if (!rec) continue
    existingSeeds.add(rec.seed)
    existingIds.add(rec.id)
  }
  const baseKey = `${prefix}-${opponentId}-${game.challengeHistory.length}`
  const base = splitSeed(game.seed, baseKey)
  if (!existingSeeds.has(base) && !existingIds.has(`m-${base}-C`)) return base

  const stamp = Math.floor(now)
  for (let attempt = 1; attempt <= 64; attempt++) {
    const candidate = splitSeed(game.seed, `${baseKey}-${stamp}-${attempt}`)
    if (!existingSeeds.has(candidate) && !existingIds.has(`m-${candidate}-C`)) return candidate
  }
  return splitSeed(base, `fallback-${stamp}-${Math.random()}`)
}

export function startChallenge(game: GameState, aiId: string, now = Date.now()): { ok: boolean; error?: string; context?: MatchContext } {
  if (game.activeMatch) return { ok: false, error: '已有进行中的比赛' }
  const overLimit = squadLimitError(game)
  if (overLimit) return { ok: false, error: overLimit }
  const ai = game.aiTeams.find((team) => team.id === aiId)
  if (!ai) return { ok: false, error: '找不到对手' }
  const context: MatchContext = {
    isLeague: false,
    mode: 'friendly',
    opponentId: ai.id,
    opponentName: ai.name,
    seed: nextFriendlySeed(game, 'friendly', ai.id, now),
    homeAway: 'home',
    durationSeconds: LEAGUE_MATCH_SECONDS,
    offside: true,
  }
  // 开球前把休息恢复的体能结算到现在。
  settleGameConditions(game, now)
  const engine = buildMatchEngineForGame(game, context, ai, now)
  game.activeMatch = {
    context,
    engineState: engine.serialize(),
    instructions: [],
    lineup: structuredClone(game.lineup),
    startedAt: now,
    coachPausesLeft: 3,
  }
  return { ok: true, context }
}

export function finishActiveMatch(game: GameState, engine: GameEngine, now = Date.now()): MatchRecord | null {
  const active = game.activeMatch
  if (!active) return null
  const state = engine.serialize()
  if (!state.finished) return null
  economyOf(game)
  const unavailableAtKickoff = active.context.isLeague ? unavailablePlayerIdsAt(game, active.startedAt) : new Set<string>()
  if (active.context.isLeague) recordMatchInjuries(game, state, active.startedAt, true)
  const record = createMatchRecord({ season: game.season, lineup: active.lineup ?? game.lineup }, state, active.context)
  record.createdAt = active.startedAt
  if (record.isLeague && game.season.fixtures.some(fixture => fixture.isPlayer && fixture.round === (record.round ?? game.season.round) && !fixture.played)) {
    settleLocalStyleImprints(game, record)
  }
  recordYouthMatch(game, record)
  settleLocalTalents(game, record)
  recordMatchChemistry(game, record.playerStats, now, game.season.gameDayMs)
  consumeAutoSubDelegation(game.autoSubs)
  // 只有联赛扣体能：挑战里的比赛（友谊赛、单场挑战、世界挑战）都不扣。
  if (active.context.isLeague) applyMatchConditions(game, record.playerStats, state.teams, state.environment)
  if (active.context.isLeague) {
    consumeAutoSubDelegation(game.autoSubs)
    const home = active.context.homeAway === 'home' ? PLAYER_TEAM_ID : active.context.opponentId
    recordAppearances(game, home, home === PLAYER_TEAM_ID ? active.context.opponentId : PLAYER_TEAM_ID, record.playerStats)
    ensureSatisfaction(game)
    settleSatisfactionForOfficialMatch(game, {
      matchId: record.id,
      derby: state.teams[0].derby,
      competition: 'league',
      result: record.result,
      season: record.seasonIndex ?? game.season.index,
      lockedPlayers: game.roster,
      ownSide: active.context.homeAway,
      stats: record.playerStats,
      unavailableIds: unavailableAtKickoff,
      availableMinutes: record.playbackSeconds ? 120 : 90,
    })
    if (isFfpActive(game.world?.seasonIndex ?? game.season.index, game.season.tier)) {
      recordLeagueMatchCa(ensureFfpState(game), active.context.round ?? game.season.round, record.playerStats, game.roster, active.context.homeAway)
    }
    const round = active.context.round ?? game.season.round
    const fixture = game.season.fixtures.find((item) => item.round === round && item.isPlayer)
    if (fixture) {
      if (!fixture.played) recordLocalAIAchievements(game, record, now)
      fixture.played = true
      fixture.score = { ...record.score }
      fixture.matchId = record.id
      if (state.teams[0].derby) fixture.derbyLabel = resolveDerbyInfo(game, active.context.opponentId)?.label
      const tally = fixtureScorers(state)
      fixture.scorers = tally.scorers
      fixture.assisters = tally.assisters
      if (!game.shared) {
        const own = { name: game.clubName, lineup: active.lineup ?? game.lineup, players: game.roster }
        const opp = game.aiTeams.find(team => team.id === active.context.opponentId)
        if (opp) recordAwardMatch(game.season, fixture, record, fixture.homeId === PLAYER_TEAM_ID ? own : opp, fixture.awayId === PLAYER_TEAM_ID ? own : opp)
      }
      if (game.world && !game.shared && game.season.tier) {
        const kickoff = fixtureKickoffMs(game.season, fixture)
        const dayIndex = beijingDayIndex(kickoff + (game.season.clockShift ?? game.world.clockShift ?? 0))
        const lineup = active.lineup ?? game.lineup
        const ownColor = game.world.clubs.find((club) => club.id === PLAYER_TEAM_ID)?.color ?? '#34d399'
        const ownTeam = { id: PLAYER_TEAM_ID, name: game.clubName, color: ownColor, formationId: lineup.formationId, lineup, players: game.roster }
        const oppTeam = game.aiTeams.find((team) => team.id === active.context.opponentId)
        if (oppTeam) {
          recordOfflineMatchPerfs(game.world, extractMatchPerfs({
            tier: game.season.tier,
            divisionId: game.season.divisionId ?? game.season.tier,
            round,
            dayIndex,
            homeTeam: fixture.homeId === PLAYER_TEAM_ID ? ownTeam : oppTeam,
            awayTeam: fixture.awayId === PLAYER_TEAM_ID ? ownTeam : oppTeam,
            score: record.score,
            playerStats: record.playerStats,
          }))
        }
      }
    }
    game.matchHistory = [record, ...game.matchHistory.filter((item) => item.id !== record.id)]
    simulateAIFixturesInRound(game, round, active.startedAt, true)
    updateSeasonTable(game)
    if (game.world) {
      simulateOtherDivisions(game, round, game.seed, now)
      refreshOfflineDailyBestXI(game.world, Math.max(now, roundKickoffAt(game, round)))
      recordMatchDiscipline(game, state)
    }
    if (isRoundComplete(game, round)) {
      localAcademyDraw(game, round)
      awardRoundIncome(game, round)
      settleMarket(game, round)
      if (!game.shared) runLocalAIClubs(game, round, now)
      if (game.world) payWorldWages(game, round)
      serveSuspensions(game, round)
      settleGameRoundFfp(game, round)
      if (!game.season.finished && round < ROUNDS) {
        game.season.round = round + 1
        recoverAIEnergy(game, roundGapGameDays(game.season.startedAt, round, game.season.clockShift))
      }
      updateSeasonTable(game)
    }
  } else {
    game.challengeHistory = [record, ...game.challengeHistory.filter((item) => item.id !== record.id)]
    if (active.context.cupId === 'season-event-draft' && active.context.cupFixtureId && game.seasonEvents?.draft) {
      const tally = fixtureScorers(state)
      settleCompletedLiveSwissMatch(
        game,
        game.seasonEvents.draft,
        record.id,
        active.context.cupFixtureId,
        record.score,
        tally.scorers,
      )
    } else if (active.context.cupId === BRAWL_LIVE_CUP_ID) {
      settleCompletedBrawlLiveMatch(game, record, now)
    } else {
      applyPveResult(game, record, active.context)
    }
  }
  game.activeMatch = undefined
  if (active.context.isLeague && !game.shared && record.round && isRoundComplete(game, record.round)) runLocalTransfers(game, record.round, now)
  syncUnlockedAchievements(game)
  return record
}

export function seasonRoundLabel(game: GameState): string {
  if (game.season.finished) return '赛季结束'
  return `第 ${game.season.round} / ${ROUNDS} 轮`
}

export function fixtureLabel(game: GameState, fixture: Fixture): string {
  return `${teamName(game, fixture.homeId)} vs ${teamName(game, fixture.awayId)}${fixture.played && fixture.score ? ` · ${fixture.score.home}:${fixture.score.away}` : ''}`
}
