import { DETAILED_TO_POSITION, isDetailedPosition } from './detailed-positions.ts'
import type { AITeam, Fixture, MatchRecord, Position, SeasonState } from './types.ts'

export type Nominee = {
  playerId: string
  name: string
  club: string
  age?: number
  position: Position
  apps: number
  minutes: number
  goals: number
  assists: number
  cleanSheets: number
  rating: number
}
type RunningTotal = Nominee & { ratedMinutes: number; weightedSum: number }
export type AwardRace = Record<string, RunningTotal>
export type SeasonHonours = {
  final: boolean
  goldenBall?: Nominee
  youngPlayer?: Nominee
  goldenBoot?: Nominee
  playmaker?: Nominee
  goldenGlove?: Nominee
  coach?: { club: string; points: number; won: number; played: number }
  eleven: Nominee[]
}

type MatchSquad = Pick<AITeam, 'name' | 'players' | 'lineup'>

// Only consume published league results. The fixture marker also survives a queue replay.
export function recordAwardMatch(season: SeasonState, fixture: Fixture, record: Pick<MatchRecord, 'playerStats' | 'score'>, home: MatchSquad, away: MatchSquad): void {
  if (season.index < 6 || !fixture.played || fixture.formations || season.honours?.final) return
  fixture.formations = [home.lineup.formationId, away.lineup.formationId]
  const race = season.awardRace ??= {}
  for (const stat of record.playerStats) {
    if (!(stat.minutes > 0)) continue
    const team = stat.side === 'home' ? home : away
    const playerId = stat.sourceId ?? stat.playerId.slice(stat.playerId.indexOf(':') + 1)
    const player = team.players.find(p => p.id === playerId)
    const position = stat.position && isDetailedPosition(stat.position) ? DETAILED_TO_POSITION[stat.position] : stat.position ?? 'CM'
    const row = race[`p:${playerId}`] ??= {
      playerId, name: stat.name, age: player?.age, club: team.name, position,
      apps: 0, goals: 0, assists: 0, cleanSheets: 0, minutes: 0, rating: 0, ratedMinutes: 0, weightedSum: 0,
    }
    row.club = team.name
    row.apps++
    row.minutes += stat.minutes
    row.goals += stat.goals || 0
    row.assists += stat.assists ?? 0
    if (position === 'GK' && stat.minutes >= 60 && (stat.goalsConceded ?? record.score[stat.side === 'home' ? 'away' : 'home']) === 0) row.cleanSheets++
    if (stat.rating !== undefined && Number.isFinite(stat.rating)) {
      row.weightedSum += stat.rating * stat.minutes
      row.ratedMinutes += stat.minutes
      row.rating = row.weightedSum / row.ratedMinutes
    }
  }
}

function merit(a: Nominee, b: Nominee): number {
  return b.rating - a.rating || b.minutes - a.minutes || b.goals + b.assists - a.goals - a.assists || a.playerId.localeCompare(b.playerId)
}

// Freeze just the winners, not every participant, when archiving a completed division.
export function refreshSeasonHonours(season: SeasonState, names: ReadonlyMap<string, string>): void {
  if (season.index < 6 || !season.awardRace || season.honours?.final) return
  const rounds = Math.max(1, ...season.table.map(row => row.played))
  const all = Object.values(season.awardRace).map(({ weightedSum: _, ratedMinutes: __, ...row }) => row)
  const ranked = all.filter(p => p.rating > 0 && p.minutes >= rounds * 30).sort(merit)
  const leader = season.table.find(row => row.played > 0)
  const eleven: Nominee[] = []
  const slots: Position[] = ['GK', 'CB', 'CB', 'CB', 'CB', 'CM', 'CM', 'CM', 'W', 'W', 'ST']
  for (const slot of slots) {
    const next = ranked.find(p => p.position === slot && !eleven.includes(p))
    if (next) eleven.push(next)
  }
  const top = (field: 'goals' | 'assists' | 'cleanSheets') =>
    all.filter(p => p[field] > 0).sort((a, b) => b[field] - a[field] || merit(a, b))[0]
  season.honours = {
    final: season.finished,
    goldenBall: ranked[0],
    youngPlayer: ranked.find(p => p.age !== undefined && p.age <= 21),
    goldenBoot: top('goals'), playmaker: top('assists'), goldenGlove: top('cleanSheets'),
    coach: leader && { club: names.get(leader.teamId) ?? leader.teamId, points: leader.points, won: leader.won, played: leader.played },
    eleven,
  }
  if (season.finished) delete season.awardRace
}
