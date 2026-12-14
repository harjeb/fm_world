import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { DETAILED_POSITIONS, DETAILED_TO_POSITION } from '../src/game/detailed-positions.ts'
import { emptyAutoSubs, sanitizeAutoSubPlan, validateAutoSubPlan, validateLiveAutoSubPlan } from '../src/game/match/management.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { hasPreMatchRotation, repairSuspendedLineup, rotatePreMatch, rotationRosterPoolForPlan } from '../src/game/pre-match-rotation.ts'
import { autoAssignLineup } from '../src/game/squad.ts'
import type { AutoSubPlan, Player, Position } from '../src/game/types.ts'

function fixture() {
  const game = createInitialGame(12)
  const lineup = structuredClone(game.lineup)
  const roster = structuredClone(game.roster)
  const byId = (id: string) => roster.find(p => p.id === id)!
  const slots = FORMATIONS[lineup.formationId].slots
  for (const p of roster) p.condition = 100
  const field = lineup.starters.filter(s => slots.find(slot => slot.id === s.slotId)!.position !== 'GK')
  const position = (slotId: string) => slots.find(s => s.id === slotId)!.position
  const makeBench = (index: number, pos: Position, condition = 80, prof = 90): Player => {
    const p = byId(lineup.bench[index])
    p.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0 }
    p.positions[pos] = prof
    p.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(d => [d, p.positions[DETAILED_TO_POSITION[d]]]))
    p.condition = condition
    return p
  }
  for (let i = 0; i < lineup.bench.length; i++) makeBench(i, 'GK', 10)
  const plan: AutoSubPlan = { ...emptyAutoSubs(), preMatchStaminaBelow: 60 }
  return { game, lineup, roster, byId, field, position, makeBench, plan, slots }
}

