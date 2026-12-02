import { describe, expect, it, vi } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { BallMeta, PesPlayer } from '../src/game/pes/spec.ts'

const kernelOf = (simV2 = true) => new SettlementKernel({ eff: () => 60, traitConditionMet: () => false }, { legacyRules: false, simV2, markSkill: () => {} })

/** 舍弃其它球员的接球机会，走真实物理引擎的第一次合法控球。 */
function claim(game: PesGame, winner: PesPlayer, meta: BallMeta): void {
  const { match } = game
  for (const team of match.teams) for (const player of team.players) player.noClaim = player === winner ? 0 : 1
  Object.assign(match.ball, { x: winner.pos.x, y: winner.pos.y, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, frozen: false, meta, looseT: 0 })
  match['resolvePossession']()
}

describe('边线锁门', () => {
  it.each([false, true])('仅提高符合区域的实际干净抢断几率；不增加犯规概率（simV2=%s）', simV2 => {
    const input = baselineTeams(1)
    const home = buildMatchTeam(input.home, 'home'), away = buildMatchTeam(input.away, 'away')
    const k = kernelOf(simV2)
    const def = home.players[1], att = away.players[1]
    Object.assign(def, { x: 40, y: 16 })
    Object.assign(att, { x: 40, y: 15.9 })
    const base = k.dribbleModel(att, def, true)
    const baseOdds = k.dribbleOdds(base, def, home)
    def.styleImprint = { id: 'touchline-lock', xp: 0 }
    expect(k.dribbleModel(att, def, true)).toEqual({ ...base, touchlineLock: true })
    def.styleImprint.xp = 80
    const gold = k.dribbleModel(att, def, true)
    expect(gold.d - base.d).toBeCloseTo((simV2 ? 0.5 : 0.6) * 4.5 + 0.6)
    const goldOdds = k.dribbleOdds(gold, def, home)
    expect(goldOdds.tackle).toBeGreaterThan(baseOdds.tackle)
    expect(goldOdds.foul).toBe(baseOdds.foul)
    expect(goldOdds.loose).toBe(baseOdds.loose)
    expect(goldOdds.tackle + goldOdds.success).toBeCloseTo(baseOdds.tackle + baseOdds.success)
    def.styleImprint.xp = 240
    expect(k.dribbleModel(att, def, true).d).toBeGreaterThan(gold.d)
    expect(k.dribbleModel(att, def, false)).toEqual(base) // 不影响候选动作估值或跑位
    att.y = 16.01
    expect(k.dribbleModel(att, def, true).touchlineLock).toBeUndefined()
    Object.assign(att, { x: 51, y: 15 })
    expect(k.dribbleModel(att, def, true).touchlineLock).toBeUndefined()
    att.x = 40; def.position = 'GK'
    expect(k.dribbleModel(att, def, true).touchlineLock).toBeUndefined()
  })

  it('PES 干净抢断先产生散球；对方捡回不计，同队首次控球才给原抢断者记一次', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'touchline-lock', xp: 0 }
    const g = new PesGame({ seed: 417, home, away, durationSeconds: 900 })
    const m = g.match
    const [def, teammate] = m.teams[0].players.slice(1)
    const att = m.teams[1].players[1]
    Object.assign(def.pos, { x: -15, y: 24 })
    Object.assign(att.pos, { x: -15.1, y: 24 })
    const stats = g.settlement.gamePlayer(def.pid).stats
    const duel = vi.spyOn(g.settlement, 'duel')
    duel.mockReturnValue({ outcome: 'tackle', p: 0.8, card: null, second: false, injured: -1, recoveryDays: 0, touchlineLock: true })
    m['tackleSettled'](def, att)
    expect(m.ball.meta).toMatchObject({ type: 'loose', from: def.pid, touchlineLock: true })
    expect(stats.styleImprintActions).toBeUndefined()
    claim(g, att, m.ball.meta!)
    expect(stats.styleImprintActions).toBeUndefined()
    m['tackleSettled'](def, att)
    const shot = m.ball.meta!
    claim(g, teammate, shot)
    expect(m.ball).toMatchObject({ owner: teammate.pid, meta: null })
    m['resolvePossession']()
    expect(stats.styleImprintActions).toBe(1)
    const incoming = g.state.teams[0].bench.find(p => p.position !== 'GK')!
    m['tackleSettled'](def, att)
    expect(g.substitute(g.settlement.gamePlayer(def.pid).id, incoming.id, 'home').ok).toBe(true)
    claim(g, teammate, m.ball.meta!)
    expect(stats.styleImprintActions).toBe(1)
    duel.mockRestore()
  })
})

