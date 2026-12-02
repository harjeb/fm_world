import { describe, expect, it, vi } from 'vitest'
import * as play from '../src/game/match/imprint-play.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { StyleImprintId } from '../src/game/style-imprint.ts'
import { PCG32 } from '../src/game/rng.ts'

function team(id: StyleImprintId, xp = 80, side: 'home' | 'away' = 'home') {
  const input = baselineTeams(1).home
  const slot = id === 'claim-cross' || id === 'quick-release' ? 0 : 1
  input.starters[slot].player.styleImprint = { id, xp }
  const t = buildMatchTeam(input, side)
  return { t, p: t.players[slot], q: t.players[2] }
}
const pt = (x: number, y: number) => ({ x, y })
const k = () =>
  new SettlementKernel({ eff: () => 60, traitConditionMet: () => false }, { legacyRules: false, simV2: true, markSkill: () => {} })

describe('出脚条件与真实接球分开结算', () => {
  it.each(['home', 'away'] as const)('倒三角、直塞和早传的落点、方向与高度 (%s)', (side) => {
    const { p, q } = team('byline-cutback', 80, side)
    const at = (x: number, y: number) => pt(side === 'home' ? x : 100 - x, y)
    const pass = (x: number, y: number, tx: number, ty: number, type: string, ground = true, run = false) =>
      play.delivery(p, q, at(x, y), at(tx, ty), type, ground, run, 0)
    expect(pass(92, 16, 89, 32, 'short')?.passer).toBe('byline-cutback')
    expect(pass(91.99, 16, 89, 32, 'short')).toBeUndefined()
    expect(pass(92, 16, 89, 32, 'long', false)).toBeUndefined()
    expect(pass(92, 16, 94, 32, 'short')).toBeUndefined()
    p.styleImprint!.id = 'final-through'
    expect(pass(72, 20, 86, 30, 'through', true, true)?.passer).toBe('final-through')
    expect(pass(72, 20, 86, 30, 'through')).toBeUndefined()
    p.styleImprint!.id = 'early-far-cross'
    p.stats.styleImprintId = 'early-far-cross'
    const d = pass(91.99, 12, 91, 38, 'cross', false)
    expect(d?.passer).toBe('early-far-cross')
    expect(pass(92, 12, 91, 38, 'cross', false)).toBeUndefined()
    play.completeDelivery(p, q, d, at(91, 30))
    expect(p.stats.styleImprintActions).toBeUndefined()
    play.completeDelivery(p, q, d, at(91, 38))
    expect(p.stats.styleImprintActions).toBe(1)
  })
  it.each(['quick-release', 'layoff-wall', 'drop-and-release'] as const)('%s: 本次控球与时间边界', (id) => {
    const { p, q } = team(id)
    const right = id !== 'layoff-wall',
      max = id === 'quick-release' ? 4 : 3
    const w = play.windowFor(p, id, 10)
    const pass = (now: number, owner = p.id, dir = right, run = true) =>
      play.delivery(p, q, pt(80, 30), pt(dir ? 90 : 70, 32), 'short', true, run, now, { ...w!, owner })
    expect(pass(10 + max)?.passer).toBe(id)
    expect(pass(10 + max + 0.01)).toBeUndefined()
    expect(pass(11, q.id)).toBeUndefined()
    expect(pass(11, p.id, !right)).toBeUndefined()
    if (id === 'drop-and-release') expect(pass(11, p.id, true, false)).toBeUndefined()
  })
  it.each(['overlap-outside', 'blindside-arrival', 'drop-and-release'] as const)('%s: 从既有跑动取证，出球后按此次接应结算', (id) => {
    const { p: runner, q: passer } = team(id)
    Object.assign(passer, pt(78, 14))
    Object.assign(runner, pt(73, 18))
    const target = id === 'drop-and-release' ? pt(68, 18) : id === 'overlap-outside' ? pt(87, 5) : pt(87, 39)
    play.movement(runner, runner, target, passer, 3, true, true, 73)
    const trace = structuredClone(runner.imprintRun)
    expect(trace?.owner).toBe(passer.id)
    expect(play.movement(runner, runner, target, passer, 6.01, true, true, 73)).toBe(0)
    const d = play.delivery(passer, runner, passer, target, 'short', true, true, 7)
    expect(d?.runner).toBe(id)
    expect(play.receiveRun(runner, passer, d, target, { ...trace!, owner: 'other' })).toBe(false)
    expect(runner.stats.styleImprintActions).toBeUndefined()
    expect(play.receiveRun(runner, passer, d, target, trace)).toBe(id === 'drop-and-release')
    if (id !== 'drop-and-release') expect(runner.stats.styleImprintActions).toBe(1)
  })
})

