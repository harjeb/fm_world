import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import {
  MATCH_ENVIRONMENT_VERSION,
  STANDARD_MATCH_ENVIRONMENT,
  adaptationMitigation,
  adaptationSkillForSurface,
  isStandardMatchEnvironment,
  matchEnvironmentPhysics,
  matchEnvironmentSummary,
  peakStageEnvironment,
  playerEnvironmentStartScale,
} from '../src/game/match/environment.ts'
import { buildChatSharedPeak } from '../src/game/chat.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'

function inputs() {
  const game = createInitialGame(313)
  const input = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
  return { game, home: input, away: structuredClone(input) }
}

describe('无尽之路：环境映射', () => {
  it('前 100 关与 101–149 关是标准晴夜草皮，150 关第一次体验风', () => {
    for (const stage of [1, 100, 101, 149]) {
      const env = peakStageEnvironment(stage)
      expect(isStandardMatchEnvironment(env)).toBe(true)
      expect(env.surface).toBe('grass')
      expect(env.weather).toBe('clear')
      expect(env.windSpeed).toBe(0)
    }
    const first = peakStageEnvironment(150)
    expect(first.surface).toBe('grass')
    expect(first.weather).toBe('clear')
    expect(first.windSpeed).toBe(4)
    expect(matchEnvironmentPhysics(first).playerStartScale).toBe(1)
  })

  it('151–199 关穿插沙地/积雪/草皮，天气效果留到 201 关', () => {
    const surfaces = new Set<string>()
    for (let stage = 151; stage <= 199; stage++) {
      const env = peakStageEnvironment(stage)
      surfaces.add(env.surface)
      expect(env.weather).toBe('clear')
      expect([4, 8]).toContain(env.windSpeed)
    }
    expect(surfaces.has('sand')).toBe(true)
    expect(surfaces.has('snow')).toBe(true)
  })

  it('200 关泥地、201 关雨战 4m/s，202 起晴雨轮换', () => {
    const mud = peakStageEnvironment(200)
    expect(mud.surface).toBe('mud')
    expect(mud.weather).toBe('clear')
    expect(mud.windSpeed).toBe(4)
    const rain = peakStageEnvironment(201)
    expect(rain.surface).toBe('mud')
    expect(rain.weather).toBe('rain')
    expect(rain.windSpeed).toBe(4)
    expect(peakStageEnvironment(202).weather).toBe('clear')
    expect(peakStageEnvironment(203).weather).toBe('rain')
  })

  it('221 关起按章节轮换场地与天气，同一关永远一样', () => {
    for (const stage of [221, 245, 300]) {
      const a = peakStageEnvironment(stage)
      const b = peakStageEnvironment(stage)
      expect(b).toEqual(a)
      expect(a.windSpeed).toBeGreaterThanOrEqual(4)
      expect(a.windSpeed).toBeLessThanOrEqual(11)
    }
    expect([4, 8, 11]).toContain(peakStageEnvironment(300).windSpeed)
  })
})

