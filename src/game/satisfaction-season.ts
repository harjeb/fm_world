import {
  addAmbitionContributionToSatisfaction,
  openSatisfactionConcern,
  resolveSatisfactionConcern,
  type SatisfactionState,
} from './satisfaction.ts'
import { settleSeasonGoalPromise, type SeasonGoalEvidence } from './satisfaction-promises.ts'

export type BoardSatisfactionGrade = 'S' | 'A' | 'B' | 'C' | 'D'

const BOARD_POINTS: Record<BoardSatisfactionGrade, number> = { S: 6, A: 4, B: 0, C: -4, D: -6 }

/** Settles every active personal goal that matches the final authoritative evidence. */
export function settleSatisfactionSeasonGoals(
  state: SatisfactionState,
  evidence: SeasonGoalEvidence,
): { state: SatisfactionState; changed: boolean } {
  let changed = false
  for (const promise of state.promises.seasonGoals) {
    if (promise.status !== 'active') continue
    const result = settleSeasonGoalPromise(promise, evidence)
    if (!result.changed) continue
    const index = state.promises.seasonGoals.indexOf(promise)
    state.promises.seasonGoals[index] = result.promise
    changed = addAmbitionContributionToSatisfaction(state, {
      sourceId: `season-goal:${result.promise.id}:${evidence.eventId}`,
      rootId: `season-goal:${result.promise.id}`,
      points: result.ambitionDelta,
      eventId: `season-goal:${result.promise.id}:${evidence.eventId}`,
      reasonCodes: [result.promise.status === 'fulfilled' ? 'season-goal-fulfilled' : 'season-goal-breached'],
    }) || changed
    if (result.promise.status === 'breached') {
      openSatisfactionConcern(state, {
        kind: 'ambition',
        rootCauseId: `season-goal:${result.promise.id}`,
        sourceEventId: `season-goal:${result.promise.id}:${evidence.eventId}`,
        respondByMatches: 2,
      })
    } else {
      const concern = state.concerns.find(item => item.rootCauseId === `season-goal:${result.promise.id}` && item.status !== 'resolved')
      if (concern) resolveSatisfactionConcern(state, concern.id, `season-goal:${result.promise.id}:${evidence.eventId}`)
    }
  }
  if (changed) state.revision++
  return { state, changed }
}

/**
 * Board grade is a separate, explainable source. It is scaled for players who joined
 * mid-season and did not experience at least ten league matches.
 */
export function applyBoardSatisfactionContribution(
  state: SatisfactionState,
  input: { season: number; grade: BoardSatisfactionGrade; eventId: string; eligibleLeagueMatches?: number },
): boolean {
  if (!Number.isSafeInteger(input.season) || input.season < 1 || !(input.grade in BOARD_POINTS)) throw new Error('Invalid board season evidence')
  const matches = input.eligibleLeagueMatches ?? 10
  const weight = Math.max(0, Math.min(1, matches / 10))
  const points = Math.round(BOARD_POINTS[input.grade] * weight * 100) / 100
  return addAmbitionContributionToSatisfaction(state, {
    sourceId: `board:${input.season}:${input.eventId}`,
    rootId: `board:${input.season}`,
    points,
    eventId: `board:${input.season}:${input.eventId}`,
    reasonCodes: [`board:${input.grade}`],
  })
}
