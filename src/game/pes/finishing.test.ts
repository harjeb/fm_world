import { describe, expect, it, vi } from 'vitest'
import { baselineTeams } from './baseline.ts'
import { PesGame } from './game.ts'
import { cloneInstructions, NEUTRAL_INSTRUCTIONS } from './tactics.ts'
import type { PesPlayer } from './spec.ts'

const setup = (dir: 1 | -1 = 1) => {
  const { home, away } = baselineTeams(1)
  const game = new PesGame({ seed: 7001, home, away, offside: true, noInjuries: true })
  const match = game.match
  const [team, opp] = match.teams
  team.dir = dir
  opp.dir = dir === 1 ? -1 : 1
  for (const q of team.players) q.pos = { x: dir * (-45 + q.pid % 2), y: -30 + q.pid % 9 * 6 }
  for (const q of opp.players) q.pos = { x: dir * (-4 - q.pid % 5 * 2), y: 24 + q.pid % 5 }
  opp.players[0].pos = { x: dir * 50.7, y: 0 }
  const shooter = team.players.find((q) => q.role === 'ST')!
  const receiver = team.players.find((q) => q.role === 'CM')!
  match.phase = 'play'
  match.setPiece = null
  match.restart = null
  const place = (sx: number, sy: number, rx: number, ry: number, dx?: number, dy = 0) => {
    shooter.pos = { x: dir * sx, y: sy }
    receiver.pos = { x: dir * rx, y: ry }
    if (dx !== undefined) opp.players[1].pos = { x: dir * dx, y: dy }
    Object.assign(match.ball, { ...shooter.pos, owner: shooter.pid, frozen: false })
  }
  return { game, place, shooter, receiver }
}

function decide(game: PesGame, pid: number) {
  const m = game.match
  ;(m as unknown as { decideOnBall(p: PesPlayer): void }).decideOnBall(m.players[pid])
  return m.ball.meta
}

describe('门前终结优先', () => {
  it.each([1, -1] as const)('中路被挡但一侧有射门线路时，直接射门而不是回传（方向 %i）', (dir) => {
    const { game, place, shooter } = setup(dir)
    place(41, 0, 32, -8, 49.5, -0.25)
    expect(game.match.rules.directFinishing).toBe(true)
    const legacy = JSON.parse(JSON.stringify(game.serialize()))
    delete legacy.rules.directFinishing
    expect(decide(PesGame.restore(legacy), shooter.pid)?.type).toBe('pass')
    const saved = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    expect(decide(saved, shooter.pid)?.type).toBe('shot')
    expect(decide(game, shooter.pid)).toEqual(saved.match.ball.meta)
  })

  it('线路封住但无人贴身时，优先自己调整而非立即做保险回传', () => {
    const { game, place, shooter } = setup()
    place(40, 0, 31, -8, 42)
    const old = PesGame.restore(game.serialize())
    delete old.match.rules.directFinishing
    expect(decide(old, shooter.pid)?.type).toBe('pass')
    expect(decide(game, shooter.pid)).toBeNull()
    expect(game.match.ball.owner).toBe(shooter.pid)
    expect(shooter.mode).toBe('carry')
  })

  it('射门被封且遭遇多人贴身时，仍可回传给接应队友', () => {
    const { game, place, shooter, receiver } = setup()
    place(40, 0, 31, -8, 41)
    const { players } = game.match.teams[1]
    players[2].pos = { x: 40, y: 1.2 }
    players[3].pos = { x: 40, y: -1.2 }
    expect(decide(game, shooter.pid)).toMatchObject({ type: 'pass', intended: receiver.pid })
  })

  it('队友有明显更好的终结机会时仍可分球', () => {
    const { game, place, shooter, receiver } = setup()
    place(44, 9, 41, 0, 47, 6)
    expect(decide(game, shooter.pid)).toMatchObject({ type: 'pass', intended: receiver.pid })
  })

  it.each([
    { name: '小角度', pos: [47, 16, 38, 8] as const },
    { name: '门前范围之外', pos: [27, 3, 20, -5, 30, 3] as const },
  ])('$name 不强制起脚，也不改变原动作的结算', ({ pos }) => {
    const { game, place, shooter } = setup()
    place(pos[0], pos[1], pos[2], pos[3], pos[4], pos[5])
    const legacy = PesGame.restore(game.serialize())
    delete legacy.match.rules.directFinishing
    expect(decide(game, shooter.pid)?.type).toBe('pass')
    decide(legacy, shooter.pid)
    expect(game.match.ball).toEqual(legacy.match.ball)
  })
})

