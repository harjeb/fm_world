/**
 * PES opt-in 平衡版本（`pesBalanceVersion: 1`）的专项回归。
 *
 * 1. 默认 PES（`GAME_RULES` / `NATIVE_RULES` / `PesGame` / `PesEngine`）不设置该开关，行为逐位不变；
 * 2. 快算引擎 `MatchEngine` 即使收到 `pesBalanceVersion: 1` 也完全忽略（v2 默认 & R5 逐位一致）；
 * 3. 开关打开后的三条机制各自可单测：运动能力软上限、近距禁区机会连续化、射正项重新居中；
 * 4. 序列化 / 读档完整保留版本号，中途存档续跑与不中断逐位一致；旧快照缺省时恢复默认行为。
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
import { PES_BALANCE_V1, pesBalanceTuning } from '../src/game/pes/balance-tuning.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES, NATIVE_RULES } from '../src/game/pes/spec.ts'
import type { AttrKey } from '../src/game/types.ts'
import { buildFixture } from '../scripts/s6-balance/fixtures.ts'
import { scenarioById, specFor } from '../scripts/s6-engine-balance.ts'

/** 测试用短比赛（模拟秒）：PES 单场约 1 秒，足够覆盖物理层与结算内核。 */
const TEST_DURATION = 240
const SEED = 20261218

const mirror = buildFixture(specFor(scenarioById('mirror65'), 0))
const world = buildFixture(specFor(scenarioById('world'), 0))

function pesEngine(
  fixture: { home: typeof mirror.home; away: typeof mirror.away },
  options: { seed?: number; pesBalanceVersion?: 1 } = {},
): PesEngine {
  return new PesEngine({
    seed: options.seed ?? SEED,
    home: structuredClone(fixture.home),
    away: structuredClone(fixture.away),
    knockout: false,
    durationSeconds: TEST_DURATION,
    offside: true,
    noInjuries: true,
    ...(options.pesBalanceVersion !== undefined ? { pesBalanceVersion: options.pesBalanceVersion } : {}),
  })
}

const fingerprint = (state: MatchState) => JSON.stringify(state)

/** 把游戏层球员按序号摆到指定区域（x = 基准，y 依次错开）。 */
function placeRow(players: { position: string }[], x: number, y0: number, dy = 2): void {
  let index = 0
  for (const player of players as unknown as { position: string; x: number; y: number; slotId: string }[]) {
    if (player.position === 'GK') continue
    player.x = x
    player.y = y0 + index * dy
    index++
  }
}

/** `PesEngine.serialize()` 的 PES 段（类型上只是 MatchState 的扩展字段）。 */
const pesSegment = (state: MatchState) => (state as unknown as { pes: { snapshot: { rules: { pesBalanceVersion?: 1 } } } }).pes

describe('pesBalanceVersion 默认关闭', () => {
  it('GAME_RULES / NATIVE_RULES / 默认 PesGame 都不带版本号', () => {
    expect(GAME_RULES.pesBalanceVersion).toBeUndefined()
    expect(NATIVE_RULES.pesBalanceVersion).toBeUndefined()
    const engine = pesEngine(mirror)
    expect(engine.game.match.rules.pesBalanceVersion).toBeUndefined()
    expect(engine.game.abilityCalibration).toBe(DEFAULT_ABILITY_CALIBRATION)
    expect(pesBalanceTuning(undefined)).toBeUndefined()
    expect(pesBalanceTuning(1)).toBe(PES_BALANCE_V1)
  })

  it('省略字段与显式 undefined 逐位一致（比分 / 统计 / xG / log 全部相同）', () => {
    const omitted = pesEngine(mirror).simulate()
    const explicit = pesEngine(mirror, {}).simulate()
    expect(fingerprint(explicit)).toBe(fingerprint(omitted))
    expect(explicit.score).toEqual(omitted.score)
    expect(explicit.stats).toEqual(omitted.stats)
    expect(explicit.log).toEqual(omitted.log)
    expect(explicit.stats.home.xg + explicit.stats.away.xg).toBe(omitted.stats.home.xg + omitted.stats.away.xg)
  })

  it('开关确实会改变比赛（不是空实现）', () => {
    const baseline = pesEngine(mirror).simulate()
    const boosted = pesEngine(mirror, { pesBalanceVersion: 1 }).simulate()
    expect(boosted.rulesVersion).toBe(baseline.rulesVersion)
    expect(boosted.normalShotGoalBase).toBe(baseline.normalShotGoalBase)
    expect(fingerprint(boosted)).not.toBe(fingerprint(baseline))
  })
})

