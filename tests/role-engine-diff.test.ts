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
function stScenario(role: RoleId, ballX: number) {
  const { engine, home, away } = setup()
  const carrier = place(home, 'cml', ballX, 34)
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
  it('进攻无球跑位：五类 ST/SS 职责在同一球位下呈现不同深度与宽度', () => {
    const targets = {} as Record<RoleId, { x: number; y: number }>
    for (const role of ST_ROLES) {
      const s = stScenario(role, 52)
      targets[role] = attackTarget(s.engine, s.st, s.carrier)
    }

    // 支点回撤接应最深；影锋落在中场/防线之间；逼抢前锋回收到防线前；终结前锋贴防线居中；跑位前锋压到防线身后并拉边。
    expect(targets.st_target.x).toBeLessThan(targets.ss_shadow.x - 4)
    expect(targets.ss_shadow.x).toBeLessThan(targets.st_pressing.x - 2)
    expect(targets.st_pressing.x).toBeLessThan(targets.st_finisher.x - 1)
    expect(targets.st_finisher.x).toBeLessThan(targets.st_runner.x - 2)

    const width = (role: RoleId) => Math.abs(targets[role].y - GOAL_Y)
    expect(width('st_finisher')).toBeLessThan(width('st_target') + 2)
    expect(width('ss_shadow')).toBeGreaterThan(width('st_finisher') + 2)
    expect(width('st_runner')).toBeGreaterThan(width('st_finisher') + 8)
    expect(width('st_runner')).toBeGreaterThan(width('ss_shadow'))
  })

  it('后场组织回撤：支点比其他 ST 职责更深地回到中场，影锋回撤幅度介于支点与终结前锋之间', () => {
    const ballX = 30
    const finisher = (() => { const s = stScenario('st_finisher', ballX); return attackTarget(s.engine, s.st, s.carrier) })()
    const runner = (() => { const s = stScenario('st_runner', ballX); return attackTarget(s.engine, s.st, s.carrier) })()
    const target = (() => { const s = stScenario('st_target', ballX); return attackTarget(s.engine, s.st, s.carrier) })()
    const shadow = (() => { const s = stScenario('ss_shadow', ballX); return attackTarget(s.engine, s.st, s.carrier) })()
    // 后场球：支点回得最深，影锋也回撤但明显浅于支点，终结/跑位前锋留在高位。
    expect(target.x).toBeLessThan(shadow.x - 8)
    expect(shadow.x).toBeLessThan(finisher.x - 8)
    expect(shadow.x).toBeLessThan(runner.x - 8)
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
    // 球在对方半场：逼抢前锋前顶，影锋落回中场线附近协防，终结/跑位前锋仍在最前等反击。
    expect(pressing.x).toBeGreaterThan(shadow.x + 5)
    expect(shadow.x).toBeLessThan(finisher.x - 1)
    expect(runner.x).toBeGreaterThanOrEqual(finisher.x)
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