describe('无尽之路：环境物理', () => {
  it('标准环境所有倍率都是 1（旧比赛逐位不变）', () => {
    const physics = matchEnvironmentPhysics(STANDARD_MATCH_ENVIRONMENT)
    expect(physics).toMatchObject({
      windX: 0, windY: 0, windAccel: 0, groundDecelScale: 1, receptionScale: 1,
      keeperCatchDelta: 0, playerStartScale: 1, hiVisBall: false, longBallReceptionScale: 1,
    })
    expect(matchEnvironmentPhysics(undefined).windAccel).toBe(0)
  })

  it('东风吹向西：球场坐标 (+x 指北, +y 指东) 下是 (0, -speed)', () => {
    const env: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, version: MATCH_ENVIRONMENT_VERSION, windDir: 'E', windSpeed: 8 }
    const physics = matchEnvironmentPhysics(env)
    expect(physics.windX).toBe(0)
    expect(physics.windY).toBe(-8)
    expect(physics.windAccel).toBe(0.06)
  })

  it('泥地/沙地更早停下，雪地更滑；雨天湿球与门将脱手', () => {
    const base = { ...STANDARD_MATCH_ENVIRONMENT, windSpeed: 4, windDir: 'S' as const }
    expect(matchEnvironmentPhysics({ ...base, surface: 'mud' }).groundDecelScale).toBe(1.15)
    expect(matchEnvironmentPhysics({ ...base, surface: 'sand' }).groundDecelScale).toBe(1.2)
    expect(matchEnvironmentPhysics({ ...base, surface: 'snow' }).groundDecelScale).toBe(0.9)
    const rain = matchEnvironmentPhysics({ ...base, weather: 'rain' })
    expect(rain.receptionScale).toBe(0.95)
    expect(rain.keeperCatchDelta).toBe(-0.04)
    expect(matchEnvironmentPhysics({ ...base, weather: 'snow' }).receptionScale).toBe(0.97)
    expect(matchEnvironmentPhysics({ ...base, weather: 'snow' }).hiVisBall).toBe(true)
    expect(matchEnvironmentPhysics({ ...base, weather: 'sandstorm' }).longBallReceptionScale).toBe(0.96)
  })

  it('场地适应：金色减免 30%、彩色减免 45%，草皮不生效', () => {
    const mudSkill = adaptationSkillForSurface('mud')!
    expect(adaptationSkillForSurface('grass')).toBeUndefined()
    expect(adaptationMitigation([], undefined, 'mud')).toBe(0)
    expect(adaptationMitigation([mudSkill], { [mudSkill]: 'gold' }, 'mud')).toBeCloseTo(0.3, 6)
    expect(adaptationMitigation([mudSkill], { [mudSkill]: 'rainbow' }, 'mud')).toBeCloseTo(0.45, 6)
    // 技能不匹配场地时无效
    expect(adaptationMitigation([mudSkill], { [mudSkill]: 'rainbow' }, 'sand')).toBe(0)
    expect(playerEnvironmentStartScale(0.9, 'mud', null)).toBeCloseTo(0.9, 6)
    expect(playerEnvironmentStartScale(0.9, 'mud', { skills: [mudSkill], skillTiers: { [mudSkill]: 'gold' } })).toBeCloseTo(0.93, 6)
    expect(playerEnvironmentStartScale(0.9, 'mud', { skills: [mudSkill], skillTiers: { [mudSkill]: 'rainbow' } })).toBeCloseTo(0.945, 6)
    expect(playerEnvironmentStartScale(1, 'mud', { skills: [mudSkill] })).toBe(1)
  })

  it('环境摘要能读出场次信息', () => {
    expect(matchEnvironmentSummary(STANDARD_MATCH_ENVIRONMENT)).toContain('标准草皮')
    expect(matchEnvironmentSummary(peakStageEnvironment(201))).toContain('泥泞')
  })
})

describe('无尽之路：对手适应技能', () => {
  it('泥地关 8 首发 + 4 替补携带泥泞适应，沙地/雪地关安排一部分人', () => {
    const mud = buildPeakTeam(205)
    const mudSkill = adaptationSkillForSurface('mud')!
    expect(mud.players.filter((player) => player.skills.includes(mudSkill)).length).toBe(12)
    const sand = buildPeakTeam(151)
    const sandSkill = adaptationSkillForSurface('sand')!
    expect(sand.players.filter((player) => player.skills.includes(sandSkill)).length).toBe(6)
    // 草皮关不带适应技能
    const grass = buildPeakTeam(150)
    for (const id of ['sh_aux_mud_adapt', 'sh_aux_sand_adapt', 'sh_aux_snow_adapt'] as const) {
      expect(grass.players.some((player) => player.skills.includes(id))).toBe(false)
    }
  })
})

