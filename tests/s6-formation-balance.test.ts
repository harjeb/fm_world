/**
 * 11 人制阵型物理线位与三中卫翼卫防守内收回归测试。
 *
 * 1. 所有 11 人制阵型默认摆位的 `formationRows()` 与实况 13 分区一致，不出现线位跳变变形：
 *    - 4-4-2 / 4-4-1-1 双边前卫为 LMF/RMF（line = 0.55），不再跳成 0.80 边锋；
 *    - 4-2-3-1 双后腰为 DMF（line = 0.35），不再跳成 0.45 中前卫；
 *    - 4-1-4-1 双中前卫为 CMF（line = 0.45）、双边前卫为 LMF/RMF（line = 0.55），消除中场断层。
 * 2. 真实 3-5-2 / 3-4-3 / 3-4-2-1 阵型的翼卫（role = LW/RW, hn.x <= 0.48, line = 0.55）在
 *    本方后场受压时实际触发 `fullbackDefTuck` 弱侧内收与回落连成五后卫，同时不误伤三中卫或 4-4-2 边前卫。
 */
import { describe, expect, it } from 'vitest'
import { ROLES } from '../src/game/data/roles.ts'
import { createInitialGame } from '../src/game/state.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { attackingOffBallTarget, defendingOffBallTarget } from '../src/game/match/pitch.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH } from '../src/game/match/team.ts'
import { formationRows } from '../src/game/pes/formation.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { PesPlayer } from '../src/game/pes/sim.ts'
import type { ElevenFormationId } from '../src/game/types.ts'

describe('11 人制阵型线位对齐实况 13 分区', () => {
  const rowMap = (formationId: ElevenFormationId) =>
    new Map(formationRows(formationId).map((r) => [r.slotId, r]))

  it('4-4-2 / 4-4-1-1 边前卫保持 line = 0.55（LMF/RMF）而非 0.80 边锋', () => {
    for (const fid of ['4-4-2', '4-4-1-1'] as const) {
      const m = rowMap(fid)
      expect(m.get('lm')).toMatchObject({ pitchPosition: 'LMF', line: 0.55 })
      expect(m.get('rm')).toMatchObject({ pitchPosition: 'RMF', line: 0.55 })
      expect(m.get('cml')).toMatchObject({ pitchPosition: 'CMF', line: 0.45 })
      expect(m.get('cmr')).toMatchObject({ pitchPosition: 'CMF', line: 0.45 })
    }
  })

  it('4-2-3-1 双后腰保持 line = 0.35（DMF）', () => {
    const m = rowMap('4-2-3-1')
    expect(m.get('dml')).toMatchObject({ pitchPosition: 'DMF', line: 0.35 })
    expect(m.get('dmr')).toMatchObject({ pitchPosition: 'DMF', line: 0.35 })
    expect(m.get('am')).toMatchObject({ pitchPosition: 'AMF', line: 0.65 })
    expect(m.get('lw')).toMatchObject({ pitchPosition: 'LMF', line: 0.55 })
    expect(m.get('rw')).toMatchObject({ pitchPosition: 'RMF', line: 0.55 })
  })

  it('4-1-4-1 双中场落回 CMF（line = 0.45），双边前卫保持 LMF/RMF（line = 0.55）', () => {
    const m = rowMap('4-1-4-1')
    expect(m.get('dm')).toMatchObject({ pitchPosition: 'DMF', line: 0.35 })
    expect(m.get('cml')).toMatchObject({ pitchPosition: 'CMF', line: 0.45 })
    expect(m.get('cmr')).toMatchObject({ pitchPosition: 'CMF', line: 0.45 })
    expect(m.get('lm')).toMatchObject({ pitchPosition: 'LMF', line: 0.55 })
    expect(m.get('rm')).toMatchObject({ pitchPosition: 'RMF', line: 0.55 })
  })
})

