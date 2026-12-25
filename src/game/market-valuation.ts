import type { GameState, MatchRecord, Player, PlayerMatchStats } from './types.ts'
import {
  ageValueMultiplier,
  ageValueStage,
  basePlayerMarketValue,
  isAgeValuationActive,
  isRealStarValuation,
  valuationSeasonOf,
  VALUE_CAP,
  type AgeValueStage,
} from './pricing.ts'
import { isOfficialPlayerStatRecord } from './player-stats.ts'
import { performanceRating } from './match/performance.ts'
import { STYLE_IMPRINT_GOLD_XP, STYLE_IMPRINT_MAX_XP } from './style-imprint.ts'
import { isYouthTrainee } from './youth.ts'

export const MARKET_FORM_MATCHES = 10
const NEUTRAL_RATING = 6.3
const FULL_MATCH_MINUTES = 90

export const VALUATION_TOTAL_DELTA_MIN = -0.35
export const VALUATION_TOTAL_DELTA_MAX = 0.20

export type MarketValueGame = Partial<Pick<GameState, 'cards' | 'roster' | 'market' | 'season' | 'matchHistory' | 'challengeHistory' | 'world'>>
export type MarketValuation = {
  value: number
  /** S1–S6 为纯 CA 底价；S7+ 为叠加年龄动态加权后的市场底价。 */
  baseValue: number
  /** 未含年龄加权的纯 CA 基准身价（S1–S6 等于 baseValue）。 */
  rawBaseValue: number
  /** S7+ 年龄动态加权系数（S1–S6 恒为 1）。 */
  ageMultiplier: number
  /** S7+ 年龄加权相对基准的变化比例（如 +0.15 / -0.44；S1–S6 恒为 0）。 */
  ageDelta: number
  /** 年龄身价阶段（youth / mature / prime / veteran）。 */
  ageStage: AgeValueStage
  /** 当前赛季是否对该球员启用了年龄动态加权。 */
  ageWeighted: boolean
  /** 实际身价相对底价的变化（百分比，含原有价格上下限）。 */
  changePercent: number
  /** 单一有界加法三因子明细：表现 / 风格烙印 / 合同剩余年限。 */
  formDelta: number
  imprintDelta: number
  contractDelta: number
  recentAverage: number | null
  recentRatedMatches: number
  seasonAverage: number | null
  seasonRatedMatches: number
  usesPreviousSeason: boolean
}

type Samples = { appearances: number; rated: number; minutes: number; sum: number }
type PlayerSamples = { recent: Samples; current: Samples; previous: Samples }
type PlayerMatchEntry = { createdAt: number; season: number; minutes: number; rating: number | undefined }
const emptySamples = (): Samples => ({ appearances: 0, rated: 0, minutes: 0, sum: 0 })
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

function statsId(stat: PlayerMatchStats): string {
  const prefix = `${stat.side}:`
  return stat.sourceId ?? (stat.playerId?.startsWith(prefix) ? stat.playerId.slice(prefix.length) : stat.playerId)
}

function ratingOf(stat: PlayerMatchStats): number | undefined {
  const rating = stat.rating ?? performanceRating(stat)
  return typeof rating === 'number' && Number.isFinite(rating) && rating >= 1 && rating <= 10 ? rating : undefined
}

function accumulate(sample: Samples, minutes: number, rating: number | undefined): void {
  sample.appearances++
  if (rating === undefined) return
  sample.rated++
  sample.minutes += minutes
  sample.sum += minutes * rating
}

function collectHistory(game: MarketValueGame, currentSeason: number): { entries: Map<string, PlayerMatchEntry[]>; latestAt: number } {
  const entries = new Map<string, PlayerMatchEntry[]>()
  const records = [...(game.matchHistory ?? []), ...(game.challengeHistory ?? [])]
    .filter(record => isOfficialPlayerStatRecord(record) && (record.homeId === 'player' || record.awayId === 'player'))
    .sort((a, b) => b.createdAt - a.createdAt)
  let latestAt = 0
  const seen = new Set<string>()
  for (const record of records) {
    if (seen.has(record.id)) continue
    seen.add(record.id)
    if (Number.isFinite(record.createdAt) && record.createdAt > latestAt) latestAt = record.createdAt
    const season = record.seasonIndex ?? (game.season && record.createdAt >= game.season.startedAt ? currentSeason : 1)
    if (season < Math.max(1, currentSeason - 1) || season > currentSeason) continue
    const side = record.homeId === 'player' ? 'home' : 'away'
    const perMatch = new Set<string>()
    for (const stat of record.playerStats ?? []) {
      if (stat.side !== side || !Number.isFinite(stat.minutes) || stat.minutes <= 0) continue
      const id = statsId(stat)
      if (!id || perMatch.has(id)) continue
      perMatch.add(id)
      let list = entries.get(id)
      if (!list) {
        list = []
        entries.set(id, list)
      }
      list.push({
        createdAt: record.createdAt,
        season,
        minutes: Math.min(FULL_MATCH_MINUTES, stat.minutes),
        rating: ratingOf(stat),
      })
    }
  }
  return { entries, latestAt }
}

