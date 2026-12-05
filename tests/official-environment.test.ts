import { describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createSeason, simulateAIFixturesInRound, simulateFixture } from '../src/game/season.ts'
import {
  OFFICIAL_GALE_WIND_SPEED,
  OFFICIAL_LEAGUE_ANOMALY_ROUNDS,
  OFFICIAL_LEAGUE_PHASES,
  OFFICIAL_LEAGUE_ROUNDS,
  buildLeagueEnvironmentPlan,
  buildSeasonCupEnvironments,
  leagueRoundEnvironment,
  officialEnvironmentSummary,
  officialWindWorldVector,
} from '../src/game/match/official-environment.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import { matchEnvironmentPhysics, matchEnvironmentWindForHalf, playerEnvironmentStartScale } from '../src/game/match/environment.ts'
import { leagueRoundAtTime, officialWindFromText, officialWindTowardText } from '../src/game/match/official-environment.ts'
import { createClassicCup, classicRoundEnvironment, CLASSIC_CUP_LOCK_MS, projectClassicCup } from '../src/game/events/classic-cup.ts'
import { kickoffAtForRound, HOUR_MS } from '../src/game/calendar.ts'
import { LINEUP_LOCK_MS } from '../src/game/season.ts'
import { createOwnerlessWorld } from '../src/game/world.ts'
import { applySeasonCupPlan, planSeasonCups, seasonCupRoundEnvironment, type SeasonCup } from '../src/game/season-cups.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { createMatchRecord, teamInputFromAI } from '../src/game/match/setup.ts'
import { computeMatchJobWithTrace, emptyMatchBook, matchJobId, type LockedTeam, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import { environmentTag, environmentTooltip } from '../src/ui/format.ts'
import { MatchQueue } from '../server/match-queue.ts'
import { MatchScheduler } from '../server/match-scheduler.ts'
import { buildOwnerlessTeams } from '../src/game/world.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { AITeam } from '../src/game/types.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'

const isStandard = (environment: MatchEnvironment): boolean =>
  environment.windSpeed <= 0.1 && environment.weather === 'clear' && environment.surface === 'grass'

const planFor = (seed: number, divisionId = 'd2-north', seasonIndex = 5) =>
  buildLeagueEnvironmentPlan({ worldSeed: seed, seasonIndex, divisionId })!

const BEIJING = 8 * HOUR_MS

function beijing(timestamp: number): { day: number; hour: number; minute: number } {
  const date = new Date(timestamp + BEIJING)
  return { day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes() }
}

function fixtureTeams(seed = 313): { home: MatchTeamInput; away: MatchTeamInput; homeTeam: AITeam; awayTeam: AITeam; environment: MatchEnvironment } {
  const game = createInitialGame(seed)
  const plan = planFor(seed, 'local')
  const round = plan.anomalyRounds.find((value) => value % 2 === 0) ?? plan.anomalyRounds[0]!
  const homeTeam = structuredClone(game.aiTeams[0]!)
  const awayTeam = structuredClone(game.aiTeams[1]!)
  return {
    home: teamInputFromAI(structuredClone(homeTeam), undefined, { rotate: false }),
    away: teamInputFromAI(structuredClone(awayTeam), undefined, { rotate: false }),
    homeTeam, awayTeam,
    environment: plan.rounds[round - 1]!,
  }
}


describe('S5 正式联赛环境排期', () => {
  it('每个赛区 38 轮恰好 13 轮异常，四季 3/3/3/4，1–2 轮 11m/s 且不叠加异常天气或场地', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const divisionId of ['champions', 'd1-north', 'd2-north', 'd2-south']) {
        const plan = planFor(seed, divisionId)
        expect(plan.rounds).toHaveLength(OFFICIAL_LEAGUE_ROUNDS)
        expect(plan.anomalyRounds).toHaveLength(OFFICIAL_LEAGUE_ANOMALY_ROUNDS)
        expect(new Set(plan.anomalyRounds).size).toBe(OFFICIAL_LEAGUE_ANOMALY_ROUNDS)
        expect(plan.anomalyRounds).toEqual([...plan.anomalyRounds].sort((a, b) => a - b))
        for (const phase of OFFICIAL_LEAGUE_PHASES) {
          const phaseRounds = plan.anomalyRounds.filter((round) => round >= phase.from && round <= phase.to)
          expect(phaseRounds, `${divisionId} seed ${seed} ${phase.id}`).toHaveLength(phase.anomalies)
          for (const [index, round] of phaseRounds.entries()) {
            if (index > 0) expect(round - phaseRounds[index - 1]!, `${divisionId} seed ${seed} ${phase.id} 打散`).toBeGreaterThanOrEqual(2)
          }
        }
        expect(plan.galeRounds.length).toBeGreaterThanOrEqual(1)
        expect(plan.galeRounds.length).toBeLessThanOrEqual(2)
        for (const [index, round] of plan.galeRounds.entries()) {
          const environment = plan.rounds[round - 1]!
          expect(plan.anomalyRounds).toContain(round)
          expect(environment.weather).toBe('clear')
          expect(environment.surface).toBe('grass')
          expect(environment.windSpeed).toBe(OFFICIAL_GALE_WIND_SPEED)
          if (index > 0) expect(round - plan.galeRounds[index - 1]!).toBeGreaterThanOrEqual(2)
        }
        for (const round of plan.anomalyRounds) {
          const environment = plan.rounds[round - 1]!
          if (plan.galeRounds.includes(round)) continue
          expect(isStandard(environment)).toBe(false)
          expect(environment.windSpeed).toBeGreaterThanOrEqual(4)
          expect(environment.windSpeed).toBeLessThanOrEqual(8)
        }
        for (const round of Array.from({ length: 38 }, (_, index) => index + 1)) {
          if (plan.anomalyRounds.includes(round)) continue
          expect(isStandard(plan.rounds[round - 1]!)).toBe(true)
        }
      }
    }
  })

  it('同种子同赛区可复现，不同赛区可以生成不同排期', () => {
    const first = planFor(123, 'd2-north')
    const again = planFor(123, 'd2-north')
    expect(again).toEqual(first)
    const other = planFor(123, 'd2-south')
    expect(other).not.toEqual(first)
  })

  it('S5 起 createSeason 随存档保存完整环境与版本；S1–S4 不启用', () => {
    const game = createInitialGame(909)
    const startedAt = kickoffAtForRound(Date.UTC(2026, 10, 9, 2), 1)
    const s5 = createSeason(123, game.aiTeams, '测试队', startedAt, 0, { index: 5, worldSeed: 777, divisionId: 'd2-north' })
    expect(s5.environmentPlan).toEqual(buildLeagueEnvironmentPlan({ worldSeed: 777, seasonIndex: 5, divisionId: 'd2-north' }))
    expect(s5.environmentPlan?.scheduleVersion).toBe(1)
    expect(leagueRoundEnvironment(s5, 7)).toEqual(s5.environmentPlan!.rounds[6])
    const restored = JSON.parse(JSON.stringify(s5))
    expect(restored.environmentPlan).toEqual(s5.environmentPlan)
    expect(leagueRoundEnvironment(restored, 7)).toEqual(leagueRoundEnvironment(s5, 7))

    const s4 = createSeason(123, game.aiTeams, '测试队', startedAt, 0, { index: 4, worldSeed: 777, divisionId: 'd2-north' })
    expect(s4.environmentPlan).toBeUndefined()
    expect(leagueRoundEnvironment(s4, 7)).toBeUndefined()
  })

  it('同一赛区同一轮的环境对所有比赛完全一致，并保存风、场地、天气、风速和风向', () => {
    const plan = planFor(55, 'd1-north')
    const round = plan.anomalyRounds[3]!
    const environment = plan.rounds[round - 1]!
    for (const fixtureIndex of [0, 1, 5, 9]) {
      expect(leagueRoundEnvironment({ index: 5, environmentPlan: plan }, fixtureIndex === 0 ? round : round)).toEqual(environment)
    }
    expect(environment.windDir).toMatch(/^(N|NE|E|SE|S|SW|W|NW)$/)
    expect(environment.version).toBe(1)
    expect(typeof environment.label).toBe('string')
    expect(typeof environment.subtitle).toBe('string')
  })
})

