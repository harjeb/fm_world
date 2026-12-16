import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createSeason, applyMatchConditions } from '../src/game/season.ts'
import { kickoffAtForRound, HOUR_MS } from '../src/game/calendar.ts'
import { weatherFacilityTemperatureMitigation } from '../src/game/economy.ts'
import {
  STANDARD_MATCH_ENVIRONMENT,
  TEMPERATURE_MIN_SEASON,
  effectiveTemperatureConditionScale,
  effectiveTemperatureInjuryScale,
  effectiveTemperatureMoveScale,
  effectiveTemperatureStaminaScale,
  formatTemperatureText,
  hasTemperatureEffect,
  isStandardMatchEnvironment,
  matchEnvironmentPhysics,
  matchEnvironmentSummary,
  seasonMatchEnvironment,
  temperatureBandOf,
  type MatchEnvironment,
} from '../src/game/match/environment.ts'
import {
  buildLeagueEnvironmentPlan,
  buildSeasonCupEnvironments,
  officialEnvironmentHint,
  officialEnvironmentSummary,
} from '../src/game/match/official-environment.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { computeMatchJobWithTrace, type LockedTeam, type MatchJob } from '../server/match-job.ts'
import { environmentCompactLabel, environmentTooltip } from '../src/ui/format.ts'
import { environmentVisualBadge } from '../src/ui/components.ts'