describe('持球和射门', () => {
  it('贴线长冲只计一段连续持球，速度返还封顶', () => {
    const { p } = team('touchline-carry', 240)
    const move = (x: number, y = 8) => play.movement(p, pt(x, y), pt(x + 9, y), p, 1, true, true, 0)
    move(30)
    move(41.99)
    expect(p.stats.styleImprintActions).toBeUndefined()
    move(42)
    move(55)
    expect(p.stats.styleImprintActions).toBe(1)
    move(56, 26)
    move(57)
    move(68)
    expect(p.stats.styleImprintActions).toBe(1)
    expect(play.carryRecovery(0.25, 5.5)).toBe(0.03)
    expect(play.carryRecovery(0.1, 4.5)).toBeCloseTo(0.015)
  })
  it('内切必须跨走廊且用惯用脚，换人持球后不能再用原窗口', () => {
    const { p, q } = team('inside-strong-foot')
    p.foot = 'L'
    const from = pt(75, 13),
      to = pt(82, 18)
    play.movement(p, from, to, p, 1, true, false, 0)
    play.movement(p, to, to, p, 2, true, false, 0)
    expect(play.insideShot(p, to, 6)).toBe(true)
    expect(play.insideShot(p, to, 6.01)).toBe(false)
    expect(play.shotRoute(p, undefined, 6, true, false, 'right')).toBeUndefined()
    expect(play.shotRoute(p, undefined, 6, true, false, 'left')).toBe('inside-strong-foot')
    play.movement(p, to, to, q, 6, true, false, 0)
    expect(play.insideShot(p, to, 6)).toBe(false)
  })
  it.each(['near-post-run', 'box-rebound'] as const)('%s: 临时终结评分，无永久改动，禁用定位球', (id) => {
    const { p, q, t } = team(id, 240),
      opp = buildMatchTeam(baselineTeams(1).away, 'away')
    Object.assign(p, pt(85, 33))
    Object.assign(q, pt(88, 52))
    const d = play.crossRunners(t.players, q, q)
    Object.assign(p, pt(94, 35))
    expect(play.nearPost(p, d, p)).toBe(id === 'near-post-run')
    const kernel = k(),
      opts = { point: p, header: id === 'near-post-run', penalty: false, freeKick: false }
    const shot = (now: number, freeKick = false) =>
      kernel.shotSettlement(
        p,
        t,
        opp,
        { ...opts, freeKick, imprint: { now, near: play.nearPost(p, d, p), window: play.windowFor(p, 'box-rebound', 1) } },
        new PCG32(3),
      )
    const attrs = { ...p.attrs }
    const base = kernel.shotSettlement(p, t, opp, opts, new PCG32(3))
    const s = shot(5)
    expect(s.action).toBe(id)
    expect(s.model.finishScore).toBeGreaterThan(base.model.finishScore)
    expect(p.attrs).toEqual(attrs)
    expect(shot(5, true).action).toBeUndefined()
    if (id === 'box-rebound') expect(shot(5.001).action).toBeUndefined()
  })
})

