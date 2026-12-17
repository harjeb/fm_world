import type {
  AITeam,
  DetailedPosition,
  FormationId,
  GameState,
  Lineup,
  MatchMentality,
  MatchRecord,
  SkillId,
} from '../types.ts'
import type { MatchState } from '../match/types.ts'
import type { StyleId } from '../pes/tactics.ts'
import type { MatchPlanId } from '../pes/match-plan.ts'
import type { StyleImprintId } from '../style-imprint.ts'

// Keep expedition saves readable while the mode is out of rotation.
export const DYNASTY_ENABLED = false
export type TourMode = 'expedition' | 'free' | 'superLeague' | 'sparring'
export type TourGame = Pick<GameState, 'seed' | 'clubName' | 'lineup' | 'roster' | 'tours' | 'cosmetics'> & {
  season: { index: number; startedAt: number }
  world?: { seasonIndex: number }
  pve?: Pick<NonNullable<GameState['pve']>, 'legends'>
  activeMatch?: unknown
}
export type Station = 'academy' | 'market' | 'studio'
export type Service = 'focus' | 'group' | 'convert' | 'recruit' | 'imprint' | 'skill' | 'basic'
export type TourAction = {
  type: 'begin' | 'service' | 'manual' | 'camp' | 'lineup' | 'play' | 'quit' | 'remember'
  slot?: number
  players?: string[]
  station?: Station
  service?: Service
  position?: DetailedPosition
  replace?: string
  choice?: number
  skill?: SkillId
  imprint?: StyleImprintId
  style?: StyleId
  plan?: MatchPlanId
  formation?: FormationId
  lineup?: string[]
  corner?: string
  penalty?: string
  freeKick?: string
  manuals?: number[]
  segment?: boolean
  mentality?: MatchMentality
  out?: string
  sub?: string
}
export type TourRequest = TourAction & { mode: TourMode; season: number; revision: number }
export type Fitness = { missed: number; injured: number; yellows: number; condition: number }
export type FitnessMap = Record<string, Fitness>
export type Summary = Pick<
  MatchRecord,
  'id' | 'result' | 'score' | 'shootout' | 'homeName' | 'awayName' | 'environment'
> & { home: boolean; title: string }
export type BaseTour = {
  seed: number
  season: number
  team: AITeam
  fitness: FitnessMap
  history: Summary[]
  reason?: string
}
export type Expedition = BaseTour & {
  volume: number
  stage: 'prepare' | 'ready' | 'manual' | 'route' | 'camp' | 'ended'
  matches: number
  cleared: number
  coins: number
  resolve: number
  station?: Station
  manuals: number[]
  equipped: number[]
  investment: Record<string, number>
  growth: Record<string, number>
  diary: string[]
  goals: Record<string, number>
  assists?: Record<string, number>
  remembered?: string
  previous?: string[]
  rotated?: boolean
}
export type FixtureResult = {
  round: number
  home: number
  away: number
  hg: number
  ag: number
  discipline: [number, number]
}
export type League = BaseTour & {
  round: number
  stage: 'ready' | 'ended'
  practice?: number
  results: FixtureResult[]
  opponents: Record<number, FitnessMap>
}
export type TourArchive = {
  season: number
  scores: number[]
  grade: number
  league?: { points: number; rank: number; titles: string[] }
}
export type Keepsake = {
  season: number
  volume: number
  free: boolean
  name: string
  number?: number
  matches: number
  cleared: number
  initial: number
  final: number
  goals: number
  assists: number
  route: string[]
}
export type Tours = {
  keepsakes?: Keepsake[]
  version: 1
  revision: number
  season: number
  scores: number[]
  archive: TourArchive[]
  expedition?: Expedition
  free?: Expedition
  superLeague?: League
  sparring?: League
  live?: { mode: TourMode; state: MatchState; side: 'home' | 'away'; lineup: Lineup; segment: number }
  records: MatchRecord[]
  replay?: { id: string; state: MatchState }
}
export function requireTour(ok: unknown, message = '当前操作无效，请刷新后重试'): asserts ok {
  if (!ok) throw new Error(message)
}
export const unavailable = (f?: Fitness) => !!f && (f.injured > 0 || f.missed > 0)
