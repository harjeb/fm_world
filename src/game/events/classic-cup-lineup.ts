import { emptyAutoSubs } from '../match/management.ts'
import { repairSuspendedLineup, rotatePreMatch } from '../pre-match-rotation.ts'
import { classicEntryTeam, type ClassicEntry } from './classic-cup.ts'

/** The same pre-match preparation is applied in the browser worker and server queue. */
export function prepareClassicSide(entry: ClassicEntry, round: number) {
  const team = classicEntryTeam(entry)
  const suspended = new Set(Object.entries(entry.suspensions ?? {}).filter(([, ban]) => ban.atRound <= round).map(([id]) => id))
  const injured = new Set(Object.keys(entry.injuryDays ?? {}))
  let autoSubs = entry.autoSubs
  if (entry.coachId) {
    const unavailable = new Set([...injured, ...suspended])
    const effectivePlan = autoSubs ?? { ...emptyAutoSubs(), staminaBelow: 45, onInjury: true }
    const repaired = repairSuspendedLineup(team.players, team.lineup, suspended, unavailable, { plan: effectivePlan })
    const prepared = rotatePreMatch(team.players, repaired, effectivePlan, unavailable)
    team.lineup = prepared.lineup
    autoSubs = prepared.autoSubs
  }
  return { team, suspended, injured, autoSubs }
}
