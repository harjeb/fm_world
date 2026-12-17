import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { GOAL_Y } from '../src/game/match/team.ts'
import type { RoleId } from '../src/game/types.ts'
import { makeTeams, inputFor } from './helpers.ts'

const ST_ROLES: RoleId[] = ['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow']

function setup(seed = 7) {
  const { roster, lineup } = makeTeams()
  const engine = new MatchEngine({
    seed,
    home: inputFor(roster, lineup, 'home', 'Home'),
    away: inputFor(roster, lineup, 'away', 'Away'),
    knockout: false,
  })
  return { engine, anyEngine: engine as any, home: engine.state.teams[0], away: engine.state.teams[1] }
}

function place(team: { players: any[] }, slotId: string, x: number, y: number) {
  const player = team.players.find((item) => item.slotId === slotId)
  if (!player) throw new Error(`missing slot ${slotId}`)
  player.x = x
  player.y = y
  return player
}

function giveBall(engine: MatchEngine, carrier: any) {
  engine.state.ball = { x: carrier.x, y: carrier.y, ownerId: carrier.id, justReceived: false }
  engine.state.possession = carrier.side
}

function choice(kind: 'dribble' | 'pass' = 'dribble', point = { x: 55, y: 34 }) {
  return { kind, point, label: 'test', estimatedP: 0.9, successValue: 0, failureValue: 0, estimatedTime: 4 }
}

function attackTarget(engine: MatchEngine, attacker: any, carrier: any) {
  const anyEngine = engine as any
  const team = attacker.side === 'home' ? engine.state.teams[0] : engine.state.teams[1]
  const opp = attacker.side === 'home' ? engine.state.teams[1] : engine.state.teams[0]
  return anyEngine.desiredTarget(attacker, true, team, opp, carrier, choice(), null, new Map()) as { x: number; y: number }
}

function defenceTarget(engine: MatchEngine, defender: any, carrier: any, presser: string | null) {
  const anyEngine = engine as any
  const team = defender.side === 'home' ? engine.state.teams[0] : engine.state.teams[1]
  const opp = defender.side === 'home' ? engine.state.teams[1] : engine.state.teams[0]
  return anyEngine.desiredTarget(defender, false, team, opp, carrier, choice(), presser, new Map()) as { x: number; y: number }
}

/** 用 4-4-2 双前锋中的一个槽位验证指定职责，保持队友与对手位置固定。 */
function stScenario(role: RoleId, ballX: number, ballY = 34) {
  const { engine, home, away } = setup()
  const carrier = place(home, 'cml', ballX, ballY)
  carrier.role = 'cm_organizer'
  const st = place(home, 'stl', 70, 34)
  st.role = role
  // 对手防线压到 x≈76，门将 x=97。
  for (const player of away.players) {
    if (player.position === 'GK') continue
    player.x = player.position === 'ST' ? 60 : 76
    player.y = player.position === 'ST' ? 34 : 24 + (player.slotId.includes('b') && player.slotId.endsWith('r') ? 16 : 0)
  }
  place(away, 'gk', 97, 34)
  giveBall(engine, carrier)
  return { engine, home, away, carrier, st }
}

