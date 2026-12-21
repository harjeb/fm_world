/**
 * PES 主客场对称性修复的专项回归：
 * 1. 开球纵坐标随进攻方向镜像（不再固定为主队一侧）；
 * 2. 自由球 / 二点球等距争抢不再因遍历顺序固定偏主队。
 * 开关 `symmetricKickoffTieBreak` 缺省（旧快照）保持原行为，逐位一致。
 */
import { describe, expect, it } from 'vitest'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { fixtureTeam } from '../src/game/pes/fixtures.ts'
import { PesMatch } from '../src/game/pes/sim.ts'
import { GAME_RULES, NATIVE_RULES, makePitch7, type PesPlayer, type PesRules, type PesTeam } from '../src/game/pes/spec.ts'

type Internals = {
  onHalfEnd(): void
  setupKickoff(team: PesTeam): void
  resolvePossession(): void
}
const internal = (m: PesMatch) => m as unknown as Internals

const HOME = { prefix: 'H', seed: 1 }
const AWAY = { prefix: 'A', seed: 2 }

function match(seed: number, rules: Partial<PesRules>): PesMatch {
  return new PesMatch({
    seed,
    spec: makePitch7(900),
    home: fixtureTeam('1-2-3-1', HOME),
    away: fixtureTeam('1-2-3-1', AWAY),
    rules: { ...GAME_RULES, ...rules },
  })
}

/** 把除两名竞争者外的所有人放到远处，让争抢只发生在这两人之间。 */
function placeLoose(m: PesMatch, home: PesPlayer, away: PesPlayer, homeY: number, awayY: number, age: number) {
  m.restart = null
  m.phase = 'play'
  for (const q of m.players) {
    q.pos = { x: -40, y: -30 - q.pid * 0.05 }
    q.target = { x: q.pos.x, y: q.pos.y }
    q.vel = { x: 0, y: 0 }
    q.noClaim = 0
    q.stun = 0
  }
  home.pos = { x: 10, y: homeY }
  home.target = { x: 10, y: homeY }
  away.pos = { x: 10, y: awayY }
  away.target = { x: 10, y: awayY }
  Object.assign(m.ball, {
    owner: -1, x: 10, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    frozen: false, meta: null, looseT: age, lastTouch: -1,
  })
}

function contenders(m: PesMatch) {
  const home = m.players[6]
  const away = m.teams[1].players[6]
  return { home, away }
}

/** 收集一批种子上谁拿到球。 */
function winners(seeds: number, rules: Partial<PesRules>, place: (m: PesMatch) => void): number[] {
  const out: number[] = []
  for (let seed = 1; seed <= seeds; seed++) {
    const m = match(seed, rules)
    place(m)
    internal(m).resolvePossession()
    out.push(m.ball.owner)
  }
  return out
}