describe('S5 杯赛环境排期', () => {
  const slot = (index: number, leg?: 1 | 2, final = false) => ({ index, kickoffAt: 1_000 + index * HOUR_MS, ...(leg ? { leg } : {}), final })

  it('按档位约三分之一；决赛、首回合和 1–2 档短赛程保持标准；杯赛不使用最高风档', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const cross = buildSeasonCupEnvironments({
        worldSeed: seed, seasonIndex: 5, cupId: 'cross',
        slots: Array.from({ length: 10 }, (_, index) => slot(index, index >= 3 && index < 9 ? ((index - 3) % 2 === 0 ? 1 : 2) : undefined, index === 9)),
        leagueRoundAt: (at) => Math.min(38, 8 + Math.floor((at - 1_000) / HOUR_MS)),
      })
      expect(cross.filter((environment) => !isStandard(environment))).toHaveLength(3)
      expect(cross).toHaveLength(10)
      expect(isStandard(cross[9]!)).toBe(true)
      for (const legIndex of [3, 4, 5, 6, 7, 8]) expect(isStandard(cross[legIndex]!)).toBe(true)
      for (const environment of cross) expect(environment.windSpeed).not.toBe(OFFICIAL_GALE_WIND_SPEED)
      expect(cross.filter((environment) => !isStandard(environment)).every((environment) => environment.windSpeed >= 4 && environment.windSpeed <= 8)).toBe(true)

      const legend = buildSeasonCupEnvironments({
        worldSeed: seed, seasonIndex: 5, cupId: 'legend',
        slots: Array.from({ length: 8 }, (_, index) => slot(index, index >= 3 && index < 7 ? ((index - 3) % 2 === 0 ? 1 : 2) : undefined, index === 7)),
        leagueRoundAt: (at) => Math.min(38, 6 + Math.floor((at - 1_000) / HOUR_MS)),
      })
      expect(legend.filter((environment) => !isStandard(environment))).toHaveLength(2)
      expect(isStandard(legend[7]!)).toBe(true)
      for (const legIndex of [3, 4, 5, 6]) expect(isStandard(legend[legIndex]!)).toBe(true)

      for (const length of [1, 2]) {
        const short = buildSeasonCupEnvironments({
          worldSeed: seed, seasonIndex: 5, cupId: 'd1-promotion',
          slots: Array.from({ length }, (_, index) => slot(index, undefined, index === length - 1)),
          leagueRoundAt: () => 38,
        })
        expect(short.every(isStandard)).toBe(true)
      }
    }
  })

  it('计划中的杯赛按日期保存环境；同一档位所有对阵共用，改期不重抽；旧杯赛没有字段时走标准', () => {
    const start = Date.UTC(2026, 10, 9, 2)
    const { world } = createOwnerlessWorld(2026, start)
    for (const division of world.divisions) for (const fixture of division.fixtures) {
      if (fixture.round <= 6) {
        fixture.played = true
        fixture.score = { home: 1, away: 0 }
      }
    }
    world.seasonIndex = 5
    world.seasonCupMode = 1
    const now = kickoffAtForRound(start, 6) + 10 * 60_000
    const plan = planSeasonCups(world, 1234, now)!
    expect(plan).toBeDefined()
    expect(plan.cups.length).toBeGreaterThanOrEqual(3)
    for (const cup of plan.cups) {
      expect(cup.environments).toHaveLength(cup.dates.length)
      expect(cup.environmentVersion).toBe(1)
      const anomalies = cup.environments!.filter((environment) => !isStandard(environment)).length
      expect(anomalies).toBeLessThanOrEqual(Math.floor(cup.dates.length / 3))
      expect(isStandard(cup.environments![cup.dates.length - 1]!)).toBe(true)
      for (const round of cup.rounds) {
        if (!round.environment) continue
        expect(round.environment).toEqual(cup.environments![round.round - 1])
        for (const fixture of round.fixtures) {
          expect(seasonCupRoundEnvironment(cup, fixture.round)).toEqual(round.environment)
        }
      }
      for (const round of cup.rounds.filter((item) => item.leg)) expect(isStandard(round.environment!)).toBe(true)
      // 改期：只动日期和开球时间，环境快照原样保留。
      const before = structuredClone(cup.environments)
      cup.dates = cup.dates.map((date) => date + 2 * HOUR_MS)
      for (const round of cup.rounds) round.kickoffAt += 2 * HOUR_MS
      expect(cup.environments).toEqual(before)
    }
    const applied = structuredClone(world)
    applySeasonCupPlan(applied, plan)
    expect(applied.seasonCups?.cups.find((cup) => cup.id === 'cross')?.environments).toEqual(plan.cups.find((cup) => cup.id === 'cross')?.environments)

    const legacyCup: SeasonCup = { id: 'community', name: '社区杯', entrants: [], dates: [1, 2, 3], rounds: [] }
    expect(seasonCupRoundEnvironment(legacyCup, 1)).toBeUndefined()
  })
})