describe('一脚串联', () => {
  it('即使是修习阶段也可计动作，但必须是接地滚球后的首个短传且真正找到目标', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'one-touch-link', xp: 0 }
    const g = new PesGame({ seed: 422, home, away, durationSeconds: 900 })
    const m = g.match
    const [receiver, source, target] = m.teams[0].players.slice(1)
    const origin = { type: 'pass', from: source.pid, intended: receiver.pid, result: 'ok' } as const
    claim(g, receiver, origin)
    const player = g.settlement.gamePlayer(receiver.pid)
    expect(m.ball.halfTurnReception?.pid).toBe(receiver.pid)
    m.time = 1.5
    const roll = vi.spyOn(m.rng, 'float').mockReturnValue(0)
    const model = vi.spyOn(g.settlement.settlementKernel, 'passModel')
    expect(g.settlement.pass(m, receiver, target, target.pos, 'short').oneTouchLink).toBe(true)
    player.styleImprint!.xp = 80
    expect(g.settlement.pass(m, receiver, target, target.pos, 'short').oneTouchLink).toBe(true)
    expect(model.mock.lastCall?.[7]?.passingBonus).toBe(4.5)
    player.styleImprint!.xp = 240
    expect(g.settlement.pass(m, receiver, target, target.pos, 'short').oneTouchLink).toBe(true)
    expect(model.mock.lastCall?.[7]?.passingBonus).toBe(5.5)
    m.time = 1.51
    expect(g.settlement.pass(m, receiver, target, target.pos, 'short').oneTouchLink).toBeUndefined()
    m.time = 1.5
    expect(g.settlement.pass(m, receiver, target, target.pos, 'through').oneTouchLink).toBeUndefined()
    const flight = { type: 'pass', from: receiver.pid, intended: target.pid, result: 'ok', oneTouchLink: true } as const
    claim(g, target, { ...flight, offside: true })
    expect(player.stats.styleImprintActions).toBeUndefined()
    claim(g, target, flight)
    m['resolvePossession']()
    expect(player.stats.styleImprintActions).toBe(1)
    roll.mockRestore()
  })
})