describe('symmetricKickoffTieBreak switch', () => {
  it('is on for new games and absent from native rules', () => {
    expect(GAME_RULES.symmetricKickoffTieBreak).toBe(true)
    expect(NATIVE_RULES.symmetricKickoffTieBreak).toBeUndefined()
  })

  it('mirrors kickoff coordinates with the attacking direction (dir +1 vs -1)', () => {
    // dir 是进攻方向：+1 = 向 +x 进攻。上半场主队 dir=+1 开球；客队 dir=-1 开球
    // （上半场客队在被进球后重开，或旧规则下半场主队开球）应是它的精确点反射。
    const m = match(3, {})
    const homeTaker = m.players[m.restart!.taker]
    expect(m.teams[0].dir).toBe(1)
    expect(homeTaker.pos).toEqual({ x: -1.1, y: 0.5 })
    const homeTakerPos = { ...homeTaker.pos }
    const homePartner = m.teams[0].players.filter((p) => p !== homeTaker && p.pos.x === -2.6 && p.pos.y === -2.4)
    expect(homePartner).toHaveLength(1)
    expect(homePartner[0].target).toEqual({ x: -2.6, y: -2.4 })
    const homePartnerPos = { ...homePartner[0].pos }

    internal(m).setupKickoff(m.teams[1])
    expect(m.teams[1].dir).toBe(-1)
    expect(m.restart!.ti).toBe(1)
    const awayTaker = m.players[m.restart!.taker]
    expect(awayTaker.ti).toBe(1)
    // 精确点反射：(-1.1, 0.5) → (1.1, -0.5)
    expect(awayTaker.pos).toEqual({ x: 1.1, y: -0.5 })
    const awayPartner = m.teams[1].players.filter((p) => p !== awayTaker && p.pos.x === 2.6 && p.pos.y === 2.4)
    expect(awayPartner).toHaveLength(1)
    expect(awayPartner[0].target).toEqual({ x: 2.6, y: 2.4 })
    // 发球人与接应人都互为点反射
    expect(awayTaker.pos.x).toBe(-homeTakerPos.x)
    expect(awayTaker.pos.y).toBe(-homeTakerPos.y)
    expect(awayPartner[0].pos.x).toBe(-homePartnerPos.x)
    expect(awayPartner[0].pos.y).toBe(-homePartnerPos.y)
  })

  it('keeps the same orientation through the real half-time kickoff', () => {
    const m = match(5, {})
    internal(m).onHalfEnd()
    expect(m.half).toBe(2)
    expect(m.teams[0].dir).toBe(-1)
    expect(m.teams[1].dir).toBe(1)
    expect(m.restart!.ti).toBe(1)
    const taker = m.players[m.restart!.taker]
    expect(taker.ti).toBe(1)
    // 下半场客队改向 +x 进攻，纵坐标与上半场主队开球一致
    expect(taker.pos).toEqual({ x: -1.1, y: 0.5 })
    expect(m.teams[1].players.some((p) => p !== taker && p.pos.x === -2.6 && p.pos.y === -2.4)).toBe(true)
  })

  it.each([
    ['false', { symmetricKickoffTieBreak: false }],
    ['undefined (legacy)', { symmetricKickoffTieBreak: undefined }],
  ] as const)('keeps the old home-side constants when the switch is %s', (_label, rules) => {
    const m = match(4, rules)
    const homeTaker = m.players[m.restart!.taker]
    expect(homeTaker.pos.y).toBe(0.5)
    expect(m.teams[0].players.some((p) => p !== homeTaker && p.pos.x === -2.6 && p.pos.y === -2.4)).toBe(true)

    internal(m).setupKickoff(m.teams[1])
    expect(m.teams[1].dir).toBe(-1)
    const awayTaker = m.players[m.restart!.taker]
    expect(awayTaker.ti).toBe(1)
    expect(awayTaker.pos.y).toBe(0.5)
    // 旧的固定纵坐标：dir=-1 的接应人仍在 -y 一侧，而不是镜像到 +y
    expect(m.teams[1].players.some((p) => p !== awayTaker && p.pos.x === 2.6 && p.pos.y === -2.4)).toBe(true)
    expect(m.teams[1].players.some((p) => p !== awayTaker && p.pos.x === 2.6 && p.pos.y === 2.4)).toBe(false)
  })
})

describe('loose-ball tie-break without contact model', () => {
  const seeds = 40

  it('does not always give an exact 50/50 ball to the home team', () => {
    const got = winners(seeds, {}, (m) => {
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 1, -1, 0.4)
    })
    const set = new Set(got)
    expect(set.size).toBe(2)
    for (const seed of [1, 2, 3, 4, 5]) {
      const m = match(seed, {})
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 1, -1, 0.4)
      internal(m).resolvePossession()
      expect(got[seed - 1]).toBe(m.ball.owner)
    }
  })

  it('still gives an exactly closer player 100% of the tie-free contests', () => {
    const got = winners(seeds, {}, (m) => {
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 1, -1.2, 0.4)
    })
    expect(new Set(got).size).toBe(1)
    const m = match(1, {})
    const { home } = contenders(m)
    expect(got[0]).toBe(home.pid)
  })

  it('breaks the anti-stall nearest-player fallback symmetrically (2.0 < looseT, 2.5 < 3.2)', () => {
    const got = winners(seeds, {}, (m) => {
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 2.5, -2.5, 2.1)
    })
    expect(new Set(got).size).toBe(2)
  })

  it('keeps the old home-first result for both paths when the switch is off', () => {
    const rules = { symmetricKickoffTieBreak: false }
    const inReach = winners(seeds, rules, (m) => {
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 1, -1, 0.4)
    })
    const fallback = winners(seeds, rules, (m) => {
      const { home, away } = contenders(m)
      placeLoose(m, home, away, 2.5, -2.5, 2.1)
    })
    const m = match(1, rules)
    const { home } = contenders(m)
    expect(new Set(inReach)).toEqual(new Set([home.pid]))
    expect(new Set(fallback)).toEqual(new Set([home.pid]))
  })
})

