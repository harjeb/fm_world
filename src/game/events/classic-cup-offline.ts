import type { GameState } from '../types.ts'
import { PesEngine } from '../pes/engine.ts'
import { createMatchRecord, teamInputFromAI } from '../match/setup.ts'
import { sanitizeAutoSubPlan } from '../match/management.ts'
import { LOGIC_MATCH_SECONDS } from '../match/time.ts'
import { prepareClassicSide } from './classic-cup-lineup.ts'
import { prepareMatchInjuries } from '../injury.ts'
import { splitSeed } from '../rng.ts'
import { activeClassicFixtures, advanceClassicTable, CLASSIC_CUP_ID, classicEntryOf, classicRoundEnvironment, classicTableOf, closeClassicCupEnrollment, createClassicCup, settleClassicFixture, type ClassicEntry } from './classic-cup.ts'
import { isSeasonEventModeEnabled } from './season-events.ts'
import { effectiveMatchConditionFactor } from '../pes/tactical-plan.ts'
import { matchConditionLoss } from '../condition.ts'
import { matchEnvironmentPhysics } from '../match/environment.ts'

export const LOCAL_CLASSIC_COACH = 'local'
export type OfflineClassicGame = Pick<GameState, 'classicCup' | 'classicCupReplays' | 'classicCupFinishes' | 'challengeHistory' | 'seed' | 'season' | 'shared'>

export function ensureOfflineClassicCup(game: OfflineClassicGame) {
  if (game.shared || !isSeasonEventModeEnabled('classic', game.season.index)) return undefined
  if (game.classicCup?.seasonIndex !== game.season.index) game.classicCup = createClassicCup(game.season, game.seed)
  return game.classicCup
}

function inputOf(entry: ClassicEntry, round: number) {
  const { team, suspended, injured, autoSubs } = prepareClassicSide(entry, round)
  const options = { injured, rotate: !entry.coachId, tacticsStage: 1, legendCoaches: false, aiCoach: !entry.coachId, preserveLineupTactics: true }
  const input = teamInputFromAI(team, suspended, options)
  if (autoSubs) {
    const lineup = { ...team.lineup, starters: input.starters.map(({ player, role, slotId }) => ({ playerId: player.id, role, slotId })), bench: input.bench.map(p => p.id) }
    input.autoSubs = sanitizeAutoSubPlan(team.players.filter(p => !suspended.has(p.id)), lineup, autoSubs)
  }
  return { input, lineup: team.lineup }
}

/** Simulate one real calendar round. Scope effects to the activity and keep the player's kickoff replay. */
export function playDueOfflineClassicRound(game: OfflineClassicGame, now = Date.now()): { ok: boolean; error?: string } {
  const cup = ensureOfflineClassicCup(game)
  if (!cup) return { ok: false, error: '活动尚未开放' }
  closeClassicCupEnrollment(cup, now)
  const own = classicEntryOf(cup, LOCAL_CLASSIC_COACH)
  const table = own && classicTableOf(cup, own.id)
  if (!table || !own || own.finish) return { ok: false, error: '没有待赛的活动轮次' }
  const round = table.round, kickoffAt = cup.kickoffs[round - 1]
  if (now < kickoffAt) return { ok: false, error: '本轮尚未开球' }
  const knockout = round >= 4
  const environment = classicRoundEnvironment(cup, round)
  for (const fixture of activeClassicFixtures(table)) {
    if (fixture.score) continue
    const home = cup.entries[fixture.homeId], away = cup.entries[fixture.awayId]
    const homeAway = own.id === away.id ? 'away' : 'home'
    const isOwn = own.id === home.id || own.id === away.id
    const seed = splitSeed(cup.seed, fixture.id)
    const h = inputOf(home, round), a = inputOf(away, round)
    const engine = new PesEngine({ seed, ...(environment ? { environment } : {}), home: h.input, away: a.input, knockout, ...(knockout ? { extraTimeVersion: 1 as const } : {}), durationSeconds: LOGIC_MATCH_SECONDS, offside: true })
    prepareMatchInjuries(engine.state, Object.fromEntries([...Object.keys(home.injuryDays ?? {}), ...Object.keys(away.injuryDays ?? {})].map(id => [id, kickoffAt + 1])), kickoffAt)
    const kickoff = isOwn ? engine.serialize() : undefined
    const theirs = homeAway === 'home' ? a : h
    const record = createMatchRecord({ season: { index: cup.seasonIndex }, lineup: homeAway === 'home' ? h.lineup : a.lineup }, engine.simulate(), {
      isLeague: false, mode: 'cup', cupId: CLASSIC_CUP_ID, cupFixtureId: fixture.id, recordKey: fixture.id,
      round, seed, homeAway, knockout, durationSeconds: LOGIC_MATCH_SECONDS, opponentId: theirs.input.id, opponentName: theirs.input.name,
      ...(environment ? { environment } : {}),
    })
    record.createdAt = kickoffAt
    const scale = matchEnvironmentPhysics(environment).conditionLossScale
    const factors = engine.state.teams.map(team => effectiveMatchConditionFactor(team) * scale)
    const losses = Object.fromEntries(record.playerStats.map(stat => [
      stat.sourceId ?? stat.playerId.split(':').at(-1)!, matchConditionLoss(stat.minutes, factors[stat.side === 'home' ? 0 : 1]),
    ]))
    if (settleClassicFixture(cup, table, fixture, record, losses) && kickoff) {
      Object.assign(record, { classicCupSide: homeAway, hasReplay: true })
      game.challengeHistory.unshift(record)
      const replays = (game.classicCupReplays ??= {})
      replays[record.id] = kickoff
      // Two seasons of activity replays; archived score and commentary remain.
      for (const key of Object.keys(replays).slice(0, -14)) delete replays[key]
    }
  }
  advanceClassicTable(cup, table)
  if (own.finish) (game.classicCupFinishes ??= {})[cup.seasonIndex] ??= { finish: own.finish, recordedAt: now }
  return { ok: true }
}
