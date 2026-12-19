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
import { createInitialGame } from '../src/game/state.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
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
})