describe('MatchEngine 忽略 pesBalanceVersion', () => {
  const run = (extra: { rulesVersion: number; fastFlowVersion?: 1 | 2 | 3 | 4 | 5; pesBalanceVersion?: 1 }) => {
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
      rulesVersion: extra.rulesVersion,
      ...(extra.fastFlowVersion !== undefined ? { fastFlowVersion: extra.fastFlowVersion } : {}),
      ...(extra.pesBalanceVersion !== undefined ? { pesBalanceVersion: extra.pesBalanceVersion } : {}),
    })
    return engine.simulate()
  }

  it('快算 v2 默认结果逐位一致', () => {
    const plain = run({ rulesVersion: 2 })
    const withSwitch = run({ rulesVersion: 2, pesBalanceVersion: 1 })
    expect(fingerprint(withSwitch)).toBe(fingerprint(plain))
    expect(withSwitch.stats).toEqual(plain.stats)
  })

  it('R5（fastFlowVersion 5）结果逐位一致', () => {
    const plain = run({ rulesVersion: 2, fastFlowVersion: 5 })
    const withSwitch = run({ rulesVersion: 2, fastFlowVersion: 5, pesBalanceVersion: 1 })
    expect(fingerprint(withSwitch)).toBe(fingerprint(plain))
    expect(withSwitch.stats).toEqual(plain.stats)
  })
})

