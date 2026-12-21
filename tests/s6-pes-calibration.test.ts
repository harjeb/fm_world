/**
 * PES 统一平衡校准的专项回归（无版本开关，正式默认即唯一校准版本）。
 *
 * 1. `DEFAULT_ABILITY_CALIBRATION` 内置高分段软上限（≤45 线性、>45 平滑收敛）；
 * 2. 结算内核在 PES（`simV2`）下默认启用近距禁区空间连续化与射正项 42 重居中，快算引擎不消费；
 * 3. `PesEngine` / `PesGame` 序列化与中途读档续跑逐位一致。
 */
import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { MatchState } from '../src/game/match/types.ts'
import { GOAL_Y, PITCH_LENGTH } from '../src/game/match/team.ts'
import {
  abilityOf,
  DEFAULT_ABILITY_CALIBRATION,
  skillOf,
  type AbilityCalibration,
} from '../src/game/pes/ability.ts'
import { PES_BALANCE } from '../src/game/pes/balance-tuning.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES } from '../src/game/pes/spec.ts'
import type { AttrKey } from '../src/game/types.ts'
import { buildFixture } from '../scripts/s6-balance/fixtures.ts'
import { scenarioById, specFor } from '../scripts/s6-engine-balance.ts'

const TEST_DURATION = 240
const SEED = 20261218

const mirror = buildFixture(specFor(scenarioById('mirror65'), 0))
const world = buildFixture(specFor(scenarioById('world'), 0))

function pesEngine(
  fixture: { home: typeof mirror.home; away: typeof mirror.away },
  seed = SEED,
): PesEngine {
  return new PesEngine({
    seed,
    home: structuredClone(fixture.home),
    away: structuredClone(fixture.away),
    knockout: false,
    durationSeconds: TEST_DURATION,
    offside: true,
    noInjuries: true,
  })
}

const fingerprint = (state: MatchState) => JSON.stringify(state)

function placeRow(players: { position: string }[], x: number, y0: number, dy = 2): void {
  let index = 0
  for (const player of players as unknown as { position: string; x: number; y: number; slotId: string }[]) {
    if (player.position === 'GK') continue
    player.x = x
    player.y = y0 + index * dy
    index++
  }
}

describe('运动能力高分段软上限（默认启用）', () => {
  const uncapped: AbilityCalibration = {
    ...DEFAULT_ABILITY_CALIBRATION,
    softCapFrom: undefined,
    softCapSlopeMul: undefined,
  }
  const keys: AttrKey[] = ['speed', 'acceleration', 'passing', 'shooting', 'tackling', 'composure', 'vision']
  const attrs = (rating: number) => Object.fromEntries(keys.map((key) => [key, rating])) as Partial<Record<AttrKey, number>>

  it('DEFAULT_ABILITY_CALIBRATION 直接携带 PES_BALANCE 软上限参数', () => {
    expect(DEFAULT_ABILITY_CALIBRATION.softCapFrom).toBe(PES_BALANCE.ability.from)
    expect(DEFAULT_ABILITY_CALIBRATION.softCapSlopeMul).toBe(PES_BALANCE.ability.slopeMul)
    const engine = pesEngine(mirror)
    expect(engine.game.abilityCalibration).toBe(DEFAULT_ABILITY_CALIBRATION)
  })

  it('评分 ≤ 45 与线性标定逐位一致', () => {
    for (const rating of [0, 15, 29, 30, 38.3, 45]) {
      for (const key of keys) {
        expect(skillOf(key, rating, DEFAULT_ABILITY_CALIBRATION)).toBe(skillOf(key, rating, uncapped))
      }
      expect(abilityOf(attrs(rating), DEFAULT_ABILITY_CALIBRATION)).toEqual(abilityOf(attrs(rating), uncapped))
    }
  })

  it('65 / 75 / 85 被软上限平滑收敛，且保持单调', () => {
    const passing = (rating: number) => skillOf('passing', rating)
    const linear = (rating: number) => skillOf('passing', rating, uncapped)
    expect(linear(65)).toBeCloseTo(0.8903, 6)
    expect(passing(65)).toBeCloseTo(0.7684, 3)
    expect(passing(65)).toBeLessThan(linear(65) - 0.11)
    expect(passing(75)).toBeGreaterThan(passing(65))
    expect(passing(85)).toBeGreaterThan(passing(75))
    expect(passing(85)).toBeLessThan(0.84)
    expect(passing(100)).toBeLessThan(0.86)
    expect(passing(120)).toBeGreaterThan(passing(100))
    expect(passing(120)).toBeLessThan(0.89)
    expect(passing(45)).toBe(linear(45))
    expect(passing(46)).toBeGreaterThan(passing(45))
  })
})