describe('防守动作', () => {
  it.each(['claim-cross', 'clear-the-air'] as const)('%s 只强化禁区内第一落点，不扩大参与范围', (id) => {
    const { p, t } = team(id, 0, 'away'),
      att = buildMatchTeam(baselineTeams(1).home, 'home')
    Object.assign(p, pt(93, 30))
    const kernel = k()
    const weight = (cross: boolean, diagonal = false) =>
      kernel.aerialContestants(att, t, p, 'home', () => 0.5, null, { cross, diagonal }).find((c) => c.player === p)!.weight
    const base = weight(true)
    p.styleImprint!.xp = 80
    expect(weight(true)).toBeGreaterThan(base)
    expect(weight(false)).toBe(base)
    if (id === 'claim-cross') {
      expect(weight(false, true)).toBe(base)
      p.styleImprint!.xp = 240
      expect(weight(false, true)).toBeGreaterThan(base)
    }
    expect(play.aerialRoute(p, pt(80, 32), true, false)).toBeUndefined()
  })
  it('禁区壁垒：先定封堵者，再加防守站位和预判', () => {
    const { p, t } = team('box-wall', 0, 'away'),
      att = buildMatchTeam(baselineTeams(1).home, 'home')
    const shooter = att.players[2]
    Object.assign(shooter, pt(82, 32))
    t.players.forEach((q) => Object.assign(q, pt(50, 20)))
    Object.assign(p, pt(92, 32))
    const shot = () => k().shotModel(shooter, att, t, { point: shooter, header: false, penalty: false, freeKick: false }, true)
    const base = shot()
    expect(base.wallId).toBe(p.id)
    p.styleImprint!.xp = 240
    expect(shot().block).toBeGreaterThan(base.block)
    p.y = 39
    expect(shot().wallId).toBeUndefined()
  })
  it('身后追猎只在回追任务的前三秒给启动加成；第二落点不强化普通散球', () => {
    const { p, t } = team('chase-behind', 240)
    const at = pt(30, 32),
      to = pt(20, 32)
    expect(play.movement(p, at, to, undefined, 5, false, false, 0)).toBe(0)
    expect(play.movement(p, at, to, undefined, 5, false, false, 0, 'flight')).toBe(5.5)
    expect(play.movement(p, at, to, undefined, 8.1, false, false, 0, 'flight')).toBe(0)
    p.styleImprint!.id = 'second-contact'
    Object.assign(p, at)
    const kernel = k()
    const weight = (second: boolean) => kernel.looseBallContestants([t], at, () => 0.5, second).find((c) => c.player === p)!.weight
    expect(weight(true)).toBeGreaterThan(weight(false))
    p.position = 'GK'
    expect(weight(true)).toBe(weight(false))
  })
})

describe('传球窗口跨引擎结算', () => {
  it('PES：抱住射门后，读档保留快发窗口，只有实际命中目标计数', () => {
    const { home, away } = baselineTeams(1)
    home.starters[0].player.styleImprint = { id: 'quick-release', xp: 240 }
    const original = new PesGame({ seed: 12, home, away, durationSeconds: 450 })
    const m0 = original.match,
      k0 = m0.teams[0].players[0],
      shot = m0.teams[1].players[1]
    m0.time = 20
    m0.ball.meta = { type: 'shot', from: shot.pid, result: 'save', hold: true }
    m0.ball.owner = k0.pid
    original.settlement.onEvent(m0, { type: 'save', actors: [k0.pid, shot.pid], ti: 0, t: 20, meta: { hold: true } })
    const game = PesGame.restore(JSON.parse(JSON.stringify(original.serialize()))),
      m = game.match,
      [keeper, receiver] = m.teams[0].players
    Object.assign(keeper.pos, pt(-45, 0))
    Object.assign(receiver.pos, pt(-20, 4))
    m.time = 22
    const roll = vi.spyOn(m.rng, 'float').mockReturnValue(0)
    const v = game.settlement.pass(m, keeper, receiver, receiver.pos, 'short')
    expect(v.delivery?.passer).toBe('quick-release')
    const stats = game.settlement.gamePlayer(keeper.pid).stats
    expect(stats.styleImprintActions).toBeUndefined()
    m.time = 22.01
    expect(game.settlement.pass(m, keeper, receiver, receiver.pos, 'short').delivery).toBeUndefined()
    game.settlement.imprintClaim(
      m,
      receiver,
      { type: 'pass', from: keeper.pid, intended: receiver.pid, result: 'ok', delivery: v.delivery },
      false,
    )
    expect(stats.styleImprintActions).toBe(1)
    roll.mockRestore()
  })
  it('旧引擎：真实接应、越位和未到落点分开结算', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'final-through', xp: 0 }
    const e = new MatchEngine({ seed: 6, home, away, knockout: false, rulesVersion: 3, offside: false }),
      [t, opp] = e.state.teams,
      [p, q] = t.players.slice(1)
    Object.assign(p, pt(79, 31))
    Object.assign(q, pt(87, 32))
    const to = pt(88, 32)
    const d = play.delivery(p, q, p, to, 'through', true, true, 10)
    const choice = {
      kind: 'pass' as const,
      type: 'through' as const,
      point: to,
      targetId: q.id,
      label: '',
      estimatedP: 1,
      successValue: 0,
      failureValue: 0,
      estimatedTime: 1,
    }
    vi.spyOn(e['resultRng'], 'float').mockReturnValue(0)
    Object.assign(e.state.ball, to)
    q.y = 15
    e['resolvePass'](t, opp, p, choice, { receiveAt: 10, delivery: d })
    expect(p.stats.styleImprintActions).toBeUndefined()
    Object.assign(q, to)
    e['resolvePass'](t, opp, p, choice, { receiveAt: 10, delivery: d })
    expect(p.stats.styleImprintActions).toBe(1)
  })
})