describe('运动能力高分段软上限', () => {
  const capped: AbilityCalibration = {
    ...DEFAULT_ABILITY_CALIBRATION,
    softCapFrom: PES_BALANCE_V1.ability.from,
    softCapSlopeMul: PES_BALANCE_V1.ability.slopeMul,
  }
  const keys: AttrKey[] = ['speed', 'acceleration', 'passing', 'shooting', 'tackling', 'composure', 'vision']
  const attrs = (rating: number) => Object.fromEntries(keys.map((key) => [key, rating])) as Partial<Record<AttrKey, number>>

  it('评分 ≤ 45 与默认标定逐位一致', () => {
    for (const rating of [0, 15, 29, 30, 38.3, 45]) {
      for (const key of keys) {
        expect(skillOf(key, rating, capped)).toBe(skillOf(key, rating, DEFAULT_ABILITY_CALIBRATION))
      }
      expect(abilityOf(attrs(rating), capped)).toEqual(abilityOf(attrs(rating), DEFAULT_ABILITY_CALIBRATION))
    }
  })

  it('65 / 75 / 85 被软上限平滑收敛，且保持单调', () => {
    const passing = (rating: number) => skillOf('passing', rating, capped)
    const base = (rating: number) => skillOf('passing', rating, DEFAULT_ABILITY_CALIBRATION)
    expect(base(65)).toBeCloseTo(0.8903, 6)
    // 65 分从 0.890 收敛到 0.79 附近；75 / 85 继续缓慢上升但不再逼近 1.0。
    expect(passing(65)).toBeCloseTo(0.7941, 3)
    expect(passing(65)).toBeLessThan(base(65) - 0.09)
    expect(passing(75)).toBeGreaterThan(passing(65))
    expect(passing(85)).toBeGreaterThan(passing(75))
    expect(passing(85)).toBeLessThan(0.87)
    expect(passing(100)).toBeLessThan(0.89)
    // 45 → 65 段仍是单调增，且 45 处与默认完全接上。
    expect(passing(45)).toBe(base(45))
    expect(passing(46)).toBeGreaterThan(passing(45))
  })

  it('开关打开后运动层用带软上限的标定', () => {
    const engine = pesEngine(mirror, { pesBalanceVersion: 1 })
    expect(engine.game.abilityCalibration.softCapFrom).toBe(45)
    expect(engine.game.abilityCalibration.softCapSlopeMul).toBe(0.55)
    const player = engine.game.match.teams[0].players.find((p) => p.role === 'ST')
    expect(player).toBeTruthy()
    const ab = player!.ab
    for (const value of Object.values(ab)) {
      if (typeof value !== 'number') continue
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
  })
})

/*
 * 机会分级与射正项的具体断言：用同一份存档派生两个内核，只改 `rules.pesBalanceVersion`。
 * 位置布局直接写在内核调用前，避免依赖比赛过程。
 */
describe('近距禁区机会连续化', () => {
  const setup = (optIn: boolean, shooterX: number, marker?: { x: number; y: number }) => {
    const game = new PesGame({
      seed: SEED,
      home: structuredClone(mirror.home),
      away: structuredClone(mirror.away),
      offside: true,
      noInjuries: true,
      durationSeconds: TEST_DURATION,
    })
    const snapshot = JSON.parse(JSON.stringify(game.serialize()))
    if (optIn) snapshot.rules.pesBalanceVersion = 1
    const restored = PesGame.restore(snapshot)
    const opp = restored.settlement.game.teams[1]
    const own = restored.settlement.game.teams[0]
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
    const chance = restored.settlement.settlementKernel.classifyShotChance(
      shooter,
      opp,
      point,
      { header: false, penalty: false, freeKick: false },
    )
    return { chance, restored, shooter, opp }
  }

  it('无人贴防时两种版本都是原来的 clear_chance', () => {
    const plain = setup(false, PITCH_LENGTH - 12)
    const boosted = setup(true, PITCH_LENGTH - 12)
    expect(plain.chance.type).toBe('clear_chance')
    expect(boosted.chance.type).toBe('clear_chance')
    expect(boosted.chance.goalBase).toBe(plain.chance.goalBase)
    expect(boosted.chance.base).toBe(plain.chance.base)
  })

  it('紧逼禁区射门不再直落 0.22 的断崖，但也不越过 box_open', () => {
    const marker = { x: PITCH_LENGTH - 12, y: GOAL_Y + 3 }
    const plain = setup(false, PITCH_LENGTH - 12, marker)
    const boosted = setup(true, PITCH_LENGTH - 12, marker)
    expect(plain.chance.type).toBe('normal')
    expect(boosted.chance.type).toBe('normal')
    expect(plain.chance.goalBase).toBeCloseTo(GAME_RULES.normalShotGoalBase!, 10)
    expect(boosted.chance.goalBase).toBeGreaterThan(plain.chance.goalBase + 0.02)
    expect(boosted.chance.goalBase).toBeLessThan(0.42)
    expect(boosted.chance.base).toBeGreaterThanOrEqual(plain.chance.base)
  })

  it('禁区外远射的普通档完全不变', () => {
    const plain = setup(false, PITCH_LENGTH - 24)
    const boosted = setup(true, PITCH_LENGTH - 24)
    expect(plain.chance.type).toBe('normal')
    expect(boosted.chance.type).toBe('normal')
    expect(boosted.chance.goalBase).toBe(plain.chance.goalBase)
    expect(boosted.chance.base).toBe(plain.chance.base)
  })
})

describe('射正属性项重新居中', () => {
  const shot = (fixture: typeof mirror, optIn: boolean) => {
    const game = new PesGame({
      seed: SEED,
      home: structuredClone(fixture.home),
      away: structuredClone(fixture.away),
      offside: true,
      noInjuries: true,
      durationSeconds: TEST_DURATION,
    })
    const snapshot = JSON.parse(JSON.stringify(game.serialize()))
    if (optIn) snapshot.rules.pesBalanceVersion = 1
    const restored = PesGame.restore(snapshot)
    const team = restored.settlement.game.teams[0]
    const opp = restored.settlement.game.teams[1]
    for (const q of opp.players) {
      if (q.position === 'GK') Object.assign(q, { x: PITCH_LENGTH - 2.5, y: GOAL_Y })
    }
    placeRow(opp.players, -30, 4)
    placeRow(team.players, 20, 10, 1)
    const shooter = team.players.find((player) => player.onPitch && player.position !== 'GK')!
    // 远射（>18 米）：机会档两种版本完全一致，射正差只来自射正属性项。
    const point = { x: PITCH_LENGTH - 24, y: GOAL_Y }
    const model = restored.settlement.settlementKernel.shotModel(
      shooter,
      team,
      opp,
      { point, header: false, penalty: false, freeKick: false },
    )
    return model
  }

  it('低评分真实球队（~30）的射正惩罚收窄', () => {
    const plain = shot(world, false)
    const boosted = shot(world, true)
    expect(boosted.onTarget).toBeGreaterThan(plain.onTarget + 0.01)
    expect(boosted.onTarget).toBeLessThanOrEqual(1)
  })

  it('65 分镜像队的射正红利不被放大', () => {
    const plain = shot(mirror, false)
    const boosted = shot(mirror, true)
    expect(Math.abs(boosted.onTarget - plain.onTarget)).toBeLessThan(0.01)
  })
})

describe('序列化 / 读档保留 pesBalanceVersion', () => {
  it('PesEngine 中途存档续跑与不中断逐位一致', () => {
    const engine = pesEngine(mirror, { pesBalanceVersion: 1 })
    for (let i = 0; i < 20; i++) engine.step()
    const snapshot = engine.serialize()
    expect(pesSegment(snapshot).snapshot.rules.pesBalanceVersion).toBe(1)
    expect(JSON.parse(JSON.stringify(pesSegment(snapshot).snapshot.rules.pesBalanceVersion))).toBe(1)
    const restored = PesEngine.restore(structuredClone(snapshot))
    expect(restored.game.match.rules.pesBalanceVersion).toBe(1)
    expect(restored.game.abilityCalibration.softCapFrom).toBe(45)
    const expected = engine.simulate()
    const actual = restored.simulate()
    expect(actual.finished).toBe(true)
    expect(fingerprint(actual)).toBe(fingerprint(expected))
  })

  it('PesGame 存档同样保留版本号', () => {
    const game = new PesGame({
      seed: SEED,
      home: structuredClone(mirror.home),
      away: structuredClone(mirror.away),
      offside: true,
      noInjuries: true,
      durationSeconds: TEST_DURATION,
      pesBalanceVersion: 1,
    })
    game.advance(2)
    const snapshot = game.serialize()
    expect(snapshot.rules.pesBalanceVersion).toBe(1)
    const restored = PesGame.restore(structuredClone(snapshot))
    expect(restored.match.rules.pesBalanceVersion).toBe(1)
    const expected = game.run()
    const actual = restored.run()
    expect(fingerprint(actual)).toBe(fingerprint(expected))
  })

  it('旧快照缺省版本号时恢复默认行为（与不中断的默认比赛逐位一致）', () => {
    const engine = pesEngine(mirror)
    for (let i = 0; i < 20; i++) engine.step()
    const snapshot = JSON.parse(JSON.stringify(engine.serialize()))
    expect(pesSegment(snapshot).snapshot.rules.pesBalanceVersion).toBeUndefined()
    const restored = PesEngine.restore(snapshot)
    expect(restored.game.match.rules.pesBalanceVersion).toBeUndefined()
    expect(restored.game.abilityCalibration).toBe(DEFAULT_ABILITY_CALIBRATION)
    expect(fingerprint(restored.simulate())).toBe(fingerprint(engine.simulate()))
  })
})