describe('比赛引擎职责行为差异回归', () => {
  it('进攻无球跑位：pitch 角色形状与引擎间距修正共同拉开 ST/SS 深度与宽度', () => {
    const targets = {} as Record<RoleId, { x: number; y: number }>
    for (const role of ST_ROLES) {
      const s = stScenario(role, 45)
      targets[role] = attackTarget(s.engine, s.st, s.carrier)
    }

    // 影锋回撤到防线与中场之间的空当最深；支点做墙居中；逼抢/终结前锋贴防线；跑位前锋冲在最后防线身后。
    expect(targets.ss_shadow.x).toBeLessThan(targets.st_target.x - 4)
    expect(targets.st_target.x).toBeLessThan(targets.st_pressing.x - 2)
    expect(targets.st_pressing.x).toBeLessThan(targets.st_finisher.x - 1)
    expect(targets.st_finisher.x).toBeLessThan(targets.st_runner.x - 2)

    const width = (role: RoleId) => Math.abs(targets[role].y - GOAL_Y)
    // 跑位前锋走肋部通道明显拉宽；支点/终结前锋居中。
    expect(width('st_runner')).toBeGreaterThan(width('st_finisher') + 4)
    expect(width('st_runner')).toBeGreaterThan(width('ss_shadow') + 4)
  })

  it('球在边路时影锋游弋到球侧接应，支点/终结前锋仍保持中路', () => {
    const targets = {} as Record<RoleId, { x: number; y: number }>
    for (const role of ST_ROLES) {
      const s = stScenario(role, 45, 10)
      targets[role] = attackTarget(s.engine, s.st, s.carrier)
    }
    const width = (role: RoleId, y: number) => Math.abs(y - GOAL_Y)
    const shadowY = targets.ss_shadow.y
    const targetY = targets.st_target.y
    const finisherY = targets.st_finisher.y
    // 影锋向球侧横向游弋，比支点和终结前锋更靠边路；支点/终结前锋留在中路走廊。
    expect(width('ss_shadow', shadowY)).toBeGreaterThan(width('st_target', targetY) + 3)
    expect(width('ss_shadow', shadowY)).toBeGreaterThan(width('st_finisher', finisherY) + 4)
    expect(width('st_target', targetY)).toBeLessThan(width('st_runner', targets.st_runner.y))
  })

  it('后场组织回撤：影锋比支点回撤更深，支点回撤到中场做墙，终结/跑位前锋留在高位', () => {
    const ballX = 30
    const t = (role: RoleId) => {
      const s = stScenario(role, ballX)
      return attackTarget(s.engine, s.st, s.carrier)
    }
    const finisher = t('st_finisher')
    const runner = t('st_runner')
    const target = t('st_target')
    const shadow = t('ss_shadow')
    expect(shadow.x).toBeLessThan(target.x - 6)
    expect(target.x).toBeLessThan(finisher.x - 12)
    expect(target.x).toBeLessThan(runner.x - 12)
    // 回撤时都保持在中路接应，不跑到底线/边线。
    expect(Math.abs(target.y - GOAL_Y)).toBeLessThan(8)
    expect(Math.abs(shadow.y - GOAL_Y)).toBeLessThan(14)
  })

  it('逼抢前锋在对方后场组织时成为第一压迫者，其他 ST 职责不抢中场/后卫的压迫任务', () => {
    const roles: RoleId[] = ['st_pressing', 'st_finisher', 'st_runner', 'st_target', 'ss_shadow']
    const picked = new Map<RoleId, string | null>()
    const pickedPositions = new Map<RoleId, string>()
    for (const role of roles) {
      const { engine, anyEngine, home, away } = setup()
      // 客队持球人在客队半场（高位压迫场景），主队中场距离也较近，检验职责偏好能否压过距离。
      const carrier = place(away, 'cml', 70, 34)
      carrier.role = 'cm_organizer'
      place(home, 'stl', 57, 34).role = role
      place(home, 'str', 58, 40)
      place(home, 'cml', 62, 33)
      place(home, 'cmr', 61, 40)
      place(home, 'lm', 52, 18)
      place(home, 'rm', 52, 50)
      for (const player of home.players) {
        if (player.position === 'CB' || player.position === 'GK' || player.slotId === 'lb' || player.slotId === 'rb') {
          player.x = 30
          player.y = player.y < 32 ? 20 : 44
        }
      }
      giveBall(engine, carrier)
      const presser = anyEngine.pickPresser(home, carrier) as string | null
      const presserPlayer = home.players.find((p) => p.id === presser)
      picked.set(role, presserPlayer?.slotId ?? null)
      pickedPositions.set(role, presserPlayer?.position ?? 'none')
    }
    // 逼抢前锋主动上抢，成为第一压迫者。
    expect(picked.get('st_pressing')).toBe('stl')
    // 其他 ST 职责把高位领抢让给中场/边路，不靠前锋当第一压迫点。
    for (const role of ['st_finisher', 'st_runner', 'st_target', 'ss_shadow'] as RoleId[]) {
      expect(picked.get(role)).not.toBe('stl')
      expect(['CM', 'W']).toContain(pickedPositions.get(role))
    }
  })

  it('防守无球站位：逼抢前锋顶在对方半场，影锋回收协防，终结/跑位前锋留作反击出口', () => {
    const defTarget = (role: RoleId) => {
      const { engine, home, away } = setup()
      const carrier = place(away, 'cml', 66, 34)
      carrier.role = 'cm_organizer'
      for (const player of away.players) {
        if (player === carrier || player.position === 'GK') continue
        player.x = 62
        player.y = player.y < 32 ? 22 : 46
      }
      place(away, 'gk', 95, 34)
      const st = place(home, 'stl', 56, 34)
      st.role = role
      giveBall(engine, carrier)
      return defenceTarget(engine, st, carrier, null)
    }
    const pressing = defTarget('st_pressing')
    const shadow = defTarget('ss_shadow')
    const finisher = defTarget('st_finisher')
    const runner = defTarget('st_runner')
    const target = defTarget('st_target')
    // 球在对方半场：逼抢前锋顶得最高，跑位前锋在其后等反击，终结前锋居中，影锋回收到中场线附近协防。
    expect(pressing.x).toBeGreaterThan(finisher.x + 5)
    expect(runner.x).toBeGreaterThan(finisher.x + 2)
    expect(target.x).toBeGreaterThan(shadow.x + 2)
    expect(shadow.x).toBeLessThan(finisher.x - 1)
    expect(pressing.y).not.toBe(finisher.y)
  })

  it('直塞落点：跑位前锋的直塞落点比支点更深，且角色默认偏好已接入引擎', () => {
    const { engine, anyEngine, home, away } = setup()
    const carrier = place(home, 'cml', 40, 34)
    const st = place(home, 'stl', 68, 34)
    for (const player of away.players) {
      if (player.position === 'GK') continue
      player.x = 70
      player.y = 30
    }
    giveBall(engine, carrier)
    st.role = 'st_runner'
    const runnerPoint = anyEngine.estimatedReceptionPoint(carrier, st, 'through') as { x: number; y: number }
    st.role = 'st_target'
    const targetPoint = anyEngine.estimatedReceptionPoint(carrier, st, 'through') as { x: number; y: number }
    expect(runnerPoint.x).toBeGreaterThan(targetPoint.x)

    // ROLE_PREFERENCE_BASELINE 不再是死数据：无槽位覆盖时也按职责默认偏好踢球。
    st.role = 'st_runner'
    expect(anyEngine.rolePreferences(st)).toMatchObject({ forwardRun: 1, runBehind: 1 })
    st.role = 'st_pressing'
    expect(anyEngine.rolePreferences(st)).toMatchObject({ press: 2, pressForward: 1 })
    st.role = 'st_target'
    expect(anyEngine.rolePreferences(st)).toMatchObject({ dribble: -1, holdUp: 1, aerialTarget: 1 })
    // 玩家显式覆盖仍优先于职责默认。
    st.actionPreferences = { shoot: 2 }
    expect(anyEngine.rolePreferences(st)).toMatchObject({ dribble: -1, shoot: 2 })
  })

  it('射手决策：禁区内的终结前锋比跑位前锋/支点更果断起脚，支点更倾向做球', () => {
    const scoreShootRate = (role: RoleId, x: number, y: number) => {
      let shots = 0
      let passes = 0
      const trials = 40
      for (let seed = 1; seed <= trials; seed++) {
        const { engine, anyEngine, home, away } = setup(seed)
        const carrier = place(home, 'stl', x, y)
        carrier.role = role
        // 禁区里放一个接应队友，让“自己射”与“做球”形成真实竞争。
        const mate = place(home, 'str', 86, 32)
        mate.role = 'st_runner'
        for (const player of home.players) {
          if (player === carrier || player === mate || player.position === 'GK') continue
          player.x = 45
          player.y = player.y < 32 ? 16 : 48
        }
        for (const player of away.players) {
          if (player.position === 'GK') continue
          player.x = 94
          player.y = 24
        }
        place(away, 'gk', 98, 34)
        giveBall(engine, carrier)
        const decision = anyEngine.chooseAction(home, away, carrier) as { choice: { kind: string } }
        if (decision.choice.kind === 'shoot') shots++
        if (decision.choice.kind === 'pass') passes++
      }
      return { shots: shots / trials, passes: passes / trials }
    }
    const finisherBox = scoreShootRate('st_finisher', 82, 34)
    const runnerBox = scoreShootRate('st_runner', 82, 34)
    const targetBox = scoreShootRate('st_target', 82, 34)
    expect(finisherBox.shots).toBeGreaterThan(runnerBox.shots)
    expect(finisherBox.shots).toBeGreaterThan(targetBox.shots)
    expect(finisherBox.shots).toBeGreaterThan(0.5)
    expect(targetBox.passes).toBeGreaterThan(finisherBox.passes)

    const finisherFar = scoreShootRate('st_finisher', 78, 34)
    const targetFar = scoreShootRate('st_target', 78, 34)
    expect(finisherFar.shots).toBeGreaterThan(targetFar.shots + 0.05)
    expect(targetFar.passes).toBeGreaterThan(finisherFar.passes)
  })
})