describe('环境温度系统：五档划分与物理倍率', () => {
  it('按五档正确划分温度，缺省温度按舒适处理', () => {
    expect(TEMPERATURE_MIN_SEASON).toBe(6)
    expect(temperatureBandOf(undefined)).toBe('mild')
    expect(temperatureBandOf(null)).toBe('mild')
    expect(temperatureBandOf(-5)).toBe('freezing')
    expect(temperatureBandOf(0)).toBe('freezing')
    expect(temperatureBandOf(1)).toBe('cold')
    expect(temperatureBandOf(8)).toBe('cold')
    expect(temperatureBandOf(9)).toBe('mild')
    expect(temperatureBandOf(18)).toBe('mild')
    expect(temperatureBandOf(24)).toBe('mild')
    expect(temperatureBandOf(29)).toBe('mild')
    expect(temperatureBandOf(30)).toBe('hot')
    expect(temperatureBandOf(34)).toBe('hot')
    expect(temperatureBandOf(35)).toBe('scorching')
    expect(temperatureBandOf(38)).toBe('scorching')

    expect(formatTemperatureText(undefined)).toBe('')
    expect(formatTemperatureText(-2)).toBe('-2°C 严寒')
    expect(formatTemperatureText(27)).toBe('27°C 舒适')
    expect(formatTemperatureText(30)).toBe('30°C 炎热')
    expect(formatTemperatureText(35)).toBe('35°C 酷暑')
  })

  it('舒适或无温度下倍率全为 1；高低温与极端温度给出预期倍率', () => {
    const mild = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 27 })
    expect(mild.temperatureBand).toBe('mild')
    expect(mild.staminaDrainScale).toBe(1)
    expect(mild.conditionLossScale).toBe(1)
    expect(mild.paceScale).toBe(1)
    expect(mild.accelScale).toBe(1)
    expect(mild.receptionScale).toBe(1)
    expect(mild.injuryScale).toBe(1)
    expect(isStandardMatchEnvironment({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 })).toBe(true)
    expect(hasTemperatureEffect({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 })).toBe(false)

    const hot = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 30 })
    expect(hot.temperatureBand).toBe('hot')
    expect(hot.staminaDrainScale).toBeCloseTo(1.12, 4)
    expect(hot.conditionLossScale).toBeCloseTo(1.08, 4)
    expect(hot.paceScale).toBe(1)
    expect(hot.injuryScale).toBe(1)
    expect(isStandardMatchEnvironment({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 30 })).toBe(false)

    const scorching = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 36 })
    expect(scorching.temperatureBand).toBe('scorching')
    expect(scorching.staminaDrainScale).toBeCloseTo(1.22, 4)
    expect(scorching.conditionLossScale).toBeCloseTo(1.16, 4)
    expect(scorching.injuryScale).toBeCloseTo(1.15, 4)

    const cold = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 4 })
    expect(cold.temperatureBand).toBe('cold')
    expect(cold.paceScale).toBeCloseTo(0.97, 4)
    expect(cold.accelScale).toBeCloseTo(0.96, 4)
    expect(cold.receptionScale).toBeCloseTo(0.98, 4)
    expect(cold.staminaDrainScale).toBe(1)

    const freezing = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: -4 })
    expect(freezing.temperatureBand).toBe('freezing')
    expect(freezing.paceScale).toBeCloseTo(0.94, 4)
    expect(freezing.accelScale).toBeCloseTo(0.92, 4)
    expect(freezing.receptionScale).toBeCloseTo(0.96, 4)
    expect(freezing.injuryScale).toBeCloseTo(1.15, 4)
  })

  it('全天候训练基地（LV2–LV5）与主场专精按比例减免温度惩罚', () => {
    expect(weatherFacilityTemperatureMitigation(1)).toBe(0)
    expect(weatherFacilityTemperatureMitigation(6)).toBeCloseTo(0.1, 4)
    expect(weatherFacilityTemperatureMitigation(25)).toBeCloseTo(0.5, 4)

    const scorching = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: 36 })
    const noFacStamina = effectiveTemperatureStaminaScale(scorching.staminaDrainScale, 1, false)
    const maxFacAwayStamina = effectiveTemperatureStaminaScale(scorching.staminaDrainScale, 25, false)
    const maxFacHomeStamina = effectiveTemperatureStaminaScale(scorching.staminaDrainScale, 25, true)
    expect(noFacStamina).toBeCloseTo(1.22, 4)
    expect(maxFacAwayStamina).toBeCloseTo(1.11, 4)
    expect(maxFacHomeStamina).toBeLessThan(maxFacAwayStamina)
    expect(maxFacHomeStamina).toBeGreaterThan(1)

    const condNoFac = effectiveTemperatureConditionScale(scorching.conditionLossScale, 1, false)
    const condMaxFac = effectiveTemperatureConditionScale(scorching.conditionLossScale, 25, false)
    expect(condNoFac).toBeCloseTo(1.16, 4)
    expect(condMaxFac).toBeCloseTo(1.08, 4)

    const freezing = matchEnvironmentPhysics({ ...STANDARD_MATCH_ENVIRONMENT, temperature: -4 })
    expect(effectiveTemperatureMoveScale(freezing.paceScale, 1, false)).toBeCloseTo(0.94, 4)
    expect(effectiveTemperatureMoveScale(freezing.accelScale, 1, false)).toBeCloseTo(0.92, 4)
    expect(effectiveTemperatureMoveScale(freezing.paceScale, 25, false)).toBeCloseTo(0.97, 4)
    expect(effectiveTemperatureMoveScale(freezing.accelScale, 25, false)).toBeCloseTo(0.96, 4)
    expect(effectiveTemperatureMoveScale(freezing.paceScale, 25, true)).toBeGreaterThan(0.97)

    expect(effectiveTemperatureInjuryScale(freezing.injuryScale, 1, false)).toBeCloseTo(1.15, 4)
    expect(effectiveTemperatureInjuryScale(freezing.injuryScale, 25, false)).toBeCloseTo(1.075, 4)
  })
})

