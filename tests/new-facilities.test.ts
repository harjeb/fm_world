import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createInitialGame } from '../src/game/state.ts'
import { achievementSummary, ensureAchievements, syncUnlockedAchievements } from '../src/game/achievements.ts'
import { advanceAIClub, AI_FACILITIES, createAIClub } from '../src/game/ai-club.ts'
import type { GameState, MatchContext } from '../src/game/types.ts'
import {
  activeFacilityStage,
  analyticsBonusExpeditions,
  analyticsScoutFeeScale,
  economyOf,
  FACILITIES,
  facilityUpgradeCost,
  MAX_FACILITY_STAGE,
  upgradeFacility,
  weatherFacilityHomeMastery,
  weatherFacilitySurfaceMitigation,
  weatherFacilityWeatherMitigation,
  weatherFacilityWindMitigation,
} from '../src/game/economy.ts'
import { ownPlayerAnalyticsReport } from '../src/game/analytics-lab.ts'
import { personalHiddenCeiling } from '../src/game/hidden-ceilings.ts'
import {
  SCOUT_EXPEDITION_LEVELS,
  SCOUT_LEVELS,
  effectiveScoutFee,
  scoutExpeditionQuota,
  startScoutExpedition,
  startScouting,
} from '../src/game/scouting.ts'
import { createTrainingSession, facilityGrowthBonus } from '../src/game/training.ts'
import { buildChatSharedFacilities, isValidChatMessage } from '../src/game/chat.ts'
import {
  MUD_ADAPT_SKILL,
  STANDARD_MATCH_ENVIRONMENT,
  effectiveWeatherKeeperCatchDelta,
  effectiveWeatherReceptionScale,
  effectiveWeatherWindScale,
  homeWeatherProtection,
  matchEnvironmentPhysics,
  peakStageEnvironment,
  playerEnvironmentStartScale,
  seasonMatchEnvironment,
  type MatchEnvironment,
} from '../src/game/match/environment.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { buildMatchEngineForGame, teamInputFromLineup } from '../src/game/match/setup.ts'
import { computeMatchJob, type MatchJob } from '../server/match-job.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { mainAttrsFor } from '../src/game/scale.ts'
import { createFmMcpServer } from '../mcp/server.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { game as currentGame, setGame, ui } from '../src/ui/state.ts'

