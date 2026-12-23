import { unlockClubTitle, unlockKitDecal, unlockKitPattern, type KitDecalId, type KitPatternId } from './club-cosmetics.ts'
import { caOf } from './ca.ts'
import { achievementCeilingBonus, syncCupCeilingSessions } from './cup-rewards.ts'
import { ACHIEVEMENT_CEILING_BONUSES, achievementCeilingBonusFromClaims, MAX_ACHIEVEMENT_CEILING_BONUS } from './data/achievement-rewards.ts'
import { KIT_ACHIEVEMENTS } from './data/kit-achievements.ts'
import { ACHIEVEMENT_KIT_REWARDS } from './data/kit-rewards.ts'
import { CLASSIC_LEGEND_TEAMS, LEGEND_TEAMS, isHighLegendTier } from './data/legend-teams.ts'
import { availableFacilityIds, awardFans, economyOf, facilityLevel } from './economy.ts'
import {
  PREDICTION_ACHIEVEMENT_FIRST_SWEEP,
  PREDICTION_ACHIEVEMENT_MASTER_SWEEP,
  PREDICTION_ACHIEVEMENT_PERFECT_SWEEP,
  PREDICTION_MASTER_SWEEP_TARGET,
  MATCH_PREDICTION_MIN_SEASON,
  PREDICTION_TITLE_MASTER,
  PREDICTION_TITLE_PROPHET,
} from './events/match-prediction.ts'
import { addLegendBook, hasInventoryBookAtOrAbove, storeInventoryBook } from './legend-books.ts'
import { ensureShop } from './shop.ts'
import type {
  AchievementState,
  AIClubState,
  AITeam,
  GameState,
  MatchRecord,
  LegendBook,
  Player,
  SeasonState,
  SkillId,
  SkillTier,
  TierId,
  WorldState,
} from './types.ts'

export { ACHIEVEMENT_CEILING_BONUSES, achievementCeilingBonus, MAX_ACHIEVEMENT_CEILING_BONUS }

export type AchievementCategory =
  | 'welfare'
  | 'pve'
  | 'training'
  | 'club'
  | 'honors'
  | 'match_attack'
  | 'match_craft'
  | 'season_mastery'
  | 'dynasty_extreme'

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategory, string> = {
  welfare: '1.0 正式版福利',
  pve: '巅峰与传奇',
  training: '培养与青训',
  club: '经营与设施',
  honors: '联赛与荣誉',
  match_attack: '隐藏挑战 · 单场进攻神迹',
  match_craft: '隐藏挑战 · 赛场奇观与防守',
  season_mastery: '隐藏挑战 · 赛季霸业与连胜',
  dynasty_extreme: '隐藏挑战 · 巅峰极限与底蕴',
}

export const ACHIEVEMENT_CATEGORY_ORDER: readonly AchievementCategory[] = [
  'welfare',
  'pve',
  'training',
  'club',
  'honors',
  'match_attack',
  'match_craft',
  'season_mastery',
  'dynasty_extreme',
]

export const PEAK_WELFARE_ACHIEVEMENT_ID = 'peak_stage_1_welfare'
export const PEAK_WELFARE_MONEY = 1_000_000

export type AchievementReward = {
  money?: number
  shopPoints?: number
  fans?: number
  ceilingBonus?: number
  skillBook?: { id: SkillId; tier: SkillTier }
  youthEliteGuidanceTickets?: number
  youthRefreshTickets?: number
  clubTitle?: string
  kitPattern?: KitPatternId
  kitDecal?: KitDecalId
}

export function hasAchievementReward(reward: AchievementReward): boolean {
  return (reward.money ?? 0) > 0
    || (reward.shopPoints ?? 0) > 0
    || (reward.fans ?? 0) > 0
    || (reward.ceilingBonus ?? 0) > 0
    || !!reward.skillBook
    || (reward.youthEliteGuidanceTickets ?? 0) > 0
    || (reward.youthRefreshTickets ?? 0) > 0
    || !!reward.clubTitle
    || !!reward.kitPattern
    || !!reward.kitDecal
}

export type AchievementContext = {
  predictionSweeps: number
  predictionPerfectSweeps: number
  peakCleared: number
  legendWins: number
  classicLegendWins: number
  legendSPlusWins: number
  trainedCards: number
  maxCa: number
  promotedYouth: number
  maxFacilityLv: number
  maxedFacilities: number
  availableFacilities: number
  fans: number
  trophies: number
  rainbowBooks: number
  boardGradeS: number
  season: SeasonAchievementMetrics
  match: MatchAchievementMetrics
}

export type AchievementDef = {
  minSeason?: number
  id: string
  category: AchievementCategory
  title: string
  desc: string
  descOf?: (ctx: AchievementContext) => string
  target: number
  targetOf?: (ctx: AchievementContext) => number
  unit: string
  reward: AchievementReward
  /** 隐藏成就：未解锁前对外以「？？？」展示，达成后揭晓。 */
  hidden?: true
  progressOf: (ctx: AchievementContext) => number
}

type SeasonAchievementMetrics = {
  leagueWins: number
  highestTier: number
  leagueTitles: number
  championsTitles: number
  maxSeasonPoints: number
  maxSeasonGoals: number
  maxSeasonPlayerGoals: number
  invincibleSeasons: number
  perfectSeasons: number
  maxWinStreak: number
  maxUnbeatenStreak: number
  maxCleanSheetStreak: number
}

type MatchAchievementMetrics = {
  maxPlayerGoals: number
  maxTeamGoals: number
  maxWinMargin: number
  maxPlayerAssists: number
  goalAssistDouble: number
  shootoutWins: number
  maxPlayerRatingX10: number
  maxGkSaves: number
  maxCleanGkSaves: number
  maxSubGoals: number
  maxPlayerTackles: number
  maxPlayerInterceptions: number
  maxWinPossession: number
  maxWinShots: number
  maxUnderdogShotDeficitWin: number
  redCardWins: number
  cleanSheetZeroOppShotsOnTargetWins: number
  maxCombinedGoals: number
  maxDistinctScorers: number
  highPassAccuracyWins: number
}

const TIER_LEVEL: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }
const PLAYER_TEAM_ID = 'player'

function achievementTarget(def: AchievementDef, ctx: AchievementContext): number {
  return def.targetOf ? def.targetOf(ctx) : def.target
}

function achievementDesc(def: AchievementDef, ctx: AchievementContext): string {
  return def.descOf ? def.descOf(ctx) : def.desc
}

function allSeasons(game: GameState): SeasonState[] {
  const byIndex = new Map<number, SeasonState>()
  for (const season of game.seasonHistory ?? []) {
    if (season && Number.isInteger(season.index)) byIndex.set(season.index, season)
  }
  if (game.season && Number.isInteger(game.season.index)) {
    byIndex.set(game.season.index, game.season)
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index)
}

function ownClubIds(game: GameState): Set<string> {
  const ids = new Set<string>([PLAYER_TEAM_ID])
  const squadKey = game.world?.clubs.find((club) => club.id === PLAYER_TEAM_ID)?.squadKey
  if (squadKey) ids.add(squadKey)
  return ids
}

function statCanonicalPlayerId(ps: { sourceId?: string; playerId: string; side: 'home' | 'away' }): string {
  if (ps.sourceId) return ps.sourceId
  const prefix = `${ps.side}:`
  return ps.playerId.startsWith(prefix) ? ps.playerId.slice(prefix.length) : ps.playerId
}

function summarizePlayerRows(record: MatchRecord, side: 'home' | 'away') {
  const scorers: [string, number][] = []
  let goals = 0, assists = 0, doubles = 0, saves = 0, subGoals = 0, tackles = 0, interceptions = 0, ratingX10 = 0
  for (const ps of record.playerStats ?? []) {
    if (!ps || ps.side !== side) continue
    const g = Math.max(0, Math.floor(ps.goals ?? 0)) || 0, a = Math.max(0, Math.floor(ps.assists ?? 0)) || 0
    if (g > 0) scorers.push([statCanonicalPlayerId(ps), g])
    goals = Math.max(goals, g); assists = Math.max(assists, a)
    if (g >= 2 && a >= 2) doubles++
    if (ps.rating !== undefined && Number.isFinite(ps.rating)) ratingX10 = Math.max(ratingX10, Math.round(ps.rating * 10))
    if (ps.onMinute !== undefined && Number.isFinite(ps.onMinute) && ps.onMinute >= 1) subGoals = Math.max(subGoals, g)
    saves = Math.max(saves, Math.floor(ps.saves ?? 0) || 0); tackles = Math.max(tackles, Math.floor(ps.tackles ?? 0) || 0)
    interceptions = Math.max(interceptions, Math.floor(ps.interceptions ?? 0) || 0)
  }
  return { scorers, goals, assists, doubles, saves, subGoals, tackles, interceptions, ratingX10 }
}

// 存档存储层的 getter 代表一份不可变的逐人统计快照。缓存小计，不缓存球员行；
// 后续保存评估成就不重读每场明细。离线/未落盘的可变数组不使用此缓存。
const coldPlayerTotals = new WeakMap<() => unknown, { side: string; totals: ReturnType<typeof summarizePlayerRows> }>()
function matchPlayerTotals(record: MatchRecord, side: 'home' | 'away') {
  const getter = Object.getOwnPropertyDescriptor(record, 'playerStats')?.get
  const cached = getter && coldPlayerTotals.get(getter)
  if (cached?.side === side) return cached.totals
  const totals = summarizePlayerRows(record, side)
  if (getter) coldPlayerTotals.set(getter, { side, totals })
  return totals
}