describe('前场推进与单刀防回传（forwardProgression）', () => {
  it.each([1, -1] as const)('单刀 1v1 刚被追平身位且前方开阔时，支点前锋即使带 passRisk=-1 与 direct 也不会大脚回传（方向 %i）', (dir) => {
    const { game, place, shooter, receiver } = setup(dir)
    expect(game.match.rules.forwardProgression).toBe(true)
    const team = game.match.teams[0]
    const opp = game.match.teams[1]
    const inst = cloneInstructions(NEUTRAL_INSTRUCTIONS)
    inst.possession.passing = 'direct'
    inst.possession.focus = 'middle'
    inst.possession.tempo = 'fast'
    team.tactics.instructions = inst
    // 复现 88.6' 场景：距球门 22m，回追后卫在 X 轴超前 0.6m，另一名中卫在远侧，己方中场在后方 31m 处空位
    place(31.3, -6.6, -0.2, 14.9, 31.9, -6.2)
    opp.players[2].pos = { x: dir * 33.0, y: 14.8 }
    shooter.prefs = { dribble: -1, passRisk: -1, holdUp: 1, aerialTarget: 1 }

    // 旧快照（无 forwardProgression）会触发负负得正与 direct 回传加分，转身长传回后场
    const legacy = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    delete legacy.match.rules.forwardProgression
    expect(decide(legacy, shooter.pid)).toMatchObject({ type: 'pass', intended: receiver.pid })

    // 修复后保持带球向前突破，不向后场重置进攻
    const saved = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    expect(decide(game, shooter.pid)).toBeNull()
    expect(game.match.ball.owner).toBe(shooter.pid)
    expect(shooter.mode).toBe('carry')
    expect(decide(saved, shooter.pid)).toBeNull()
  })

  it('passRisk=-1 与 direct 指令不再给长距离回传加分，且压低进攻三区深度回传得分', () => {
    const { game, place, shooter, receiver } = setup(1)
    const team = game.match.teams[0]
    const opps = game.match.teams[1].players
    const inst = cloneInstructions(NEUTRAL_INSTRUCTIONS)
    inst.possession.passing = 'direct'
    team.tactics.instructions = inst
    const deepBackMate = team.players.find((q) => q.role === 'CB')!
    place(28, 2, 24, -6, 31, 4)
    deepBackMate.pos = { x: -18, y: -4 }
    shooter.prefs = { passRisk: -1 }

    const scorePass = (g: PesGame, matePid: number) => {
      const m = g.match as unknown as {
        pressure(p: PesPlayer): number
        passValue(p: PesPlayer, mate: PesPlayer, press: number, o: PesPlayer[], shot: number | null, finish: null, target?: undefined, sharedNoise?: { value?: number }): number
      }
      const p = g.match.players[shooter.pid]
      const mate = g.match.players[matePid]
      return m.passValue(p, mate, m.pressure(p), g.match.teams[1].players, null, null, undefined, { value: 0 })
    }

    const legacy = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    delete legacy.match.rules.forwardProgression
    const oldDeep = scorePass(legacy, deepBackMate.pid)
    const newDeep = scorePass(game, deepBackMate.pid)
    const newNear = scorePass(game, receiver.pid)

    expect(newDeep).toBeLessThan(oldDeep - 0.35)
    expect(newNear).toBeGreaterThan(newDeep)
    expect(opps.length).toBeGreaterThan(0)
  })

  it('AI 教练进入末段强攻（ai_late_siege）时解除控球模板的保守偏好，局势恢复后按基线还原', () => {
    const { home, away } = baselineTeams(1)
    home.aiCoach = true
    const stSlot = home.starters.find((s) => s.role.startsWith('st_'))!
    const wSlot = home.starters.find((s) => s.role.startsWith('w_'))!
    const cmSlot = home.starters.find((s) => s.role.startsWith('cm_'))!
    home.slotPreferences = {
      [stSlot.slotId]: { passRisk: -1 },
      [wSlot.slotId]: { shoot: -1, passRisk: -1, cross: -1 },
      [cmSlot.slotId]: { shoot: -1, passRisk: -1 },
    }

    const game = new PesGame({ seed: 7009, home, away, offside: true, noInjuries: true })
    const homeTeam = game.state.teams[0]
    const findGamePlayer = (slotId: string) => homeTeam.players.find((p) => p.slotId === slotId)!
    const findPhysPlayer = (slotId: string) => {
      const mp = findGamePlayer(slotId)
      const pid = game.settlement.pidFor(mp.id)
      return game.match.players[pid]
    }
    const applyPlans = () => (game as unknown as { applyMatchPlans(k: boolean): boolean }).applyMatchPlans(false)

    // 落后进入 76' 后的末段强攻阶段：解除保守负向偏好
    game.match.time = 780
    game.state.score = { home: 1, away: 3 }
    expect(applyPlans()).toBe(true)
    expect(homeTeam.aiCoachPhase).toBe('ai_late_siege')
    expect(findGamePlayer(stSlot.slotId).actionPreferences?.passRisk).toBeUndefined()
    expect(findGamePlayer(wSlot.slotId).actionPreferences?.cross).toBeUndefined()
    expect(findGamePlayer(cmSlot.slotId).actionPreferences?.shoot).toBeUndefined()
    expect(findPhysPlayer(stSlot.slotId).prefs?.passRisk).toBeUndefined()
    expect(findPhysPlayer(wSlot.slotId).prefs?.cross).toBeUndefined()

    // 读档往返后仍保留基线，追平进入领先控场阶段时按基线还原
    const restored = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    restored.match.time = 830
    restored.state.score = { home: 3, away: 2 }
    expect((restored as unknown as { applyMatchPlans(k: boolean): boolean }).applyMatchPlans(false)).toBe(true)
    expect(restored.state.teams[0].aiCoachPhase).toBe('ai_late_lockdown')
    expect(restored.state.teams[0].players.find((p) => p.slotId === stSlot.slotId)!.actionPreferences?.passRisk).toBe(-1)
    expect(restored.state.teams[0].players.find((p) => p.slotId === wSlot.slotId)!.actionPreferences?.cross).toBe(-1)
    const restoredStPid = restored.settlement.pidFor(restored.state.teams[0].players.find((p) => p.slotId === stSlot.slotId)!.id)
    expect(restored.match.players[restoredStPid].prefs?.passRisk).toBe(-1)
  })
})