describe('三中卫翼卫防守内收与五后卫落位', () => {
  const base = createInitialGame(1)
  const roster = structuredClone(base.roster)

  function buildMatch(homeFormation: ElevenFormationId) {
    const home = teamInputFromLineup(roster, autoFillLineup(roster, homeFormation), {
      id: 'h', name: 'H', color: '#111', accent: '#fff',
    })
    const away = teamInputFromLineup(roster, autoFillLineup(roster, '4-3-3'), {
      id: 'a', name: 'A', color: '#222', accent: '#fff',
    })
    const game = new PesGame({ seed: 7, home, away, durationSeconds: 900, offside: true, noInjuries: true, now: 0 })
    const m = game.match
    const team = m.teams[0]
    const opp = m.teams[1]
    for (const o of opp.players) if (o.slot !== 0) o.pos = { x: -20 * team.dir, y: 0 }
    opp.players[9].pos = { x: -40 * team.dir, y: 4 * team.dir }
    Object.assign(m.ball, { x: -40 * team.dir, y: 4 * team.dir, owner: opp.players[9].pid, frozen: false })
    team.presser = -1
    team.presser2 = -1
    const targetOf = (p: PesPlayer) =>
      (m as unknown as { formationTarget(p: PesPlayer): { x: number; y: number } }).formationTarget(p)
    return { m, team, opp, targetOf }
  }

  it.each(['3-5-2', '3-4-3', '3-4-2-1'] as const)('%s 翼卫（line=0.55）在后场受压时实际收进禁区宽度并回落防线', (fid) => {
    const { m, team, opp, targetOf } = buildMatch(fid)
    const lwb = team.players.find((p) => p.role === 'LW' && p.hn.x <= 0.48)!
    const rwb = team.players.find((p) => p.role === 'RW' && p.hn.x <= 0.48)!
    expect(lwb).toBeTruthy()
    expect(rwb).toBeTruthy()
    expect(lwb.line).toBe(0.55)
    lwb.prefs = {}
    rwb.prefs = {}

    m.rules.fullbackDefTuck = false
    const legacyL = targetOf(lwb)
    m.rules.fullbackDefTuck = true
    const tuckedL = targetOf(lwb)
    const tuckedR = targetOf(rwb)

    expect(Math.abs(tuckedL.y)).toBeLessThan(Math.abs(legacyL.y) - 6)
    expect(Math.abs(tuckedL.y)).toBeLessThan(15)
    expect(Math.abs(tuckedR.y)).toBeLessThan(18.5)

    // 对方中路前锋插到本方后场深处且球在中后场时，确认翼卫实际触发回追/落位防线（不再是死代码）
    team.tactics.line = 0.5
    team.tactics.press = 0.5
    team.tactics.instructions = undefined
    opp.players[9].pos = { x: -34 * team.dir, y: 2 * team.dir }
    Object.assign(m.ball, { x: -18 * team.dir, y: 12 * team.dir, owner: opp.players[8].pid, frozen: false })
    m.rules.fullbackDefTuck = false
    const midLegacy = targetOf(lwb)
    m.rules.fullbackDefTuck = true
    const midTucked = targetOf(lwb)
    expect(midTucked.x * team.dir).toBeLessThan(midLegacy.x * team.dir - 1)
    expect(Math.abs(midTucked.y)).toBeLessThan(Math.abs(midLegacy.y) - 3)
  })

  it('4-4-2 边前卫（x=0.50）与三中卫左右中卫（role=CB）不误触发 fullbackDefTuck', () => {
    const m442 = buildMatch('4-4-2')
    const lm = m442.team.players.find((p) => p.role === 'LW')!
    lm.prefs = {}
    m442.m.rules.fullbackDefTuck = false
    const lmOff = m442.targetOf(lm)
    m442.m.rules.fullbackDefTuck = true
    const lmOn = m442.targetOf(lm)
    expect(lmOn).toEqual(lmOff)

    const m352 = buildMatch('3-5-2')
    const cbl = m352.team.players.find((p) => p.role === 'CB' && p.hn.y < 0.4)!
    cbl.prefs = {}
    m352.m.rules.fullbackDefTuck = false
    const cbOff = m352.targetOf(cbl)
    m352.m.rules.fullbackDefTuck = true
    const cbOn = m352.targetOf(cbl)
    expect(cbOn).toEqual(cbOff)
  })

  it('PES 后腰（line=0.35）防守时停在四后卫防线身前做屏障，不压平进五后卫；4-4-1-1 影锋控球向肋部错位', () => {
    const m433 = buildMatch('4-3-3')
    const { m, team, opp, targetOf } = m433
    const dmf = team.players.find((p) => p.line === 0.35)!
    const cbl = team.players.find((p) => p.role === 'CB')!
    dmf.prefs = {}
    cbl.prefs = {}
    Object.assign(m.ball, { x: -4 * team.dir, y: 0, owner: opp.players[9].pid, frozen: false })
    const dmfTgt = targetOf(dmf)
    const cbTgt = targetOf(cbl)
    expect(dmfTgt.x * team.dir).toBeGreaterThan(cbTgt.x * team.dir + 3)

    const m4411 = buildMatch('4-4-1-1')
    const home4411 = m4411.team
    const ss = home4411.players.find((p) => p.role === 'ST' && p.line < 0.85)!
    const cf = home4411.players.find((p) => p.role === 'ST' && p.line >= 0.85)!
    const cm = home4411.players.find((p) => p.role === 'CM')!
    ss.prefs = {}
    cf.prefs = {}
    Object.assign(m4411.m.ball, { x: 14 * home4411.dir, y: 8 * home4411.dir, owner: cm.pid, frozen: false })
    const ssTgt = m4411.targetOf(ss)
    const cfTgt = m4411.targetOf(cf)
    expect(Math.abs(ssTgt.y - cfTgt.y)).toBeGreaterThanOrEqual(4)
  })
})

