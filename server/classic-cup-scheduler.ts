import { activeClassicFixtures, advanceClassicTable, CLASSIC_CUP_LOCK_MS, classicRoundEnvironment, closeClassicCupEnrollment, settleClassicFixture, type ClassicCup, type ClassicEntry, type ClassicFixture } from '../src/game/events/classic-cup.ts'
import { prepareClassicSide } from '../src/game/events/classic-cup-lineup.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import { DAY_MS } from '../src/game/calendar.ts'
import { splitSeed } from '../src/game/rng.ts'
import { matchJobId, matchPublicationAt, type LockedTeam, type MatchJob } from './match-job.ts'
import type { MatchQueue } from './match-queue.ts'

export function classicJobId(cup: ClassicCup, fixture: ClassicFixture): string {
  return matchJobId(cup.seasonIndex, `classic-${fixture.id}`, fixture)
}

function lock(entry: ClassicEntry, round: number, kickoffAt: number): LockedTeam {
  const { team, suspended, autoSubs } = prepareClassicSide(entry, round)
  return {
    team,
    injuries: Object.fromEntries(Object.entries(entry.injuryDays ?? {}).map(([id, days]) => [id, kickoffAt + days * DAY_MS])),
    suspended: [...suspended],
    tacticsStage: 1, medical: 1,
    ...(entry.coachId ? { coachId: entry.coachId, ...(autoSubs ? { autoSubs } : {}) } : { ai: true }),
  }
}

/** A separate authority: never applies club match-book effects or alters the league calendar. */
export function refreshClassicCup(cup: ClassicCup, queue: MatchQueue, now: number, persist: () => void): boolean {
  let changed = closeClassicCupEnrollment(cup, now)
  const published: string[] = []
  for (const table of cup.tables ?? []) {
    const round = table.round
    const at = cup.kickoffs[round - 1]
    const fixtures = activeClassicFixtures(table)
    if (fixtures.length && now >= at + LEAGUE_REALTIME_MS && fixtures.every(f => queue.publishReady(classicJobId(cup, f)))) {
      const results = fixtures.map(fixture => ({ fixture, ...queue.read(classicJobId(cup, fixture)) }))
      if (results.every(({ input, result }) => matchPublicationAt(input, result.record) <= now)) {
        for (const { fixture, input, result } of results) {
          settleClassicFixture(cup, table, fixture, result.record, result.conditionLoss)
          published.push(input.id)
        }
        changed = advanceClassicTable(cup, table) || changed
      }
    }
  }
  // Commit fixture scores, progression and all activity damage together, then publish the jobs.
  if (changed) persist()
  for (const table of cup.tables ?? []) {
    for (const f of table.fixtures) if (f.matchId && queue.entries.get(f.matchId)?.status === 'ready') published.push(f.matchId)
  }
  if (published.length) queue.published(published)
  let queued = false
  for (const table of cup.tables ?? []) for (const fixture of activeClassicFixtures(table)) {
    const kickoffAt = cup.kickoffs[fixture.round - 1]
    const id = classicJobId(cup, fixture)
    if (now < kickoffAt - CLASSIC_CUP_LOCK_MS || queue.entries.has(id)) continue
    const environment = classicRoundEnvironment(cup, fixture.round)
    const job: MatchJob = {
      id, season: cup.seasonIndex, divisionId: 'classic-national', classicFixtureId: fixture.id, round: fixture.round,
      kickoffAt, lockedAt: kickoffAt - CLASSIC_CUP_LOCK_MS, seed: splitSeed(cup.seed, fixture.id), gameDayMs: DAY_MS,
      home: lock(cup.entries[fixture.homeId], fixture.round, kickoffAt), away: lock(cup.entries[fixture.awayId], fixture.round, kickoffAt),
      ...(environment ? { environment } : {}),
    }
    if (queue.enqueue(job, true)) queued = true
  }
  if (queued) queue.flushIndex()
  return changed
}