/** 统计单赛季内（联赛 + 杯赛合计，不含友谊赛/传奇/巅峰）我方单名球员最高总进球数。 */
function computeMaxSeasonPlayerGoals(
  seasons: readonly SeasonState[],
  world: Pick<WorldState, 'seasonCups' | 'seasonCupHistory'> | undefined,
  ownIds: Set<string>,
  matches: readonly MatchRecord[],
  requireScorerTeam = false,
): number {
  const bySeason = new Map<number, Map<string, number>>()
  const addGoal = (seasonIdx: number, playerId: string, goals: number) => {
    const g = Math.max(0, Math.floor(goals))
    if (!playerId || g <= 0) return
    let map = bySeason.get(seasonIdx)
    if (!map) {
      map = new Map<string, number>()
      bySeason.set(seasonIdx, map)
    }
    map.set(playerId, (map.get(playerId) ?? 0) + g)
  }

  const coveredLeagueRounds = new Set<string>()
  const coveredCupMatchIds = new Set<string>()
  const coveredCupFixtureIds = new Set<string>()

  // 1. 优先统计已保存的联赛与杯赛战报（含旧杯赛与正式赛季杯赛）
  for (const rec of matches) {
    const isLeague = rec.isLeague === true
    const isCup = !isLeague && rec.mode === 'cup'
    if (!isLeague && !isCup) continue
    const isHome = ownIds.has(rec.homeId)
    const isAway = !isHome && ownIds.has(rec.awayId)
    if (!isHome && !isAway) continue
    const mySide = isHome ? 'home' : 'away'
    const seasonIdx = Number.isInteger(rec.seasonIndex) ? rec.seasonIndex! : 1
    if (isLeague && Number.isInteger(rec.round)) {
      coveredLeagueRounds.add(`${seasonIdx}:${rec.round}`)
    }
    if (isCup) {
      coveredCupMatchIds.add(rec.id)
      if (rec.cupFixtureId) coveredCupFixtureIds.add(`${seasonIdx}:${rec.cupFixtureId}`)
    }
    for (const [playerId, goals] of matchPlayerTotals(rec, mySide).scorers) addGoal(seasonIdx, playerId, goals)
  }

  // 2. 补充战报已裁减或联机结算的联赛赛程 scorers（不与已统计轮次重复）
  for (const season of seasons) {
    const seasonIdx = season.index
    for (const f of season.fixtures ?? []) {
      if (!f.played || !f.scorers?.length) continue
      if (!(f.isPlayer || ownIds.has(f.homeId) || ownIds.has(f.awayId))) continue
      if (coveredLeagueRounds.has(`${seasonIdx}:${f.round}`)) continue
      for (const s of f.scorers) {
        if (s.teamId ? !ownIds.has(s.teamId) : requireScorerTeam) continue
        addGoal(seasonIdx, s.playerId, s.goals)
      }
    }
  }

  // 3. 补充正式赛季杯赛历史与当季赛程 scorers（不与已统计杯赛战报重复）
  const cupBySeason = new Map<number, NonNullable<NonNullable<GameState['world']>['seasonCups']>>()
  for (const sc of world?.seasonCupHistory ?? []) {
    if (sc && Number.isInteger(sc.seasonIndex)) cupBySeason.set(sc.seasonIndex, sc)
  }
  if (world?.seasonCups && Number.isInteger(world.seasonCups.seasonIndex)) {
    cupBySeason.set(world.seasonCups.seasonIndex, world.seasonCups)
  }
  for (const sc of cupBySeason.values()) {
    const seasonIdx = sc.seasonIndex
    for (const cup of sc.cups ?? []) {
      for (const round of cup.rounds ?? []) {
        for (const fix of round.fixtures ?? []) {
          if (!fix.played || !fix.scorers?.length) continue
          if (!ownIds.has(fix.homeId) && !ownIds.has(fix.awayId)) continue
          if ((fix.matchId && coveredCupMatchIds.has(fix.matchId)) || coveredCupFixtureIds.has(`${seasonIdx}:${fix.id}`)) continue
          for (const s of fix.scorers) {
            if (s.teamId ? !ownIds.has(s.teamId) : requireScorerTeam) continue
            addGoal(seasonIdx, s.playerId, s.goals)
          }
        }
      }
    }
  }

  let best = 0
  for (const map of bySeason.values()) {
    for (const goals of map.values()) {
      if (goals > best) best = goals
    }
  }
  return best
}

function computeSeasonMetrics(
  seasons: readonly SeasonState[],
  ownIds: Set<string>,
  maxSeasonPlayerGoals: number,
  usePlayerFinish = true,
): SeasonAchievementMetrics {
  let leagueWins = 0
  let highestTier = 1
  let leagueTitles = 0
  let championsTitles = 0
  let maxSeasonPoints = 0
  let maxSeasonGoals = 0
  let invincibleSeasons = 0
  let perfectSeasons = 0
  let curWinStreak = 0
  let maxWinStreak = 0
  let curUnbeaten = 0
  let maxUnbeatenStreak = 0
  let curClean = 0
  let maxCleanSheetStreak = 0

  for (const season of seasons) {
    const tierLv = season.tier ? (TIER_LEVEL[season.tier] ?? 1) : 1
    if (tierLv > highestTier) highestTier = tierLv
    const row = season.table?.find((entry) => ownIds.has(entry.teamId))
    if (row) {
      if (Number.isFinite(row.won)) leagueWins += Math.max(0, Math.floor(row.won))
      if (Number.isFinite(row.points)) maxSeasonPoints = Math.max(maxSeasonPoints, Math.floor(row.points))
      if (Number.isFinite(row.gf)) maxSeasonGoals = Math.max(maxSeasonGoals, Math.floor(row.gf))
      if (season.finished && row.played >= 38 && row.lost === 0) invincibleSeasons++
      if (season.finished && row.played >= 38 && row.won === row.played && row.drawn === 0 && row.lost === 0) perfectSeasons++
    }
    if (season.finished && ((usePlayerFinish && season.playerFinish === 1) || (season.champion != null && ownIds.has(season.champion)))) {
      leagueTitles++
      if (season.tier === 'champions') championsTitles++
    }

    const playedPlayerFixtures = (season.fixtures ?? [])
      .filter((f) => f.played && f.score && (f.isPlayer || ownIds.has(f.homeId) || ownIds.has(f.awayId)))
      .sort((a, b) => a.round - b.round)
    for (const f of playedPlayerFixtures) {
      const home = ownIds.has(f.homeId)
      const away = ownIds.has(f.awayId)
      if (!home && !away) continue
      const scored = home ? f.score!.home : f.score!.away
      const conceded = home ? f.score!.away : f.score!.home
      if (scored > conceded) {
        curWinStreak++
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak
      } else {
        curWinStreak = 0
      }
      if (scored >= conceded) {
        curUnbeaten++
        if (curUnbeaten > maxUnbeatenStreak) maxUnbeatenStreak = curUnbeaten
      } else {
        curUnbeaten = 0
      }
      if (conceded === 0) {
        curClean++
        if (curClean > maxCleanSheetStreak) maxCleanSheetStreak = curClean
      } else {
        curClean = 0
      }
    }
  }

  return {
    leagueWins,
    highestTier,
    leagueTitles,
    championsTitles,
    maxSeasonPoints,
    maxSeasonGoals,
    maxSeasonPlayerGoals,
    invincibleSeasons,
    perfectSeasons,
    maxWinStreak,
    maxUnbeatenStreak,
    maxCleanSheetStreak,
  }
}

function deduplicatedMatches(game: GameState): MatchRecord[] {
  const seen = new Set<string>()
  const out: MatchRecord[] = []
  for (const list of [game.matchHistory, game.challengeHistory]) {
    if (!Array.isArray(list)) continue
    for (const rec of list) {
      if (!rec || typeof rec.id !== 'string' || seen.has(rec.id)) continue
      seen.add(rec.id)
      out.push(rec)
    }
  }
  return out
}

function computeMatchMetrics(matches: readonly MatchRecord[], ownIds: Set<string>, inferResult = false): MatchAchievementMetrics {
  const m: MatchAchievementMetrics = {
    maxPlayerGoals: 0,
    maxTeamGoals: 0,
    maxWinMargin: 0,
    maxPlayerAssists: 0,
    goalAssistDouble: 0,
    shootoutWins: 0,
    maxPlayerRatingX10: 0,
    maxGkSaves: 0,
    maxCleanGkSaves: 0,
    maxSubGoals: 0,
    maxPlayerTackles: 0,
    maxPlayerInterceptions: 0,
    maxWinPossession: 0,
    maxWinShots: 0,
    maxUnderdogShotDeficitWin: 0,
    redCardWins: 0,
    cleanSheetZeroOppShotsOnTargetWins: 0,
    maxCombinedGoals: 0,
    maxDistinctScorers: 0,
    highPassAccuracyWins: 0,
  }

  for (const rec of matches) {
    const isHome = ownIds.has(rec.homeId)
    const isAway = !isHome && ownIds.has(rec.awayId)
    if (!isHome && !isAway) continue
    const mySide = isHome ? 'home' : 'away'
    const oppSide = isHome ? 'away' : 'home'

    const myGoals = Math.max(0, Math.floor(rec.score?.[mySide] ?? 0))
    const oppGoals = Math.max(0, Math.floor(rec.score?.[oppSide] ?? 0))
    const won = inferResult
      ? (rec.shootout ? rec.shootout[mySide] > rec.shootout[oppSide] : myGoals > oppGoals)
      : rec.result === 'win'

    if (myGoals > m.maxTeamGoals) m.maxTeamGoals = myGoals
    if (myGoals - oppGoals > m.maxWinMargin) m.maxWinMargin = myGoals - oppGoals
    if (myGoals + oppGoals > m.maxCombinedGoals) m.maxCombinedGoals = myGoals + oppGoals

    if (rec.shootout) {
      const myPen = rec.shootout[mySide]
      const oppPen = rec.shootout[oppSide]
      if (Number.isFinite(myPen) && Number.isFinite(oppPen) && myPen > oppPen) {
        m.shootoutWins++
      }
    }

    const myStats = rec.stats?.[mySide]
    const oppStats = rec.stats?.[oppSide]
    if (myStats && oppStats) {
      if (won) {
        const poss = Number.isFinite(myStats.possession) ? Math.floor(myStats.possession) : 0
        if (poss > m.maxWinPossession) m.maxWinPossession = poss
        const shots = Number.isFinite(myStats.shots) ? Math.floor(myStats.shots) : 0
        if (shots > m.maxWinShots) m.maxWinShots = shots
        const oppShots = Number.isFinite(oppStats.shots) ? Math.floor(oppStats.shots) : 0
        if (oppShots - shots > m.maxUnderdogShotDeficitWin) m.maxUnderdogShotDeficitWin = oppShots - shots
        if ((myStats.redCards ?? 0) >= 1) m.redCardWins++
        if (oppGoals === 0 && Number.isFinite(oppStats.shotsOnTarget) && oppStats.shotsOnTarget === 0) {
          m.cleanSheetZeroOppShotsOnTargetWins++
        }
        if (myStats.passes >= 200 && myStats.passesCompleted / myStats.passes >= 0.9) {
          m.highPassAccuracyWins++
        }
      }
    }

    const p = matchPlayerTotals(rec, mySide)
    m.maxDistinctScorers = Math.max(m.maxDistinctScorers, p.scorers.length)
    m.maxPlayerGoals = Math.max(m.maxPlayerGoals, p.goals)
    m.maxPlayerAssists = Math.max(m.maxPlayerAssists, p.assists)
    m.goalAssistDouble += p.doubles
    m.maxPlayerRatingX10 = Math.max(m.maxPlayerRatingX10, p.ratingX10)
    m.maxGkSaves = Math.max(m.maxGkSaves, p.saves)
    if (oppGoals === 0) m.maxCleanGkSaves = Math.max(m.maxCleanGkSaves, p.saves)
    m.maxSubGoals = Math.max(m.maxSubGoals, p.subGoals)
    m.maxPlayerTackles = Math.max(m.maxPlayerTackles, p.tackles)
    m.maxPlayerInterceptions = Math.max(m.maxPlayerInterceptions, p.interceptions)
  }

  return m
}

