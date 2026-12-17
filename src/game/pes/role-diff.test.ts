import { describe, expect, it } from 'vitest'
import { effectiveSlotPreferences } from '../action-preferences.ts'
import type { RoleId } from '../types.ts'
import { baselineTeams } from './baseline.ts'
import { PesGame } from './game.ts'
import type { PesPlayer } from './spec.ts'

describe('PesEngine 全位置职责站位与压迫分化回归', () => {
  function setupPes(seed = 801) {
    const { home, away } = baselineTeams(1)
    const game = new PesGame({
      seed,
      home: structuredClone(home),
      away: structuredClone(away),
      durationSeconds: 180,
      offside: true,
      noInjuries: true,
    })
    return { game, match: game.match, home: game.match.teams[0], away: game.match.teams[1] }
  }

  function evalTarget(
    role: RoleId,
    slotFilter: (p: PesPlayer) => boolean,
    inPoss: boolean,
    ballPos: { x: number; y: number },
  ) {
    const { match, home, away } = setupPes()
    const p = home.players.find(slotFilter)!
    p.prefs = effectiveSlotPreferences(role, undefined, false)
    const owner = inPoss ? home.players.find((q) => q.slot !== 0 && q !== p)! : away.players.find((q) => q.slot !== 0)!
    owner.pos.x = ballPos.x
    owner.pos.y = ballPos.y
    match.ball.x = ballPos.x
    match.ball.y = ballPos.y
    match.ball.frozen = false
    match.ball.owner = owner.pid
    const target = (match as unknown as { formationTarget: (player: PesPlayer) => { x: number; y: number } }).formationTarget(p)
    return { target, player: p }
  }

  it('前锋（ST）：跑位前锋最深，支点中锋居中回撤，影锋落线间，逼抢前锋防守站位最高', () => {
    const isSt = (p: PesPlayer) => p.role === 'ST'
    const runner = evalTarget('st_runner', isSt, true, { x: 4, y: 0 }).target
    const target = evalTarget('st_target', isSt, true, { x: 4, y: 0 }).target
    const shadow = evalTarget('ss_shadow', isSt, true, { x: 4, y: 0 }).target
    expect(runner.x).toBeGreaterThan(target.x + 2)
    expect(runner.x).toBeGreaterThan(shadow.x + 2)
    expect(Math.abs(target.y)).toBeLessThan(Math.abs(shadow.y) + 1)

    const pressingDef = evalTarget('st_pressing', isSt, false, { x: 20, y: 12 }).target
    const finisherDef = evalTarget('st_finisher', isSt, false, { x: 20, y: 12 }).target
    expect(pressingDef.x).toBeGreaterThan(finisherDef.x + 2)
  })

  it('边锋（W）：突击边锋最贴边，内切边锋前场向半空间收拢且更靠前，边路接应留在禁区外收中', () => {
    const isWideAtt = (p: PesPlayer) => p.line >= 0.6 && Math.abs(p.hn.y - 0.5) >= 0.24
    const winger = evalTarget('w_winger', isWideAtt, true, { x: 22, y: 6 }).target
    const inside = evalTarget('w_inside', isWideAtt, true, { x: 22, y: 6 }).target
    const support = evalTarget('w_support', isWideAtt, true, { x: 22, y: 6 }).target
    expect(Math.abs(winger.y)).toBeGreaterThan(Math.abs(inside.y) + 2)
    expect(Math.abs(winger.y)).toBeGreaterThan(Math.abs(support.y) + 2)
    expect(inside.x).toBeGreaterThan(support.x + 1)
  })

  it('边后卫（FB）：进攻翼卫大幅压上且更宽，内收边卫留后且内收保护', () => {
    const isFb = (p: PesPlayer) => p.line <= 0.35 && Math.abs(p.hn.y - 0.5) >= 0.24
    const wingback = evalTarget('w_wingback', isFb, true, { x: 16, y: 8 }).target
    const coverBack = evalTarget('w_cover_back', isFb, true, { x: 16, y: 8 }).target
    expect(wingback.x).toBeGreaterThan(coverBack.x + 8)
    expect(Math.abs(wingback.y)).toBeGreaterThan(Math.abs(coverBack.y) + 4)
  })

  it('中场（CM）：全能/肋部前腰更靠前，节拍器/防守中场留后；防守时肋部前腰比屏障后腰更靠肋部', () => {
    const isCm = (p: PesPlayer) => p.role === 'CM'
    const mezzala = evalTarget('cm_mezzala', isCm, true, { x: 10, y: 0 }).target
    const regista = evalTarget('cm_regista', isCm, true, { x: 10, y: 0 }).target
    const destroyer = evalTarget('cm_destroyer', isCm, true, { x: 10, y: 0 }).target
    expect(mezzala.x).toBeGreaterThan(regista.x + 6)
    expect(mezzala.x).toBeGreaterThan(destroyer.x + 5)

    const mezzDef = evalTarget('cm_mezzala', isCm, false, { x: -4, y: 0 }).target
    const destDef = evalTarget('cm_destroyer', isCm, false, { x: -4, y: 0 }).target
    expect(Math.abs(mezzDef.y)).toBeGreaterThan(Math.abs(destDef.y) + 2)
  })

  it('中卫（CB）：控球时出球中卫最靠前、拖后中卫最深；防守时上抢中卫站位高于拖后中卫', () => {
    const isCb = (p: PesPlayer) => p.role === 'CB'
    const ballCb = evalTarget('cb_ball', isCb, true, { x: 12, y: 0 }).target
    const coverCb = evalTarget('cb_cover', isCb, true, { x: 12, y: 0 }).target
    expect(ballCb.x).toBeGreaterThan(coverCb.x + 4)

    const stopperDef = evalTarget('cb_stopper', isCb, false, { x: 12, y: 0 }).target
    const coverDef = evalTarget('cb_cover', isCb, false, { x: 12, y: 0 }).target
    expect(stopperDef.x).toBeGreaterThan(coverDef.x + 1.5)
  })
})