describe('赛前体能轮换', () => {
  it('默认关闭，非法阈值关闭，首发等于阈值不轮换', () => {
    const f = fixture(), out = f.field[0]
    f.byId(out.playerId).condition = 59
    f.makeBench(0, f.position(out.slotId))
    for (const value of [undefined, null, NaN, Infinity, 0, 100]) {
      expect(rotatePreMatch(f.roster, f.lineup, { ...f.plan, preMatchStaminaBelow: value }).changes).toEqual([])
    }
    expect(rotatePreMatch(f.roster, f.lineup, undefined).changes).toEqual([])
    f.byId(out.playerId).condition = 60
    expect(rotatePreMatch(f.roster, f.lineup, f.plan).changes).toEqual([])
    f.byId(out.playerId).condition = 59
    f.makeBench(0, f.position(out.slotId), 60)
    expect(rotatePreMatch(f.roster, f.lineup, f.plan).changes).toHaveLength(1)
  })

  it('最疲劳优先，熟练度、体能、替补顺序决定选择；交换且不改输入', () => {
    const f = fixture(), [a, b] = f.field
    const pos = f.position(a.slotId)
    f.byId(a.playerId).condition = 40
    f.byId(b.playerId).condition = 20
    const p0 = f.makeBench(0, pos, 90, 80)
    const p1 = f.makeBench(1, pos, 60, 95)
    p1.positions[f.position(b.slotId)] = 95
    for (const d of DETAILED_POSITIONS) p1.detailedPositions![d] = p1.positions[DETAILED_TO_POSITION[d]]
    const before = structuredClone({ roster: f.roster, lineup: f.lineup, plan: f.plan })
    const result = rotatePreMatch(f.roster, f.lineup, f.plan)
    expect(result.changes).toEqual([
      { outId: b.playerId, inId: p1.id, slotId: b.slotId },
      { outId: a.playerId, inId: p0.id, slotId: a.slotId },
    ])
    expect(result.lineup.bench.slice(0, 2)).toEqual([a.playerId, b.playerId])
    expect(result.lineup.starters[0].role).toBe(f.lineup.starters[0].role)
    expect({ roster: f.roster, lineup: f.lineup, plan: f.plan }).toEqual(before)
  })

  it('跳过伤停、不熟练和门将；同熟练度优先体能及原顺序', () => {
    const f = fixture(), out = f.field[0], pos = f.position(out.slotId)
    f.byId(out.playerId).condition = 30
    const unavailable = f.makeBench(0, pos, 100, 100)
    f.makeBench(1, pos, 100, 79)
    const gk = f.makeBench(2, pos, 100, 100); gk.positions.GK = 90
    const best = f.makeBench(3, pos, 80, 90)
    f.makeBench(4, pos, 80, 90)
    expect(rotatePreMatch(f.roster, f.lineup, f.plan, new Set([unavailable.id])).changes[0]?.inId).toBe(best.id)
  })

  it('赛前换边后卫时按目标左右位置而非粗边路选择', () => {
    const f = fixture()
    const out = f.lineup.starters.find(s => s.slotId === 'lb')!
    f.byId(out.playerId).condition = 20
    const wrong = f.makeBench(0, 'W', 100, 100)
    wrong.detailedPositions = { LB: 0, RB: 100 }
    const correct = f.makeBench(1, 'W', 80, 85)
    correct.detailedPositions = { LB: 85, RB: 0 }
    expect(rotatePreMatch(f.roster, f.lineup, f.plan).changes[0]?.inId).toBe(correct.id)
  })

  it('门将只接受熟练的真正门将，且无合适人选时不换', () => {
    const f = fixture(), out = f.lineup.starters.find(s => f.position(s.slotId) === 'GK')!
    f.byId(out.playerId).condition = 20
    const no = f.makeBench(0, 'GK', 80, 79)
    expect(rotatePreMatch(f.roster, f.lineup, f.plan).changes).toEqual([])
    no.positions.GK = 80
    expect(rotatePreMatch(f.roster, f.lineup, f.plan).changes[0].inId).toBe(no.id)
  })

  it('过滤轮换后失效的定时和指定球员规则，保留仍有效的规则且不改变原计划', () => {
    const f = fixture(), [a, b] = f.field
    f.byId(a.playerId).condition = 20
    const incoming = f.makeBench(0, f.position(a.slotId))
    const other = f.lineup.bench[1]
    f.plan.timed = [
      { atMinute: 10, outId: a.playerId, inId: other },
      { atMinute: 20, outId: b.playerId, inId: incoming.id },
      { atMinute: 30, outId: b.playerId, inId: other },
    ]
    f.plan.conditionRules = [
      { targetKind: 'player', targetValue: a.playerId, staminaBelow: 40 },
      { targetKind: 'any', inId: incoming.id, staminaBelow: 40 },
      { targetKind: 'player', targetValue: b.playerId, inId: other, staminaBelow: 40 },
      { targetKind: 'slot', targetValue: a.slotId, staminaBelow: 40 },
    ]
    const before = structuredClone(f.plan)
    const result = rotatePreMatch(f.roster, f.lineup, f.plan)
    expect(result.autoSubs!.timed).toEqual([before.timed[2]])
    expect(result.autoSubs!.conditionRules).toEqual(before.conditionRules!.slice(2))
    expect(f.plan).toEqual(before)
    expect(validateAutoSubPlan(f.roster, result.lineup, result.autoSubs)).toEqual([])
  })

  it('赛前和赛中校验一致支持可选有限阈值 1–99/null', () => {
    const f = fixture()
    const input = teamInputFromLineup(f.game.roster, f.game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const team = new MatchEngine({ seed: 12, home: input, away: input, knockout: false }).getTeam('home')
    for (const value of [undefined, null, 1, 50.5, 99]) {
      const plan = { ...emptyAutoSubs(), preMatchStaminaBelow: value }
      expect(validateAutoSubPlan(f.roster, f.lineup, plan)).toEqual([])
      expect(validateLiveAutoSubPlan(team, plan)).toEqual([])
    }
    for (const value of [0, 100, NaN, Infinity, '50']) {
      const plan = { ...emptyAutoSubs(), preMatchStaminaBelow: value }
      expect(validateAutoSubPlan(f.roster, f.lineup, plan)).not.toEqual([])
      expect(validateLiveAutoSubPlan(team, plan)).not.toEqual([])
    }
  })

  it('按位置独立体能阈值、锁定不换、抢人优先级与 1→N 候选顺位（含关闭自动兜底）', () => {
    const f = fixture(), [a, b] = f.field
    const posA = f.position(a.slotId)
    const posB = f.position(b.slotId)

    // 1) a 单独提至 80%，b 设为 null 锁定不换（全局 65%）；a=75 轮换、b=40 不换
    f.byId(a.playerId).condition = 75
    f.byId(b.playerId).condition = 40
    const subA = f.makeBench(0, posA, 90, 90)
    const subB = f.makeBench(1, posB, 95, 95)
    const planLock: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: 65,
      preMatchSlotRules: [
        { slotId: a.slotId, staminaBelow: 80 },
        { slotId: b.slotId, staminaBelow: null },
      ],
    }
    const rLock = rotatePreMatch(f.roster, f.lineup, planLock)
    expect(rLock.changes).toEqual([{ outId: a.playerId, inId: subA.id, slotId: a.slotId }])
    expect(rLock.lineup.starters.find(s => s.slotId === b.slotId)!.playerId).toBe(b.playerId)

    // 2) 槽位抢人优先级：a 优先级 1（体能 62），b 优先级 3（体能 30 更累），共用同一万金油替补 shared -> a 先抢到！
    f.byId(a.playerId).condition = 62
    f.byId(b.playerId).condition = 30
    subA.condition = 10
    subB.condition = 10
    const shared = f.makeBench(2, posA, 92, 90)
    shared.positions[posB] = 90
    for (const d of DETAILED_POSITIONS) shared.detailedPositions![d] = shared.positions[DETAILED_TO_POSITION[d]]
    const planPrio: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: 70,
      preMatchSlotRules: [
        { slotId: a.slotId, priority: 1 },
        { slotId: b.slotId, priority: 3 },
      ],
    }
    const rPrio = rotatePreMatch(f.roster, f.lineup, planPrio)
    expect(rPrio.changes).toEqual([{ outId: a.playerId, inId: shared.id, slotId: a.slotId }])

    // 3) 候选顺位 1→2 压过更高熟练度替补；第 1 顺位不可用时自动顺延第 2 顺位；关闭兜底时不乱换
    f.byId(a.playerId).condition = 50
    f.byId(b.playerId).condition = 100
    const highProf = f.makeBench(0, posA, 95, 99)
    const cand1 = f.makeBench(1, posA, 85, 72)
    const cand2 = f.makeBench(2, posA, 82, 70)
    const planCand: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: null,
      preMatchSlotRules: [{ slotId: a.slotId, staminaBelow: 75, candidateIds: [cand1.id, cand2.id], allowFallback: false }],
    }
    expect(hasPreMatchRotation(planCand)).toBe(true)
    expect(rotatePreMatch(f.roster, f.lineup, planCand).changes).toEqual([{ outId: a.playerId, inId: cand1.id, slotId: a.slotId }])
    // 第 1 顺位受伤时顺延第 2 顺位
    expect(rotatePreMatch(f.roster, f.lineup, planCand, new Set([cand1.id])).changes).toEqual([{ outId: a.playerId, inId: cand2.id, slotId: a.slotId }])
    // 第 1、2 顺位均受伤且 allowFallback=false：宁可保留原首发也不换高熟练度 highProf
    expect(rotatePreMatch(f.roster, f.lineup, planCand, new Set([cand1.id, cand2.id])).changes).toEqual([])
    expect(highProf.id).toBeTruthy()
  })

  it('全队大名单池（遵守 FFP 资格）、伤病首发自动顶替与配置校验清理', () => {
    const f = fixture(), out = f.field[0], pos = f.position(out.slotId)
    const starterSet = new Set(f.lineup.starters.map(s => s.playerId))
    const benchSet = new Set(f.lineup.bench)
    const reserves = f.roster.filter(p => !starterSet.has(p.id) && !benchSet.has(p.id))
    const reserveOk = reserves[0]
    const reserveUnreg = reserves[1]
    for (const p of [reserveOk, reserveUnreg]) {
      p.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0, [pos]: 92 }
      p.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(d => [d, p.positions[DETAILED_TO_POSITION[d]]]))
      p.condition = 98
    }
    // 给未注册球员更高熟练，确保 FFP eligibleIds 会跳过它而选 reserveOk
    reserveUnreg.positions[pos] = 99
    for (const d of DETAILED_POSITIONS) reserveUnreg.detailedPositions![d] = reserveUnreg.positions[DETAILED_TO_POSITION[d]]

    // 首发满体能但带伤：开启 preMatchReplaceInjured + preMatchPool='squad' 后自动从大名单顶替，替补席保持 7 人无重复
    f.byId(out.playerId).condition = 95
    const planSquad: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: null,
      preMatchReplaceInjured: true,
      preMatchPool: 'squad',
      preMatchPreferBy: 'ca',
    }
    expect(hasPreMatchRotation(planSquad)).toBe(true)
    const eligible = new Set(f.roster.filter(p => p.id !== reserveUnreg.id).map(p => p.id))
    const rotated = rotatePreMatch(f.roster, f.lineup, planSquad, new Set([out.playerId]), { eligibleIds: eligible })
    expect(rotated.changes).toEqual([{ outId: out.playerId, inId: reserveOk.id, slotId: out.slotId }])
    expect(rotated.lineup.bench).toHaveLength(f.lineup.bench.length)
    expect(new Set([...rotated.lineup.starters.map(s => s.playerId), ...rotated.lineup.bench]).size).toBe(rotated.lineup.starters.length + rotated.lineup.bench.length)

    // 校验 & sanitizeAutoSubPlan 覆盖新字段
    const validPlan: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchReplaceInjured: true,
      preMatchPool: 'squad',
      preMatchPreferBy: 'ca',
      preMatchSlotRules: [{ slotId: out.slotId, staminaBelow: 78, priority: 1, candidateIds: [reserveOk.id], allowFallback: false }],
    }
    expect(validateAutoSubPlan(f.roster, f.lineup, validPlan)).toEqual([])
    const input = teamInputFromLineup(f.game.roster, f.game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const team = new MatchEngine({ seed: 12, home: input, away: input, knockout: false }).getTeam('home')
    expect(validateLiveAutoSubPlan(team, validPlan)).toEqual([])

    expect(validateAutoSubPlan(f.roster, f.lineup, { ...validPlan, preMatchSlotRules: [{ slotId: 'bad-slot', priority: 1 }] })).not.toEqual([])
    expect(validateAutoSubPlan(f.roster, f.lineup, { ...validPlan, preMatchSlotRules: [{ slotId: out.slotId, priority: 6 }] })).not.toEqual([])
    expect(validateAutoSubPlan(f.roster, f.lineup, { ...validPlan, preMatchSlotRules: [{ slotId: out.slotId, candidateIds: ['ghost-id'] }] })).not.toEqual([])

    const sanitized = sanitizeAutoSubPlan(f.roster.filter(p => p.id !== reserveOk.id), f.lineup, {
      ...validPlan,
      preMatchSlotRules: [
        { slotId: out.slotId, candidateIds: [reserveOk.id] },
        { slotId: 'not-in-formation', staminaBelow: 80 },
      ],
    })
    expect(sanitized.preMatchSlotRules).toBeUndefined()
  })

  it('指定未入选 18 人白名单（preMatchPool=selected）：仅勾选人选可顶替疲劳首发并补位低体能替补席，未勾选人选绝不上场', () => {
    const f = fixture()
    const [outA, outB] = f.field
    const posA = f.position(outA.slotId)
    const posB = f.position(outB.slotId)
    const starterSet = new Set(f.lineup.starters.map(s => s.playerId))
    const benchSet = new Set(f.lineup.bench)
    const reserves = f.roster.filter(p => !starterSet.has(p.id) && !benchSet.has(p.id))
    expect(reserves.length).toBeGreaterThanOrEqual(3)
    const [allowed1, allowed2, excluded] = reserves

    // 首发 outA 体能低，替补席 0 号位外场替补低体能；未入选 3 人中 excluded 熟练度最高但未勾选，allowed1/allowed2 已勾选
    f.byId(outA.playerId).condition = 50
    f.makeBench(0, posB, 45, 90)

    for (const p of [allowed1, allowed2, excluded]) {
      p.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0, [posA]: 88, [posB]: 88 }
      p.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(d => [d, p.positions[DETAILED_TO_POSITION[d]]]))
      p.condition = 96
    }
    excluded.positions[posA] = 99
    excluded.positions[posB] = 99
    for (const d of DETAILED_POSITIONS) excluded.detailedPositions![d] = excluded.positions[DETAILED_TO_POSITION[d]]
    allowed1.positions[posA] = 94
    for (const d of DETAILED_POSITIONS) allowed1.detailedPositions![d] = allowed1.positions[DETAILED_TO_POSITION[d]]

    const planSelected: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: 65,
      preMatchPool: 'selected',
      preMatchReserveIds: [allowed1.id, allowed2.id],
    }
    expect(validateAutoSubPlan(f.roster, f.lineup, planSelected)).toEqual([])
    const res = rotatePreMatch(f.roster, f.lineup, planSelected)
    // 1) 首发由已勾选的 allowed1 顶替，绝不选熟练度 99 但未勾选的 excluded
    expect(res.changes).toEqual([{ outId: outA.playerId, inId: allowed1.id, slotId: outA.slotId }])
    // 2) 替补席上的低体能成员由剩下的已勾选 allowed2 自动补位，供赛中自动换人使用；excluded 仍不进 18 人
    expect(res.benchChanges.some(c => c.inId === allowed2.id)).toBe(true)
    expect(res.lineup.bench).toContain(allowed2.id)
    expect(res.lineup.starters.some(s => s.playerId === excluded.id)).toBe(false)
    expect(res.lineup.bench).not.toContain(excluded.id)
    expect(new Set([...res.lineup.starters.map(s => s.playerId), ...res.lineup.bench]).size).toBe(res.lineup.starters.length + res.lineup.bench.length)

    // 3) FFP 未注册球员即使在 preMatchReserveIds 中也不会被拉入
    const eligibleWithoutAllowed1 = new Set(f.roster.filter(p => p.id !== allowed1.id).map(p => p.id))
    const resFfp = rotatePreMatch(f.roster, f.lineup, planSelected, new Set(), { eligibleIds: eligibleWithoutAllowed1 })
    expect(resFfp.changes).toEqual([{ outId: outA.playerId, inId: allowed2.id, slotId: outA.slotId }])
    expect(resFfp.lineup.bench).not.toContain(allowed1.id)

    // 4) 校验与离队清理
    expect(validateAutoSubPlan(f.roster, f.lineup, { ...planSelected, preMatchReserveIds: ['ghost-id'] })).not.toEqual([])
    expect(validateAutoSubPlan(f.roster, f.lineup, { ...planSelected, preMatchReserveIds: [allowed1.id, allowed1.id] })).not.toEqual([])
    const sanitizedEmpty = sanitizeAutoSubPlan(
      f.roster.filter(p => p.id !== allowed1.id && p.id !== allowed2.id),
      f.lineup,
      planSelected,
    )
    expect(sanitizedEmpty.preMatchReserveIds).toBeUndefined()
    expect(sanitizedEmpty.preMatchPool).toBeUndefined()
  })

  it('严防未勾选未入选球员越权上场：拦截残留单槽位 candidateIds、停赛补位与自动填充轮换池', () => {
    const f = fixture()
    const [outA] = f.field
    const posA = f.position(outA.slotId)
    const starterSet = new Set(f.lineup.starters.map(s => s.playerId))
    const benchSet = new Set(f.lineup.bench)
    const reserves = f.roster.filter(p => !starterSet.has(p.id) && !benchSet.has(p.id))
    expect(reserves.length).toBeGreaterThanOrEqual(2)
    const [allowedRes, excludedYouth] = reserves

    // 把 excludedYouth 设成满体能 100、位置熟练 100（模拟未勾选的满体低 CA 青训）；allowedRes 设为已勾选的 90% 体力球员
    excludedYouth.condition = 100
    excludedYouth.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0, [posA]: 100 }
    excludedYouth.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(d => [d, excludedYouth.positions[DETAILED_TO_POSITION[d]]]))
    allowedRes.condition = 90
    allowedRes.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0, [posA]: 90 }
    allowedRes.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(d => [d, allowedRes.positions[DETAILED_TO_POSITION[d]]]))
    f.byId(outA.playerId).condition = 45

    // 1) 单槽位残留了未勾选未入选球员 candidateIds：rotatePreMatch 必须拦截，只能从替补或已勾选白名单挑人
    const planStaleCand: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: 65,
      preMatchPool: 'selected',
      preMatchReserveIds: [allowedRes.id],
      preMatchSlotRules: [{ slotId: outA.slotId, candidateIds: [excludedYouth.id, allowedRes.id], allowFallback: false }],
    }
    const resCand = rotatePreMatch(f.roster, f.lineup, planStaleCand)
    expect(resCand.changes).toEqual([{ outId: outA.playerId, inId: allowedRes.id, slotId: outA.slotId }])
    expect(resCand.lineup.starters.some(s => s.playerId === excludedYouth.id)).toBe(false)

    // 切回仅替补席模式时，即使 candidateIds 残留未入选球员也绝不拉入
    const planBenchOnly: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: 65,
      preMatchSlotRules: [{ slotId: outA.slotId, candidateIds: [excludedYouth.id], allowFallback: false }],
    }
    expect(rotatePreMatch(f.roster, f.lineup, planBenchOnly).changes).toEqual([])

    // 2) 停赛补位 repairSuspendedLineup：替补席外场球员熟练度 65 (< 80) 时，仍优先选替补席或已勾选白名单 allowedRes，绝不抓未勾选的 excludedYouth
    const susp = new Set([outA.playerId])
    const benchOutfield = f.makeBench(0, posA, 85, 65)
    const repairedSelected = repairSuspendedLineup(f.roster, f.lineup, susp, susp, { plan: planStaleCand })
    expect(repairedSelected.starters.find(s => s.slotId === outA.slotId)?.playerId).toBe(allowedRes.id)
    expect(repairedSelected.starters.some(s => s.playerId === excludedYouth.id)).toBe(false)

    const repairedBench = repairSuspendedLineup(f.roster, f.lineup, susp, susp, { plan: emptyAutoSubs() })
    expect(repairedBench.starters.find(s => s.slotId === outA.slotId)?.playerId).toBe(benchOutfield.id)
    expect(repairedBench.starters.some(s => s.playerId === excludedYouth.id)).toBe(false)

    // 3) 战术页自动填充（部分轮换 / 全部轮换）：rotationRosterPoolForPlan 必须屏蔽未勾选的满体 excludedYouth
    for (const s of f.lineup.starters) f.byId(s.playerId).condition = 60
    for (const bid of f.lineup.bench) f.byId(bid).condition = 85
    const ctx = { condition: (p: typeof excludedYouth) => p.condition ?? 100, minutes: () => 0 }
    for (const mode of ['half', 'full'] as const) {
      const { pool, scope, fellBack } = rotationRosterPoolForPlan(f.roster, f.lineup, planStaleCand)
      expect(scope).toBe('selected')
      expect(fellBack).toBe(false)
      expect(pool.some(p => p.id === excludedYouth.id)).toBe(false)
      expect(pool.some(p => p.id === allowedRes.id)).toBe(true)
      const assigned = autoAssignLineup(pool, f.lineup.formationId, f.lineup.tactics, f.lineup, mode, ctx)
      expect(assigned.starters.some(s => s.playerId === excludedYouth.id)).toBe(false)
      expect(assigned.bench).not.toContain(excludedYouth.id)
    }

    // 默认仅替补席（未勾选任何未入选）时，自动填充轮换也严格留在当前 18 人内，不拉入任何未入选
    const benchPool = rotationRosterPoolForPlan(f.roster, f.lineup, emptyAutoSubs())
    expect(benchPool.scope).toBe('bench')
    expect(benchPool.fellBack).toBe(false)
    expect(benchPool.pool.every(p => starterSet.has(p.id) || benchSet.has(p.id))).toBe(true)
  })
})