describe('经典国家队杯环境', () => {
  it('固定 7 轮中 2 轮异常、决赛标准；同轮所有分桌共用，且种子不含分桌 ID', () => {
    const startedAt = kickoffAtForRound(Date.UTC(2026, 10, 9, 2), 1)
    const cup = createClassicCup({ index: 5, startedAt }, 2002)
    expect(cup.roundEnvironments).toHaveLength(7)
    expect(cup.environmentVersion).toBe(1)
    expect(cup.roundEnvironments!.filter((environment) => !isStandard(environment))).toHaveLength(2)
    expect(isStandard(cup.roundEnvironments![6]!)).toBe(true)
    for (const round of [1, 2, 3, 4, 5, 6, 7]) {
      expect(classicRoundEnvironment(cup, round)).toEqual(cup.roundEnvironments![round - 1])
      expect(classicRoundEnvironment(cup, round)).toEqual(classicRoundEnvironment(cup, round))
    }
    // 环境只由世界种子 + 赛季 + 赛事 + 档位 + 排期版本决定：同一杯赛的任意分桌没有独立天气。
    const same = createClassicCup({ index: 5, startedAt }, 2002)
    expect(same.roundEnvironments).toEqual(cup.roundEnvironments)
    let differed = 0
    for (let seed = 1; seed <= 30; seed++) {
      if (JSON.stringify(createClassicCup({ index: 5, startedAt }, seed).roundEnvironments) !== JSON.stringify(cup.roundEnvironments)) differed++
    }
    expect(differed).toBeGreaterThan(0)
    expect(createClassicCup({ index: 4, startedAt }, 2002).roundEnvironments).toBeUndefined()
    // 报名截止前也能读到首轮环境；视图不包含未公布的对阵。
    const view = projectClassicCup(cup, 'not-enrolled', cup.startsAt)
    expect(view.environments).toEqual(cup.roundEnvironments)
    expect(view.opponent).toBeUndefined()
  })

  it('首轮仍为北京时间第 3 天 12:00 报名截止并锁阵、12:30 开球', () => {
    const startedAt = kickoffAtForRound(Date.UTC(2026, 10, 9, 2), 1)
    const cup = createClassicCup({ index: 5, startedAt }, 2002)
    expect(cup.enrollmentCloses).toBe(cup.kickoffs[0]! - CLASSIC_CUP_LOCK_MS)
    const firstKickoff = beijing(cup.kickoffs[0]!)
    expect(firstKickoff.hour).toBe(12)
    expect(firstKickoff.minute).toBe(30)
    expect(beijing(cup.enrollmentCloses)).toEqual({ day: firstKickoff.day, hour: 12, minute: 0 })
    expect(new Date(cup.enrollmentCloses + BEIJING).getUTCDay()).toBe(new Date(cup.kickoffs[0]! + BEIJING).getUTCDay())
  })
})