describe('settle.loose fallback shares the same tie-break', () => {
  // PesEngine 的新比赛固定用 GAME_RULES；旧行为通过直接改 match.rules 复现。
  function farApart(rules?: Partial<PesRules>) {
    const { home, away } = baselineTeams(1)
    const engine = new PesEngine({ seed: 9, home, away, knockout: false, durationSeconds: 240 })
    const m = engine.game.match
    if (rules) Object.assign(m.rules, rules)
    const settlement = engine.game.settlement
    const homeP = m.teams[0].players[6]
    const awayP = m.teams[1].players[6]
    for (const q of m.players) {
      q.pos = { x: -30, y: -20 }
      q.target = { x: -30, y: -20 }
      q.noClaim = 0
    }
    // 两人都在内核的二点球可控距离之外：candidates 为空，走 claimants 回退分支。
    homeP.pos = { x: 0, y: 30 }
    awayP.pos = { x: 0, y: -30 }
    Object.assign(m.ball, { owner: -1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, frozen: false, meta: null, looseT: 2.1 })
    return { engine, m, settlement, homeP, awayP }
  }

  it('picks among the claimants instead of always claimants[0]', () => {
    const { m, settlement, homeP, awayP } = farApart({})
    const got = new Set<number>()
    for (const roll of [0.01, 0.25, 0.49, 0.5, 0.51, 0.75, 0.99]) {
      m.rng.float = () => roll
      const pid = settlement.loose(m, [homeP, awayP])
      got.add(pid)
      expect([homeP.pid, awayP.pid]).toContain(pid)
    }
    expect(got).toEqual(new Set([homeP.pid, awayP.pid]))
  })

  it('keeps claimants[0] when the switch is off', () => {
    const { m, settlement, homeP, awayP } = farApart({ symmetricKickoffTieBreak: false })
    for (const roll of [0.01, 0.25, 0.5, 0.75, 0.99]) {
      m.rng.float = () => roll
      expect(settlement.loose(m, [homeP, awayP])).toBe(homeP.pid)
    }
  })
})

describe('save / restore compatibility', () => {
  const opts = () => {
    const { home, away } = baselineTeams(1)
    return { seed: 41, home, away, knockout: false, durationSeconds: 240, offside: true }
  }

  it('persists the switch and resumes bit-identically', () => {
    const engine = new PesEngine(opts())
    engine.advanceTo(100)
    const saved = engine.serialize()
    const savedSnapshot = (saved as { pes: { snapshot: { rules: PesRules } } }).pes.snapshot
    expect(savedSnapshot.rules.symmetricKickoffTieBreak).toBe(true)

    const uninterrupted = engine.simulate()
    const restored = PesEngine.restore(structuredClone(saved))
    expect(restored.game.match.rules.symmetricKickoffTieBreak).toBe(true)
    const resumed = restored.simulate()
    expect(resumed).toEqual(uninterrupted)
    expect(restored.serialize()).toEqual(engine.serialize())
  })

  it('treats a legacy snapshot without the field as the old behaviour', () => {
    const engine = new PesEngine(opts())
    engine.advanceTo(100)
    const saved = engine.serialize() as { pes: { snapshot: { rules: Record<string, unknown> } } }

    const legacy = structuredClone(saved)
    delete legacy.pes.snapshot.rules.symmetricKickoffTieBreak
    const explicitOff = structuredClone(saved)
    explicitOff.pes.snapshot.rules.symmetricKickoffTieBreak = false

    const legacyEngine = PesEngine.restore(legacy as never)
    expect(legacyEngine.game.match.rules.symmetricKickoffTieBreak).toBeUndefined()
    const offEngine = PesEngine.restore(explicitOff as never)
    expect(offEngine.game.match.rules.symmetricKickoffTieBreak).toBe(false)

    // 缺省与显式 false 的续跑结果逐位一致（旧快照保持原行为；序列化里唯一差别是开关字段本身）
    const legacyRun = legacyEngine.simulate()
    const offRun = offEngine.simulate()
    expect(legacyRun).toEqual(offRun)
  })
})
