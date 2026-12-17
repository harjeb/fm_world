import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { makeTeams, inputFor } from './helpers.ts'

type Side = 'home' | 'away'

function setup(seed = 7) {
  const { roster, lineup } = makeTeams()
  const engine = new MatchEngine({
    seed,
    home: inputFor(roster, lineup, 'home', 'Home'),
    away: inputFor(roster, lineup, 'away', 'Away'),
    knockout: false,
  })
  return {
    engine,
    anyEngine: engine as any,
    home: engine.state.teams[0],
    away: engine.state.teams[1],
  }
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

function choice(kind: 'dribble' | 'pass' = 'dribble', point = { x: 35, y: 34 }) {
  return {
    kind,
    point,
    label: 'test',
    estimatedP: 0.9,
    successValue: 0,
    failureValue: 0,
    estimatedTime: 4,
  }
}

function defenceTarget(engine: MatchEngine, defender: any, carrier: any, selected = choice()) {
  const { anyEngine, home, away } = { anyEngine: engine as any, home: engine.state.teams[0], away: engine.state.teams[1] }
  const team = defender.side === 'home' ? home : away
  const opp = defender.side === 'home' ? away : home
  const presser = anyEngine.pickPresser(team, carrier) as string | null
  const marking = anyEngine.buildMarking(team, opp) as Map<string, string>
  const target = anyEngine.desiredTarget(defender, false, team, opp, carrier, selected, presser, marking)
  return { target: target as { x: number; y: number }, presser, marking }
}

function attackTarget(engine: MatchEngine, attacker: any, carrier: any, selected = choice()) {
  const { anyEngine, home, away } = { anyEngine: engine as any, home: engine.state.teams[0], away: engine.state.teams[1] }
  const team = attacker.side === 'home' ? home : away
  const opp = attacker.side === 'home' ? away : home
  const target = anyEngine.desiredTarget(attacker, true, team, opp, carrier, selected, null, new Map())
  return target as { x: number; y: number }
}

function slotLabel(team: { players: any[] }, id: string) {
  return team.players.find((player) => player.id === id)?.slotId ?? id
}

describe('比赛引擎决策逻辑真实性回归', () => {
  it('(a) 对方前锋从中路插入禁区形成单刀时，两侧边后卫内收补位而不是死贴边线', () => {
    const { engine, home, away } = setup()
    // 客队主攻主队球门 x=0：前锋已插到禁区弧顶前的中路空当，持球人在身后准备送直塞。
    const carrier = place(away, 'cml', 36, 34)
    const runner = place(away, 'stl', 20, 34)
    const lb = place(home, 'lb', 27, 8)
    const rb = place(home, 'rb', 27, 60)
    place(home, 'cbl', 24, 29)
    place(home, 'cbr', 24, 39)
    for (const player of away.players) {
      if (player === carrier || player === runner || player.position === 'GK') continue
      player.x = 65
      player.y = player.y < 34 ? 18 : 50
    }
    giveBall(engine, carrier)

    const lbTarget = defenceTarget(engine, lb, carrier).target
    const rbTarget = defenceTarget(engine, rb, carrier).target
    // 边后卫不再停在 y≈8 / y≈60 的边线位置，而是收进中路 34 附近的保护通道（与站位层内收标准一致：距中路 <=14 米）。
    for (const target of [lbTarget, rbTarget]) {
      expect(Math.abs(target.y - 34)).toBeLessThanOrEqual(14)
      // 而且必须回收到跑动者身后（球门一侧），而不是只看球。
      expect(target.x).toBeLessThan(runner.x)
    }
    // 旧行为：两人几乎仍贴着边线（|y-34| 约 15~18，x 约 24）。
    expect(Math.abs(lbTarget.y - 34)).toBeLessThan(Math.abs(8 - 34) - 10)
    expect(Math.abs(rbTarget.y - 34)).toBeLessThan(Math.abs(60 - 34) - 10)
  })

  it('对方没有中路渗透威胁时，边后卫保持宽度，不会无脑内收', () => {
    const { engine, home, away } = setup()
    // 客队在后场倒脚，没有进入主队半场的中路前锋。
    const carrier = place(away, 'cml', 78, 34)
    for (const player of away.players) {
      if (player === carrier || player.position === 'GK') continue
      player.x = 80
      player.y = player.y < 34 ? 20 : 48
    }
    const lb = place(home, 'lb', 27, 8)
    const rb = place(home, 'rb', 27, 60)
    place(home, 'cbl', 24, 29)
    place(home, 'cbr', 24, 39)
    giveBall(engine, carrier)

    const lbTarget = defenceTarget(engine, lb, carrier).target
    const rbTarget = defenceTarget(engine, rb, carrier).target
    expect(lbTarget.y).toBeLessThan(22)
    expect(rbTarget.y).toBeGreaterThan(46)
  })

  it('(b) 中路渗透时盯人优先级正确：中卫认领中路前锋、持球人只由压迫者上抢', () => {
    const { engine, home, away, anyEngine } = setup()
    const carrier = place(away, 'cml', 41, 34)
    const runner = place(away, 'stl', 20, 34)
    const cbl = place(home, 'cbl', 32, 30)
    const cbr = place(home, 'cbr', 32, 40)
    cbl.role = 'cb_cover'
    cbr.role = 'cb_stopper'
    const lb = place(home, 'lb', 28, 8)
    const rb = place(home, 'rb', 28, 60)
    // 只有中场靠近持球人，中卫必须留在覆盖位置。
    const cm = place(home, 'cml', 42, 26)
    for (const player of home.players) {
      if (player === cm || player.position === 'CB' || player.slotId === 'lb' || player.slotId === 'rb' || player.position === 'GK') continue
      player.x = 70
      player.y = 34
    }
    for (const player of away.players) {
      if (player === carrier || player === runner || player.position === 'GK') continue
      player.x = 66
      player.y = player.y < 34 ? 16 : 52
    }
    giveBall(engine, carrier)

    const presser = anyEngine.pickPresser(home, carrier) as string | null
    expect(presser).toBe(cm.id)
    const marking = anyEngine.buildMarking(home, away) as Map<string, string>
    // 中路单刀由中卫认领；边后卫可以回收到同一跑动者身后协防（cover），但不能再把中卫的盯人抢空。
    expect([cbl.id, cbr.id].some((id) => marking.get(id) === runner.id)).toBe(true)
    // 持球人由压迫者处理，其他人不重复盯防持球人。
    expect([...marking.values()]).not.toContain(carrier.id)

    const coverTargets = [cbl, cbr].map((cb) => defenceTarget(engine, cb, carrier).target)
    for (const target of coverTargets) {
      // 中卫保持在中路、留在持球人与球门之间，不跟着持球人扑到 x≈41。
      expect(Math.abs(target.y - 34)).toBeLessThanOrEqual(14)
      expect(target.x).toBeLessThan(carrier.x - 5)
    }
    // 至少一名中卫（拖后/覆盖者）回收到跑动者球门侧。
    expect(Math.min(...coverTargets.map((target) => target.x))).toBeLessThan(runner.x)
    // 边后卫同时内收保护。
    expect(Math.abs(defenceTarget(engine, lb, carrier).target.y - 34)).toBeLessThanOrEqual(14)
    expect(Math.abs(defenceTarget(engine, rb, carrier).target.y - 34)).toBeLessThanOrEqual(14)
  })

  it('对方有中路身后威胁时，中卫不抢持球人，压迫任务交给位置更合适的中场', () => {
    const { engine, home, away, anyEngine } = setup()
    const carrier = place(away, 'cml', 41, 34)
    place(away, 'stl', 20, 34)
    place(home, 'cbl', 32, 30)
    place(home, 'cbr', 32, 40)
    place(home, 'lb', 28, 8)
    place(home, 'rb', 28, 60)
    const cm = place(home, 'cml', 42, 26)
    for (const player of home.players) {
      if (player === cm || player.position === 'CB' || player.slotId === 'lb' || player.slotId === 'rb' || player.position === 'GK') continue
      player.x = 70
      player.y = 34
    }
    giveBall(engine, carrier)
    const presser = anyEngine.pickPresser(home, carrier) as string | null
    expect(presser).toBe(cm.id)
    expect(home.players.find((player) => player.id === presser)?.position).toBe('CM')
  })

  it('(b2) 对方前锋回撤到中场时由中场跟防，中卫不被拉出防线', () => {
    const { engine, home, away, anyEngine } = setup()
    const carrier = place(away, 'cml', 62, 34)
    const dropper = place(away, 'str', 55, 34)
    const cbl = place(home, 'cbl', 24, 29)
    const cbr = place(home, 'cbr', 24, 39)
    place(home, 'lb', 24, 8)
    place(home, 'rb', 24, 60)
    const cm = place(home, 'cml', 45, 34)
    place(home, 'cmr', 50, 40)
    giveBall(engine, carrier)

    const marking = anyEngine.buildMarking(home, away) as Map<string, string>
    expect(home.players.some((player) => player.position === 'CM' && marking.get(player.id) === dropper.id)).toBe(true)
    expect(marking.get(cbl.id)).not.toBe(dropper.id)
    expect(marking.get(cbr.id)).not.toBe(dropper.id)

    const cbTargets = [cbl, cbr].map((cb) => defenceTarget(engine, cb, carrier).target)
    for (const target of cbTargets) {
      // 中卫留在后场防线附近（x < 35），不会被回撤到 x=55 的前锋带出去。
      expect(target.x).toBeLessThan(35)
    }
  })

  it('直塞触发与落点：普通向前接应不算直塞，打到防线身后的跑动者才算，且落点在防线身后不送出底线', () => {
    const { engine, home, away, anyEngine } = setup()
    const carrier = place(home, 'cml', 40, 34)
    const targetMan = place(home, 'stl', 54, 34)
    const runner = place(home, 'str', 68, 34)
    for (const player of away.players) {
      if (player.position === 'GK') continue
      player.x = 72
      player.y = player.slotId === 'lb' ? 10 : player.slotId === 'rb' ? 58 : 30
    }
    place(away, 'gk', 96, 34)

    // 向前 14 米的支点接应：不是直塞。
    expect(anyEngine.passTypeFor(carrier, targetMan, away)).toBe('short')
    // 防线肩部的跑动者：直塞。
    expect(anyEngine.passTypeFor(carrier, runner, away)).toBe('through')
    const point = anyEngine.estimatedReceptionPoint(carrier, runner, 'through')
    expect(point.x).toBeGreaterThan(72) // 打到防线身后
    expect(point.x).toBeLessThanOrEqual(92) // 不直接送出底线
    expect(Math.abs(point.y - 34)).toBeLessThan(6)
    // 已经明显越过防线的接应点不再标记为直塞（会按长传处理）。
    const beyond = place(home, 'stl', 80, 34)
    expect(anyEngine.passTypeFor(carrier, beyond, away)).toBe('long')
  })

  it('前锋跑位：支点/影锋在后场组织时回撤到中场接应，跑位前锋保持高位且目标随球平滑推进', () => {
    const { engine, home, away } = setup()
    const carrier = place(home, 'cml', 25, 34)
    const stTarget = place(home, 'str', 50, 34)
    stTarget.role = 'st_target'
    const stRunner = place(home, 'stl', 60, 34)
    stRunner.role = 'st_runner'
    for (const player of away.players) {
      if (player.position === 'GK') continue
      player.x = 72
      player.y = player.position === 'CB' ? 30 : 20
    }
    giveBall(engine, carrier)

    const dropTarget = attackTarget(engine, stTarget, carrier)
    // 支点前锋回撤到中场（球 x=25，目标落在 34~56 的接应区间），不退出本方三区之外过深。
    expect(dropTarget.x).toBeGreaterThan(30)
    expect(dropTarget.x).toBeLessThan(58)
    expect(Math.abs(dropTarget.y - 34)).toBeLessThan(8)

    // 跑位前锋在后场组织时留在高位作为纵深出口，不被拽回中场。
    const runnerTarget = attackTarget(engine, stRunner, carrier)
    expect(runnerTarget.x).toBeGreaterThan(65)
    expect(runnerTarget.x).toBeLessThan(92)

    // 球连续推进时目标平滑前移，不出现旧的 18~21 米回撤跳变。
    let previous = runnerTarget.x
    for (const ballX of [30, 36, 42, 48, 54, 60, 65]) {
      carrier.x = ballX
      giveBall(engine, carrier)
      const next = attackTarget(engine, stRunner, carrier).x
      expect(next).toBeGreaterThanOrEqual(previous - 1)
      expect(Math.abs(next - previous)).toBeLessThan(8)
      previous = next
    }
    expect(previous).toBeGreaterThan(75)
    expect(previous).toBeLessThanOrEqual(92)
  })

  it('整场仿真回归：对方在中路渗透时，边后卫目标位置持续内收', () => {
    const { roster, lineup } = makeTeams()
    const home = inputFor(roster, lineup, 'home', 'Home')
    const away = inputFor(roster, lineup, 'away', 'Away')
    const distances: number[] = []
    let samples = 0
    for (const seed of [1, 2]) {
      const engine = new MatchEngine({ seed, home, away, knockout: false, offside: true, rulesVersion: 3, durationSeconds: 900 })
      while (!engine.state.finished) {
        engine.advanceTo(engine.state.clock + 0.5)
        const state = engine.state
        const action = state.action
        if (!action?.targets) continue
        for (const team of state.teams) {
          if (team.side === state.possession) continue
          const oppSide: Side = team.side === 'home' ? 'away' : 'home'
          const opp = state.teams.find((item) => item.side === oppSide)!
          // 从防守方球门量起的距离：越小越接近本方球门。
          const goalDist = (point: { x: number }) => (team.side === 'home' ? point.x : 100 - point.x)
          if (goalDist(state.ball) > 48) continue // 球还没进入防守方半场，不构成渗透威胁
          const central = opp.players.filter(
            (player) => player.onPitch && player.position !== 'GK' && Math.abs(player.y - 34) <= 14 && goalDist(player) < 46,
          )
          if (!central.length) continue
          const fullbacks = team.players.filter(
            (player) => player.onPitch && (player.slotId === 'lb' || player.slotId === 'rb' || player.slotId === 'lwb' || player.slotId === 'rwb'),
          )
          for (const fb of fullbacks) {
            if (action.presserId === fb.id) continue
            const target = action.targets[fb.id]
            if (!target) continue
            samples++
            distances.push(Math.abs(target.y - 34))
          }
        }
      }
    }
    expect(samples).toBeGreaterThan(200)
    distances.sort((a, b) => a - b)
    const median = distances[Math.floor(distances.length / 2)]
    const tuckedRate = distances.filter((distance) => distance < 14).length / distances.length
    // 旧行为：边后卫目标 y 基本停在约 16 / 49（距中路 15~18 米），中位超过 16 米。
    expect(median).toBeLessThan(14)
    expect(tuckedRate).toBeGreaterThan(0.5)
  })

  it('本方防守三区内最近中卫不被误罚，优先作为第一上抢者而不是把任务让给更远的边后卫', () => {
    const { roster, lineup } = makeTeams()
    const engine = new MatchEngine({
      seed: 19,
      home: inputFor(roster, lineup, 'home', 'Home'),
      away: inputFor(roster, lineup, 'away', 'Away'),
      knockout: false,
      offside: true,
      rulesVersion: 3,
      durationSeconds: 900,
    })
    const home = engine.state.teams[0]
    const away = engine.state.teams[1]
    const carrier = away.players.find((p) => p.slotId === 'stl')!
    carrier.x = 24
    carrier.y = 34
    for (const p of away.players) {
      if (p.id === carrier.id || p.position === 'GK') continue
      p.x = 58
      p.y = 34
    }
    const cbl = home.players.find((p) => p.slotId === 'cbl')!
    const lb = home.players.find((p) => p.slotId === 'lb')!
    cbl.x = 21
    cbl.y = 34
    lb.x = 21
    lb.y = 26
    for (const p of home.players) {
      if (p.id === cbl.id || p.id === lb.id || p.position === 'GK') continue
      p.x = 45
      p.y = 50
    }
    engine.state.ball.x = carrier.x
    engine.state.ball.y = carrier.y
    engine.state.ball.ownerId = carrier.id
    engine.state.possession = 'away'

    const presserId = (engine as unknown as { pickPresser: (t: typeof home, c: typeof carrier) => string | null }).pickPresser(home, carrier)
    expect(presserId).toBe(cbl.id)
  })
})