describe('环境温度系统：S5 兼容与 S6 排期', () => {
  it('S5 联赛与杯赛不带 temperature；S6 带 temperature 且不干扰既有天气/场地/风排期', () => {
    const s5Plan = buildLeagueEnvironmentPlan({ worldSeed: 42, seasonIndex: 5, divisionId: 'champions' })!
    const s6Plan = buildLeagueEnvironmentPlan({ worldSeed: 42, seasonIndex: 6, divisionId: 'champions' })!
    expect(s5Plan.rounds.every((env) => env.temperature === undefined)).toBe(true)
    expect(s6Plan.rounds.every((env) => typeof env.temperature === 'number' && Number.isInteger(env.temperature))).toBe(true)

    // 季节体感分布：冬歇阶段平均气温显著低于盛夏阶段；雪场温度 <= 2°C
    let summerSum = 0
    let winterSum = 0
    let summerN = 0
    let winterN = 0
    for (let seed = 1; seed <= 12; seed++) {
      const plan = buildLeagueEnvironmentPlan({ worldSeed: seed, seasonIndex: 6, divisionId: 'd1-north' })!
      for (let r = 1; r <= 38; r++) {
        const env = plan.rounds[r - 1]!
        if (env.weather === 'snow' || env.surface === 'snow') {
          expect(env.temperature!).toBeLessThanOrEqual(2)
        }
        if (r >= 11 && r <= 19) { summerSum += env.temperature!; summerN++ }
        if (r >= 29 && r <= 38) { winterSum += env.temperature!; winterN++ }
      }
    }
    expect(summerSum / summerN).toBeGreaterThan(winterSum / winterN + 15)

    // 赛季杯赛：S5 无 temperature；S6 决赛与两回合默认 18°C 舒适
    const slots = [
      { index: 0, kickoffAt: 1000 },
      { index: 1, kickoffAt: 1000 + HOUR_MS, leg: 1 as const },
      { index: 2, kickoffAt: 1000 + 2 * HOUR_MS, leg: 2 as const },
      { index: 3, kickoffAt: 1000 + 3 * HOUR_MS, final: true },
    ]
    const cupS5 = buildSeasonCupEnvironments({ worldSeed: 7, seasonIndex: 5, cupId: 'cross', slots, leagueRoundAt: () => 15 })
    const cupS6 = buildSeasonCupEnvironments({ worldSeed: 7, seasonIndex: 6, cupId: 'cross', slots, leagueRoundAt: () => 15 })
    expect(cupS5.every((e) => e.temperature === undefined)).toBe(true)
    expect(cupS6.every((e) => typeof e.temperature === 'number')).toBe(true)
    expect(cupS6[1]!.temperature).toBe(18)
    expect(cupS6[2]!.temperature).toBe(18)
    expect(cupS6[3]!.temperature).toBe(18)

    // 轻量兜底函数同样遵守 S6 起生效
    expect(seasonMatchEnvironment(10, 5, 12, 'm-12')?.temperature).toBeUndefined()
    expect(typeof seasonMatchEnvironment(10, 6, 12, 'm-12')?.temperature).toBe('number')

    // createSeason S5 不带温度，S6 自动带上
    const g = createInitialGame(505)
    const startedAt = kickoffAtForRound(Date.UTC(2026, 10, 9, 2), 1)
    const s5 = createSeason(12, g.aiTeams, '测试队', startedAt, 0, { index: 5, worldSeed: 77, divisionId: 'd2-north' })
    const s6 = createSeason(12, g.aiTeams, '测试队', startedAt, 0, { index: 6, worldSeed: 77, divisionId: 'd2-north' })
    expect(s5.environmentPlan!.rounds.every((r) => r.temperature === undefined)).toBe(true)
    expect(s6.environmentPlan!.rounds.every((r) => typeof r.temperature === 'number')).toBe(true)
  })
})

