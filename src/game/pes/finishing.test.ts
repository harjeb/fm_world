import { describe, expect, it } from 'vitest'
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