describe('无烙印的比赛保持既有基线', () => {
  it('边路长传吊入禁区默认按落点散球处理；只有彩色《高球裁决》门将才升格为争顶', () => {
    const { home, away } = baselineTeams(1)
    away.starters[0].player.styleImprint = { id: 'claim-cross', xp: 240 }
    const e = new MatchEngine({ seed: 777, home, away, knockout: false, rulesVersion: 3, offside: false }),
      [t, opp] = e.state.teams
    const carrier = t.players[1], receiver = t.players[2], keeper = opp.players.find((p) => p.position === 'GK')!
    Object.assign(carrier, pt(70, 4))
    Object.assign(receiver, pt(91, 32))
    Object.assign(keeper, pt(93, 32))
    const choice = {
      kind: 'pass' as const, type: 'long' as const, point: pt(91, 32), targetId: receiver.id,
      label: '', estimatedP: 1, successValue: 0, failureValue: 0, estimatedTime: 1,
    }
    const roll = vi.spyOn(e['resultRng'], 'float').mockReturnValue(0)
    e.state.ball = { ...pt(91, 32), ownerId: carrier.id, justReceived: false }
    const entry = e['resolvePass'](t, opp, carrier, choice, { receiveAt: 10 })
    expect(entry?.type).toBe('contest')
    const keeperImprint = e.state.teams[1].players.find((p) => p.position === 'GK')!.styleImprint!
    expect(keeperImprint.id).toBe('claim-cross')
    keeperImprint.xp = 0
    e.state.ball = { ...pt(91, 32), ownerId: carrier.id, justReceived: false }
    const plain = e['resolvePass'](t, opp, carrier, choice, { receiveAt: 10 })
    expect(plain?.type).toBe('pass')
    roll.mockRestore()
  })

  it('PES：非传中高球只有「高球清场」在位才触发争顶，普通长传不改变基线', () => {
    const { home, away } = baselineTeams(1)
    home.starters[1].player.styleImprint = { id: 'clear-the-air', xp: 240 }
    const g = new PesGame({ seed: 425, home, away, durationSeconds: 900 })
    const m = g.match
    const cb = m.teams[0].players[1], attacker = m.teams[1].players[1]
    const P = m.spec
    const land = { x: -P.HL + 6, y: -2 }
    for (const tI of [0, 1] as const)
      for (const q of m.teams[tI].players) {
        q.stun = 8
        q.pos.x = 30 * m.teams[tI].dir
      }
    Object.assign(cb.pos, land)
    Object.assign(attacker.pos, { x: P.HL - 20, y: 20 })
    Object.assign(m.ball, { x: land.x, y: land.y, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, frozen: false, looseT: 0,
      meta: { type: 'pass', from: attacker.pid, intended: -2, loft: true } })
    cb.stun = attacker.stun = 0
    expect(m['aerialDuel']()).toBe(true)
    expect(m.ball.meta?.clearHeader).toBe(cb.pid)
    g.settlement.gamePlayer(cb.pid).styleImprint = undefined
    Object.assign(m.ball, { meta: { type: 'pass', from: attacker.pid, intended: -2, loft: true } })
    expect(m['aerialDuel']()).toBe(false)
    expect(m.ball.meta?.clearHeader).toBeUndefined()
    expect(m.ball.owner).toBe(-1)
  })
})
