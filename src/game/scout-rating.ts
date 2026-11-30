import type { AttrKey, Attributes, DetailedPosition, DetailedPositionTable, Foot, GameState, PositionTable, RoleId, StyleId } from './types.ts'
import { PLAYABLE_PROFICIENCY, positionMultiplier } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { ROLES, roleFit, rolesForSlot } from './data/roles.ts'
import { DETAILED_POSITIONS, detailedPositionForSlot, detailedPositionValue, isDetailedPosition } from './detailed-positions.ts'

/** 本赛区所有球队的当前阵容；不混入其他赛区或候选球员。数据未加载齐时不伪造联赛参照。 */
export function leaguePositionSubjects(game: Pick<GameState, 'roster' | 'aiTeams' | 'season'>): ScoutSubject[] {
  const ids = game.season.clubIds?.filter(id => id !== 'player')
  const teams = game.aiTeams ?? []
  if (!teams.length || (ids && !ids.length) || ids?.some(id => !teams.some(team => team.id === id))) return []
  const inLeague = ids ? teams.filter(team => ids.includes(team.id)) : teams
  if (inLeague.some(team => !team.players?.length)) return []
  return [...game.roster, ...inLeague.flatMap(team => team.players)]
}

/** Only supplied information is used. Attribute values use normal storage units, not 0–100 ratings. */
export type ScoutSubject = {
  attrs: Partial<Attributes>
  positions: PositionTable
  detailedPositions?: DetailedPositionTable
  foot?: Foot
  style?: StyleId
}

export type PositionRelativeRating = {
  position: DetailedPosition
  role: RoleId
  /** Role fit (rating scale) multiplied by position proficiency. */
  score: number
  /** Median score at this position in the reference pool. */
  reference: number
  /** Tie-adjusted percentile (0–100) and size of the position's reference pool. */
  percentile: number
  sampleSize: number
  stars: number
}

// Take the union of roles allowed by actual formation slots for each detailed position.
const positionRoles = new Map<DetailedPosition, RoleId[]>()
for (const formation of Object.values(FORMATIONS)) {
  for (const slot of formation.slots) {
    const position = detailedPositionForSlot(slot)
    const roles = positionRoles.get(position) ?? []
    for (const role of rolesForSlot(slot)) if (!roles.includes(role)) roles.push(role)
    positionRoles.set(position, roles)
  }
}

function positionScore(subject: ScoutSubject, position: DetailedPosition): { role: RoleId; score: number } | null {
  if (!subject?.positions || !subject.attrs) return null
  // Match the game's player scale convention; do not compare keepers with outfield players.
  const isGk = subject.positions.GK > 0
  if (isGk !== (position === 'GK')) return null
  const proficiency = detailedPositionValue(subject, position)
  if (proficiency < PLAYABLE_PROFICIENCY) return null
  let best: { role: RoleId; score: number } | null = null
  for (const role of positionRoles.get(position) ?? []) {
    const keys = Object.keys(ROLES[role].weights) as AttrKey[]
    // A role with unknown inputs is not an estimate of zero; only evaluate complete roles.
    if (!keys.every(key => typeof subject.attrs[key] === 'number' && Number.isFinite(subject.attrs[key]) && subject.attrs[key]! >= 0)) continue
    const score = roleFit(subject.attrs as Record<string, number>, role, isGk) * positionMultiplier(proficiency)
    if (!best || score > best.score) best = { role, score }
  }
  return best
}

type PositionReferences = Partial<Record<DetailedPosition, readonly number[]>>

function referenceScores(pool: readonly ScoutSubject[], position: DetailedPosition): number[] {
  return pool.map(player => positionScore(player, position)?.score)
    .filter((score): score is number => score !== undefined && Number.isFinite(score) && score > 0)
    .sort((a, b) => a - b)
}

function scoreBoundary(scores: readonly number[], target: number): number {
  let low = 0, high = scores.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (scores[mid] < target) low = mid + 1
    else high = mid
  }
  return low
}

function ratingWithScores(subject: ScoutSubject, position: DetailedPosition, scores?: readonly number[]): PositionRelativeRating | null {
  if (!scores?.length) return null
  const result = positionScore(subject, position)
  if (!result || !Number.isFinite(result.score)) return null
  const sampleSize = scores.length
  const reference = (scores[Math.floor((sampleSize - 1) / 2)] + scores[Math.floor(sampleSize / 2)]) / 2
  // Equal scores share the midpoint of their ranks, even if every player is tied.
  const below = scoreBoundary(scores, result.score - 1e-7)
  const belowOrEqual = scoreBoundary(scores, result.score + 1e-7)
  const quantile = (below + belowOrEqual) / (2 * sampleSize)
  // Positive scores range from 1 to 5 stars; a zero fit remains 0 stars.
  const stars = result.score <= 0 ? 0 : Math.round((1 + 4 * quantile) * 2) / 2
  return { position, ...result, reference, percentile: quantile * 100, sampleSize, stars }
}

export function positionRelativeRating(subject: ScoutSubject, position: DetailedPosition, roster: readonly ScoutSubject[]): PositionRelativeRating | null {
  return isDetailedPosition(position) ? ratingWithScores(subject, position, referenceScores(roster, position)) : null
}

/** Reuse one sorted distribution per position across all reports. */
export function positionReferences(pool: readonly ScoutSubject[]): PositionReferences {
  const references: PositionReferences = {}
  for (const position of DETAILED_POSITIONS) {
    const scores = referenceScores(pool, position)
    if (scores.length) references[position] = scores
  }
  return references
}

export function preferredRatingsWithReferences(subject: ScoutSubject, references: PositionReferences): PositionRelativeRating[] {
  return DETAILED_POSITIONS.map(position => ratingWithScores(subject, position, references[position]))
    .filter((rating): rating is PositionRelativeRating => rating !== null)
    .sort((a, b) => b.score - a.score)
}

/** All comparable positions, strongest role-fit score first. */
export function preferredPositionRatings(subject: ScoutSubject, roster: readonly ScoutSubject[]): PositionRelativeRating[] {
  return preferredRatingsWithReferences(subject, positionReferences(roster))
}