// Histories are appended at the head, or replaced by sync/pruning. Rating/minutes are
// already in the official summary; hydrating a cold record doesn't change this signal.
type HistoryStamp = { records: MatchRecord[] | undefined; count: number; head: MatchRecord | undefined }
const stamp = (records: MatchRecord[] | undefined): HistoryStamp => ({ records, count: records?.length ?? 0, head: records?.[0] })
const sameStamp = (cached: HistoryStamp, records: MatchRecord[] | undefined) => cached.records === records && cached.count === (records?.length ?? 0) && cached.head === records?.[0]
const byGame = new WeakMap<MarketValueGame, { season: number; startedAt: number | undefined; league: HistoryStamp; challenge: HistoryStamp; entries: Map<string, PlayerMatchEntry[]>; latestAt: number }>()

function readHistory(game: MarketValueGame): { season: number; entries: Map<string, PlayerMatchEntry[]>; latestAt: number } {
  const season = game.season?.index ?? 1
  const startedAt = game.season?.startedAt
  const cached = byGame.get(game)
  if (cached && cached.season === season && cached.startedAt === startedAt && sameStamp(cached.league, game.matchHistory) && sameStamp(cached.challenge, game.challengeHistory)) {
    return { season, entries: cached.entries, latestAt: cached.latestAt }
  }
  const { entries, latestAt } = collectHistory(game, season)
  byGame.set(game, { season, startedAt, league: stamp(game.matchHistory), challenge: stamp(game.challengeHistory), entries, latestAt })
  return { season, entries, latestAt }
}

function buildPlayerSamples(list: readonly PlayerMatchEntry[] | undefined, currentSeason: number, valuationSince?: number): PlayerSamples | undefined {
  if (!list?.length) return undefined
  const cutoff = typeof valuationSince === 'number' && Number.isFinite(valuationSince) ? valuationSince : undefined
  const form: PlayerSamples = { recent: emptySamples(), current: emptySamples(), previous: emptySamples() }
  let matched = false
  for (const entry of list) {
    if (cutoff !== undefined && entry.createdAt <= cutoff) continue
    matched = true
    if (form.recent.appearances < MARKET_FORM_MATCHES) accumulate(form.recent, entry.minutes, entry.rating)
    accumulate(entry.season === currentSeason ? form.current : form.previous, entry.minutes, entry.rating)
  }
  return matched ? form : undefined
}

export function isClubControlledPlayer(game: MarketValueGame, playerId: string): boolean {
  return Boolean(
    game.roster?.some(item => item.id === playerId)
    || game.market?.listings?.some(item => item.player.id === playerId),
  )
}

export function latestOfficialMatchAt(game: MarketValueGame): number {
  return readHistory(game).latestAt
}

/** 球员加入或重签入队时重置动态身价统计起点，防止重签后重复兑现离队前的旧战绩。 */
export function stampValuationSince(game: MarketValueGame, player: Player): void {
  const latest = latestOfficialMatchAt(game)
  if (latest > 0) player.valuationSince = latest
  else delete player.valuationSince
}

function adjustment(avg: number | null, minutes: number, fullWeight: number): number {
  return avg === null ? 0 : clamp((avg - NEUTRAL_RATING) * 0.13, -0.20, 0.15) * Math.min(1, minutes / fullWeight)
}

export function imprintValueDelta(player: Pick<Player, 'styleImprint'>): number {
  const xp = player.styleImprint?.xp ?? 0
  if (xp >= STYLE_IMPRINT_MAX_XP) return 0.06
  if (xp >= STYLE_IMPRINT_GOLD_XP) return 0.03
  return 0
}

export function contractValueDelta(player: Pick<Player, 'contract'>, seasonIndex: number): number {
  if (!player.contract?.expiresSeason) return 0
  const remaining = player.contract.expiresSeason - seasonIndex
  return remaining <= 1 ? -0.20 : 0
}