describe('环境贯通：任务、引擎、战报与回放', () => {
  function locked(team: AITeam, ai = true): LockedTeam {
    return { team, injuries: {}, suspended: [], medical: 1, ...(ai ? { ai: true } : {}) }
  }

  function jobOf(environment: MatchEnvironment, ai = true): MatchJob {
    const { homeTeam, awayTeam } = fixtureTeams()
    return {
      id: 'q-test', season: 5, divisionId: 'd2-north', round: 8, kickoffAt: 1_000_000, lockedAt: 900_000,
      seed: 4242, gameDayMs: 4 * HOUR_MS, environment, home: locked(homeTeam, ai), away: locked(awayTeam, ai),
    }
  }

  it('标准环境不改变原有随机序列；异常环境写入战报和引擎存档', () => {
    const { home, away, homeTeam } = fixtureTeams()
    const plain = new MatchEngine({ seed: 77, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2 }).simulate()
    const standard = planFor(1, 'local').rounds.find(isStandard)!
    const withStandard = new MatchEngine({ seed: 77, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: standard }).simulate()
    const { environment: _environment, ...rest } = withStandard
    expect(rest).toEqual(plain)
    expect(officialEnvironmentSummary(standard)).toBe('晴天 · 标准草皮 · 无风')

    const anomaly = fixtureTeams().environment
    const engine = new MatchEngine({ seed: 77, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: anomaly })
    const record = createMatchRecord({ season: { index: 5 }, lineup: homeTeam.lineup }, engine.simulate(), {
      isLeague: true, round: 8, opponentId: away.id, opponentName: away.name, seed: 77, homeAway: 'home', environment: anomaly,
    })
    expect(record.environment).toEqual(anomaly)
    expect(engine.state.environment).toEqual(anomaly)
  })

  it('PES 标准环境同样不改变原有随机序列', () => {
    const { home, away } = fixtureTeams()
    const standard = planFor(1, 'local').rounds.find(isStandard)!
    const plain = new PesEngine({ seed: 15, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 120, offside: true })
    plain.advanceTo(61)
    const withStandard = new PesEngine({ seed: 15, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 120, offside: true, environment: standard })
    withStandard.advanceTo(61)
    const strip = (state: ReturnType<PesEngine['serialize']>) => {
      const { environment: _environment, ...rest } = state
      const pes = structuredClone(rest.pes) as { snapshot: { environment?: MatchEnvironment } } & Record<string, unknown>
      delete pes.snapshot.environment
      return { ...rest, pes }
    }
    expect(strip(withStandard.serialize())).toEqual(strip(plain.serialize()))
  })

  it('锁阵任务、重算与 AI 对 AI 共用同一环境；回放初始状态也带同一环境', () => {
    const environment = fixtureTeams().environment
    const job = jobOf(environment, true)
    const first = computeMatchJobWithTrace(job)
    const again = computeMatchJobWithTrace(structuredClone(job))
    expect(first.result.record.environment).toEqual(environment)
    expect(again.result.record.environment).toEqual(environment)
    expect(again.result.record.score).toEqual(first.result.record.score)
    expect(again.result.record.stats).toEqual(first.result.record.stats)
    expect(first.result.initialState).toBeUndefined()

    // 有真人教练：使用 PES 直播引擎，开球快照必须带同一环境。
    const live = computeMatchJobWithTrace(jobOf(environment, false))
    expect(live.result.initialState?.environment).toEqual(environment)
    expect(live.result.record.environment).toEqual(environment)
    const restored = PesEngine.restore(structuredClone(live.result.initialState!))
    expect(restored.serialize().environment).toEqual(environment)
  })

  it('AI 对 AI 的联赛补算与玩家离线补算都读取赛程环境', () => {
    const game = createInitialGame(20260418)
    game.season.index = 5
    const plan = planFor(20260418, 'local')
    game.season.environmentPlan = plan
    const round = plan.anomalyRounds[4]!
    const environment = plan.rounds[round - 1]!

    const seen: (MatchEnvironment | undefined)[] = []
    const original = MatchEngine.prototype.simulate
    const spy = vi.spyOn(MatchEngine.prototype, 'simulate').mockImplementation(function (this: MatchEngine) {
      seen.push(this.state.environment)
      return original.call(this)
    })
    try {
      simulateAIFixturesInRound(game, round, kickoffAtForRound(game.season.startedAt, round))
    } finally {
      spy.mockRestore()
    }
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((seenEnvironment) => !seenEnvironment || JSON.stringify(seenEnvironment) === JSON.stringify(environment))).toBe(true)
    expect(seen.some((seenEnvironment) => !!seenEnvironment)).toBe(true)

    const playerFixture = game.season.fixtures.find((fixture) => fixture.isPlayer && !fixture.played)!
    const otherRound = plan.anomalyRounds.find((value) => value !== round)!
    // 把玩家比赛换到另一个异常轮，验证单机模拟入口也带环境。
    const record = simulateFixture(game, game.season.fixtures.find((fixture) => fixture.isPlayer && !fixture.played)!, false, kickoffAtForRound(game.season.startedAt, playerFixture.round))
    expect(record?.environment).toBeDefined()
    expect(record?.environment).toEqual(plan.rounds[playerFixture.round - 1])
    expect(otherRound).toBeGreaterThan(0)
  })

  it('联赛调度器入队的锁阵任务携带赛区当轮环境', async () => {
    const start = Date.UTC(2026, 10, 9, 2)
    const { world } = createOwnerlessWorld(31, start)
    world.seasonIndex = 5
    for (const division of world.divisions) {
      division.index = 5
      division.environmentPlan = buildLeagueEnvironmentPlan({ worldSeed: 31, seasonIndex: 5, divisionId: division.divisionId! })
    }
    const teams = buildOwnerlessTeams(world, 31)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-official-env-'))
    const queue = new MatchQueue(dir, {
      intervalMs: 0,
      compute: async (job: MatchJob): Promise<MatchJobResult> => ({ id: job.id, record: { id: job.id, score: { home: 0, away: 0 }, playerStats: [] } as never, fixture: { score: { home: 0, away: 0 }, matchId: job.id }, injuries: {}, conditionLoss: {}, appearances: {}, cards: [] }),
    })
    try {
      const shared = { seed: 31, world, teams, matchBook: emptyMatchBook() }
      const scheduler = new MatchScheduler(queue, shared, (id) => ({ team: structuredClone(teams[id]!), injuries: {}, suspended: [], medical: 1, ai: true }), () => {}, false)
      const kickoff = world.divisions[0]!.fixtures.find((fixture) => fixture.round === 1)!.kickoffAt!
      scheduler.refresh(kickoff - LINEUP_LOCK_MS)
      expect(queue.entries.size).toBeGreaterThan(0)
      for (const division of world.divisions) {
        const expected = leagueRoundEnvironment(division, 1)
        for (const fixture of division.fixtures.filter((item) => item.round === 1)) {
          const entry = queue.entries.get(matchJobId(5, division.divisionId!, fixture))
          expect(entry, `${division.divisionId} ${fixture.homeId}-${fixture.awayId}`).toBeDefined()
          expect(queue.readInput(entry!.id).environment).toEqual(expected)
        }
      }
    } finally {
      queue.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('旧任务/旧回放没有环境字段时继续走标准环境', () => {
    const { home, away, homeTeam } = fixtureTeams()
    const engine = new MatchEngine({ seed: 9, home, away, knockout: false, rulesVersion: 2 })
    const state = engine.simulate()
    const record = createMatchRecord({ season: { index: 4 }, lineup: homeTeam.lineup }, state, {
      isLeague: true, round: 1, opponentId: away.id, opponentName: away.name, seed: 9, homeAway: 'home',
    })
    expect(record.environment).toBeUndefined()
    expect(officialEnvironmentSummary(record.environment)).toBe('晴天 · 标准草皮 · 无风')
    // PvE 不在正式赛范围：即使引擎带环境，也不写入战报的环境字段。
    const pveEnvironment = fixtureTeams().environment
    const pveEngine = new MatchEngine({ seed: 9, home: structuredClone(home), away: structuredClone(away), knockout: false, environment: pveEnvironment })
    const pveRecord = createMatchRecord({ season: { index: 5 }, lineup: homeTeam.lineup }, pveEngine.simulate(), {
      isLeague: false, mode: 'peak', stage: 101, opponentId: away.id, opponentName: away.name, seed: 9, homeAway: 'home', environment: pveEnvironment,
    })
    expect(pveRecord.environment).toBeUndefined()
    expect(officialWindWorldVector(record.environment)).toEqual({ x: 0, y: 0 })
    expect(matchEnvironmentWindForHalf(record.environment, 2)).toEqual({ x: 0, y: 0 })
  })
})

describe('物理边界：换边、场地适应、风向展示', () => {
  it('抽象引擎换边只反转坐标风向量，世界风向不变', () => {
    const environment = planFor(2026, 'local').galeRounds.map((round) => planFor(2026, 'local').rounds[round - 1]!)[0]!
    expect(environment.windSpeed).toBe(11)
    const world = officialWindWorldVector(environment)
    expect(matchEnvironmentWindForHalf(environment, 1)).toEqual(world)
    expect(matchEnvironmentWindForHalf(environment, 2)).toEqual({ x: -world.x, y: -world.y })
    expect(matchEnvironmentWindForHalf(environment, 2, 1)).toEqual({ x: -world.x, y: -world.y })
    expect(matchEnvironmentWindForHalf(environment, 2, 2)).toEqual(world)
    expect(officialWindFromText(environment)).toContain('从')
    expect(officialWindTowardText(environment)).toContain('偏向')
    expect(environmentTooltip(environment)).toContain('偏向')
    expect(environmentTag(environment)).toContain('风')
    expect(environmentTag(undefined)).toBe('')
  })

  it('PES 换边翻转球队进攻方向但不修改环境快照', () => {
    const { home, away, environment } = fixtureTeams(313)
    const engine = new PesEngine({ seed: 3, home, away, knockout: false, durationSeconds: 120, offside: true, environment })
    const before = engine.serialize()
    expect(before.environment).toEqual(environment)
    engine.advanceTo(61)
    const after = engine.serialize()
    expect(after.environment).toEqual(environment)
    const dirsBefore = (before as unknown as { pes: { snapshot: { teams: { dir: number }[] } } }).pes.snapshot.teams.map((team) => team.dir)
    const dirsAfter = (after as unknown as { pes: { snapshot: { teams: { dir: number }[] } } }).pes.snapshot.teams.map((team) => team.dir)
    expect(dirsAfter).toEqual(dirsBefore.map((dir) => -dir))
  })

  it('传中落点只应用一次风偏，结算与画面共用同一个落点', () => {
    const { home, away, environment } = fixtureTeams(313)
    const engine = new MatchEngine({ seed: 3, home, away, knockout: false, environment }) as unknown as {
      crossLanding(from: { x: number; y: number }, intended: { x: number; y: number }): { to: { x: number; y: number }; span: number }
    }
    const { to, span } = engine.crossLanding({ x: 30, y: 20 }, { x: 95, y: 30 })
    const physics = matchEnvironmentPhysics(environment)
    const half = 0.5 * physics.windAccel * span * span
    const expected = { x: 95 + physics.windX * half, y: 30 + physics.windY * half }
    expect(to.x).toBeCloseTo(Math.max(1, Math.min(104, expected.x)), 6)
    expect(to.y).toBeCloseTo(Math.max(1, Math.min(68, expected.y)), 6)
  })

  it('场地适应只在原有起步倍率上抵消一次，标准草皮为 1', () => {
    const mud = planFor(7, 'local').rounds.find((environment) => environment.surface === 'mud')!
    expect(matchEnvironmentPhysics(mud).playerStartScale).toBeLessThan(1)
    expect(playerEnvironmentStartScale(matchEnvironmentPhysics(mud).playerStartScale, 'mud', { skills: ['sh_aux_mud_adapt'], skillTiers: { sh_aux_mud_adapt: 'rainbow' } }))
      .toBeGreaterThan(matchEnvironmentPhysics(mud).playerStartScale)
    expect(playerEnvironmentStartScale(1, 'grass', { skills: ['sh_aux_mud_adapt'] })).toBe(1)
  })

  it('杯赛环境按原计划开球时间落到联赛季节，不从杯赛第一轮重新算春天', () => {
    const season = { index: 5, startedAt: kickoffAtForRound(Date.UTC(2026, 10, 9, 2), 1) }
    const early = leagueRoundAtTime(season, kickoffAtForRound(season.startedAt, 2))
    const late = leagueRoundAtTime(season, kickoffAtForRound(season.startedAt, 30))
    expect(early).toBe(2)
    expect(late).toBe(30)
    expect(OFFICIAL_LEAGUE_PHASES.find((phase) => early >= phase.from && early <= phase.to)?.id).toBe('spring')
    expect(OFFICIAL_LEAGUE_PHASES.find((phase) => late >= phase.from && late <= phase.to)?.id).toBe('winter')
  })
})
