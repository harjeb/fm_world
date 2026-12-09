import type { GoalCriterion } from './satisfaction-promises.ts'

export type GoalOption = 'title' | 'promotion' | 'top-half' | 'survival'

/**
 * Turns the legacy negotiation label into the structured condition shown at signing.
 * `title` means the champion league title at the top tier and promotion below it; it never
 * silently becomes a top-quarter target.
 */
export function goalCriterionFor(option: GoalOption, tier: 'champions' | 'division1' | 'division2' | null, teamCount: number): GoalCriterion {
  const teams = Number.isSafeInteger(teamCount) && teamCount > 0 ? teamCount : 20
  switch (option) {
    case 'title':
      return tier === 'champions' || tier === null ? { kind: 'champion' } : { kind: 'promoted' }
    case 'promotion':
      return { kind: 'max-rank', maxRank: Math.max(1, Math.ceil(teams * 0.25)) }
    case 'top-half':
      return { kind: 'max-rank', maxRank: Math.max(1, Math.ceil(teams * 0.5)) }
    case 'survival':
      return tier === 'division2'
        ? { kind: 'max-rank', maxRank: Math.max(1, Math.ceil(teams * 0.75)) }
        : { kind: 'not-relegated' }
  }
}

/** Remaining league matches decide whether the promise is for this season or the next one. */
export function goalSeasonFor(remainingMatches: number, currentSeason: number): number {
  if (!Number.isSafeInteger(remainingMatches) || !Number.isSafeInteger(currentSeason) || currentSeason < 1) {
    throw new Error('Invalid season goal window')
  }
  return remainingMatches >= 10 ? currentSeason : currentSeason + 1
}

export const GOAL_OPTION_LABELS: Record<GoalOption, string> = {
  title: '本季争夺最高荣誉',
  promotion: '冲击上游',
  'top-half': '稳居前半区',
  survival: '完成保级',
}

export function goalCriterionText(criterion: GoalCriterion): string {
  switch (criterion.kind) {
    case 'champion': return '本季夺冠'
    case 'promoted': return '本季获得升级资格'
    case 'not-relegated': return '本季不降级'
    case 'max-rank': return `本季联赛排名前 ${criterion.maxRank}`
  }
}