describe('环境温度系统：引擎物理与赛后体能消耗', () => {
  function sampleTeams(seed = 313) {
    const game = createInitialGame(seed)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'home', name: '主队', color: '#22c55e', accent: '#ffffff' })
    const away = structuredClone(home)
    away.id = 'away'
    away.name = '客队'
    return { game, home, away }
  }

  it('舒适温度 (18°C) 与无温度快照在双引擎下逐位一致', () => {
    const { home, away } = sampleTeams(404)
    const mildEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 }

    const plainV2 = new MatchEngine({ seed: 11, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2 }).simulate()
    const mildV2 = new MatchEngine({ seed: 11, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: mildEnv }).simulate()
    const { environment: _e1, ...restMild } = mildV2
    expect(restMild).toEqual(plainV2)

    const plainPes = new PesEngine({ seed: 11, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 900 }).simulate()
    const mildPes = new PesEngine({ seed: 11, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 900, environment: mildEnv }).simulate()
    const { environment: _e2, ...restPesMild } = mildPes
    expect(restPesMild).toEqual(plainPes)
  })

  it('酷暑 (36°C) 显著增加 PES 与旧引擎的局内体力消耗，且全天候基地减免损耗', () => {
    const { home, away } = sampleTeams(512)
    const mildEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 }
    const hotEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 36 }

    const avgStamina = (state: ReturnType<PesEngine['simulate']>, teamIdx: 0 | 1) => {
      const players = state.teams[teamIdx].players
      return players.reduce((sum, p) => sum + p.stamina, 0) / players.length
    }

    const mildPes = new PesEngine({ seed: 27, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 900, environment: mildEnv }).simulate()
    const hotPes = new PesEngine({ seed: 27, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 900, environment: hotEnv }).simulate()
    expect(avgStamina(hotPes, 0)).toBeLessThan(avgStamina(mildPes, 0))

    // 全天候基地 LV5 满级显著减轻酷暑体力消耗
    const protectedHome = structuredClone(home)
    protectedHome.weatherStage = 25
    const protectedHotPes = new PesEngine({ seed: 27, home: protectedHome, away: structuredClone(away), knockout: false, durationSeconds: 900, environment: hotEnv }).simulate()
    expect(avgStamina(protectedHotPes, 0)).toBeGreaterThan(avgStamina(hotPes, 0))

    // MatchEngine (v2) 酷暑同样增加体力消耗
    const mildV2 = new MatchEngine({ seed: 27, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: mildEnv }).simulate()
    const hotV2 = new MatchEngine({ seed: 27, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: hotEnv }).simulate()
    const v2Avg = (s: ReturnType<MatchEngine['simulate']>) =>
      s.teams[0].players.reduce((sum, p) => sum + p.stamina, 0) / s.teams[0].players.length
    expect(v2Avg(hotV2)).toBeLessThan(v2Avg(mildV2))
  })

  it('联机 computeMatchJobWithTrace 与单机 applyMatchConditions 在酷暑下消耗更多赛后体能，并受全天候基地减免', () => {
    const { game } = sampleTeams(618)
    const mildEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 }
    const hotEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 36 }
    const baseTeam = structuredClone(game.aiTeams[0]!)
    const homeTeam = {
      ...structuredClone(baseTeam),
      id: 'home-club',
      name: '主队',
      players: baseTeam.players.map((p, idx) => ({ ...p, id: `h-${idx}`, starKey: undefined })),
    }
    homeTeam.lineup = {
      ...structuredClone(baseTeam.lineup),
      starters: baseTeam.lineup.starters.map((s) => {
        const i = baseTeam.players.findIndex((p) => p.id === s.playerId)
        return { ...s, playerId: `h-${i}` }
      }),
      bench: baseTeam.lineup.bench.map((pid) => `h-${baseTeam.players.findIndex((p) => p.id === pid)}`),
    }
    const awayTeam = {
      ...structuredClone(baseTeam),
      id: 'away-club',
      name: '客队',
      players: baseTeam.players.map((p, idx) => ({ ...p, id: `a-${idx}`, starKey: undefined })),
    }
    awayTeam.lineup = {
      ...structuredClone(baseTeam.lineup),
      starters: baseTeam.lineup.starters.map((s) => {
        const i = baseTeam.players.findIndex((p) => p.id === s.playerId)
        return { ...s, playerId: `a-${i}` }
      }),
      bench: baseTeam.lineup.bench.map((pid) => `a-${baseTeam.players.findIndex((p) => p.id === pid)}`),
    }

    const toLocked = (team: typeof homeTeam, weatherStage: number): LockedTeam => ({
      team: structuredClone(team),
      injuries: {},
      suspended: [],
      medical: 1,
      weatherStage,
      coachId: `coach-${team.id}`,
      lineupLocked: true,
    })

    const mkJob = (env: MatchEnvironment, homeWeather: number, awayWeather: number): MatchJob => ({
      id: `test-temp-${env.temperature}-${homeWeather}-${awayWeather}`,
      season: 6,
      divisionId: 'champions',
      round: 14,
      home: toLocked(homeTeam, homeWeather),
      away: toLocked(awayTeam, awayWeather),
      seed: 88,
      kickoffAt: Date.now(),
      lockedAt: Date.now() - 1000,
      gameDayMs: 86_400_000,
      environment: env,
    })

    const mildOut = computeMatchJobWithTrace(mkJob(mildEnv, 1, 1), { recordTrace: false }).result
    const hotOut = computeMatchJobWithTrace(mkJob(hotEnv, 1, 1), { recordTrace: false }).result
    const sumSideLoss = (rec: Record<string, number>, prefix: string) =>
      Object.entries(rec).filter(([id]) => id.startsWith(prefix)).reduce((a, [, v]) => a + v, 0)
    expect(sumSideLoss(hotOut.conditionLoss, 'h-')).toBeGreaterThan(sumSideLoss(mildOut.conditionLoss, 'h-'))

    // 主队 LV5 全天候基地 vs 客队 LV1（同场对称阵容）：主队体能折损更低
    const asymOut = computeMatchJobWithTrace(mkJob(hotEnv, 25, 1), { recordTrace: false }).result
    expect(sumSideLoss(asymOut.conditionLoss, 'h-')).toBeLessThan(sumSideLoss(asymOut.conditionLoss, 'a-'))

    // 单机 applyMatchConditions 在酷暑下比舒适多扣体能，且全天候基地减免
    const gMild = createInitialGame(712)
    const gHot = createInitialGame(712)
    const gHotFac = createInitialGame(712)
    const sampleStats = gMild.roster.slice(0, 11).map((p) => ({
      playerId: `home:${p.id}`,
      sourceId: p.id,
      name: p.name,
      side: 'home' as const,
      minutes: 90,
      passes: 20,
      passesCompleted: 18,
      shots: 1,
      goals: 0,
      tackles: 1,
      interceptions: 1,
      distance: 9000,
      staminaLeft: 0.6,
      touches: 30,
    }))
    applyMatchConditions(gMild, sampleStats, [{ weatherStage: 1, weatherHomeAdvantage: true }, { weatherStage: 1 }], mildEnv)
    applyMatchConditions(gHot, sampleStats, [{ weatherStage: 1, weatherHomeAdvantage: true }, { weatherStage: 1 }], hotEnv)
    applyMatchConditions(gHotFac, sampleStats, [{ weatherStage: 25, weatherHomeAdvantage: true }, { weatherStage: 1 }], hotEnv)
    const totalCond = (g: typeof gMild) => g.roster.slice(0, 11).reduce((sum, p) => sum + p.condition, 0)
    expect(totalCond(gHot)).toBeLessThan(totalCond(gMild))
    expect(totalCond(gHotFac)).toBeGreaterThan(totalCond(gHot))
  })
})