describe('新设施：运动科学实验室（analytics）与全天候训练基地（weather）', () => {
  it('总造价处于长期资金沉淀区间，且 v3 培养会话升级到 v4 不重复乘 5', () => {
    let analyticsTotal = 0
    let weatherTotal = 0
    for (let s = 1; s < MAX_FACILITY_STAGE; s++) {
      analyticsTotal += facilityUpgradeCost('analytics', s)!
      weatherTotal += facilityUpgradeCost('weather', s)!
    }
    expect(analyticsTotal).toBeGreaterThan(12_000_000)
    expect(analyticsTotal).toBeLessThan(16_000_000)
    expect(weatherTotal).toBeGreaterThan(13_000_000)
    expect(weatherTotal).toBeLessThan(17_500_000)

    const game = createInitialGame(501)
    const player = game.roster.find((p) => p.positions.GK === 0)!
    const session = createTrainingSession(player, 99, {
      stadium: 10, academy: 15, medical: 15, shop: 10, sponsor: 10, psychology: 15, tactics: 15,
    })
    session.facilityStageVersion = 3
    // v3 会话升到 v4 时，阶段值（10 / 15）必须原样保留，绝不能乘 5 冲到 25。
    expect(facilityGrowthBonus(session, 'speed', { stadium: 0, category: 0 })).toBeCloseTo(38)
    expect(session.facilityLevels?.stadium).toBe(10)
    expect(session.facilityLevels?.medical).toBe(15)
    expect(session.facilityStageVersion).toBe(4)
  })

  it('运动科学实验室：LV1–LV5 阶梯透视本队球员主/隐藏属性上限，LV5 球探 8 折，满级外派 +1 次/日', () => {
    const game = createInitialGame(502)
    game.season.index = 4
    const eco = economyOf(game)
    const player = game.roster.find((p) => p.positions.GK === 0)!
    const now = Date.UTC(2026, 5, 10, 4, 0, 0)

    // LV1（1 阶段）：仅主属性基础/有效上限与突破空间，隐藏属性锁定
    eco.analytics = 1
    const r1 = ownPlayerAnalyticsReport(game, player)!
    expect(r1.labLevel).toBe(1)
    expect(r1.mainAttrs.length).toBe(mainAttrsFor(false).length)
    expect(r1.basePeakCa).toBeGreaterThan(0)
    expect(r1.effectivePeakCa).toBeGreaterThanOrEqual(r1.basePeakCa)
    expect(r1.hiddenMode).toBe('locked')
    expect(r1.hiddenAttrs.length).toBe(11)
    expect(r1.hiddenAttrs.every((h) => h.grade === undefined && h.baseCeiling === undefined)).toBe(true)

    const gk = game.roster.find((p) => p.positions.GK > 0)!
    const gkReport = ownPlayerAnalyticsReport(game, gk)!
    expect(gkReport.mainAttrs.length).toBe(mainAttrsFor(true).length)

    // LV2（6 阶段）：解锁 11 项隐藏属性个人上限分档
    eco.analytics = 6
    const r2 = ownPlayerAnalyticsReport(game, player)!
    expect(r2.labLevel).toBe(2)
    expect(r2.hiddenMode).toBe('tier')
    expect(r2.hiddenAttrs.every((h) => !!h.grade && !!h.gradeLabel && h.est === undefined)).toBe(true)

    // LV3（11 阶段）：解锁 ±2 估值
    eco.analytics = 11
    const r3 = ownPlayerAnalyticsReport(game, player)!
    expect(r3.labLevel).toBe(3)
    expect(r3.hiddenMode).toBe('approx')
    for (const h of r3.hiddenAttrs) {
      const truth = personalHiddenCeiling(player, h.key)
      expect(Math.abs(h.est! - truth)).toBeLessThanOrEqual(2)
      expect(truth).toBeGreaterThanOrEqual(h.min!)
      expect(truth).toBeLessThanOrEqual(h.max!)
    }

    // LV4（16 阶段）：解锁精确个人隐藏上限（26–40）与联动有效上限
    eco.analytics = 16
    const r4 = ownPlayerAnalyticsReport(game, player)!
    expect(r4.labLevel).toBe(4)
    expect(r4.hiddenMode).toBe('exact')
    for (const h of r4.hiddenAttrs) {
      expect(h.baseCeiling).toBe(personalHiddenCeiling(player, h.key))
      expect(h.effectiveCeiling).toBeGreaterThanOrEqual(h.baseCeiling!)
    }
    expect(analyticsScoutFeeScale(16)).toBe(1)
    expect(analyticsBonusExpeditions(16)).toBe(0)
    expect(scoutExpeditionQuota(game, now).limit).toBe(2)

    // LV5（21 阶段）：球探与外派费用 8 折，仍为每日 2 次外派
    economyOf(game).analytics = 21
    economyOf(game).balance = 1_000_000
    expect(analyticsScoutFeeScale(21)).toBe(0.8)
    expect(analyticsBonusExpeditions(21)).toBe(0)
    expect(effectiveScoutFee(game, SCOUT_LEVELS[4].fee)).toBe(Math.round(SCOUT_LEVELS[4].fee * 0.8))
    const target = game.freeStars[0]!
    const beforeScout = economyOf(game).balance
    const scoutRes = startScouting(game, target, { source: 'market' }, 5, now)
    expect(scoutRes.ok, scoutRes.error).toBe(true)
    expect(beforeScout - economyOf(game).balance).toBe(Math.round(SCOUT_LEVELS[4].fee * 0.8))

    // 满级（25 阶段）：额外 +1 次每日市场外外派（共 3 次/日），且享受 8 折费用
    economyOf(game).analytics = 25
    expect(analyticsBonusExpeditions(25)).toBe(1)
    expect(scoutExpeditionQuota(game, now).limit).toBe(3)
    const beforeExp = economyOf(game).balance
    const pool = [...(game.reserveStars ?? []), ...game.freeStars.slice(1)]
    const expRes = startScoutExpedition(game, pool, 'ALL', 3, now)
    expect(expRes.ok, expRes.error).toBe(true)
    expect(beforeExp - economyOf(game).balance).toBe(Math.round(SCOUT_EXPEDITION_LEVELS[2].fee * 0.8))
    expect(scoutExpeditionQuota(game, now).remaining).toBe(2)
  })

  it('运动科学实验室将巅峰双属性技能与上限突破书计入已用/剩余加成空间', () => {
    const game = createInitialGame(503)
    game.season.index = 4
    economyOf(game).analytics = 25
    game.pve!.cupCeilingClaims = { cross: true }
    game.achievements = { version: 1, claimed: {} } // 俱乐部加成固定 +250

    const player = game.roster.find((p) => p.positions.GK === 0)!
    player.ceilings.speed = 1485
    player.ceilings.acceleration = 1485
    player.ceilings.shooting = 1485
    player.skills = ['lg_peak_wing']
    player.skillTiers = { lg_peak_wing: 'rainbow' }

    const withWing = ownPlayerAnalyticsReport(game, player)!
    const speedEntry = withWing.mainAttrs.find((e) => e.key === 'speed')!
    const accelEntry = withWing.mainAttrs.find((e) => e.key === 'acceleration')!
    const shootEntry = withWing.mainAttrs.find((e) => e.key === 'shooting')!
    expect(speedEntry).toMatchObject({ baseCeiling: 1485, effectiveCeiling: 1785, usedBonus: 300, remainingBonusRoom: 200 })
    expect(accelEntry).toMatchObject({ baseCeiling: 1485, effectiveCeiling: 1785, usedBonus: 300, remainingBonusRoom: 200 })
    expect(shootEntry).toMatchObject({ baseCeiling: 1485, effectiveCeiling: 1735, usedBonus: 250, remainingBonusRoom: 250 })

    // 换卡或卸卡导致当前卡面隐藏属性（如 37 vs 8）与技能改变时，基础峰值 CA 保持恒定不变
    const unequippedPeak = withWing.basePeakCa
    player.equippedCardId = 'card-test-1'
    player.attrs = { ...player.attrs, teamwork: 38, vision: 37, composure: 35 }
    const withTrainedHidden = ownPlayerAnalyticsReport(game, player)!
    expect(withTrainedHidden.basePeakCa).toBe(unequippedPeak)

    // 叠加彩档《上限突破》+70 时：shoot +70 => 320/180；speed +70 => 370/130（与隐藏属性联动同步计入 500 池）
    player.skills = ['lg_peak_wing', 'lg_ceiling_break']
    player.skillTiers = { lg_peak_wing: 'rainbow', lg_ceiling_break: 'rainbow' }
    const withBreak = ownPlayerAnalyticsReport(game, player)!
    expect(withBreak.mainAttrs.find((e) => e.key === 'speed')).toMatchObject({ effectiveCeiling: 1855, usedBonus: 370, remainingBonusRoom: 130 })
    expect(withBreak.mainAttrs.find((e) => e.key === 'shooting')).toMatchObject({ effectiveCeiling: 1805, usedBonus: 320, remainingBonusRoom: 180 })
  })

  it('S4 只开放实验室，S5 自动开放全天候训练基地', () => {
    const game = createInitialGame(506)
    const eco = economyOf(game)
    eco.balance = 5_000_000
    eco.analytics = 24
    eco.weather = 6
    game.season.index = 3
    expect(upgradeFacility(game, 'analytics').ok).toBe(false)
    expect(ownPlayerAnalyticsReport(game, game.roster[0])).toBeUndefined()
    expect(effectiveScoutFee(game, 60_000)).toBe(60_000)

    game.season.index = 4
    expect(upgradeFacility(game, 'analytics').ok).toBe(true)
    expect(effectiveScoutFee(game, 60_000)).toBe(48_000)
    expect(scoutExpeditionQuota(game).limit).toBe(3)
    const before = structuredClone(eco)
    expect(upgradeFacility(game, 'weather').ok).toBe(false)
    expect(applyAgentAction(game, { action: 'upgrade_facility', facilityId: 'weather' }).ok).toBe(false)
    expect(game.economy).toEqual(before)
    const facilities = agentView(game).economy.facilities.map(facility => facility.id)
    expect(facilities).toHaveLength(8)
    expect(facilities).toContain('analytics')
    expect(facilities).not.toContain('weather')
    const share = buildChatSharedFacilities(game)
    expect(share.items.map(item => item.id)).not.toContain('weather')
    expect(share.maxTotalStages).toBe(8 * MAX_FACILITY_STAGE)

    const oldGame = currentGame
    const oldTab = ui.clubTab
    try {
      setGame(game)
      ui.clubTab = 'facilities'
      const current = renderClub()
      expect(current).toContain('data-facility-card="analytics"')
      expect(current).not.toContain('全天候训练基地')

      game.season.index = 5
      expect(eco.weather).toBe(6)
      expect(upgradeFacility(game, 'weather').ok).toBe(true)
      expect(eco.weather).toBe(7)
      expect(renderClub()).toContain('data-facility-card="weather"')
    } finally {
      setGame(oldGame)
      ui.clubTab = oldTab
    }
  })

  it('全天候训练基地的 AI 建设与无尽关卡减免从 S5 生效', () => {
    const club = { id: 'weather-unlock', tier: 'champions' as const }
    const ai = createAIClub(club, 506)
    ai.economy.balance = 100_000_000
    for (const id of AI_FACILITIES) ai.economy[id] = MAX_FACILITY_STAGE
    ai.economy.weather = 6
    expect(advanceAIClub(ai, club, undefined, 1, 506, false, 4).upgrades).toBe(0)
    expect(ai.economy.weather).toBe(6)
    expect(advanceAIClub(ai, club, undefined, 1, 506, false, 5).upgrades).toBeGreaterThan(0)
    expect(ai.economy.weather).toBeGreaterThan(6)

    const game = createInitialGame(507)
    economyOf(game).weather = MAX_FACILITY_STAGE
    const opponent = game.aiTeams[0]
    const context: MatchContext = {
      isLeague: false, mode: 'peak', stage: 201, opponentId: opponent.id,
      opponentName: opponent.name, seed: 507, homeAway: 'home', environment: peakStageEnvironment(201),
    }
    game.season.index = 4
    expect(buildMatchEngineForGame(game, context, opponent).state.teams[0].weatherStage).toBeUndefined()
    game.season.index = 5
    expect(buildMatchEngineForGame(game, context, opponent).state.teams[0].weatherStage).toBe(MAX_FACILITY_STAGE)
  })

  it('全天候训练基地：减免曲线单调递增，与场地适应技能乘法叠加且严格不超过 1', () => {
    expect(weatherFacilitySurfaceMitigation(undefined)).toBe(0)
    expect(weatherFacilitySurfaceMitigation(1)).toBeCloseTo(0.04, 5)
    expect(weatherFacilitySurfaceMitigation(25)).toBeCloseTo(0.40, 5)

    expect(weatherFacilityWeatherMitigation(5)).toBe(0)
    expect(weatherFacilityWeatherMitigation(6)).toBeCloseTo(0.10, 5)
    expect(weatherFacilityWeatherMitigation(25)).toBeCloseTo(0.50, 5)

    expect(weatherFacilityWindMitigation(10)).toBe(0)
    expect(weatherFacilityWindMitigation(11)).toBeCloseTo(0.10, 5)
    expect(weatherFacilityWindMitigation(25)).toBeCloseTo(0.45, 5)

    // LV4–LV5 主场专属适应加深（仅主队生效）
    expect(weatherFacilityHomeMastery(15)).toBe(0)
    expect(weatherFacilityHomeMastery(16)).toBeCloseTo(0.15, 5)
    expect(weatherFacilityHomeMastery(21)).toBeCloseTo(0.25, 5)
    expect(weatherFacilityHomeMastery(25)).toBeCloseTo(0.35, 5)

    // 泥地起步基础倍率 0.90：无技能无设施=0.90；仅满级设施=0.94；彩适应(45%)+满级设施(40%)=0.967；满级主场再叠+35%=1-0.1*0.6*0.65=0.961
    expect(playerEnvironmentStartScale(0.9, 'mud', null, undefined)).toBeCloseTo(0.9, 6)
    expect(playerEnvironmentStartScale(0.9, 'mud', null, 25)).toBeCloseTo(0.94, 6)
    expect(playerEnvironmentStartScale(0.9, 'mud', null, 25, true)).toBeCloseTo(0.961, 6)
    const rainbowHolder = { skills: [MUD_ADAPT_SKILL], skillTiers: { [MUD_ADAPT_SKILL]: 'rainbow' as const } }
    expect(playerEnvironmentStartScale(0.9, 'mud', rainbowHolder, 25)).toBeCloseTo(0.967, 6)
    expect(playerEnvironmentStartScale(0.9, 'mud', rainbowHolder, 25, true)).toBeCloseTo(0.97855, 5)

    // 雨天接球/门将脱手与强风缩放（含主场非对称加深）
    expect(effectiveWeatherReceptionScale(0.95, undefined)).toBe(0.95)
    expect(effectiveWeatherReceptionScale(0.95, 25)).toBeCloseTo(0.975, 6)
    expect(effectiveWeatherReceptionScale(0.95, 25, true)).toBeCloseTo(1 - 0.05 * 0.5 * 0.65, 6)
    expect(effectiveWeatherKeeperCatchDelta(-0.04, undefined)).toBe(-0.04)
    expect(effectiveWeatherKeeperCatchDelta(-0.04, 25)).toBeCloseTo(-0.02, 6)
    expect(effectiveWeatherKeeperCatchDelta(-0.04, 25, true)).toBeCloseTo(-0.04 * 0.5 * 0.65, 6)
    expect(effectiveWeatherWindScale(10)).toBe(1)
    expect(effectiveWeatherWindScale(25)).toBeCloseTo(0.55, 6)
    expect(effectiveWeatherWindScale(25, true)).toBeCloseTo(0.55 * 0.65, 6)
  })

  it('全天候训练基地在 2D 引擎（PesEngine 与 MatchEngine）中实际减免雨天接球与强风偏移', () => {
    const game = createInitialGame(503)
    const baseHome = teamInputFromLineup(game.roster, game.lineup, {
      id: 'home', name: '主队', color: '#10b981', accent: '#064e3b',
    })
    const baseAway = teamInputFromLineup(structuredClone(game.roster), structuredClone(game.lineup), {
      id: 'away', name: '客队', color: '#3b82f6', accent: '#1e3a8a',
    })

    // 1) 雨天接球可控距离：在「基础雨天接不住、满级基地接得住」的边界距离验证 PesEngine
    const rainEnv: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, weather: 'rain' }
    const claimInRain = (weatherStage?: number): boolean => {
      const home = structuredClone(baseHome)
      const away = structuredClone(baseAway)
      if (weatherStage !== undefined) home.weatherStage = weatherStage
      const engine = new PesEngine({ seed: 11, home, away, knockout: false, durationSeconds: 900, environment: rainEnv })
      const match = engine.game.match
      const player = match.teams[0].players.find((p) => p.slot > 0)!
      for (const other of match.players) {
        if (other === player) continue
        other.pos = { x: -45, y: -30 }
        other.noClaim = 1
      }
      const clearReach = 0.78 + player.ab.control * 0.45 + 0.35
      const rawRainReach = clearReach * matchEnvironmentPhysics(rainEnv).receptionScale
      const maxLabRainReach = clearReach * effectiveWeatherReceptionScale(matchEnvironmentPhysics(rainEnv).receptionScale, 25)
      player.pos = { x: (rawRainReach + maxLabRainReach) / 2, y: 0 }
      player.noClaim = 0
      match.ball = {
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0,
        owner: -1, frozen: false, lastTouch: -1, meta: null, looseT: 0, saveCd: 0,
      }
      ;(match as unknown as { resolvePossession(): void }).resolvePossession()
      return match.ball.owner === player.pid
    }
    expect(claimInRain(undefined)).toBe(false)
    expect(claimInRain(25)).toBe(true)

    // 2) 强侧风（东风 11m/s）下，满级全天候基地出球的空中偏移严格小于未升级球队
    const eastWind: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, windDir: 'E', windSpeed: 11 }
    const windVyAfterStep = (weatherStage?: number, weatherHomeAdvantage?: boolean): number => {
      const home = structuredClone(baseHome)
      const away = structuredClone(baseAway)
      if (weatherStage !== undefined) home.weatherStage = weatherStage
      if (weatherHomeAdvantage) home.weatherHomeAdvantage = true
      const engine = new PesEngine({ seed: 12, home, away, knockout: false, durationSeconds: 900, environment: eastWind })
      const match = engine.game.match
      const passer = match.teams[0].players[1]!
      match.ball = {
        x: 0, y: 0, z: 2.5, vx: 0, vy: 0, vz: 0, spin: 0,
        owner: -1, frozen: false, lastTouch: passer.pid, meta: { type: 'pass', from: passer.pid }, looseT: 0, saveCd: 0,
      }
      ;(match as unknown as { updateBall(dt: number): void }).updateBall(0.2)
      return match.ball.vy
    }
    const vyPlain = windVyAfterStep(undefined)
    const vyMax = windVyAfterStep(25)
    const vyMaxHome = windVyAfterStep(25, true)
    expect(vyPlain).toBeLessThan(0)
    expect(vyMax).toBeLessThan(0)
    expect(vyMaxHome).toBeLessThan(0)
    expect(Math.abs(vyMax)).toBeCloseTo(Math.abs(vyPlain) * 0.55, 5)
    expect(Math.abs(vyMaxHome)).toBeCloseTo(Math.abs(vyPlain) * 0.55 * 0.65, 5)

    // 3) MatchEngine 批量引擎也能携带 weatherStage 并通过 MatchResolution 减免泥地起步惩罚
    const mudEnv: MatchEnvironment = { ...peakStageEnvironment(200) }
    const mPlain = new MatchEngine({ seed: 21, home: structuredClone(baseHome), away: structuredClone(baseAway), knockout: false, environment: mudEnv })
    const homeMax = structuredClone(baseHome)
    homeMax.weatherStage = 25
    const mMax = new MatchEngine({ seed: 21, home: homeMax, away: structuredClone(baseAway), knockout: false, environment: mudEnv })
    const pPlain = mPlain.state.teams[0].players[1]!
    const pMax = mMax.state.teams[0].players[1]!
    const scalePlain = (mPlain as unknown as { environmentStartScale(p: typeof pPlain): number }).environmentStartScale(pPlain)
    const scaleMax = (mMax as unknown as { environmentStartScale(p: typeof pMax): number }).environmentStartScale(pMax)
    expect(scaleMax).toBeGreaterThan(scalePlain)
  })

  it('S1–S4 保持无赛季气象；S5+ 确定性生成四季环境，LV4/LV5 完整保留雨雪泥沙仅缓和极端强风', () => {
    for (const s of [1, 2, 3, 4]) {
      expect(seasonMatchEnvironment(12345, s, 15, 'clubA-clubB', 1)).toBeUndefined()
    }
    const harsh: MatchEnvironment = {
      ...STANDARD_MATCH_ENVIRONMENT,
      id: 'test-harsh',
      surface: 'mud',
      weather: 'rain',
      windDir: 'NW',
      windSpeed: 11,
    }
    const moderateWind: MatchEnvironment = { ...harsh, windSpeed: 8 }
    expect(homeWeatherProtection(harsh, 15)).toEqual(harsh)
    // <= 8 m/s 的常风和雨雪泥地原样保留
    expect(homeWeatherProtection(moderateWind, 25)).toEqual(moderateWind)

    // > 8 m/s 极端强风按 LV4/LV5/满级分别缓和 20%/30%/35%，但不改变雨/雪/沙尘或泥/雪/沙地
    const lv4 = homeWeatherProtection(harsh, 16)
    expect(lv4.weather).toBe('rain')
    expect(lv4.surface).toBe('mud')
    expect(lv4.windSpeed).toBeCloseTo(8.8, 1)
    expect(lv4.subtitle).toContain('挡风缓和')

    const lv5 = homeWeatherProtection(harsh, 21)
    expect(lv5.weather).toBe('rain')
    expect(lv5.surface).toBe('mud')
    expect(lv5.windSpeed).toBeCloseTo(7.7, 1)

    const lv5Max = homeWeatherProtection(harsh, 25)
    expect(lv5Max.weather).toBe('rain')
    expect(lv5Max.surface).toBe('mud')
    expect(lv5Max.windSpeed).toBeCloseTo(7.2, 1)

    // 即使满级主场，暴雪+雪地 / 沙尘暴+沙地也全部保留
    const snowStorm: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, id: 'snow-1', surface: 'snow', weather: 'snow', windSpeed: 11 }
    const snowAfter = homeWeatherProtection(snowStorm, 25)
    expect(snowAfter.surface).toBe('snow')
    expect(snowAfter.weather).toBe('snow')
    expect(snowAfter.windSpeed).toBeCloseTo(7.2, 1)

    // S5 整季 38 轮即使主队满级，仍能覆盖草皮以外的多种天气/场地，且确定性一致
    const weathers = new Set<string>()
    const surfaces = new Set<string>()
    for (let r = 1; r <= 38; r++) {
      const a = seasonMatchEnvironment(777, 5, r, `home-${r}-away-${r}`, 25)!
      const b = seasonMatchEnvironment(777, 5, r, `home-${r}-away-${r}`, 25)!
      expect(a).toEqual(b)
      weathers.add(a.weather)
      surfaces.add(a.surface)
    }
    expect(weathers.size).toBeGreaterThanOrEqual(3)
    expect(surfaces.size).toBeGreaterThanOrEqual(3)
  })

  it('联机 MatchJob 正确透传 environment 与双方 weatherStage', () => {
    const game = createInitialGame(504)
    const env = seasonMatchEnvironment(999, 5, 25, 'home-away', 1)!
    const job: MatchJob = {
      id: 'q-weather-test',
      season: 5,
      divisionId: 'champions',
      round: 25,
      legendCoachVersion: 1,
      environment: env,
      kickoffAt: Date.UTC(2026, 5, 10, 6, 0, 0),
      lockedAt: Date.UTC(2026, 5, 10, 5, 30, 0),
      seed: 1001,
      gameDayMs: 86_400_000,
      home: {
        team: { ...game.aiTeams[0], id: 'club_home' },
        injuries: {},
        suspended: [],
        medical: 10,
        tacticsStage: 10,
        stadiumStage: 10,
        weatherStage: 25,
        coachId: 'u1',
      },
      away: {
        team: { ...game.aiTeams[1], id: 'club_away' },
        injuries: {},
        suspended: [],
        medical: 10,
        tacticsStage: 10,
        stadiumStage: 10,
        weatherStage: 6,
        ai: true,
      },
    }
    const result = computeMatchJob(job)
    expect(result.initialState?.environment).toEqual(env)
    expect(result.initialState?.teams[0].weatherStage).toBe(25)
    expect(result.initialState?.teams[0].weatherHomeAdvantage).toBe(true)
    expect(result.initialState?.teams[1].weatherStage).toBe(6)
    expect(result.initialState?.teams[1].weatherHomeAdvantage).toBeUndefined()
    const beforeUnlock = computeMatchJob({ ...job, season: 4, environment: undefined })
    expect(beforeUnlock.initialState?.teams[0].weatherStage).toBeUndefined()
    expect(beforeUnlock.initialState?.teams[1].weatherStage).toBeUndefined()
  })

  it('Agent API、MCP 工具与聊天设施分享均完整支持 9 座设施与实验室上限透视', async () => {
    const game = createInitialGame(505)
    game.season.index = 5
    const eco = economyOf(game)
    eco.balance = 5_000_000
    expect(upgradeFacility(game, 'analytics').ok).toBe(true)
    expect(upgradeFacility(game, 'weather').ok).toBe(true)
    expect(eco.analytics).toBe(2)
    expect(eco.weather).toBe(2)

    const now = Date.UTC(2026, 5, 10, 4, 0, 0)
    const view = agentView(game, now)
    expect(view.economy.facilities.length).toBe(Object.keys(FACILITIES).length)
    expect(view.economy.facilities.some((f) => f.id === 'analytics')).toBe(true)
    expect(view.economy.facilities.some((f) => f.id === 'weather')).toBe(true)

    const player = game.roster[0]!
    const detail = applyAgentAction(game, { action: 'get_player', playerId: player.id }, now)
    expect(detail.ok).toBe(true)
    const ceilings = (detail.result as { analyticsCeilings?: { labLevel: number; mainAttrs: unknown[] } }).analyticsCeilings
    expect(ceilings?.labLevel).toBe(1)
    expect(ceilings?.mainAttrs.length).toBeGreaterThan(0)

    const share = buildChatSharedFacilities(game)
    expect(share.items.length).toBe(9)
    expect(share.items.some((f) => f.id === 'analytics')).toBe(true)
    expect(share.items.some((f) => f.id === 'weather')).toBe(true)
    expect(isValidChatMessage({
      id: 'm-fac-1',
      accountId: 'acc-1',
      username: 'tester',
      clubId: 'club-1',
      clubName: game.clubName,
      clubColor: '#34d399',
      text: '晒一晒俱乐部设施',
      at: now,
      share,
    })).toBe(true)

    // MCP upgrade_facility schema 包含 analytics 和 weather
    const server = createFmMcpServer({ server: 'http://example.test', token: 'test' })
    const client = new Client({ name: 'test', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    try {
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
      const tool = (await client.listTools()).tools.find((t) => t.name === 'upgrade_facility')
      const enumValues = (tool?.inputSchema as { properties?: { facilityId?: { enum?: string[] } } })?.properties?.facilityId?.enum ?? []
      expect(enumValues).toContain('analytics')
      expect(enumValues).toContain('weather')
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('「帝国基地」成就随赛季开放设施动态判定（S3=7/S4=8/S5=9），新开档 AI 新设施从 1 阶起步，缺 season 时安全兜底', () => {
    const ai = createAIClub({ id: 'top-ai', tier: 'champions' }, 808)
    expect(ai.economy.analytics).toBe(1)
    expect(ai.economy.weather).toBe(1)

    // 缺失 season 字段时不抛错
    const legacyLike = { economy: { ...ai.economy, analytics: 25 } } as unknown as GameState
    expect(activeFacilityStage(legacyLike, 'analytics')).toBeUndefined()
    expect(ownPlayerAnalyticsReport(legacyLike, createInitialGame(508).roster[0]!)).toBeUndefined()

    // S3：7 座基础设施满级即解锁帝国基地（target = 7）
    const g3 = createInitialGame(509)
    g3.season.index = 3
    ensureAchievements(g3, 1000)
    const e3 = economyOf(g3)
    e3.stadium = e3.academy = e3.medical = e3.shop = e3.sponsor = e3.psychology = e3.tactics = MAX_FACILITY_STAGE
    expect(syncUnlockedAchievements(g3, 2000)).toBe(true)
    const s3Item = achievementSummary(g3).items.find((i) => i.id === 'feat_all_facilities_max')!
    expect(s3Item.target).toBe(7)
    expect(s3Item.unlocked).toBe(true)

    // S4：8 座已开放设施（含实验室）满级即可解锁，不被未开放的全天候基地卡住，且跨季到 S5 永久保留
    const g4 = createInitialGame(510)
    g4.season.index = 4
    ensureAchievements(g4, 1000)
    const e4 = economyOf(g4)
    e4.stadium = e4.academy = e4.medical = e4.shop = e4.sponsor = e4.psychology = e4.tactics = MAX_FACILITY_STAGE
    syncUnlockedAchievements(g4, 2000)
    expect(achievementSummary(g4).items.find((i) => i.id === 'feat_all_facilities_max')!.unlocked).toBe(false)
    e4.analytics = MAX_FACILITY_STAGE
    expect(syncUnlockedAchievements(g4, 3000)).toBe(true)
    const s4Item = achievementSummary(g4).items.find((i) => i.id === 'feat_all_facilities_max')!
    expect(s4Item.target).toBe(8)
    expect(s4Item.desc).toContain('8')
    expect(s4Item.unlocked).toBe(true)
    g4.season.index = 5
    expect(achievementSummary(g4).items.find((i) => i.id === 'feat_all_facilities_max')!.unlocked).toBe(true)

    // S5 新冲击：需全部 9 座设施满级
    const g5 = createInitialGame(511)
    g5.season.index = 5
    ensureAchievements(g5, 1000)
    const e5 = economyOf(g5)
    e5.stadium = e5.academy = e5.medical = e5.shop = e5.sponsor = e5.psychology = e5.tactics = e5.analytics = MAX_FACILITY_STAGE
    syncUnlockedAchievements(g5, 2000)
    expect(achievementSummary(g5).items.find((i) => i.id === 'feat_all_facilities_max')!.unlocked).toBe(false)
    e5.weather = MAX_FACILITY_STAGE
    expect(syncUnlockedAchievements(g5, 3000)).toBe(true)
    const s5Item = achievementSummary(g5).items.find((i) => i.id === 'feat_all_facilities_max')!
    expect(s5Item.target).toBe(9)
    expect(s5Item.unlocked).toBe(true)
  })
})
