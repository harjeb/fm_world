import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import {
  STANDARD_MATCH_ENVIRONMENT,
  matchEnvironmentPhysics,
  type MatchEnvironment,
} from '../src/game/match/environment.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import { validatePeakSave, preservePeakAttempts } from '../server/peak-guard.ts'
import type { GameState } from '../src/game/types.ts'

function inputs(seed = 313) {
  const game = createInitialGame(seed)
  const input = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
  return { game, home: input, away: structuredClone(input) }
}

const E8: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, windDir: 'E', windSpeed: 8 }
const N8: MatchEnvironment = { ...STANDARD_MATCH_ENVIRONMENT, windDir: 'N', windSpeed: 8 }

describe('风偏：批量（v2）路径也必须生效', () => {
  it('同一阵容、同一种子，v2 无风与 8m/s 东风的整场结果不同', () => {
    const { home, away } = inputs()
    let identical = 0
    for (let seed = 1; seed <= 8; seed++) {
      const plain = new MatchEngine({ seed, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2 }).simulate()
      const windy = new MatchEngine({
        seed, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: E8,
      }).simulate()
      if (JSON.stringify([plain.score, plain.stats, plain.log]) === JSON.stringify([windy.score, windy.stats, windy.log])) identical++
    }
    // 传中争顶现在用受风后的落点，8 场里不可能每场都完全一样。
    expect(identical).toBeLessThan(6)
  })

  it('标准环境在批量路径下仍然逐位一致', () => {
    const { home, away } = inputs()
    const plain = new MatchEngine({ seed: 9, home, away, knockout: false, rulesVersion: 2 }).simulate()
    const standard = new MatchEngine({
      seed: 9, home: structuredClone(home), away: structuredClone(away), knockout: false, rulesVersion: 2, environment: STANDARD_MATCH_ENVIRONMENT,
    }).simulate()
    const { environment: _env, ...rest } = standard
    expect(rest).toEqual(plain)
  })
})

type EngineInternals = {
  state: MatchEngine['state']
  windVector(): { x: number; y: number }
  driftFlightTarget(from: { x: number; y: number }, to: { x: number; y: number }, span: number, airborne: boolean): { x: number; y: number }
  crossLanding(from: { x: number; y: number }, intended: { x: number; y: number }): { to: { x: number; y: number }; span: number }
}

describe('风偏：换边后风向反转（抽象引擎坐标始终让主队攻向 +x）', () => {
  it('上半场与下半场的风向量相反，加时上下半场再翻回来', () => {
    const { home, away } = inputs()
    const engine = new MatchEngine({ seed: 3, home, away, knockout: true, environment: E8 }) as unknown as EngineInternals
    const state = engine.state
    state.half = 1
    expect(engine.windVector()).toEqual({ x: 0, y: -8 })
    state.half = 2
    expect(engine.windVector()).toEqual({ x: 0, y: 8 })
    state.extraTimePlayed = true
    state.extraTimeHalf = 1
    expect(engine.windVector()).toEqual({ x: 0, y: 8 })
    state.extraTimeHalf = 2
    expect(engine.windVector()).toEqual({ x: 0, y: -8 })
  })

  it('同一脚高球在上下半场的横向落点相反', () => {
    const { home, away } = inputs()
    const engine = new MatchEngine({ seed: 3, home, away, knockout: true, environment: E8 }) as unknown as EngineInternals
    const from = { x: 50, y: 34 }
    const to = { x: 90, y: 34 }
    engine.state.half = 1
    const first = engine.driftFlightTarget(from, to, 1.5, true)
    engine.state.half = 2
    const second = engine.driftFlightTarget(from, to, 1.5, true)
    expect(first.y).toBeLessThan(34)
    expect(second.y).toBeGreaterThan(34)
    expect(second.y - 34).toBeCloseTo(34 - first.y, 6)
  })

  it('传中落点与飞行时长由同一个函数给出（结算和画面共用）', () => {
    const { home, away } = inputs()
    const engine = new MatchEngine({ seed: 3, home, away, knockout: false, environment: N8 }) as unknown as EngineInternals
    engine.state.half = 1
    const { to, span } = engine.crossLanding({ x: 30, y: 20 }, { x: 95, y: 30 })
    expect(span).toBeGreaterThan(0)
    expect(to.x).toBeLessThan(95) // 北风吹向 -x
    expect(matchEnvironmentPhysics(N8).windAccel).toBeGreaterThan(0)
  })
})

type PesInternals = {
  updateBall(dt: number): void
  resolvePossession(): void
}
const pesInternals = (engine: PesEngine) => engine.game.match as unknown as PesInternals