function playerCurrentCa(player: Pick<Player, 'attrs' | 'positions'>): number {
  return caOf(player.attrs, player.positions.GK > 0)
}

export function buildAchievementContext(game: GameState): AchievementContext {
  const ownIds = ownClubIds(game)
  const legends = game.pve?.legends ?? {}
  let legendWins = 0
  let classicLegendWins = 0
  let legendSPlusWins = 0
  for (const { id, tier } of LEGEND_TEAMS) {
    if ((legends[id]?.won ?? 0) > 0) {
      legendWins++
      if (!isHighLegendTier(tier)) classicLegendWins++
      if (tier === 'S+') legendSPlusWins++
    }
  }

  const storedCards = Array.isArray(game.cards) ? game.cards.length : 0
  const seq = typeof game.cardSeq === 'number' && Number.isFinite(game.cardSeq) ? Math.floor(game.cardSeq) : 0

  let maxCa = 0
  for (const player of game.roster ?? []) {
    const ca = playerCurrentCa(player)
    if (ca > maxCa) maxCa = ca
  }
  for (const card of game.cards ?? []) {
    const ca = playerCurrentCa(card)
    if (ca > maxCa) maxCa = ca
  }

  const rosterYouth = (game.roster ?? []).filter((p) => !!p.youthOrigin).length
  const calledUp = (game.youth?.members ?? []).filter((m) => m.calledUp).length

  const openFacilities = availableFacilityIds(game.season?.index ?? 1)
  let maxFacilityLv = 1
  let maxedFacilities = 0
  if (game.economy) {
    for (const id of openFacilities) {
      const lv = facilityLevel(game.economy[id] ?? 1)
      if (lv > maxFacilityLv) maxFacilityLv = lv
      if (lv >= 5) maxedFacilities++
    }
  }

  const rainbowBooks = (game.legendBooks ?? []).filter((b) => b.tier === 'rainbow').length
  const boardGradeS = (game.board?.history ?? []).filter((h) => h.grade === 'S').length
    + (game.board?.lastGrade === 'S' && !(game.board?.history ?? []).some((h) => h.grade === 'S') ? 1 : 0)

  const matches = deduplicatedMatches(game)
  const seasons = allSeasons(game)
  const predictionCount = (value: number | undefined) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  return {
    predictionSweeps: predictionCount(game.predictions?.stats?.threeOfThreeCount),
    predictionPerfectSweeps: predictionCount(game.predictions?.stats?.perfectSweepCount),
    peakCleared: Math.max(0, Math.floor(game.pve?.peak?.cleared ?? 0)),
    legendWins,
    classicLegendWins,
    legendSPlusWins,
    trainedCards: Math.max(storedCards, seq),
    maxCa: Math.floor(maxCa),
    promotedYouth: Math.max(rosterYouth, calledUp),
    maxFacilityLv,
    maxedFacilities,
    availableFacilities: openFacilities.length,
    fans: Math.max(0, Math.floor(game.economy?.fans ?? 0)),
    trophies: Array.isArray(game.pve?.trophies) ? game.pve!.trophies.length : 0,
    rainbowBooks,
    boardGradeS,
    season: computeSeasonMetrics(seasons, ownIds, computeMaxSeasonPlayerGoals(seasons, game.world, ownIds, matches)),
    match: computeMatchMetrics(matches, ownIds),
  }
}