/** 真实 AI 收购封顶价（真球星最高 1.20×，青训与随机人最高 1.00×，绝不催生通胀泡沫）。 */
export function aiAcquisitionCapValue(player: Player, effectiveValue: number): number {
  const capRatio = isRealStarValuation(player) ? 1.20 : 1.00
  return Math.min(VALUE_CAP, Math.round(effectiveValue * capRatio / 1_000) * 1_000)
}

/** S5 有界加法动态估值（S7 起底价叠加年龄动态加权）：锚定原始 CA / 年龄加权底价，本队球员再叠加表现 (-20%~+15%) + 烙印 (0/+3%/+6%) + 合同年限 (0/-20%)，总上浮硬锁 +20%；支持离队重签后 valuationSince 起点重置。 */
export function marketValuation(game: MarketValueGame, player: Player): MarketValuation {
  const currentSeason = valuationSeasonOf(game)
  const gk = Boolean((player.basePositions ?? player.positions)?.GK > 0)
  const rawBaseValue = basePlayerMarketValue(player)
  const baseValue = basePlayerMarketValue(player, currentSeason)
  const ageWeighted = Boolean(baseValue && isAgeValuationActive(currentSeason) && typeof player.age === 'number' && Number.isFinite(player.age))
  const ageMultiplier = ageWeighted ? ageValueMultiplier(player.age, gk, currentSeason) : 1
  const ageDelta = ageMultiplier - 1
  const ageStage = ageValueStage(player.age, gk)
  const ageMeta = { rawBaseValue, ageMultiplier, ageDelta, ageStage, ageWeighted }

  const own = Boolean(baseValue && !isYouthTrainee(player) && isClubControlledPlayer(game, player.id))
  let form: PlayerSamples | undefined
  if (own) {
    const history = readHistory(game)
    form = buildPlayerSamples(history.entries.get(player.id), history.season, player.valuationSince)
  }
  if (!own) {
    return {
      value: baseValue,
      baseValue,
      ...ageMeta,
      changePercent: 0,
      formDelta: 0,
      imprintDelta: 0,
      contractDelta: 0,
      recentAverage: null,
      recentRatedMatches: 0,
      seasonAverage: null,
      seasonRatedMatches: 0,
      usesPreviousSeason: false,
    }
  }
  const imprintDelta = imprintValueDelta(player)
  const contractDelta = contractValueDelta(player, currentSeason)
  if (!form) {
    const totalDelta = clamp(imprintDelta + contractDelta, VALUATION_TOTAL_DELTA_MIN, VALUATION_TOTAL_DELTA_MAX)
    const value = clamp(Math.round(baseValue * (1 + totalDelta) / 1_000) * 1_000, 1_000, VALUE_CAP)
    return {
      value,
      baseValue,
      ...ageMeta,
      changePercent: baseValue ? (value / baseValue - 1) * 100 : 0,
      formDelta: 0,
      imprintDelta,
      contractDelta,
      recentAverage: null,
      recentRatedMatches: 0,
      seasonAverage: null,
      seasonRatedMatches: 0,
      usesPreviousSeason: false,
    }
  }
  const { recent, current, previous } = form
  // Fade the previous season out over the first five full-match equivalents in the new season.
  const previousWeight = Math.min(450, previous.minutes) * Math.max(0, 1 - current.minutes / 450)
  const seasonMinutes = current.minutes + previousWeight
  const seasonAverage = seasonMinutes ? (current.sum + (previous.minutes ? previous.sum / previous.minutes * previousWeight : 0)) / seasonMinutes : null
  const recentAverage = recent.minutes ? recent.sum / recent.minutes : null
  const formDelta = clamp(0.6 * adjustment(recentAverage, recent.minutes, 450) + 0.4 * adjustment(seasonAverage, seasonMinutes, 900), -0.20, 0.15)
  const totalDelta = clamp(formDelta + imprintDelta + contractDelta, VALUATION_TOTAL_DELTA_MIN, VALUATION_TOTAL_DELTA_MAX)
  const value = clamp(Math.round(baseValue * (1 + totalDelta) / 1_000) * 1_000, 1_000, VALUE_CAP)
  return {
    value,
    baseValue,
    ...ageMeta,
    changePercent: (value / baseValue - 1) * 100,
    formDelta,
    imprintDelta,
    contractDelta,
    recentAverage,
    recentRatedMatches: recent.rated,
    seasonAverage,
    seasonRatedMatches: current.rated + (previousWeight > 0 ? previous.rated : 0),
    usesPreviousSeason: previousWeight > 0,
  }
}
