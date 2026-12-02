import type { GameState, MatchRecord, Player, PlayerMatchStats } from './types.ts'
import { basePlayerMarketValue, VALUE_CAP } from './pricing.ts'
import { isOfficialPlayerStatRecord } from './player-stats.ts'
import { performanceRating } from './match/performance.ts'
import { isYouthTrainee } from './youth.ts'

export const MARKET_FORM_MATCHES = 10
const NEUTRAL_RATING = 6.3
const FULL_MATCH_MINUTES = 90

export type MarketValueGame = Partial<Pick<GameState, 'cards' | 'roster' | 'season' | 'matchHistory' | 'challengeHistory'>>
export type MarketValuation = {
  value: number
  baseValue: number
  /** 实际身价相对底价的变化（百分比，含原有价格上下限）。 */
  changePercent: number
  recentAverage: number | null
  recentRatedMatches: number
  seasonAverage: number | null
  seasonRatedMatches: number
  usesPreviousSeason: boolean
}

type Samples = { appearances: number; rated: number; minutes: number; sum: number }
type PlayerSamples = { recent: Samples; current: Samples; previous: Samples }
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

function collectSamples(game: MarketValueGame, currentSeason: number): Map<string, PlayerSamples> {
  const forms = new Map<string, PlayerSamples>()
  const records = [...(game.matchHistory ?? []), ...(game.challengeHistory ?? [])]
    .filter(record => isOfficialPlayerStatRecord(record) && (record.homeId === 'player' || record.awayId === 'player'))
    .sort((a, b) => b.createdAt - a.createdAt)
  const seen = new Set<string>()
  for (const record of records) {
    const season = record.seasonIndex ?? (game.season && record.createdAt >= game.season.startedAt ? currentSeason : 1)
    if (season < Math.max(1, currentSeason - 1) || season > currentSeason || seen.has(record.id)) continue
    seen.add(record.id)
    const side = record.homeId === 'player' ? 'home' : 'away'
    const perMatch = new Set<string>()
    for (const stat of record.playerStats ?? []) {
      if (stat.side !== side || !Number.isFinite(stat.minutes) || stat.minutes <= 0) continue
      const id = statsId(stat)
      if (!id || perMatch.has(id)) continue
      perMatch.add(id)
      const form = forms.get(id) ?? { recent: emptySamples(), current: emptySamples(), previous: emptySamples() }
      const minutes = Math.min(FULL_MATCH_MINUTES, stat.minutes)
      const rating = ratingOf(stat)
      if (form.recent.appearances < MARKET_FORM_MATCHES) accumulate(form.recent, minutes, rating)
      accumulate(season === currentSeason ? form.current : form.previous, minutes, rating)
      forms.set(id, form)
    }
  }
  return forms
}

// Histories are appended at the head, or replaced by sync/pruning. Rating/minutes are
// already in the official summary; hydrating a cold record doesn't change this signal.
type HistoryStamp = { records: MatchRecord[] | undefined; count: number; head: MatchRecord | undefined }
const stamp = (records: MatchRecord[] | undefined): HistoryStamp => ({ records, count: records?.length ?? 0, head: records?.[0] })
const sameStamp = (cached: HistoryStamp, records: MatchRecord[] | undefined) => cached.records === records && cached.count === (records?.length ?? 0) && cached.head === records?.[0]
const byGame = new WeakMap<MarketValueGame, { season: number; startedAt: number | undefined; league: HistoryStamp; challenge: HistoryStamp; samples: Map<string, PlayerSamples> }>()

function readSamples(game: MarketValueGame): Map<string, PlayerSamples> {
  const season = game.season?.index ?? 1
  const startedAt = game.season?.startedAt
  const cached = byGame.get(game)
  if (cached && cached.season === season && cached.startedAt === startedAt && sameStamp(cached.league, game.matchHistory) && sameStamp(cached.challenge, game.challengeHistory)) return cached.samples
  const samples = collectSamples(game, season)
  byGame.set(game, { season, startedAt, league: stamp(game.matchHistory), challenge: stamp(game.challengeHistory), samples })
  return samples
}

function adjustment(avg: number | null, minutes: number, fullWeight: number): number {
  return avg === null ? 0 : clamp((avg - NEUTRAL_RATING) * 0.13, -0.2, 0.25) * Math.min(1, minutes / fullWeight)
}

/** Player-club valuation only: original CA anchor, official performance, bounded and shrunk on small samples. */
export function marketValuation(game: MarketValueGame, player: Player): MarketValuation {
  const baseValue = basePlayerMarketValue(player)
  const form = baseValue && !isYouthTrainee(player) && game.roster?.some(item => item.id === player.id) ? readSamples(game).get(player.id) : undefined
  if (!form) return { value: baseValue, baseValue, changePercent: 0, recentAverage: null, recentRatedMatches: 0, seasonAverage: null, seasonRatedMatches: 0, usesPreviousSeason: false }
  const { recent, current, previous } = form
  // Fade the previous season out over the first five full-match equivalents in the new season.
  const previousWeight = Math.min(450, previous.minutes) * Math.max(0, 1 - current.minutes / 450)
  const seasonMinutes = current.minutes + previousWeight
  const seasonAverage = seasonMinutes ? (current.sum + (previous.minutes ? previous.sum / previous.minutes * previousWeight : 0)) / seasonMinutes : null
  const recentAverage = recent.minutes ? recent.sum / recent.minutes : null
  const delta = 0.6 * adjustment(recentAverage, recent.minutes, 450) + 0.4 * adjustment(seasonAverage, seasonMinutes, 900)
  const value = clamp(Math.round(baseValue * (1 + delta) / 1_000) * 1_000, 1_000, VALUE_CAP)
  return { value, baseValue, changePercent: (value / baseValue - 1) * 100, recentAverage, recentRatedMatches: recent.rated, seasonAverage, seasonRatedMatches: current.rated + (previousWeight > 0 ? previous.rated : 0), usesPreviousSeason: previousWeight > 0 }
}