describe('无尽之路：环境接入比赛', () => {
  it('标准环境与不传环境逐位一致（旧存档/旧回放不变）', () => {
    const { home, away } = inputs()
    const plain = new MatchEngine({ seed: 21, home, away, knockout: false }).simulate()
    const withStandard = new MatchEngine({
      seed: 21, home, away, knockout: false, environment: STANDARD_MATCH_ENVIRONMENT,
    }).simulate()
    const { environment: _ignored, ...rest } = withStandard
    expect(_ignored).toMatchObject({ surface: 'grass', windSpeed: 0 })
    expect(rest).toEqual(plain)

    const pesPlain = new PesEngine({ seed: 21, home, away, knockout: false, durationSeconds: 900 }).simulate()
    const pesStandard = new PesEngine({
      seed: 21, home, away, knockout: false, durationSeconds: 900, environment: STANDARD_MATCH_ENVIRONMENT,
    }).simulate()
    const { environment: _ignored2, ...pesRest } = pesStandard
    expect(_ignored2).toMatchObject({ surface: 'grass', windSpeed: 0 })
    expect(pesRest).toEqual(pesPlain)
  })

  it('环境随存档与快照保留，读档后继续用同一套参数', () => {
    const { home, away } = inputs()
    const env = peakStageEnvironment(201)
    const engine = new MatchEngine({ seed: 31, home, away, knockout: false, environment: env })
    expect(engine.state.environment).toEqual(env)
    const restored = MatchEngine.restore(structuredClone(engine.serialize()), false)
    expect(restored.state.environment).toEqual(env)

    const pes = new PesEngine({ seed: 31, home, away, knockout: false, durationSeconds: 900, environment: env })
    expect(pes.state.environment).toEqual(env)
    expect(pes.game.match.environment).toEqual(env)
    const pesRestored = PesEngine.restore(pes.serialize())
    expect(pesRestored.game.match.environment).toEqual(env)
    expect(pesRestored.state.environment).toEqual(env)
  })

  it('同一组种子下，恶劣环境与标准环境打出不同的比赛（环境确实生效）', () => {
    const { home, away } = inputs()
    const harsh: MatchEnvironment = { ...peakStageEnvironment(201) }
    let identical = 0
    for (let seed = 1; seed <= 8; seed++) {
      const plain = new MatchEngine({ seed, home: structuredClone(home), away: structuredClone(away), knockout: false }).simulate()
      const windy = new MatchEngine({
        seed, home: structuredClone(home), away: structuredClone(away), knockout: false, environment: harsh,
      }).simulate()
      if (JSON.stringify([plain.score, plain.stats]) === JSON.stringify([windy.score, windy.stats])) identical++
    }
    // 8 场里不可能每场都完全一样；只要求环境确实改变了比赛进程。
    expect(identical).toBeLessThan(8)
  })
})

describe('无尽之路：挑战分享卡', () => {
  it('分享卡以最高挑战关为主，带上进度、对手、环境与最近比分', () => {
    const game = createInitialGame(909)
    game.pve!.peak.cleared = 204
    game.pve!.peak.challenged = 205
    game.pve!.peak.history = [
      { stage: 205, at: 1, matchId: 'm-205', won: false, score: { home: 1, away: 2 } },
    ]
    const share = buildChatSharedPeak(game)!
    expect(share).toMatchObject({
      kind: 'peak',
      stage: 205,
      endless: true,
      highestCleared: 204,
      highestChallenged: 205,
      status: 'failed',
      lastScore: { home: 1, away: 2 },
    })
    expect(share.opponentName.length).toBeGreaterThan(0)
    expect(share.environment).toContain('泥泞')
  })

  it('没有最高挑战记录时退回已通关进度；开赛后未结算显示“尚未挑战”', () => {
    const game = createInitialGame(910)
    game.pve!.peak.cleared = 12
    game.pve!.peak.history = []
    delete game.pve!.peak.challenged
    const past = buildChatSharedPeak(game)!
    expect(past.stage).toBe(12)
    expect(past.endless).toBe(false)
    expect(past.status).toBe('cleared')
    expect(past.lastScore).toBeUndefined()

    game.pve!.peak.challenged = 13
    const fresh = buildChatSharedPeak(game)!
    expect(fresh.stage).toBe(13)
    expect(fresh.status).toBe('not_played')
    expect(fresh.lastScore).toBeUndefined()
  })
})