describe('近距禁区机会连续化与射正重居中（PES 默认启用、快算不消费）', () => {
  const setupPes = (shooterX: number, marker?: { x: number; y: number }, fixture = mirror) => {
    const game = new PesGame({
      seed: SEED,
      home: structuredClone(fixture.home),
      away: structuredClone(fixture.away),
      offside: true,
      noInjuries: true,
      durationSeconds: TEST_DURATION,
    })
    const opp = game.settlement.game.teams[1]
    const own = game.settlement.game.teams[0]
    for (const q of opp.players) {
      if (q.position === 'GK') Object.assign(q, { x: PITCH_LENGTH - 2.5, y: GOAL_Y })
    }
    placeRow(opp.players, -30, 4)
    if (marker) {
      const outfield = opp.players.find((player) => player.position !== 'GK')!
      Object.assign(outfield, marker)
    }
    placeRow(own.players, 20, 10, 1)
    const shooter = own.players.find((player) => player.onPitch && player.position !== 'GK')!
    const point = { x: shooterX, y: GOAL_Y }
    const chance = game.settlement.settlementKernel.classifyShotChance(
      shooter,
      opp,
      point,
      { header: false, penalty: false, freeKick: false },
    )
    const model = game.settlement.settlementKernel.shotModel(
      shooter,
      own,
      opp,
      { point, header: false, penalty: false, freeKick: false },
    )
    return { chance, model }
  }

  it('无人贴防时仍是 clear_chance；紧逼禁区射门连续过渡而非直落 0.22 断崖', () => {
    const clear = setupPes(PITCH_LENGTH - 12)
    expect(clear.chance.type).toBe('clear_chance')
    const tight = setupPes(PITCH_LENGTH - 12, { x: PITCH_LENGTH - 12, y: GOAL_Y + 3 })
    expect(tight.chance.type).toBe('normal')
    expect(tight.chance.goalBase).toBeGreaterThan(GAME_RULES.normalShotGoalBase! + 0.01)
    expect(tight.chance.goalBase).toBeLessThan(0.32)
  })

  it('禁区外远射保持基础 normalShotGoalBase，不抬高远射转化', () => {
    const far = setupPes(PITCH_LENGTH - 24)
    expect(far.chance.type).toBe('normal')
    expect(far.chance.goalBase).toBeCloseTo(GAME_RULES.normalShotGoalBase!, 10)
  })

  it('低评分真实球队远射射正按 42 中心计算（比旧 50 中心更温和）', () => {
    const lowRating = setupPes(PITCH_LENGTH - 24, undefined, world)
    expect(lowRating.model.onTarget).toBeGreaterThan(0.35)
    expect(lowRating.model.onTarget).toBeLessThanOrEqual(1)
  })

  it('快算引擎 MatchEngine 的 SettlementKernel 不消费 PES 专属平衡表', () => {
    const engine = new MatchEngine({
      seed: SEED,
      home: structuredClone(mirror.home),
      away: structuredClone(mirror.away),
      knockout: false,
      durationSeconds: LOGIC_MATCH_SECONDS,
      offside: true,
      noInjuries: true,
      recordPlayback: false,
      keeperOnTargetXg: true,
      homeAtmosphereScale: 0.5,
      rebalanceV2: true,
      normalShotGoalBase: 0.28,
      rulesVersion: 2,
    })
    const [own, opp] = engine.state.teams
    for (const q of opp.players) {
      if (q.position === 'GK') Object.assign(q, { x: PITCH_LENGTH - 2.5, y: GOAL_Y })
    }
    placeRow(opp.players, -30, 4)
    const marker = opp.players.find((p) => p.position !== 'GK')!
    Object.assign(marker, { x: PITCH_LENGTH - 12, y: GOAL_Y + 3 })
    placeRow(own.players, 20, 10, 1)
    const shooter = own.players.find((p) => p.onPitch && p.position !== 'GK')!
    const chance = engine['kernel'].classifyShotChance(
      shooter,
      opp,
      { x: PITCH_LENGTH - 12, y: GOAL_Y },
      { header: false, penalty: false, freeKick: false },
    )
    expect(chance.type).toBe('normal')
    expect(chance.goalBase).toBeCloseTo(0.28, 10)
  })
  it('运动战多射门技能叠加递减：单技能全额生效，4 本射门书叠加平滑收敛不压垮门将', () => {
    const evalShot = (skills: typeof mirror.home.starters[0]['player']['skills']) => {
      const game = new PesGame({
        seed: SEED,
        home: structuredClone(mirror.home),
        away: structuredClone(mirror.away),
        offside: true,
        noInjuries: true,
        durationSeconds: TEST_DURATION,
      })
      const [own, opp] = game.settlement.game.teams
      for (const q of opp.players) {
        if (q.position === 'GK') Object.assign(q, { x: PITCH_LENGTH - 2.5, y: GOAL_Y })
      }
      placeRow(opp.players, -30, 4)
      placeRow(own.players, 20, 10, 1)
      const shooter = own.players.find((p) => p.onPitch && p.position !== 'GK')!
      shooter.skills = [...skills]
      shooter.skillTiers = Object.fromEntries(skills.map((s) => [s, 'gold']))
      const point = { x: PITCH_LENGTH - 12, y: GOAL_Y }
      return game.settlement.settlementKernel.shotModel(
        shooter, own, opp, { point, header: false, penalty: false, freeKick: false },
      )
    }
    const base = evalShot([])
    const one = evalShot(['box_hunter'])
    const four = evalShot(['box_hunter', 'lg_low_drive', 'sh_clinical_1v1', 'lg_opportunist'])
    const gainOne = one.goalGivenOnTarget - base.goalGivenOnTarget
    const gainFour = four.goalGivenOnTarget - base.goalGivenOnTarget
    expect(gainOne).toBeGreaterThan(0.02)
    expect(gainFour).toBeGreaterThan(gainOne)
    // 4 本金书原始叠加 >0.18，经 shotSkillCap 收敛后应严格低于 0.08
    expect(gainFour).toBeLessThan(0.08)
  })

  it('快算引擎运动战传球禁止越位站桩白嫖单刀', () => {
    const engine = new MatchEngine({
      seed: SEED,
      home: structuredClone(mirror.home),
      away: structuredClone(mirror.away),
      knockout: false,
      durationSeconds: LOGIC_MATCH_SECONDS,
      offside: true,
      noInjuries: true,
      recordPlayback: false,
      keeperOnTargetXg: true,
      homeAtmosphereScale: 0.5,
      rebalanceV2: true,
      normalShotGoalBase: 0.28,
      rulesVersion: 2,
    })
    const [own, opp] = engine.state.teams
    for (const q of opp.players) {
      if (q.position === 'GK') Object.assign(q, { x: PITCH_LENGTH - 2.5, y: GOAL_Y })
      else Object.assign(q, { x: 65, y: GOAL_Y })
    }
    const passer = own.players.find((p) => p.onPitch && p.position === 'CM')!
    const striker = own.players.find((p) => p.onPitch && p.position === 'ST')!
    Object.assign(passer, { x: 55, y: GOAL_Y })
    Object.assign(striker, { x: 85, y: GOAL_Y }) // 越位 20 米
    engine.state.ball = { x: passer.x, y: passer.y, ownerId: passer.id, justReceived: false }
    const entry = engine['resolvePass'](
      own, opp, passer,
      { kind: 'pass', type: 'short', targetId: striker.id, point: striker, label: '', estimatedP: 1, successValue: 0, failureValue: 0, estimatedTime: 1 },
      { receiveAt: 1 },
    )
    expect(entry?.offside).toBe(true)
  })
})

describe('序列化 / 读档续跑逐位一致', () => {
  it('PesEngine 中途存档续跑与不中断逐位一致', () => {
    const engine = pesEngine(mirror)
    for (let i = 0; i < 20; i++) engine.step()
    const snapshot = engine.serialize()
    const restored = PesEngine.restore(structuredClone(snapshot))
    expect(restored.game.abilityCalibration).toBe(DEFAULT_ABILITY_CALIBRATION)
    const expected = engine.simulate()
    const actual = restored.simulate()
    expect(actual.finished).toBe(true)
    expect(fingerprint(actual)).toBe(fingerprint(expected))
  })

  it('PesGame 中途存档续跑与不中断逐位一致', () => {
    const game = new PesGame({
      seed: SEED,
      home: structuredClone(mirror.home),
      away: structuredClone(mirror.away),
      offside: true,
      noInjuries: true,
      durationSeconds: TEST_DURATION,
    })
    game.advance(2)
    const snapshot = game.serialize()
    const restored = PesGame.restore(structuredClone(snapshot))
    expect(fingerprint(restored.run())).toBe(fingerprint(game.run()))
  })
})
