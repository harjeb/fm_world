import { SSS_LEGEND_TEAMS } from '../data/legend-teams.ts'
import { legendTeamById } from '../legend.ts'
import { splitSeed } from '../rng.ts'
import { autoFillLineup, BENCH_SIZE } from '../squad.ts'
import type { Player } from '../types.ts'
import type { TourGame as GameState } from './model.ts'
import { requireTour, type FixtureResult, type League } from './model.ts'

export const PLAYER_SLOT = 5
const slots = [
  'barcelona-2008-09',
  'man-utd-2007-08',
  'real-madrid-2016-17',
  'bayern-2012-13',
  'barcelona-2010-11',
  '',
  'arsenal-2003-04',
  'real-madrid-2001-02',
  'milan-2006-07',
  'barcelona-2014-15',
  'inter-2009-10',
]
export const leagueClubs = slots.map((key) => SSS_LEGEND_TEAMS.find((t) => t.id === key + '-sss'))
export const missingLegends = (game: GameState) =>
  SSS_LEGEND_TEAMS.filter((team) => !(game.pve?.legends[team.id]?.won ?? 0))
export const eligible = (game: GameState) =>
  game.roster.filter((p) => !p.youthOrigin || p.youthOrigin.promotedAt !== undefined)
export const leagueNames = (name: string) => leagueClubs.map((c) => (c ? c.club + ' ' + c.season : name))
export function legendOpponent(slot: number) {
  const club = leagueClubs[slot]
  const team = club && legendTeamById(club.id)
  requireTour(team, '请先载入传奇阵容')
  if (slot === 0) team.lineup.matchPlan = 'highPressBlitz'
  if (slot === 4) team.lineup.matchPlan = 'controlTempo'
  if (slot === 9) team.lineup.matchPlan = 'fastStart'
  return team
}

export function leaguePairs(round: number): [number, number][] {
  return Array.from({ length: 5 }, (_, i) => {
    const k = i + 1,
      a = (round + k) % 11,
      b = (round - k + 11) % 11
    return k % 2 ? [a, b] : [b, a]
  })
}

export function registerLeague(
  game: GameState,
  season: number,
  ids: string[] | undefined,
  practice?: number,
  serial = 0,
): League {
  requireTour(practice === undefined || (Number.isInteger(practice) && !!leagueClubs[practice]), '请选择对手')
  const pool = eligible(game)
  const selection = practice === undefined ? ids : pool.map((p) => p.id)
  requireTour(
    Array.isArray(selection) &&
      (practice !== undefined || selection.length === 23) &&
      new Set(selection).size === selection.length,
    '请选择 23 名不同的一线队球员',
  )
  const selected: Player[] = selection.map((id) => {
    const p = pool.find((p) => p.id === id)
    requireTour(p, '报名名单已变化，请重新选择')
    return { ...structuredClone(p), condition: 100, recoveryAt: undefined, history: undefined }
  })
  const keepers = selected.filter((p) => p.positions.GK > 0).length
  requireTour(
    keepers >= (practice === undefined ? 2 : 1) && selected.length - keepers >= (practice === undefined ? 16 : 10),
    '正式赛至少需要两名门将和 16 名外场球员，演练需要一套完整首发',
  )
  const source = game.lineup
  const lineup = autoFillLineup(selected, source.formationId, source.tactics)
  if (source.starters.every((s) => selection.includes(s.playerId))) {
    lineup.starters = structuredClone(source.starters)
    const subs = selected.map((p) => p.id).filter((id) => !lineup.starters.some((s) => s.playerId === id))
    lineup.bench = [...new Set([...source.bench.filter((id) => subs.includes(id)), ...subs])].slice(0, BENCH_SIZE)
  }
  lineup.tacticalStyle = source.tacticalStyle
  lineup.tacticalInstructions = structuredClone(source.tacticalInstructions)
  lineup.matchPlan = source.matchPlan
  lineup.setPiecePlan = structuredClone(source.setPiecePlan)
  lineup.setPieceRoutines = structuredClone(source.setPieceRoutines)
  lineup.autoShout = true
  return {
    season,
    stage: 'ready',
    round: 0,
    practice,
    results: [],
    opponents: {},
    history: [],
    fitness: {},
    seed: splitSeed(game.seed, practice === undefined ? `super-league:${season}` : `sparring:${serial}`),
    team: {
      id: 'player',
      name: game.clubName,
      short: '本队',
      players: selected,
      lineup,
      formationId: lineup.formationId,
      tactics: lineup.tactics,
      style: '超联',
      strength: 5,
      color: '#20bd94',
      accent: '#ffde84',
      playerNames: [],
      starPlayerIds: [],
    },
  }
}

export function standings(fixtures: FixtureResult[]) {
  const rows = slots.map((_, slot) => ({
    slot,
    rank: 1,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    gf: 0,
    ga: 0,
    gd: 0,
    points: 0,
    discipline: 0,
  }))
  for (const match of fixtures) {
    for (const home of [true, false]) {
      const row = rows[home ? match.home : match.away]
      const gf = home ? match.hg : match.ag,
        ga = home ? match.ag : match.hg
      row.played++
      row.gf += gf
      row.ga += ga
      row.gd += gf - ga
      row.discipline += match.discipline[home ? 0 : 1]
      if (gf > ga) {
        row.wins++
        row.points += 3
      } else if (gf === ga) {
        row.draws++
        row.points++
      } else row.losses++
    }
  }
  type Row = (typeof rows)[number]
  const primary = (a: Row, b: Row) => b.points - a.points || b.gd - a.gd || b.gf - a.gf || b.wins - a.wins
  const mini = rows.map((row) => {
    let points = 0,
      gd = 0,
      gf = 0
    for (const f of fixtures) {
      if (primary(rows[f.home], row) || primary(rows[f.away], row)) continue
      if (row.slot !== f.home && row.slot !== f.away) continue
      const diff = row.slot === f.home ? f.hg - f.ag : f.ag - f.hg
      gd += diff
      gf += row.slot === f.home ? f.hg : f.ag
      points += diff > 0 ? 3 : diff === 0 ? 1 : 0
    }
    return { points, gd, gf }
  })
  const compare = (a: Row, b: Row) => {
    const l = mini[a.slot],
      r = mini[b.slot]
    return primary(a, b) || r.points - l.points || r.gd - l.gd || r.gf - l.gf || a.discipline - b.discipline
  }
  rows.sort(compare)
  rows.forEach((r, i) => {
    if (i) r.rank = compare(r, rows[i - 1]) ? i + 1 : rows[i - 1].rank
  })
  return rows
}

export const leaguePrizes = [
  [6, '挑战者纪念章'],
  [12, '超联客场球衣纹样'],
  [18, '王者盾徽'],
  [24, '传奇征服者'],
  [28, '神话队名装饰'],
  [30, '不朽全胜奖杯'],
] as const
export function leagueHonours(league?: League) {
  if (!league || league.practice !== undefined || league.results.length !== 55) return
  const { points, rank } = standings(league.results).find((t) => t.slot === PLAYER_SLOT)!
  const titles: string[] = leaguePrizes.filter(([target]) => points >= target).map(([, title]) => title)
  if (rank === 1) titles.unshift('传奇超级联赛冠军')
  return { points, rank, titles }
}