describe('FAST 阵型结构平衡回归（高位翼卫防守纵深、影锋错位与高位组织中场）', () => {
  it('3-4-3 高位翼卫（anchor=0.42）在中场转换防守时高于 4-3-3 边卫与 5-3-2 深位翼卫，不白拿平齐五后卫', () => {
    const ball = { x: 54, y: GOAL_Y }
    const mk = (roleId: 'w_support' | 'w_back' | 'w_wingback', ax: number) =>
      defendingOffBallTarget({
        side: 'home',
        position: 'W',
        roleId,
        role: ROLES[roleId],
        anchor: { x: ax * PITCH_LENGTH, y: 0.08 * PITCH_WIDTH },
        ball,
        carrier: { id: 'opp', x: ball.x, y: ball.y, side: 'away' },
        line: 'mid',
        mentalityShift: 0,
        defPos: 60,
      })
    const wb343 = mk('w_support', 0.42)
    const fb433 = mk('w_back', 0.22)
    const wb532 = mk('w_wingback', 0.27)
    expect(wb343.x).toBeGreaterThan(fb433.x + 5)
    expect(wb343.x).toBeGreaterThan(wb532.x + 3)
  })

  it('4-4-1-1 影锋槽位即使分配 st_finisher 也不与中锋重叠；高位 cm_organizer 比深位后腰更靠前衔接', () => {
    const ball = { x: 64, y: GOAL_Y + 6 }
    const opponents = [{ id: 'cb', x: 76, y: GOAL_Y, position: 'CB' as const }]
    const stTarget = (ax: number) =>
      attackingOffBallTarget({
        side: 'home',
        position: 'ST',
        roleId: 'st_finisher',
        role: ROLES.st_finisher,
        anchor: { x: ax * PITCH_LENGTH, y: GOAL_Y },
        ball,
        carrier: { id: 'cm', x: ball.x, y: ball.y, side: 'home' },
        line: 'mid',
        mentalityShift: 0,
        offBall: 65,
        opponents,
      })
    const ss = stTarget(0.63)
    const cf = stTarget(0.74)
    expect(ss.x).toBeLessThan(cf.x - 4)
    expect(Math.abs(ss.y - cf.y)).toBeGreaterThanOrEqual(2)

    const cmTarget = (ax: number) =>
      attackingOffBallTarget({
        side: 'home',
        position: 'CM',
        roleId: 'cm_organizer',
        role: ROLES.cm_organizer,
        anchor: { x: ax * PITCH_LENGTH, y: GOAL_Y },
        ball,
        carrier: { id: 'c', x: ball.x, y: ball.y, side: 'home' },
        line: 'mid',
        mentalityShift: 0,
      })
    const dmOrg = cmTarget(0.37)
    const cm8Org = cmTarget(0.49)
    const amOrg = cmTarget(0.57)
    expect(cm8Org.x).toBeGreaterThan(dmOrg.x + 2)
    expect(amOrg.x).toBeGreaterThan(cm8Org.x + 1)
  })
})
