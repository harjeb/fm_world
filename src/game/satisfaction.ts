export type SatisfactionRole = 'star' | 'first-team' | 'rotation' | 'prospect' | null
export type SatisfactionBand = 'happy' | 'stable' | 'unhappy' | 'critical'

export type SatisfactionState = {
  version: 1
  clubId: string
  playerId: string
  membershipId: string
  role: SatisfactionRole
  score: number
  band: SatisfactionBand
  pendingBand?: { band: SatisfactionBand; matches: number }
  factors: { results: number; playingTime: number; ambition: number; relationship: number }
  appearances: { matchId: string; minuteShare: number }[]
  roleWarning: boolean
  /** Persist separately from presentation history; do not prune while events can be retried. */
  settledMatchIds: string[]
}

export type SatisfactionMatch = {
  id: string
  competition: 'league' | 'season-cup' | 'friendly' | 'pve'
  result: 'win' | 'draw' | 'loss'
  participation: 'eligible' | 'exempt' | 'unknown'
  /** Display minutes; an injury-adjusted denominator must come from authoritative evidence. */
  playedMinutes: number | null
  availableMinutes: number | null
}

const limits: Record<Exclude<SatisfactionRole, null | 'prospect'>, number> = {
  star: 0.7, 'first-team': 0.55, rotation: 0.25,
}
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))
const round = (value: number): number => Math.round(value * 100) / 100

export function createSatisfaction(clubId: string, playerId: string, membershipId: string, role: SatisfactionRole): SatisfactionState {
  if (!clubId || !playerId || !membershipId || ![null, 'prospect', 'star', 'first-team', 'rotation'].includes(role)) {
    throw new Error('Invalid satisfaction identity or role')
  }
  return {
    version: 1, clubId, playerId, membershipId, role, score: 70, band: 'stable',
    factors: { results: 0, playingTime: 0, ambition: 0, relationship: 0 },
    appearances: [], roleWarning: false, settledMatchIds: [],
  }
}

function nextBand(state: SatisfactionState): void {
  const { score, band } = state
  let target: SatisfactionBand | undefined
  let needed = 2
  if (band !== 'critical' && score < 35) { target = 'critical'; needed = 3 }
  else if (band === 'critical' && score >= 40) target = 'unhappy'
  else if (band === 'unhappy' && score >= 60) target = 'stable'
  else if ((band === 'stable' || band === 'happy') && score < 55) target = 'unhappy'
  else if (band === 'happy' && score < 75) target = 'stable'
  else if (band === 'stable' && score >= 80) target = 'happy'
  if (!target) { delete state.pendingBand; return }
  const matches = state.pendingBand?.band === target ? state.pendingBand.matches + 1 : 1
  if (matches >= needed) { state.band = target; delete state.pendingBand }
  else state.pendingBand = { band: target, matches }
}

/** Pure match reducer. Callers must provide a locked membership and authoritative match evidence. */
export function settleSatisfactionMatch(previous: SatisfactionState, event: SatisfactionMatch): { state: SatisfactionState; changed: boolean } {
  if (previous.version !== 1) throw new Error('Unsupported satisfaction version')
  const factors = previous.factors
  if (!factors || !Number.isFinite(previous.score)
    || !Number.isFinite(factors.results) || factors.results < -8 || factors.results > 8
    || !Number.isFinite(factors.playingTime) || factors.playingTime < -20 || factors.playingTime > 4
    || !Number.isFinite(factors.ambition) || factors.ambition < -15 || factors.ambition > 10
    || !Number.isFinite(factors.relationship) || factors.relationship < -30 || factors.relationship > 10
    || !Array.isArray(previous.appearances) || !Array.isArray(previous.settledMatchIds)
    || previous.appearances.some(item => !item.matchId || !Number.isFinite(item.minuteShare) || item.minuteShare < 0 || item.minuteShare > 1)
    || ![null, 'prospect', 'star', 'first-team', 'rotation'].includes(previous.role)) throw new Error('Invalid satisfaction state')
  if (!event.id || !['league', 'season-cup', 'friendly', 'pve'].includes(event.competition)
    || !['win', 'draw', 'loss'].includes(event.result)
    || !['eligible', 'exempt', 'unknown'].includes(event.participation)) throw new Error('Invalid match evidence')
  if (event.competition === 'friendly' || event.competition === 'pve' || previous.settledMatchIds.includes(event.id)) {
    return { state: previous, changed: false }
  }
  const { playedMinutes: played, availableMinutes: available } = event
  if (event.participation === 'eligible') {
    if (played === null || available === null || !Number.isFinite(played) || !Number.isFinite(available)
      || played < 0 || available <= 0 || played > available || available > 120) throw new Error('Invalid appearance minutes')
  } else if (played !== null || available !== null) throw new Error('Inconsistent appearance evidence')

  const state = structuredClone(previous)
  state.settledMatchIds.push(event.id)
  const weight = played !== null && played > 0 ? 1 : 0.5
  const delta = event.result === 'win' ? 2 : event.result === 'loss' ? -2 : 0
  state.factors.results = round(clamp(0.8 * state.factors.results + weight * delta, -8, 8))
  if (event.participation === 'eligible' && played !== null && available !== null) {
    state.appearances.push({ matchId: event.id, minuteShare: played / available })
    state.appearances = state.appearances.slice(-10)
    const role = state.role
    if (role && role !== 'prospect') {
      const threshold = limits[role]
      const share = state.appearances.reduce((sum, item) => sum + item.minuteShare, 0) / state.appearances.length
      state.roleWarning = state.appearances.length >= 6 && share < threshold - 0.05
      if (state.appearances.length >= 10) {
        const target = share >= threshold ? 4 : share >= threshold - 0.05 ? 0
          : -20 * clamp((threshold - 0.05 - share) / threshold, 0, 1)
        state.factors.playingTime = round(state.factors.playingTime + clamp(target - state.factors.playingTime, -2, 2))
      }
    }
  }
  const updated = state.factors
  state.score = round(clamp(70 + updated.results + updated.playingTime + updated.ambition + updated.relationship, 0, 100))
  nextBand(state)
  return { state, changed: true }
}