describe('风偏：PES 射门不受风，传中结算与球路一致', () => {
  it('射门球不被风吹偏（避免画面偏出门框仍判进球）', () => {
    const { home, away } = inputs()
    const engine = new PesEngine({ seed: 4, home, away, knockout: false, durationSeconds: 900, environment: E8 })
    const match = engine.game.match
    const internals = pesInternals(engine)
    const base = { x: 0, y: 0, z: 2, vx: 0, vy: 0, vz: 0, spin: 0, owner: -1, frozen: false, lastTouch: -1, looseT: 0, saveCd: 0 }
    match.ball = { ...base, meta: { type: 'shot', from: -1 } }
    internals.updateBall(0.1)
    expect(match.ball.vy).toBe(0)

    // 同样的球，非射门（高球/传中）会被东风推向 -y。
    match.ball = { ...base, meta: { type: 'pass', from: -1 } }
    internals.updateBall(0.1)
    expect(match.ball.vy).toBeLessThan(0)
  })

  it('雨天接快球的可控距离更小（同一位置晴天接得住、雨天接不住）', () => {
    const claim = (environment?: MatchEnvironment): boolean => {
      const { home, away } = inputs()
      const engine = new PesEngine({ seed: 5, home, away, knockout: false, durationSeconds: 900, ...(environment ? { environment } : {}) })
      const match = engine.game.match
      const player = match.teams[0].players.find((entry) => entry.slot > 0)!
      for (const other of match.players) {
        if (other === player) continue
        other.pos = { x: -45, y: -30 }
        other.noClaim = 1
      }
      const clearReach = 0.78 + player.ab.control * 0.45 + 0.35
      const rainReach = clearReach * matchEnvironmentPhysics(environment).receptionScale
      const distance = (clearReach + rainReach) / 2
      player.pos = { x: distance, y: 0 }
      player.noClaim = 0
      match.ball = {
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0,
        owner: -1, frozen: false, lastTouch: -1, meta: null, looseT: 0, saveCd: 0,
      }
      pesInternals(engine).resolvePossession()
      return match.ball.owner === player.pid
    }
    expect(claim(undefined)).toBe(true)
    expect(claim({ ...STANDARD_MATCH_ENVIRONMENT, weather: 'rain' })).toBe(false)
  })
})

describe('场地适应：固定 8 首发 + 4 替补', () => {
  it('泥地关按首发/替补分组抽取，不再出现 11 首发 1 替补', () => {
    const mud = 'sh_aux_mud_adapt'
    for (const stage of [200, 201, 215, 220]) {
      const team = buildPeakTeam(stage)
      const starters = team.players.slice(0, 11)
      const bench = team.players.slice(11)
      expect(starters.filter((player) => player.skills.includes(mud)).length, `stage ${stage} starters`).toBe(8)
      expect(bench.filter((player) => player.skills.includes(mud)).length, `stage ${stage} bench`).toBe(4)
    }
  })
})

function peakGame(cleared: number, challenged: number, records: GameState['challengeHistory'] = []): GameState {
  const game = createInitialGame(77)
  game.pve!.peak.cleared = cleared
  game.pve!.peak.challenged = challenged
  game.challengeHistory = records
  return game
}

describe('联机存档：巅峰进度必须由服务器认可的结算推进', () => {
  const active = {
    context: { isLeague: false, mode: 'peak', stage: 101, seed: 1234, recordKey: 'peak-v2-7', opponentId: 'peak-101', opponentName: 'x', homeAway: 'home' },
    engineState: {},
    instructions: [],
    lineup: null,
    startedAt: 0,
  } as unknown as NonNullable<GameState['activeMatch']>
  const winRecord = { id: 'm-peak-v2-7-C', mode: 'peak', stage: 101, result: 'win', score: { home: 2, away: 0 }, createdAt: 1 } as unknown as GameState['challengeHistory'][number]

  function withActive(game: GameState): GameState {
    return { ...structuredClone(game), activeMatch: structuredClone(active) }
  }

  it('凭空跳关、回退进度都会被拒绝', () => {
    const before = peakGame(100, 100)
    expect(validatePeakSave(before, peakGame(140, 140))).toContain('进度异常')
    expect(validatePeakSave(peakGame(120, 120), peakGame(100, 120))).toContain('不能回退')
  })

  it('+1 必须有一条服务器授权比赛的新胜利战报', () => {
    const before = withActive(peakGame(100, 101))
    // 没有战报：拒绝
    expect(validatePeakSave(before, peakGame(101, 101))).toContain('必须由服务器结算的比赛推进')
    // 有同关卡、同 id 的胜利战报：放行
    const ok = peakGame(101, 101, [winRecord])
    ok.pve!.peak.claimedStageRewards = [...(ok.pve!.peak.claimedStageRewards ?? []), 101]
    expect(validatePeakSave(before, ok)).toBeUndefined()
    // 战报关卡对不上：拒绝
    const wrong = peakGame(101, 101, [{ ...winRecord, stage: 105 } as typeof winRecord])
    expect(validatePeakSave(before, wrong)).toContain('与服务器正在进行的比赛不一致')
  })

  it('最高挑战不能超过服务器已知的上限，旧页面也不能清掉它', () => {
    const before = withActive(peakGame(100, 101))
    const incoming = peakGame(100, 500)
    preservePeakAttempts(before, incoming)
    expect(incoming.pve!.peak.challenged).toBe(101)

    const forgedStart = peakGame(100, 0)
    const keep = peakGame(100, 0)
    preservePeakAttempts(forgedStart, keep)
    expect(keep.pve!.peak.challenged).toBe(100)
  })
})