const BASE_ACHIEVEMENTS: readonly AchievementDef[] = [
  /* ===================== 常规成就（28 项） ===================== */

  // 1.0 特别福利成就
  {
    id: PEAK_WELFARE_ACHIEVEMENT_ID,
    category: 'welfare',
    title: '巅峰启程 · 1.0 福利',
    desc: '在「巅峰之路」赢得第 1 关胜利（已通关老存档自动补发 100 万金币）',
    target: 1,
    unit: '关',
    reward: { money: PEAK_WELFARE_MONEY },
    progressOf: (ctx) => ctx.peakCleared,
  },

  // 巅峰与传奇
  {
    id: 'peak_clear_5',
    category: 'pve',
    title: '初露锋芒',
    desc: '在「巅峰之路」累计通关第 5 关',
    target: 5,
    unit: '关',
    reward: { shopPoints: 20 },
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'peak_clear_10',
    category: 'pve',
    title: '十关破阵',
    desc: '在「巅峰之路」累计通关第 10 关',
    target: 10,
    unit: '关',
    reward: { shopPoints: 30 },
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'peak_clear_25',
    category: 'pve',
    title: '巅峰强豪',
    desc: '在「巅峰之路」累计通关第 25 关',
    target: 25,
    unit: '关',
    reward: { youthRefreshTickets: 1 },
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'peak_clear_50',
    category: 'pve',
    title: '半程封王',
    desc: '在「巅峰之路」累计通关第 50 关',
    target: 50,
    unit: '关',
    reward: { youthEliteGuidanceTickets: 1 },
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'peak_clear_100',
    category: 'pve',
    title: '百关制霸',
    desc: '征服「巅峰之路」全部 100 关',
    target: 100,
    unit: '关',
    reward: { clubTitle: 'peak_clear_100' },
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'legend_win_1',
    category: 'pve',
    title: '挑战传奇',
    desc: '在「传奇挑战」中击败任意 1 支历史传奇球队',
    target: 1,
    unit: '队',
    reward: { shopPoints: 30 },
    progressOf: (ctx) => ctx.legendWins,
  },
  {
    id: 'legend_win_5',
    category: 'pve',
    title: '传奇克星',
    desc: '在「传奇挑战」中累计击败 5 支不同传奇球队',
    target: 5,
    unit: '队',
    reward: { youthRefreshTickets: 1 },
    progressOf: (ctx) => ctx.legendWins,
  },
  {
    id: 'legend_win_15',
    category: 'pve',
    title: '群星俯首',
    desc: '在「传奇挑战」中累计击败 15 支不同传奇球队',
    target: 15,
    unit: '队',
    reward: {},
    progressOf: (ctx) => ctx.legendWins,
  },

  // 培养与青训
  {
    id: 'cards_1',
    category: 'training',
    title: '初试身手',
    desc: '完成 1 次球员培养并产出球员卡',
    target: 1,
    unit: '张',
    reward: { shopPoints: 20 },
    progressOf: (ctx) => ctx.trainedCards,
  },
  {
    id: 'cards_10',
    category: 'training',
    title: '青出于蓝',
    desc: '累计培养产出 10 张球员卡',
    target: 10,
    unit: '张',
    reward: { youthRefreshTickets: 1 },
    progressOf: (ctx) => ctx.trainedCards,
  },
  {
    id: 'cards_30',
    category: 'training',
    title: '训练宗师',
    desc: '累计培养产出 30 张球员卡',
    target: 30,
    unit: '张',
    reward: { youthEliteGuidanceTickets: 1 },
    progressOf: (ctx) => ctx.trainedCards,
  },
  {
    id: 'squad_ca_300',
    category: 'training',
    title: '王牌诞生',
    desc: '拥有任意 1 名当前 CA 达到 300 的球员或球员卡',
    target: 300,
    unit: 'CA',
    reward: { youthRefreshTickets: 1 },
    progressOf: (ctx) => ctx.maxCa,
  },
  {
    id: 'squad_ca_450',
    category: 'training',
    title: '巨星降临',
    desc: '拥有任意 1 名当前 CA 达到 450 的球员或球员卡',
    target: 450,
    unit: 'CA',
    reward: { youthRefreshTickets: 1 },
    progressOf: (ctx) => ctx.maxCa,
  },
  {
    id: 'youth_promote_1',
    category: 'training',
    title: '自家青训',
    desc: '将 1 名青训营新星征召或提拔进入一线队',
    target: 1,
    unit: '人',
    reward: { youthEliteGuidanceTickets: 1 },
    progressOf: (ctx) => ctx.promotedYouth,
  },

  // 经营与设施
  {
    id: 'facility_lv2',
    category: 'club',
    title: '初具规模',
    desc: '将任意一座俱乐部设施升级至 2 级',
    target: 2,
    unit: '级',
    reward: { shopPoints: 20 },
    progressOf: (ctx) => ctx.maxFacilityLv,
  },
  {
    id: 'facility_lv3',
    category: 'club',
    title: '现代基地',
    desc: '将任意一座俱乐部设施升级至 3 级',
    target: 3,
    unit: '级',
    reward: { shopPoints: 40 },
    progressOf: (ctx) => ctx.maxFacilityLv,
  },
  {
    id: 'facility_lv5',
    category: 'club',
    title: '世界顶级设施',
    desc: '将任意一座俱乐部设施升级至满级 5 级',
    target: 5,
    unit: '级',
    reward: { youthEliteGuidanceTickets: 1 },
    progressOf: (ctx) => ctx.maxFacilityLv,
  },
  {
    id: 'fans_10k',
    category: 'club',
    title: '万人拥趸',
    desc: '俱乐部球迷规模达到 10,000 人',
    target: 10_000,
    unit: '人',
    reward: { shopPoints: 40 },
    progressOf: (ctx) => ctx.fans,
  },

  // 联赛与荣誉
  {
    id: 'league_wins_10',
    category: 'honors',
    title: '稳步起航',
    desc: '在联赛中累计取得 10 场胜利',
    target: 10,
    unit: '胜',
    reward: { fans: 500 },
    progressOf: (ctx) => ctx.season.leagueWins,
  },
  {
    id: 'league_wins_30',
    category: 'honors',
    title: '常胜之师',
    desc: '在联赛中累计取得 30 场胜利',
    target: 30,
    unit: '胜',
    reward: { fans: 1000 },
    progressOf: (ctx) => ctx.season.leagueWins,
  },
  {
    id: 'tier_division1',
    category: 'honors',
    title: '升入精英',
    desc: '带领俱乐部跻身精英联赛（或更高）',
    target: 2,
    unit: '级联赛',
    reward: { fans: 1500 },
    progressOf: (ctx) => ctx.season.highestTier,
  },
  {
    id: 'tier_champions',
    category: 'honors',
    title: '问鼎冠联席位',
    desc: '带领俱乐部踏入冠军联赛舞台',
    target: 3,
    unit: '级联赛',
    reward: { fans: 2500 },
    progressOf: (ctx) => ctx.season.highestTier,
  },
  {
    id: 'trophy_1',
    category: 'honors',
    title: '首座奖杯',
    desc: '赢得任意 1 座杯赛冠军奖杯',
    target: 1,
    unit: '座',
    reward: { fans: 1200 },
    progressOf: (ctx) => ctx.trophies,
  },
  {
    id: 'feat_league_streak_5',
    category: 'honors',
    title: '五连胜起势',
    desc: '在联赛中豪取 5 连胜（主属性上限与其他上限成就、奖杯独立叠加）',
    target: 5,
    unit: '连胜',
    reward: { ceilingBonus: ACHIEVEMENT_CEILING_BONUSES.feat_league_streak_5 },
    progressOf: (ctx) => ctx.season.maxWinStreak,
  },
  {
    id: 'feat_league_streak_10',
    category: 'honors',
    title: '十连胜狂潮',
    desc: '在联赛中豪取 10 连胜（主属性上限与其他上限成就、奖杯独立叠加）',
    target: 10,
    unit: '连胜',
    reward: { ceilingBonus: ACHIEVEMENT_CEILING_BONUSES.feat_league_streak_10 },
    progressOf: (ctx) => ctx.season.maxWinStreak,
  },
  {
    id: 'feat_season_player_50_goals',
    category: 'honors',
    title: '单季五十球神迹',
    desc: '单赛季（联赛与杯赛合计）我方单名球员打进 50 球及以上（主属性上限与其他上限成就、奖杯独立叠加）',
    target: 50,
    unit: '球',
    reward: { ceilingBonus: ACHIEVEMENT_CEILING_BONUSES.feat_season_player_50_goals },
    progressOf: (ctx) => ctx.season.maxSeasonPlayerGoals,
  },
  {
    id: 'feat_five_goals_player',
    category: 'honors',
    title: '五子登科',
    desc: '单场比赛中我方单名球员打进 5 球及以上（主属性上限与其他上限成就、奖杯独立叠加）',
    target: 5,
    unit: '球',
    reward: { ceilingBonus: ACHIEVEMENT_CEILING_BONUSES.feat_five_goals_player },
    progressOf: (ctx) => ctx.match.maxPlayerGoals,
  },

  // Daily predictions
  {
    id: PREDICTION_ACHIEVEMENT_FIRST_SWEEP,
    minSeason: MATCH_PREDICTION_MIN_SEASON,
    category: 'honors',
    title: '预言新星',
    desc: '首次在每日赛事预测中达成单期 3 场胜平负全中（三串一）',
    target: 1,
    unit: '次',
    reward: { shopPoints: 30 },
    progressOf: (ctx) => ctx.predictionSweeps,
  },
  {
    id: PREDICTION_ACHIEVEMENT_MASTER_SWEEP,
    minSeason: MATCH_PREDICTION_MIN_SEASON,
    category: 'honors',
    title: '神机妙算',
    desc: `累计达成 ${PREDICTION_MASTER_SWEEP_TARGET} 次单期 3 场胜平负全中`,
    target: PREDICTION_MASTER_SWEEP_TARGET,
    unit: '次',
    reward: { clubTitle: PREDICTION_TITLE_MASTER },
    progressOf: (ctx) => ctx.predictionSweeps,
  },
  {
    id: PREDICTION_ACHIEVEMENT_PERFECT_SWEEP,
    minSeason: MATCH_PREDICTION_MIN_SEASON,
    category: 'honors',
    title: '绿茵预言家',
    desc: '单期达成 3 场胜平负 + 3 场总进球区间全中（6/6 完美预言）',
    target: 1,
    unit: '次',
    reward: {
      clubTitle: PREDICTION_TITLE_PROPHET,
      youthEliteGuidanceTickets: 1,
    },
    progressOf: (ctx) => ctx.predictionPerfectSweeps,
  },

  /* ===================== 隐藏高难挑战成就（47 项，奖励待后续配置） ===================== */

  // 1. 单场进攻神迹（11 项）
  {
    id: 'feat_hat_trick',
    category: 'match_attack',
    title: '帽子戏法',
    desc: '单场比赛中我方单名球员打进 3 球及以上',
    target: 3,
    unit: '球',
    reward: { fans: 400 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerGoals,
  },
  {
    id: 'feat_poker',
    category: 'match_attack',
    title: '大四喜',
    desc: '单场比赛中我方单名球员打进 4 球及以上',
    target: 4,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerGoals,
  },
  {
    id: 'feat_six_goals_player',
    category: 'match_attack',
    title: '独中六元',
    desc: '单场比赛中我方单名球员打进 6 球及以上',
    target: 6,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerGoals,
  },
  {
    id: 'feat_team_5_goals',
    category: 'match_attack',
    title: '火力全开',
    desc: '单场比赛全队打进 5 球及以上',
    target: 5,
    unit: '球',
    reward: { fans: 500 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxTeamGoals,
  },
  {
    id: 'feat_team_8_goals',
    category: 'match_attack',
    title: '八星报喜',
    desc: '单场比赛全队打进 8 球及以上',
    target: 8,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxTeamGoals,
  },
  {
    id: 'feat_team_10_goals',
    category: 'match_attack',
    title: '十全十美',
    desc: '单场比赛全队打进 10 球及以上',
    target: 10,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxTeamGoals,
  },
  {
    id: 'feat_margin_5',
    category: 'match_attack',
    title: '五球大胜',
    desc: '单场比赛净胜对手 5 球及以上',
    target: 5,
    unit: '球',
    reward: { fans: 500 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxWinMargin,
  },
  {
    id: 'feat_margin_8',
    category: 'match_attack',
    title: '血洗绿茵',
    desc: '单场比赛净胜对手 8 球及以上',
    target: 8,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxWinMargin,
  },
  {
    id: 'feat_assist_3',
    category: 'match_attack',
    title: '助攻戴帽',
    desc: '单场比赛中我方单名球员送出 3 次及以上助攻',
    target: 3,
    unit: '助',
    reward: { fans: 400 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerAssists,
  },
  {
    id: 'feat_assist_4',
    category: 'match_attack',
    title: '上帝视角',
    desc: '单场比赛中我方单名球员送出 4 次及以上助攻',
    target: 4,
    unit: '助',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerAssists,
  },
  {
    id: 'feat_goal_assist_double',
    category: 'match_attack',
    title: '全能核心',
    desc: '单场比赛中我方单名球员同时贡献 2 球 + 2 助攻及以上',
    target: 1,
    unit: '次',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.goalAssistDouble,
  },

  // 2. 赛场奇观与防守（18 项）
  {
    id: 'feat_shootout_win',
    category: 'match_craft',
    title: '十二码心脏',
    desc: '在点球大战中击败对手赢得胜利',
    target: 1,
    unit: '次',
    reward: { fans: 500 },
    hidden: true,
    progressOf: (ctx) => ctx.match.shootoutWins,
  },
  {
    id: 'feat_shootout_win_5',
    category: 'match_craft',
    title: '点球专家',
    desc: '执教生涯累计赢得 5 场点球大战胜利',
    target: 5,
    unit: '次',
    reward: { youthRefreshTickets: 1 },
    hidden: true,
    progressOf: (ctx) => ctx.match.shootoutWins,
  },
  {
    id: 'feat_rating_95',
    category: 'match_craft',
    title: '现象级表演',
    desc: '单场比赛中我方单名球员赛后评分达到 9.5 分及以上',
    target: 95,
    unit: '分×10',
    reward: { fans: 800 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerRatingX10,
  },
  {
    id: 'feat_rating_10',
    category: 'match_craft',
    title: '满分先生',
    desc: '单场比赛中我方单名球员赛后评分拿到 10.0 满分',
    target: 100,
    unit: '分×10',
    reward: { clubTitle: 'feat_rating_10' },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerRatingX10,
  },
  {
    id: 'feat_gk_saves_8',
    category: 'match_craft',
    title: '一夫当关',
    desc: '单场比赛我方门将完成 8 次及以上扑救',
    target: 8,
    unit: '扑',
    reward: { fans: 500 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxGkSaves,
  },
  {
    id: 'feat_gk_saves_12',
    category: 'match_craft',
    title: '叹息之墙',
    desc: '单场比赛我方门将完成 12 次及以上扑救',
    target: 12,
    unit: '扑',
    reward: { clubTitle: 'feat_gk_saves_12' },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxGkSaves,
  },
  {
    id: 'feat_gk_clean_saves_6',
    category: 'match_craft',
    title: '零封门神',
    desc: '单场零封对手且我方门将完成 6 次及以上扑救',
    target: 6,
    unit: '扑',
    reward: { fans: 800 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxCleanGkSaves,
  },
  {
    id: 'feat_sub_hero',
    category: 'match_craft',
    title: '超级替补',
    desc: '替补登场的球员在单场比赛中打进 2 球及以上',
    target: 2,
    unit: '球',
    reward: { youthRefreshTickets: 1 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxSubGoals,
  },
  {
    id: 'feat_tackle_8',
    category: 'match_craft',
    title: '中场绞肉机',
    desc: '单场比赛中我方单名球员完成 8 次及以上抢断',
    target: 8,
    unit: '断',
    reward: { skillBook: { id: 'sh_mid_destroyer', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerTackles,
  },
  {
    id: 'feat_intercept_8',
    category: 'match_craft',
    title: '球路预言家',
    desc: '单场比赛中我方单名球员完成 8 次及以上拦截',
    target: 8,
    unit: '拦',
    reward: { skillBook: { id: 'sh_lane_cut', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxPlayerInterceptions,
  },
  {
    id: 'feat_possession_70',
    category: 'match_craft',
    title: '宇宙传控',
    desc: '单场获胜且控球率达到 70% 及以上',
    target: 70,
    unit: '%',
    reward: { skillBook: { id: 'sh_ball_magnet', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxWinPossession,
  },
  {
    id: 'feat_shots_25_win',
    category: 'match_craft',
    title: '狂轰滥炸',
    desc: '单场全队完成 25 次及以上射门并赢得比赛',
    target: 25,
    unit: '射',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxWinShots,
  },
  {
    id: 'feat_underdog_shot_win',
    category: 'match_craft',
    title: '防反教科书',
    desc: '单场射门数比对手少至少 10 次但依然赢得比赛',
    target: 10,
    unit: '次',
    reward: { skillBook: { id: 'sh_clean_tackle', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxUnderdogShotDeficitWin,
  },
  {
    id: 'feat_red_card_win',
    category: 'match_craft',
    title: '少打一人逆袭',
    desc: '单场比赛我方吃到红牌后仍坚持赢得胜利',
    target: 1,
    unit: '场',
    reward: { skillBook: { id: 'sh_counter_press', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.redCardWins,
  },
  {
    id: 'feat_clean_sheet_zero_shots',
    category: 'match_craft',
    title: '绝对窒息',
    desc: '单场获胜且让对手全场射正次数为 0',
    target: 1,
    unit: '场',
    reward: { skillBook: { id: 'sh_box_defense', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.cleanSheetZeroOppShotsOnTargetWins,
  },
  {
    id: 'feat_goal_fest_draw',
    category: 'match_craft',
    title: '进球大战',
    desc: '单场常规时间双方合计打进 8 球及以上',
    target: 8,
    unit: '球',
    reward: {},
    hidden: true,
    progressOf: (ctx) => ctx.match.maxCombinedGoals,
  },
  {
    id: 'feat_multi_scorers_5',
    category: 'match_craft',
    title: '全民皆兵',
    desc: '单场比赛中我方有 5 名及以上不同球员破门得分',
    target: 5,
    unit: '人',
    reward: { youthRefreshTickets: 1 },
    hidden: true,
    progressOf: (ctx) => ctx.match.maxDistinctScorers,
  },
  {
    id: 'feat_pass_accuracy_90',
    category: 'match_craft',
    title: '手术刀传导',
    desc: '单场传球不少于 200 次、传球成功率达到 90% 及以上并获胜',
    target: 1,
    unit: '场',
    reward: { skillBook: { id: 'sh_halfspace_pass', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.match.highPassAccuracyWins,
  },

  // 3. 赛季霸业与连胜（10 项）
  {
    id: 'feat_league_streak_15',
    category: 'season_mastery',
    title: '势不可挡',
    desc: '在联赛中豪取 15 连胜',
    target: 15,
    unit: '连胜',
    reward: { clubTitle: 'feat_league_streak_15' },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxWinStreak,
  },
  {
    id: 'feat_league_unbeaten_15',
    category: 'season_mastery',
    title: '十五轮不败',
    desc: '在联赛中连续 15 轮保持不败',
    target: 15,
    unit: '轮',
    reward: { kitPattern: 'feat_league_unbeaten_15' },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxUnbeatenStreak,
  },
  {
    id: 'feat_league_clean_streak_5',
    category: 'season_mastery',
    title: '钢铁防线',
    desc: '在联赛中连续 5 场零封对手',
    target: 5,
    unit: '场',
    reward: { skillBook: { id: 'sh_long_block', tier: 'rainbow' } },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxCleanSheetStreak,
  },
  {
    id: 'feat_season_champion',
    category: 'season_mastery',
    title: '联赛桂冠',
    desc: '赢得任意级别联赛的赛季总冠军',
    target: 1,
    unit: '冠',
    reward: { kitPattern: 'feat_season_champion' },
    hidden: true,
    progressOf: (ctx) => ctx.season.leagueTitles,
  },
  {
    id: 'feat_champions_title',
    category: 'season_mastery',
    title: '欧陆之巅',
    desc: '夺得最高级别「冠军联赛」赛季总冠军',
    target: 1,
    unit: '冠',
    reward: { clubTitle: 'feat_champions_title' },
    hidden: true,
    progressOf: (ctx) => ctx.season.championsTitles,
  },
  {
    id: 'feat_season_90_pts',
    category: 'season_mastery',
    title: '九十分豪门',
    desc: '单赛季联赛积分达到 90 分及以上',
    target: 90,
    unit: '分',
    reward: { fans: 1500 },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxSeasonPoints,
  },
  {
    id: 'feat_season_100_pts',
    category: 'season_mastery',
    title: '百分王朝',
    desc: '单赛季联赛积分达到 100 分及以上',
    target: 100,
    unit: '分',
    reward: { clubTitle: 'feat_season_100_pts' },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxSeasonPoints,
  },
  {
    id: 'feat_season_invincible',
    category: 'season_mastery',
    title: '不败金身',
    desc: '单赛季 38 轮完赛保持联赛 0 负的不败神话',
    target: 1,
    unit: '季',
    reward: { clubTitle: 'feat_season_invincible' },
    hidden: true,
    progressOf: (ctx) => ctx.season.invincibleSeasons,
  },
  {
    id: 'feat_season_perfect',
    category: 'season_mastery',
    title: '无敌是多么寂寞',
    desc: '单赛季 38 轮完赛豪取联赛全胜（38 胜 0 平 0 负）',
    target: 1,
    unit: '季',
    reward: { clubTitle: 'feat_season_perfect' },
    hidden: true,
    progressOf: (ctx) => ctx.season.perfectSeasons,
  },
  {
    id: 'feat_season_100_goals',
    category: 'season_mastery',
    title: '百球进攻',
    desc: '单赛季联赛全队总进球数达到 100 球及以上',
    target: 100,
    unit: '球',
    reward: { kitPattern: 'feat_season_100_goals' },
    hidden: true,
    progressOf: (ctx) => ctx.season.maxSeasonGoals,
  },
  {
    id: 'feat_league_wins_100',
    category: 'season_mastery',
    title: '百胜名帅',
    desc: '执教生涯联赛累计胜场达到 100 场',
    target: 100,
    unit: '胜',
    reward: { fans: 2000 },
    hidden: true,
    progressOf: (ctx) => ctx.season.leagueWins,
  },

  // 4. 巅峰极限与底蕴（8 项）
  {
    id: 'feat_legend_splus_win',
    category: 'dynasty_extreme',
    title: '弑神之战',
    desc: '在「传奇挑战」中击败任意 1 支 S+ 档历史传奇豪门',
    target: 1,
    unit: '队',
    reward: { kitPattern: 'feat_legend_splus_win' },
    hidden: true,
    progressOf: (ctx) => ctx.legendSPlusWins,
  },
  {
    id: 'feat_legend_all_50',
    category: 'dynasty_extreme',
    title: '历史征服者',
    desc: '在「传奇挑战」中击败全部 50 支经典传奇球队（B / A / S / S+）',
    target: CLASSIC_LEGEND_TEAMS.length,
    unit: '队',
    reward: { clubTitle: 'feat_legend_all_50' },
    hidden: true,
    progressOf: (ctx) => ctx.classicLegendWins,
  },
  {
    id: 'feat_peak_80',
    category: 'dynasty_extreme',
    title: '迈向世界杯',
    desc: '在「巅峰之路」闯过第 80 关，正式踏入世界杯国家队终极篇章',
    target: 80,
    unit: '关',
    reward: { kitPattern: 'feat_peak_80' },
    hidden: true,
    progressOf: (ctx) => ctx.peakCleared,
  },
  {
    id: 'feat_trophies_5',
    category: 'dynasty_extreme',
    title: '冠军之师',
    desc: '俱乐部荣誉橱窗累计收藏 5 座杯赛冠军奖杯',
    target: 5,
    unit: '座',
    reward: { clubTitle: 'feat_trophies_5' },
    hidden: true,
    progressOf: (ctx) => ctx.trophies,
  },
  {
    id: 'feat_squad_ca_600',
    category: 'dynasty_extreme',
    title: '超凡入圣',
    desc: '阵中拥有任意 1 名当前 CA 达到 600 的超级巨星或球员卡',
    target: 600,
    unit: 'CA',
    reward: { youthEliteGuidanceTickets: 1 },
    hidden: true,
    progressOf: (ctx) => ctx.maxCa,
  },
  {
    id: 'feat_all_facilities_max',
    category: 'dynasty_extreme',
    title: '帝国基地',
    desc: '俱乐部当前已开放的全部设施悉数升至满级 5 级',
    descOf: (ctx) => `俱乐部全部 ${ctx.availableFacilities} 座已开放设施悉数升至满级 5 级`,
    target: 7,
    targetOf: (ctx) => ctx.availableFacilities,
    unit: '座',
    reward: { clubTitle: 'feat_all_facilities_max' },
    hidden: true,
    progressOf: (ctx) => ctx.maxedFacilities,
  },
  {
    id: 'feat_rainbow_books_5',
    category: 'dynasty_extreme',
    title: '彩虹藏书阁',
    desc: '技能书库存累计收集 5 本及以上彩虹技能书',
    target: 5,
    unit: '本',
    reward: { kitPattern: 'feat_rainbow_books_5' },
    hidden: true,
    progressOf: (ctx) => ctx.rainbowBooks,
  },
  {
    id: 'feat_board_grade_s',
    category: 'dynasty_extreme',
    title: '董事会楷模',
    desc: '在赛季末董事会考核中荣获最高 S 级评价',
    target: 1,
    unit: '次',
    reward: { youthEliteGuidanceTickets: 1 },
    hidden: true,
    progressOf: (ctx) => ctx.boardGradeS,
  },
]

export const ACHIEVEMENTS: readonly AchievementDef[] = [...BASE_ACHIEVEMENTS, ...KIT_ACHIEVEMENTS].map(def => {
  const kit = ACHIEVEMENT_KIT_REWARDS.get(def.id)
  if (!kit || hasAchievementReward(def.reward)) return def
  return { ...def, reward: kit.kind === 'pattern' ? { kitPattern: kit.id } : { kitDecal: kit.id } }
})

// Claims recorded before the reward refactor did not store the amount paid.
const LEGACY_ACHIEVEMENT_SHOP_POINTS: Readonly<Record<string, number>> = {
  peak_clear_5: 30,
  peak_clear_10: 50,
  peak_clear_25: 100,
  peak_clear_50: 200,
  peak_clear_100: 500,
  legend_win_1: 40,
  legend_win_5: 100,
  legend_win_15: 200,
  cards_1: 20,
  cards_10: 50,
  cards_30: 100,
  squad_ca_300: 60,
  squad_ca_450: 120,
  youth_promote_1: 40,
  facility_lv2: 30,
  facility_lv3: 60,
  facility_lv5: 150,
  fans_10k: 50,
  league_wins_10: 30,
  league_wins_30: 80,
  tier_division1: 100,
  tier_champions: 200,
  trophy_1: 80,
}

export const ACHIEVEMENT_RAINBOW_BOOK_IDS: ReadonlySet<SkillId> = new Set(
  ACHIEVEMENTS.flatMap(({ reward }) => reward.skillBook?.tier === 'rainbow' ? [reward.skillBook.id] : []),
)

const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((def) => [def.id, def]))

export const MAX_ACHIEVEMENT_SHOP_POINTS = ACHIEVEMENTS.reduce(
  (sum, def) => sum + (def.reward.shopPoints ?? 0),
  0,
)

export type AchievementItemView = {
  id: string
  category: AchievementCategory
  title: string
  desc: string
  /** 历史最高进度，不受达成门槛限制。 */
  current: number
  /** 旧档只保留达成记录时，显示的是已知下限。 */
  recordLowerBound?: true
  target: number
  unit: string
  reward: AchievementReward
  hidden: boolean
  hasReward: boolean
  unlocked: boolean
  claimed: boolean
  claimable: boolean
  backfilled: boolean
  unlockedAt?: number
  claimedAt?: number
  /** Amount already paid by the previous reward configuration. */
  historicalShopPoints?: number
}

export type AchievementSummary = {
  total: number
  standardTotal: number
  hiddenTotal: number
  hiddenUnlocked: number
  unlocked: number
  claimed: number
  claimable: number
  pendingMoney: number
  pendingShopPoints: number
  pendingCeilingBonus: number
  pendingFans: number
  pendingEliteGuidanceTickets: number
  pendingRefreshTickets: number
  pendingSkillBooks: number
  pendingClubTitles: number
  pendingKitPatterns: number
  pendingKitDecals: number
  earnedShopPoints: number
  maxShopPoints: number
  earnedCeilingBonus: number
  maxCeilingBonus: number
  welfareBackfillMoney: number
  items: AchievementItemView[]
}

type GrantedAchievementRewards = {
  money: number
  shopPoints: number
  fans: number
  ceilingBonus: number
  youthEliteGuidanceTickets: number
  youthRefreshTickets: number
  skillBooks: LegendBook[]
  duplicateSkillBooks: LegendBook[]
  clubTitles: string[]
  kitPatterns: KitPatternId[]
  kitDecals: KitDecalId[]
}

export type AchievementClaimResult =
  | (GrantedAchievementRewards & {
      ok: true
      claimedIds: string[]
      totalCeilingBonus: number
      points: number
      balance: number
    })
  | { ok: false; error: string }

function progressValue(value: number | undefined): number {
  return typeof value === 'number' && value > 0 && value <= Number.MAX_SAFE_INTEGER ? Math.floor(value) : 0
}

function syncAchievementProgress(state: AchievementState, def: AchievementDef, value: number, now: number, target = def.target): boolean {
  const previous = progressValue(state.bestProgress?.[def.id])
  const best = Math.max(previous, progressValue(value))
  if (best > previous) (state.bestProgress ??= {})[def.id] = best
  const claim = state.claimed?.[def.id]
  if (state.unlocked?.[def.id] === undefined && (claim || best >= target)) {
    (state.unlocked ??= {})[def.id] = claim?.claimedAt ?? now
    return true
  }
  return best > previous
}

function bestAchievementProgress(ctx: AchievementContext, def: AchievementDef, state: AchievementState | undefined): number {
  return Math.max(progressValue(def.progressOf(ctx)), progressValue(state?.bestProgress?.[def.id]))
}

function achievementAvailable(game: GameState, def: AchievementDef): boolean {
  return !def.minSeason || (game.world?.seasonIndex ?? game.season?.index ?? 1) >= def.minSeason
}

/** Persist best progress and unlock dates independently of reward claims. */
export function syncUnlockedAchievements(game: GameState, now = Date.now()): boolean {
  const state = game.achievements
  if (!state) return false
  const ctx = buildAchievementContext(game)
  let changed = false
  for (const def of ACHIEVEMENTS) {
    if (!achievementAvailable(game, def)) continue
    changed = syncAchievementProgress(state, def, def.progressOf(ctx), now, achievementTarget(def, ctx)) || changed
  }
  return changed
}

function defaultAIContext(state: AIClubState, team?: Pick<AITeam, 'players'>, seasonIndex = 1): AchievementContext {
  const openFacilities = availableFacilityIds(seasonIndex)
  const levels = openFacilities.map((id) => facilityLevel(state.economy[id] ?? 1))
  return {
    predictionSweeps: 0,
    predictionPerfectSweeps: 0,
    peakCleared: 0,
    legendWins: 0,
    classicLegendWins: 0,
    legendSPlusWins: 0,
    promotedYouth: 0,
    boardGradeS: 0,
    trainedCards: state.trained,
    maxCa: Math.floor(Math.max(0, ...Object.values(state.cards).map((card) => card.rating), ...(team?.players ?? []).map(playerCurrentCa))),
    maxFacilityLv: Math.max(...levels),
    maxedFacilities: levels.filter((lv) => lv >= 5).length,
    availableFacilities: openFacilities.length,
    fans: state.economy.fans,
    trophies: Object.keys(state.seasonCupGoldClaims ?? {}).filter((key) => /^champion:\d+:(community|league|champions|cross|legend)$/.test(key)).length,
    rainbowBooks: (state.books ?? []).filter((book) => book.tier === 'rainbow').length,
    season: computeSeasonMetrics([], new Set(), 0),
    match: computeMatchMetrics([], new Set()),
  }
}

function updateAIAchievements(
  state: AIClubState,
  ctx: AchievementContext,
  now: number,
  seasonIndex: number | undefined,
  defs: readonly AchievementDef[] = ACHIEVEMENTS,
  cumulative = false,
): boolean {
  let changed = !state.achievements
  const ledger = (state.achievements ??= { version: 1, claimed: {} })
  const settle = (def: AchievementDef) => {
    const value = def.progressOf(ctx)
    const next = cumulative && AI_MATCH_COUNTERS.has(def.id)
      ? progressValue(ledger.bestProgress?.[def.id]) + value : value
    changed = syncAchievementProgress(ledger, def, next, now, achievementTarget(def, ctx)) || changed
    if (ledger.unlocked?.[def.id] === undefined || ledger.claimed[def.id] || !hasAchievementReward(def.reward)) return
    if (def.reward.money) state.economy.balance += def.reward.money
    if (def.reward.fans) awardFans(state.economy, def.reward.fans, seasonIndex)
    if (def.reward.shopPoints) state.achievementShopPoints = (state.achievementShopPoints ?? 0) + def.reward.shopPoints
    const book = def.reward.skillBook
    const duplicate = book?.tier === 'rainbow' && hasInventoryBookAtOrAbove(state.books, book)
    const addedBook = book && !duplicate && storeInventoryBook(state.books ??= [], book) ? book : undefined
    grantAchievementInventory(state, def.reward, addedBook, duplicate ? book : undefined)
    ledger.claimed[def.id] = { claimedAt: now, shopPoints: def.reward.shopPoints ?? 0 }
    changed = true
  }
  for (const def of defs) settle(def)
  if (state.economy.fans > ctx.fans) {
    ctx.fans = state.economy.fans
    for (const id of ['fans_10k', 'kit_fans_3k', 'kit_fans_25k'] as const) {
      const def = ACHIEVEMENT_BY_ID.get(id)
      if (def) settle(def)
    }
  }
  const rainbowBooks = state.books?.filter(book => book.tier === 'rainbow').length ?? 0
  if (rainbowBooks > ctx.rainbowBooks) {
    ctx.rainbowBooks = rainbowBooks
    settle(ACHIEVEMENT_BY_ID.get('feat_rainbow_books_5')!)
  }
  return changed
}

const AI_MATCH_DEFS = ACHIEVEMENTS.filter((def) =>
  def.category === 'match_attack' || def.category === 'match_craft' || def.id === 'feat_five_goals_player')
const AI_MATCH_COUNTERS = new Set([
  'feat_shootout_win', 'feat_shootout_win_5', 'feat_goal_assist_double', 'feat_red_card_win',
  'feat_clean_sheet_zero_shots', 'feat_pass_accuracy_90',
])
const AI_DEVELOPMENT_DEFS = ACHIEVEMENTS.filter((def) =>
  def.category === 'training' || def.category === 'club' || def.category === 'dynasty_extreme')

/** 对外只展示已解锁名称，不公开进度账本或未揭晓条件。 */
export function unlockedAIAchievementTitles(state: AIClubState | undefined): string[] | undefined {
  const unlocked = state?.achievements?.unlocked
  return state?.achievements ? ACHIEVEMENTS.filter((def) => unlocked?.[def.id] !== undefined).map((def) => def.title) : undefined
}

export function syncAIClubDevelopmentAchievements(state: AIClubState, team: AITeam | undefined, now: number, seasonIndex?: number): boolean {
  return updateAIAchievements(state, defaultAIContext(state, team, seasonIndex ?? 1), now, seasonIndex, AI_DEVELOPMENT_DEFS)
}

/** 只在正式比赛首次结算时调用；双方分别按自身视角判定胜负。 */
export function recordAIMatchAchievements(state: AIClubState, clubId: string, record: MatchRecord, now: number): boolean {
  if (record.homeId !== clubId && record.awayId !== clubId) return false
  const ctx = defaultAIContext(state, undefined, record.seasonIndex ?? 1)
  ctx.match = computeMatchMetrics([record], new Set([clubId]), true)
  return updateAIAchievements(state, ctx, now, record.seasonIndex, AI_MATCH_DEFS, true)
}

/** 只从已公布比分、真实经营与奖杯账本恢复成就，不替 AI 补做玩家专属玩法。 */
export function syncWorldAIAchievements(
  world: WorldState,
  aiClubs: Record<string, AIClubState> | undefined,
  teams: Readonly<Record<string, AITeam>> | undefined,
  now: number,
  owners: Readonly<Record<string, string>> = {},
): boolean {
  if (!aiClubs) return false
  const divisions = new Map(world.divisions.flatMap((div) => div.table.map(({ teamId }) => [teamId, div] as const)))
  let changed = false
  for (const club of world.clubs) {
    if (club.isPlayer || owners[club.id]) continue
    const state = aiClubs[club.id]
    if (!state) continue
    const ctx = defaultAIContext(state, teams?.[club.id], world.seasonIndex)
    const division = divisions.get(club.id)
    const ids = new Set([club.id])
    if (division) {
      const season = { ...division, fixtures: division.fixtures.filter((f) => f.played && (f.homeId === club.id || f.awayId === club.id)) }
      ctx.season = computeSeasonMetrics(
        [season], ids, computeMaxSeasonPlayerGoals([season], { seasonCups: world.seasonCups }, ids, [], true), false,
      )
      // 老存档没留完整战报；只恢复比分与射手榜能证实的单场纪录。
      for (const f of season.fixtures) {
        if (!f.score) continue
        const home = f.homeId === club.id
        const scored = home ? f.score.home : f.score.away
        const conceded = home ? f.score.away : f.score.home
        ctx.match.maxTeamGoals = Math.max(ctx.match.maxTeamGoals, scored)
        ctx.match.maxWinMargin = Math.max(ctx.match.maxWinMargin, scored - conceded)
        ctx.match.maxCombinedGoals = Math.max(ctx.match.maxCombinedGoals, scored + conceded)
        const scorers = (f.scorers ?? []).filter((s) => s.teamId === club.id)
        ctx.match.maxDistinctScorers = Math.max(ctx.match.maxDistinctScorers, scorers.length)
        ctx.match.maxPlayerGoals = Math.max(ctx.match.maxPlayerGoals, ...scorers.map((s) => s.goals))
        ctx.match.maxPlayerAssists = Math.max(ctx.match.maxPlayerAssists, ...(f.assisters ?? []).filter((a) => a.teamId === club.id).map((a) => a.assists))
      }
      const past = state.achievementLeagueWins
      const currentWins = ctx.season.leagueWins
      ctx.season.leagueWins = (past?.wins ?? 0) + (division.index > (past?.throughSeason ?? 0) ? currentWins : 0)
      if (division.finished && division.index > (past?.throughSeason ?? 0)) {
        state.achievementLeagueWins = { throughSeason: division.index, wins: ctx.season.leagueWins }
        changed = true
      }
    }
    ctx.season.highestTier = Math.max(ctx.season.highestTier, TIER_LEVEL[club.tier])
    for (const entry of world.history ?? []) {
      if (entry.seasonIndex >= world.seasonIndex) continue
      const champions = entry.divisions?.champions?.championId ?? entry.championsTop4?.[0]
      if (champions === club.id) {
        ctx.season.championsTitles++
        ctx.season.leagueTitles++
        ctx.season.highestTier = TIER_LEVEL.champions
      } else if (Object.values(entry.divisions ?? {}).some((honor) => honor.championId === club.id)) {
        ctx.season.leagueTitles++
      }
    }
    changed = updateAIAchievements(state, ctx, now, world.seasonIndex) || changed
  }
  return changed
}

/**
 * 初始化成就账本，并为 1.0 上线前已经打通「巅峰之路第 1 关」的老存档自动补发 100 万金币福利，
 * 同时同步持久化所有已达成的常规与隐藏成就解锁记录。
 * 幂等：重复调用不会重复发放。
 */
export function ensureAchievements(game: GameState, now = Date.now()): { changed: boolean; backfilledMoney: number } {
  let changed = false
  let backfilledMoney = 0
  if (!game.achievements || typeof game.achievements !== 'object' || Array.isArray(game.achievements)) {
    game.achievements = { version: 1, unlocked: {}, claimed: {} }
    changed = true
  }
  const state = game.achievements as AchievementState
  if (state.version !== 1) {
    state.version = 1
    changed = true
  }
  if (!state.claimed || typeof state.claimed !== 'object' || Array.isArray(state.claimed)) {
    state.claimed = {}
    changed = true
  }
  if (!state.unlocked || typeof state.unlocked !== 'object' || Array.isArray(state.unlocked)) {
    state.unlocked = {}
    changed = true
  }
  if (state.bestProgress !== undefined && (!state.bestProgress || typeof state.bestProgress !== 'object' || Array.isArray(state.bestProgress))) {
    delete state.bestProgress
    changed = true
  }
  if (state.welfareBackfillChecked !== true) {
    const cleared = Math.max(0, Math.floor(game.pve?.peak?.cleared ?? 0))
    if (cleared >= 1 && !state.claimed[PEAK_WELFARE_ACHIEVEMENT_ID]) {
      economyOf(game).balance += PEAK_WELFARE_MONEY
      state.claimed[PEAK_WELFARE_ACHIEVEMENT_ID] = { claimedAt: now, backfilled: true }
      state.unlocked[PEAK_WELFARE_ACHIEVEMENT_ID] = now
      state.welfareBackfillMoney = PEAK_WELFARE_MONEY
      backfilledMoney = PEAK_WELFARE_MONEY
    }
    state.welfareBackfillChecked = true
    changed = true
  }
  if (syncUnlockedAchievements(game, now)) changed = true
  for (const id of Object.keys(state.claimed)) {
    const reward = ACHIEVEMENT_BY_ID.get(id)?.reward
    if (reward?.kitPattern && unlockKitPattern(game, reward.kitPattern)) changed = true
    if (reward?.kitDecal && unlockKitDecal(game, reward.kitDecal)) changed = true
  }
  return { changed, backfilledMoney }
}

/** 实时评估全部成就进度与领取状态（纯读取，不改动存档）。 */
export function evaluateAchievements(game: GameState): AchievementItemView[] {
  const claimedMap = game.achievements?.claimed ?? {}
  const unlockedMap = game.achievements?.unlocked ?? {}
  const ctx = buildAchievementContext(game)
  return ACHIEVEMENTS.filter(def => achievementAvailable(game, def)).map((def) => {
    const target = achievementTarget(def, ctx)
    const desc = achievementDesc(def, ctx)
    const best = bestAchievementProgress(ctx, def, game.achievements)
    const claim = claimedMap[def.id]
    const claimed = !!claim
    const historicalShopPoints = claim && claim.shopPoints === undefined ? LEGACY_ACHIEVEMENT_SHOP_POINTS[def.id] : undefined
    const unlockedAt = unlockedMap[def.id] ?? claim?.claimedAt
    const unlocked = claimed || unlockedAt !== undefined || best >= target
    const rewardExists = hasAchievementReward(def.reward)
    return {
      id: def.id,
      category: def.category,
      title: def.title,
      desc,
      // 旧存档若只剩达成记录，门槛是能够确认的最低纪录。
      current: Math.max(best, unlocked ? target : 0),
      ...(unlocked && best < target ? { recordLowerBound: true as const } : {}),
      target,
      unit: def.unit,
      reward: def.reward,
      hidden: !!def.hidden,
      hasReward: rewardExists,
      unlocked,
      claimed,
      claimable: unlocked && !claimed && rewardExists,
      backfilled: !!claim?.backfilled,
      unlockedAt,
      claimedAt: claim?.claimedAt,
      ...(historicalShopPoints ? { historicalShopPoints } : {}),
    }
  })
}

export function achievementSummary(game: GameState): AchievementSummary {
  const items = evaluateAchievements(game)
  let standardTotal = 0
  let hiddenTotal = 0
  let hiddenUnlocked = 0
  let unlocked = 0
  let claimed = 0
  let claimable = 0
  let pendingMoney = 0
  let pendingShopPoints = 0
  let pendingCeilingBonus = 0
  let pendingFans = 0
  let pendingEliteGuidanceTickets = 0
  let pendingRefreshTickets = 0
  let pendingSkillBooks = 0
  let pendingClubTitles = 0
  let pendingKitPatterns = 0
  let pendingKitDecals = 0
  let earnedShopPoints = 0
  let earnedCeilingBonus = 0
  for (const item of items) {
    if (item.hidden) {
      hiddenTotal++
      if (item.unlocked) hiddenUnlocked++
    } else {
      standardTotal++
    }
    if (item.unlocked) unlocked++
    if (item.claimed) {
      claimed++
      earnedShopPoints += item.historicalShopPoints ?? item.reward.shopPoints ?? 0
      earnedCeilingBonus += item.reward.ceilingBonus ?? 0
    } else if (item.claimable) {
      claimable++
      pendingMoney += item.reward.money ?? 0
      pendingShopPoints += item.reward.shopPoints ?? 0
      pendingCeilingBonus += item.reward.ceilingBonus ?? 0
      pendingFans += item.reward.fans ?? 0
      pendingEliteGuidanceTickets += item.reward.youthEliteGuidanceTickets ?? 0
      pendingRefreshTickets += item.reward.youthRefreshTickets ?? 0
      if (item.reward.skillBook) pendingSkillBooks++
      if (item.reward.clubTitle) pendingClubTitles++
      if (item.reward.kitPattern) pendingKitPatterns++
      if (item.reward.kitDecal) pendingKitDecals++
    }
  }
  return {
    total: items.length,
    standardTotal,
    hiddenTotal,
    hiddenUnlocked,
    unlocked,
    claimed,
    claimable,
    pendingMoney,
    pendingShopPoints,
    pendingCeilingBonus, pendingFans, pendingEliteGuidanceTickets, pendingRefreshTickets, pendingSkillBooks, pendingClubTitles, pendingKitPatterns, pendingKitDecals,
    earnedShopPoints,
    maxShopPoints: MAX_ACHIEVEMENT_SHOP_POINTS,
    earnedCeilingBonus,
    maxCeilingBonus: MAX_ACHIEVEMENT_CEILING_BONUS,
    welfareBackfillMoney: game.achievements?.welfareBackfillMoney ?? 0,
    items,
  }
}

/** 对外安全脱敏：未解锁的隐藏成就不暴露标题、条件和目标数值。 */
export function publicAchievementSummary(game: GameState): AchievementSummary {
  const summary = achievementSummary(game)
  return {
    ...summary,
    items: summary.items.map((item) => (
      item.hidden && !item.unlocked
        ? { ...item, title: '？？？', desc: '达成隐藏条件后自动解锁并揭晓', current: 0, target: 0, unit: '' }
        : item
    )),
  }
}

export function claimableAchievementCount(game: GameState): number {
  const claimedMap = game.achievements?.claimed ?? {}
  const unlockedMap = game.achievements?.unlocked ?? {}
  const rewardDefs = ACHIEVEMENTS.filter((def) => achievementAvailable(game, def) && hasAchievementReward(def.reward) && !claimedMap[def.id])
  if (rewardDefs.length === 0) return 0
  const ctx = buildAchievementContext(game)
  let count = 0
  for (const def of rewardDefs) {
    if (unlockedMap[def.id] !== undefined || bestAchievementProgress(ctx, def, game.achievements) >= achievementTarget(def, ctx)) count++
  }
  return count
}

function grantAchievementInventory(owner: GameState | AIClubState, reward: AchievementReward, addedBook?: LegendBook, duplicateBook?: LegendBook) {
  const youthEliteGuidanceTickets = reward.youthEliteGuidanceTickets ?? 0
  const youthRefreshTickets = (reward.youthRefreshTickets ?? 0) + (duplicateBook ? 1 : 0)
  if (youthEliteGuidanceTickets) owner.youthEliteGuidanceTickets = (owner.youthEliteGuidanceTickets ?? 0) + youthEliteGuidanceTickets
  if (youthRefreshTickets) owner.youthRefreshTickets = (owner.youthRefreshTickets ?? 0) + youthRefreshTickets
  return {
    youthEliteGuidanceTickets,
    youthRefreshTickets,
    skillBooks: addedBook ? [addedBook] : [],
    duplicateSkillBooks: duplicateBook ? [duplicateBook] : [],
    clubTitles: reward.clubTitle && unlockClubTitle(owner, reward.clubTitle) ? [reward.clubTitle] : [],
    kitPatterns: reward.kitPattern && unlockKitPattern(owner, reward.kitPattern) ? [reward.kitPattern] : [],
    kitDecals: reward.kitDecal && unlockKitDecal(owner, reward.kitDecal) ? [reward.kitDecal] : [],
  }
}

function grantAchievement(game: GameState, def: AchievementDef, now: number): GrantedAchievementRewards {
  const { money = 0, shopPoints = 0, fans = 0, ceilingBonus = 0, skillBook } = def.reward
  const eco = economyOf(game)
  eco.balance += money
  const awardedFans = awardFans(eco, fans, game.season.index)
  if (shopPoints) {
    ensureShop(game)
    game.shop!.points += shopPoints
  }
  const duplicate = skillBook?.tier === 'rainbow' && hasInventoryBookAtOrAbove(game.legendBooks, skillBook)
  const addedBook = skillBook && !duplicate && addLegendBook(game, skillBook.id, skillBook.tier) ? skillBook : undefined
  const inventory = grantAchievementInventory(game, def.reward, addedBook, duplicate ? skillBook : undefined)
  const state = game.achievements!
  const unlocked = state.unlocked ??= {}
  unlocked[def.id] ??= now
  state.claimed[def.id] = { claimedAt: now, shopPoints }
  return { money, shopPoints, fans: awardedFans, ceilingBonus, ...inventory }
}

function claimAchievements(game: GameState, defs: readonly AchievementDef[], now: number): AchievementClaimResult {
  const claimedIds: string[] = []
  const rewards: GrantedAchievementRewards = {
    money: 0, shopPoints: 0, fans: 0, ceilingBonus: 0, youthEliteGuidanceTickets: 0, youthRefreshTickets: 0,
    skillBooks: [], duplicateSkillBooks: [], clubTitles: [], kitPatterns: [], kitDecals: [],
  }
  for (const def of defs) {
    const got = grantAchievement(game, def, now)
    claimedIds.push(def.id)
    rewards.money += got.money
    rewards.shopPoints += got.shopPoints
    rewards.fans += got.fans
    rewards.ceilingBonus += got.ceilingBonus
    rewards.youthEliteGuidanceTickets += got.youthEliteGuidanceTickets
    rewards.youthRefreshTickets += got.youthRefreshTickets
    rewards.skillBooks.push(...got.skillBooks)
    rewards.duplicateSkillBooks.push(...got.duplicateSkillBooks)
    rewards.clubTitles.push(...got.clubTitles)
    rewards.kitPatterns.push(...got.kitPatterns)
    rewards.kitDecals.push(...got.kitDecals)
  }
  if (!claimedIds.length) return { ok: false, error: '目前没有可领取的成就奖励' }
  if (rewards.ceilingBonus) syncCupCeilingSessions(game)
  return {
    ok: true, claimedIds, ...rewards,
    totalCeilingBonus: achievementCeilingBonusFromClaims(game.achievements?.claimed),
    points: game.shop?.points ?? 0,
    balance: economyOf(game).balance,
  }
}

/** 领取单个已解锁但尚未领取的成就奖励。 */
export function claimAchievement(game: GameState, id: string, now = Date.now()): AchievementClaimResult {
  const def = ACHIEVEMENT_BY_ID.get(id)
  if (!def || !achievementAvailable(game, def)) return { ok: false, error: '找不到该成就' }
  if (game.achievements?.claimed?.[id]) return { ok: false, error: '该成就奖励已经领取过了' }
  if (!hasAchievementReward(def.reward)) return { ok: false, error: '纯荣誉纪录，无需领取' }
  ensureAchievements(game, now)
  if (game.achievements!.claimed[id]) return { ok: false, error: '该成就奖励已经领取过了' }
  if (game.achievements!.unlocked?.[id] === undefined) return { ok: false, error: '该成就尚未达成，暂无法领取' }
  return claimAchievements(game, [def], now)
}

/** 一键领取当前所有已达成且已配置奖励、尚未领取的成就。 */
export function claimAllAchievements(game: GameState, now = Date.now()): AchievementClaimResult {
  ensureAchievements(game, now)
  const state = game.achievements!
  return claimAchievements(game, ACHIEVEMENTS.filter(def =>
    achievementAvailable(game, def) && state.unlocked?.[def.id] !== undefined && !state.claimed[def.id] && hasAchievementReward(def.reward)), now)
}