describe('环境温度系统：UI 展示与摘要文案', () => {
  it('环境标签、提示与图标在 S6 带温度时展示温度，在 S5 无温度时保持原样', () => {
    const s5Env: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT }
    expect(environmentCompactLabel(s5Env)).not.toContain('°C')
    expect(environmentVisualBadge(s5Env)).not.toContain('nm-env-thermo')
    expect(environmentVisualBadge(s5Env)).not.toContain('data-temp=')

    const hotEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 35 }
    expect(environmentCompactLabel(hotEnv)).toContain('35°C')
    expect(officialEnvironmentSummary(hotEnv)).toContain('35°C 酷暑')
    expect(officialEnvironmentHint(hotEnv)).toContain('酷暑')
    expect(matchEnvironmentSummary(hotEnv)).toContain('35°C 酷暑')
    expect(environmentTooltip(hotEnv)).toContain('35°C 酷暑')

    const badge = environmentVisualBadge(hotEnv)
    expect(badge).toContain('data-temp="scorching"')
    expect(badge).toContain('nm-env-thermo')
    expect(badge).toContain('35<small>°C</small>')
    expect(badge).toContain('is-anomaly')

    const coldEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, weather: 'snow', surface: 'snow', temperature: -3 }
    const coldBadge = environmentVisualBadge(coldEnv)
    expect(coldBadge).toContain('data-temp="freezing"')
    expect(coldBadge).toContain('-3<small>°C</small>')
    expect(officialEnvironmentHint(coldEnv)).toContain('严寒')
  })
})