describe('半转身', () => {
  it('PES 使用接球瞬间的压力，排除腾空、重开球、越位和对手传球；不重复登记同一脚', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'half-turn', xp: 80 }
    const g = new PesGame({ seed: 418, home, away, durationSeconds: 900 })
    const m = g.match
    const [receiver, passer] = m.teams[0].players.slice(1)
    const opponent = m.teams[1].players[1]
    for (const player of m.teams[1].players) Object.assign(player.pos, { x: 20, y: 20 })
    Object.assign(receiver.pos, { x: -10, y: 5 })
    const flight = { type: 'pass', result: 'ok', from: passer.pid, intended: receiver.pid } as const
    const stats = g.settlement.gamePlayer(receiver.pid).stats
    claim(g, receiver, { ...flight })
    expect(stats.styleImprintActions).toBeUndefined()
    Object.assign(opponent.pos, { x: -12, y: 5 })
    expect(g.settlement.styleImprintReceiveReach(m, receiver, flight)).toBeGreaterThan(0)
    for (const meta of [{ loft: true }, { setPiece: true }, { offside: true }, { from: opponent.pid }]) claim(g, receiver, { ...flight, ...meta })
    expect(stats.styleImprintActions).toBeUndefined()
    claim(g, receiver, { ...flight })
    expect(m.ball.halfTurnReception).toEqual({ pid: receiver.pid, receivedAt: m.time })
    m['resolvePossession']()
    expect(stats.styleImprintActions).toBe(1)
  })

  it('PES 金色接球加成只作用于当前受压地滚球，不永久修改控球能力', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'half-turn', xp: 80 }
    const g = new PesGame({ seed: 421, home, away, durationSeconds: 900 })
    const m = g.match
    const [receiver, passer] = m.teams[0].players.slice(1)
    const opponent = m.teams[1].players[1]
    const participant = g.settlement.gamePlayer(receiver.pid)
    receiver.ab.control = 0.6
    Object.assign(receiver.pos, { x: -10, y: 0 })
    Object.assign(opponent.pos, { x: -12, y: 0 })
    for (const team of m.teams) for (const p of team.players) p.noClaim = p === receiver ? 0 : 1
    const flight = { type: 'pass', from: passer.pid, intended: receiver.pid, result: 'ok' } as const
    const reach = 0.78 + 0.6 * 0.45 + 0.35 + 0.35 + 0.5
    Object.assign(m.ball, { x: receiver.pos.x + reach + 0.004, y: receiver.pos.y, z: 0, owner: -1, frozen: false, vx: 0, vy: 0, vz: 0, looseT: 0, meta: flight })
    participant.styleImprint!.xp = 0
    m['resolvePossession']()
    expect(m.ball.owner).toBe(-1)
    participant.styleImprint!.xp = 80
    m['resolvePossession']()
    expect(m.ball.owner).toBe(receiver.pid)
    expect(participant.stats.styleImprintActions).toBe(1)
    expect(receiver.ab.control).toBe(0.6)
  })

  it('PES 彩色窗口存读档后仍有效，仅短传和缩放后的两秒内出球有加成，带球后失效', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'half-turn', xp: 240 }
    const original = new PesGame({ seed: 419, home, away, durationSeconds: 450 })
    const src = original.match
    const receiverId = src.teams[0].players[1].pid
    const mateId = src.teams[0].players[2].pid
    src.time = 10
    src.ball.owner = receiverId
    src.ball.halfTurnReception = { pid: receiverId, receivedAt: 10 }
    const g = PesGame.restore(JSON.parse(JSON.stringify(original.serialize())))
    const m = g.match, receiver = m.players[receiverId], mate = m.players[mateId]
    const model = vi.spyOn(g.settlement.settlementKernel, 'passModel')
    const pass = (kind: 'short' | 'through', at: number) => {
      m.time = at
      g.settlement.pass(m, receiver, mate, mate.pos, kind)
      return model.mock.lastCall?.[7]?.passingBonus ?? 0
    }
    expect(pass('short', 11)).toBe(1.5)
    expect(pass('through', 10.5)).toBe(0)
    expect(pass('short', 11.01)).toBe(0)
    m['execCarry'](receiver)
    expect(pass('short', 10.6)).toBe(0)
    model.mockRestore()
  })

  it.each([2, 3] as const)('旧引擎的接球只在传到后登记，彩色增益在首脚出球锁定（规则 %d）', rulesVersion => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'half-turn', xp: 240 }
    const e = new MatchEngine({ seed: 420, home, away, knockout: false, durationSeconds: 900, rulesVersion })
    const [mine, theirs] = e.state.teams
    const [receiver, passer] = mine.players.slice(1)
    Object.assign(receiver, { x: 38, y: 31 })
    Object.assign(passer, { x: 34, y: 33 })
    for (const p of theirs.players) Object.assign(p, { x: 84, y: 31 })
    Object.assign(theirs.players[1], { x: 39, y: 33 })
    const passTo = (targetId: string, point: {x: number; y: number}, type = 'short' as 'short' | 'cross') => ({
      kind: 'pass' as const, type, targetId, point, label: '', estimatedP: 1, successValue: 0, failureValue: 0, estimatedTime: 3,
    })
    const pass = passTo(receiver.id, receiver)
    e.state.ball = { x: receiver.x, y: receiver.y, ownerId: passer.id, justReceived: false }
    const roll = vi.spyOn(e['resultRng'], 'float').mockReturnValue(0)
    e['resolvePass'](mine, theirs, passer, pass) // 重开第一脚
    expect(receiver.stats.styleImprintActions).toBeUndefined()
    e['resolvePass'](mine, theirs, passer, pass, { receiveAt: 10 })
    expect(receiver.stats.styleImprintActions).toBe(1)
    expect(e.state.ball.halfTurnReception).toMatchObject({ playerId: receiver.id, receivedAt: 10 })
    const next = passTo(passer.id, passer)
    expect(e['imprintShortPass'](receiver, next, 12)?.passingBonus).toBe(1.5)
    expect(e['imprintShortPass'](receiver, next, 12.01)).toBeUndefined()
    expect(e['imprintShortPass'](receiver, { ...next, type: 'cross' }, 11)).toBeUndefined()
    if (rulesVersion === 3) {
      e.state.clock = 11
      const action = { id: 1, kind: 'open' as const, phase: 'prepare' as const, choice: next,
        startedAt: 10, releaseAt: 11, resolveAt: 14, from: receiver, target: passer, actorId: receiver.id }
      e['releaseContinuousAction'](action)
      expect(action).toMatchObject({ halfTurnPassBonus: 1.5 })
      expect(e.state.ball.halfTurnReception).toBeUndefined()
    }
    roll.mockRestore()
  })
})