describe('禁区终结重构（boxFinishing）15 项固定场景与双向回归', () => {
  const setupBox = (dir: 1 | -1 = 1, seed = 8101) => {
    const { home, away } = baselineTeams(1)
    const game = new PesGame({ seed, home: structuredClone(home), away: structuredClone(away), offside: true, noInjuries: true })
    const match = game.match
    const [team, opp] = match.teams
    team.dir = dir
    opp.dir = dir === 1 ? -1 : 1
    match.phase = 'play'
    match.setPiece = null
    match.restart = null
    for (const q of team.players) {
      q.pos = { x: dir * (-42 + (q.pid % 3) * 2), y: -28 + (q.pid % 7) * 8 }
      q.vel = { x: 0, y: 0 }
      q.facing = { x: dir, y: 0 }
      q.stun = 0; q.noClaim = 0; q.tackleCd = 0; q.shotCd = 0; q.holdUntil = 0
    }
    for (const q of opp.players) {
      q.pos = { x: dir * (-10 - (q.pid % 4) * 3), y: 24 + (q.pid % 4) * 2 }
      q.vel = { x: 0, y: 0 }
      q.facing = { x: -dir, y: 0 }
      q.stun = 0; q.noClaim = 0; q.tackleCd = 0; q.shotCd = 0; q.holdUntil = 0
    }
    opp.players[0].pos = { x: dir * 51.0, y: 0 }
    const st = team.players.find((q) => q.role === 'ST')!
    const wing = team.players.find((q) => q.pid !== st.pid && q.role !== 'GK' && q.line >= 0.6)!
    const cm = team.players.find((q) => q.pid !== st.pid && q.pid !== wing.pid && q.role === 'CM')!
    const cm2 = team.players.find((q) => q.pid !== st.pid && q.pid !== wing.pid && q.pid !== cm.pid && q.role !== 'GK')!
    const giveBall = (carrier: PesPlayer) => {
      Object.assign(match.ball, { x: carrier.pos.x + dir * 0.4, y: carrier.pos.y, z: 0, vx: 0, vy: 0, vz: 0, owner: carrier.pid, frozen: false, meta: null })
    }
    return { game, match, team, opp, st, wing, cm, cm2, giveBall }
  }

  it.each([1, -1] as const)('1. 禁区中央 8 米无人封堵直接射门（方向 %i）', (dir) => {
    const { game, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 44.5, y: 0 }
    cm.pos = { x: dir * 29.0, y: -6.0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('2. 禁区中央 12 米身后有追兵直接射门不回传（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 40.5, y: 0 }
    opp.players[1].pos = { x: dir * 38.2, y: -1.1 }
    opp.players[2].pos = { x: dir * 38.0, y: 1.2 }
    cm.pos = { x: dir * 28.5, y: 0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('3. 中路被挡但远角开放时积极射门（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 41.2, y: -0.8 }
    opp.players[1].pos = { x: dir * 46.2, y: -0.6 } // 挡住球门中心与近角，远角 +2.8m 全空
    cm.pos = { x: dir * 30.0, y: -7.5 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('4. 门将出击但存在合理射门空间时及时终结（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 43.2, y: 0.9 }
    opp.players[0].pos = { x: dir * 47.4, y: 0.5 } // 门将前压至 ~4.2m，留出远角射门线路
    opp.players[1].pos = { x: dir * 38.5, y: -2.0 }
    cm.pos = { x: dir * 31.0, y: -5.0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('5. 单刀进入禁区不回传给身后中场（方向 %i）', (dir) => {
    const { game, opp, st, cm, cm2, giveBall } = setupBox(dir)
    st.pos = { x: dir * 39.2, y: 0.4 }
    opp.players[1].pos = { x: dir * 36.2, y: -1.8 }
    opp.players[2].pos = { x: dir * 35.8, y: 2.1 }
    cm.pos = { x: dir * 27.0, y: -3.5 }
    cm2.pos = { x: dir * 26.5, y: 5.0 }
    giveBall(st)
    const meta = decide(game, st.pid)
    expect(meta?.type).not.toBe('pass')
  })

  it.each([1, -1] as const)('6. 小禁区内获得二点球或被封堵后迅速二连补射（方向 %i）', (dir) => {
    const { game, match, opp, st, wing, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 47.5, y: 0.6 }
    wing.pos = { x: dir * 48.0, y: -1.4 }
    opp.players[1].pos = { x: dir * 49.0, y: 0.6 }
    cm.pos = { x: dir * 33.0, y: -4.0 }
    giveBall(st)
    // 1) 同球员射门被封堵约 0.70s（42 步，DT=1/60s）后重获反弹球：boxFinishing 冷却 0.65s 已就绪，而旧 rebalanceV2(1.15s) 仍锁死
    const legacy = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    delete legacy.match.rules.boxFinishing
    vi.spyOn(game.settlement, 'shot').mockReturnValueOnce({ result: 'block', blocker: opp.players[1].pid, xg: 0.25, hold: false, meta: {} })
    vi.spyOn(legacy.settlement, 'shot').mockReturnValueOnce({ result: 'block', blocker: legacy.match.players[opp.players[1].pid].pid, xg: 0.25, hold: false, meta: {} })
    ;(match as unknown as { execShotSettled(p: PesPlayer, req: { header: boolean; penalty: boolean; freeKick: boolean }): void }).execShotSettled(st, { header: false, penalty: false, freeKick: false })
    ;(legacy.match as unknown as { execShotSettled(p: PesPlayer, req: { header: boolean; penalty: boolean; freeKick: boolean }): void }).execShotSettled(legacy.match.players[st.pid], { header: false, penalty: false, freeKick: false })
    for (let i = 0; i < 42; i++) {
      st.shotCd = Math.max(0, st.shotCd - match.spec.DT)
      legacy.match.players[st.pid].shotCd = Math.max(0, legacy.match.players[st.pid].shotCd - legacy.match.spec.DT)
    }
    expect(legacy.match.players[st.pid].shotCd).toBeGreaterThan(0.4)
    expect(st.shotCd).toBe(0)
    opp.players[1].pos = { x: dir * 46.2, y: -2.2 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')

    // 2) 小禁区另一队友捡到二点松散球同样立即完成补射
    giveBall(wing)
    expect(decide(game, wing.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('7. 禁区内遭遇贴身逼抢但存在射门线路时及时起脚（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 43.8, y: -1.2 }
    opp.players[1].pos = { x: dir * 43.1, y: -2.9 } // 侧面紧贴逼抢（1.84m），但球门与远角开放
    cm.pos = { x: dir * 31.0, y: -6.5 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('8. 队友面对空门时允许横传（方向 %i）', (dir) => {
    const { game, opp, st, wing, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 44.5, y: 7.5 }
    opp.players[0].pos = { x: dir * 49.0, y: 3.0 } // 门将扑封近角与持球人，右侧球门完全空给水平跟进不越位的队友
    wing.pos = { x: dir * 44.2, y: -2.6 }
    cm.pos = { x: dir * 30.0, y: 9.0 }
    giveBall(st)
    expect(decide(game, st.pid)).toMatchObject({ type: 'pass', intended: wing.pid })
  })

  it.each([1, -1] as const)('9. 下底小角度允许倒三角回传禁区点（方向 %i）', (dir) => {
    const { game, opp, wing, st, cm, giveBall } = setupBox(dir)
    wing.pos = { x: dir * 50.2, y: 11.2 }
    opp.players[0].pos = { x: dir * 50.8, y: 2.2 }
    opp.players[1].pos = { x: dir * 49.4, y: 4.8 }
    st.pos = { x: dir * 41.5, y: 0.6 } // 点球点正中包抄队友
    cm.pos = { x: dir * 28.0, y: 12.0 }
    giveBall(wing)
    expect(decide(game, wing.pid)).toMatchObject({ type: 'pass', intended: st.pid })
  })

  it.each([1, -1] as const)('10. 多人完全封堵允许调整或回做（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 40.5, y: 0 }
    opp.players[1].pos = { x: dir * 42.6, y: -0.9 }
    opp.players[2].pos = { x: dir * 42.6, y: 0.9 }
    opp.players[3].pos = { x: dir * 42.2, y: 0 }
    cm.pos = { x: dir * 32.5, y: -5.5 }
    giveBall(st)
    const meta = decide(game, st.pid)
    expect(meta?.type).not.toBe('shot')
  })

  it.each([1, -1] as const)('11. 背身支点前锋保留正常做球（方向 %i）', (dir) => {
    const { game, opp, st, cm, giveBall } = setupBox(dir)
    st.prefs = { holdUp: 2, dribble: -2, shoot: 0 }
    st.pos = { x: dir * 38.8, y: 0 }
    st.facing = { x: -dir * 0.96, y: 0.28 } // 背对球门
    opp.players[1].pos = { x: dir * 40.8, y: 0 }
    opp.players[2].pos = { x: dir * 40.2, y: 1.1 }
    cm.pos = { x: dir * 31.8, y: -3.2 }
    giveBall(st)
    expect(decide(game, st.pid)).toMatchObject({ type: 'pass', intended: cm.pid })
  })

  it.each([1, -1] as const)('12. 双前锋连续互传避免无限乒乓循环（方向 %i）', (dir) => {
    const { game, match, opp, st, wing, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 41.2, y: -2.2 }
    wing.pos = { x: dir * 40.2, y: 4.5 }
    opp.players[1].pos = { x: dir * 46.5, y: -2.2 } // 遮挡中路，远角仍开放
    cm.pos = { x: dir * 28.0, y: -12.0 }
    st.lastPasser = wing.pid
    st.lastPassAt = match.time - 0.8
    giveBall(st)
    const meta = decide(game, st.pid)
    expect(meta?.type).toBe('shot')
    expect(meta?.intended).not.toBe(wing.pid)
  })

  it.each([1, -1] as const)('13. 禁区外 25 米受阻不应盲目远射（方向 %i）', (dir) => {
    const { game, opp, st, wing, cm, giveBall } = setupBox(dir)
    st.pos = { x: dir * 27.5, y: 0 } // 距离球门 25m
    opp.players[1].pos = { x: dir * 32.5, y: -0.7 }
    opp.players[2].pos = { x: dir * 34.0, y: 1.1 }
    wing.pos = { x: dir * 31.0, y: -11.5 }
    cm.pos = { x: dir * 24.5, y: 8.5 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).not.toBe('shot')
  })

  it.each([1, -1] as const)('14. 高射门欲望在禁区外受阻不乱远射，在禁区内与低欲望面对空门仍能果断终结（方向 %i）', (dir) => {
    const { game, opp, st, wing, cm, giveBall } = setupBox(dir)
    // 1) shoot=+2 在 24m 受阻时同样克制，不发无谓远射
    st.prefs = { shoot: 2 }
    st.pos = { x: dir * 28.5, y: 1.5 }
    opp.players[1].pos = { x: dir * 33.5, y: 0.9 }
    opp.players[2].pos = { x: dir * 35.0, y: -1.1 }
    wing.pos = { x: dir * 32.0, y: -10.0 }
    cm.pos = { x: dir * 26.0, y: 9.0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).not.toBe('shot')

    // 2) shoot=-2 在面对空门时同样能主动完成门前终结
    st.prefs = { shoot: -2 }
    st.pos = { x: dir * 45.5, y: 0.8 }
    opp.players[0].pos = { x: dir * 50.8, y: -3.2 }
    opp.players[1].pos = { x: dir * 37.0, y: -4.0 }
    opp.players[2].pos = { x: dir * 37.0, y: 4.0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([
    { label: '短传慢节奏控制', passing: 'short' as const, tempo: 'slow' as const, dir: 1 as const },
    { label: '直接快节奏反击', passing: 'direct' as const, tempo: 'fast' as const, dir: -1 as const },
  ])('15. 不同战术风格（$label，方向 $dir）均能正常完成禁区终结', ({ passing, tempo, dir }) => {
    const { game, team, opp, st, cm, giveBall } = setupBox(dir)
    const inst = cloneInstructions(NEUTRAL_INSTRUCTIONS)
    inst.possession.passing = passing
    inst.possession.tempo = tempo
    team.tactics.instructions = inst
    st.pos = { x: dir * 42.2, y: 1.2 }
    opp.players[1].pos = { x: dir * 45.8, y: 2.2 } // 仅封近侧，远角全开
    cm.pos = { x: dir * 29.0, y: -4.0 }
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it('旧快照（关闭 boxFinishing）向后兼容与存档往返零 undefined 确定性', () => {
    const { game, match, opp, st, cm, giveBall } = setupBox(1, 8202)
    st.pos = { x: 40.5, y: 0 }
    opp.players[1].pos = { x: 38.2, y: -1.1 } // 身后追兵
    cm.pos = { x: 28.5, y: 0 }
    giveBall(st)

    const legacy = PesGame.restore(JSON.parse(JSON.stringify(game.serialize())))
    delete legacy.match.rules.boxFinishing
    expect(legacy.match.rules.boxFinishing).toBeUndefined()

    // 连续带球 2 次且经 JSON 往返后后续跑与未序列化完全一致
    for (let i = 0; i < 12; i++) game.step()
    const rawJson = JSON.stringify(game.serialize())
    expect(rawJson).not.toContain('undefined')
    const restored = PesGame.restore(JSON.parse(rawJson))
    for (let i = 0; i < 40; i++) {
      game.step()
      restored.step()
    }
    expect(restored.match.ball).toEqual(game.match.ball)
    expect(match.rules.boxFinishing).toBe(true)
    expect(match.rules.boxFinishingV2).toBe(true)
  })

  it.each([1, -1] as const)('16. boxFinishingV2：禁区外围有开阔推进空间时先接近球门，追防逼近或高射门欲望直接起脚（方向 %i）', (dir) => {
    // 1) 13.8m 正面开阔、无前阻且无贴身追兵：shoot=0 向前推进至更近射程
    const open = setupBox(dir, 8301)
    open.st.prefs = { shoot: 0, dribble: 0 }
    open.st.pos = { x: dir * 38.7, y: 0.4 }
    open.cm.pos = { x: dir * 26.0, y: -6.0 }
    open.giveBall(open.st)
    expect(decide(open.game, open.st.pid)).toBeNull()
    expect(open.st.mode).toBe('carry')
    expect(open.st.boxCarryCount).toBe(1)

    // 2) 同场景下关闭 boxFinishingV2 保持旧 v1 行为（快照向后兼容）
    const legacyV1 = setupBox(dir, 8301)
    delete legacyV1.match.rules.boxFinishingV2
    legacyV1.st.prefs = { shoot: 0, dribble: 0 }
    legacyV1.st.pos = { x: dir * 38.7, y: 0.4 }
    legacyV1.st.boxCarryCount = 2
    legacyV1.cm.pos = { x: dir * 26.0, y: -6.0 }
    legacyV1.giveBall(legacyV1.st)
    expect(decide(legacyV1.game, legacyV1.st.pid)?.type).toBe('shot')

    // 3) 同场景下 shoot=+2 不拖延推进，直接起脚
    const eager = setupBox(dir, 8301)
    eager.st.prefs = { shoot: 2, dribble: 0 }
    eager.st.pos = { x: dir * 38.7, y: 0.4 }
    eager.cm.pos = { x: dir * 26.0, y: -6.0 }
    eager.giveBall(eager.st)
    expect(decide(eager.game, eager.st.pid)?.type).toBe('shot')

    // 4) 身后 2.4m 有追防逼近时不再继续带球冒险，及时起脚
    const chased = setupBox(dir, 8301)
    chased.st.prefs = { shoot: 0, dribble: 0 }
    chased.st.pos = { x: dir * 38.7, y: 0.4 }
    chased.opp.players[1].pos = { x: dir * 36.3, y: 0.2 }
    chased.cm.pos = { x: dir * 26.0, y: -6.0 }
    chased.giveBall(chased.st)
    expect(decide(chased.game, chased.st.pid)?.type).toBe('shot')
  })

  it('17. boxFinishingV2：boxCarryCount 仅在禁区内 16.5m 以内累计，且门将稳守门线中路不误判为空门', () => {
    const { game, match, opp, st, cm, giveBall } = setupBox(1, 8302)
    st.prefs = { shoot: 0, dribble: 0 }
    // 18.0m 禁区外带球不累计 boxCarryCount
    st.pos = { x: 34.5, y: 0 }
    cm.pos = { x: 24.0, y: -6.0 }
    giveBall(st)
    ;(match as unknown as { execCarry(p: PesPlayer): void }).execCarry(st)
    expect(st.boxCarryCount).toBeUndefined()

    // 门将稳守门线中路 (51.0, 0) 时，15m 持球不误判为 openGoal
    st.pos = { x: 37.5, y: 0.5 }
    opp.players[0].pos = { x: 51.0, y: 0 }
    const finish = (match as unknown as { finishingContext(p: PesPlayer, o: PesPlayer[]): unknown }).finishingContext(st, opp.players)
    const lv = (match as unknown as { analyzeBoxLanes(p: PesPlayer, o: PesPlayer[], f: unknown): { openGoal: boolean } }).analyzeBoxLanes(st, opp.players, finish)
    expect(lv.openGoal).toBe(false)

    // 累计满 3 次禁区内带球后不再触发 canAdvance，转为果断起脚
    st.boxCarryCount = 3
    giveBall(st)
    expect(decide(game, st.pid)?.type).toBe('shot')
  })

  it.each([1, -1] as const)('18. boxFinishingV2：低射门欲望在 11–16m 允许禁区内短距离做球，高射门欲望直接起脚（方向 %i）', (dir) => {
    const run = (shoot: -2 | 2) => {
      const ctx = setupBox(dir, 8305)
      ctx.st.prefs = { shoot, dribble: 0 }
      ctx.st.pos = { x: dir * 39.4, y: 1.5 }
      ctx.wing.pos = { x: dir * 37.6, y: -5.8 }
      ctx.opp.players[1].pos = { x: dir * 43.4, y: 1.5 }
      ctx.opp.players[2].pos = { x: dir * 40.9, y: 3.0 }
      ctx.cm.pos = { x: dir * 26.0, y: 8.0 }
      ctx.giveBall(ctx.st)
      const prevShots = ctx.match.events.filter((e) => e.type === 'shot').length
      const meta = decide(ctx.game, ctx.st.pid)
      const shotFired = ctx.match.events.filter((e) => e.type === 'shot').length > prevShots
      return { meta, shotFired, wingPid: ctx.wing.pid }
    }
    const low = run(-2)
    const high = run(2)
    expect(low.meta).toMatchObject({ type: 'pass', intended: low.wingPid })
    expect(high.shotFired).toBe(true)
    expect(['shot', 'blocked']).toContain(high.meta?.type)
  })
})
