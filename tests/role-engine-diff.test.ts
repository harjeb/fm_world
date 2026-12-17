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
      place(home, 'cml', 61, 33)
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

/** W/CM/CB/FB 职责专属偏好与引擎决策/站位行为差异回归。 */
describe('W/CM/CB/FB 职责引擎行为差异回归', () => {
  const widthFromCenter = (target: { y: number }) => Math.abs(target.y - GOAL_Y)

  function setup433(seed = 7) {
    const { roster, lineup } = makeTeams(200, '4-3-3')
    const engine = new MatchEngine({
      seed,
      home: inputFor(roster, lineup, 'home', 'Home'),
      away: inputFor(roster, lineup, 'away', 'Away'),
      knockout: false,
    })
    return { engine, anyEngine: engine as any, home: engine.state.teams[0], away: engine.state.teams[1] }
  }

  function attackScene(ballX: number, ballY: number, setupRole: (home: any, away: any) => any) {
    const { engine, home, away } = setup433()
    const carrier = place(home, 'cml', ballX, ballY)
    carrier.role = 'cm_organizer'
    for (const player of away.players) {
      if (player.position === 'GK') continue
      player.x = 82
      player.y = player.y < 32 ? 18 : 50
    }
    place(away, 'gk', 97, 34)
    const subject = setupRole(home, away)
    giveBall(engine, carrier)
    return { engine, home, away, carrier, subject, target: attackTarget(engine, subject, carrier) }
  }

  function defenceScene(ballX: number, ballY: number, slot: string, role: RoleId, presser: string | null = null) {
    const { engine, home, away } = setup433()
    const carrier = place(away, 'cml', ballX, ballY)
    carrier.role = 'cm_organizer'
    for (const player of away.players) {
      if (player === carrier || player.position === 'GK') continue
      player.x = 70
      player.y = player.y < 32 ? 18 : 50
    }
    place(away, 'gk', 95, 34)
    for (const player of home.players) {
      if (player.position === 'GK' || player.slotId === slot) continue
      player.x = 12
      player.y = player.y < 32 ? 16 : 52
    }
    const subject = place(home, slot, 34, ballY < GOAL_Y ? 12 : 52)
    subject.role = role
    giveBall(engine, carrier)
    return { engine, home, away, carrier, subject, target: defenceTarget(engine, subject, carrier, presser) }
  }

  it('职责默认偏好接入引擎：W/CM/CB/FB 专属键有默认档位，显式覆盖仍优先', () => {
    const { anyEngine, home } = setup433()
    const lw = place(home, 'lw', 60, 10)
    lw.role = 'w_inside'
    expect(anyEngine.rolePreferences(lw)).toMatchObject({ cutInside: 1, curlShot: 1, dribble: 1, cross: -1 })
    lw.role = 'w_wingback'
    expect(anyEngine.rolePreferences(lw)).toMatchObject({ forwardRun: 2, highOverlap: 1, cross: 1 })
    lw.role = 'w_wingback'
    lw.actionPreferences = { cross: -2, highOverlap: 0 }
    expect(anyEngine.rolePreferences(lw)).toMatchObject({ cross: -2 })
    expect(anyEngine.rolePreferences(lw).highOverlap).toBeUndefined()

    const cm = place(home, 'cm', 45, 34)
    cm.role = 'cm_mezzala'
    expect(anyEngine.rolePreferences(cm)).toMatchObject({ halfSpace: 1, forwardRun: 1, dribble: 1 })
    cm.role = 'cm_regista'
    expect(anyEngine.rolePreferences(cm)).toMatchObject({ tempoSwitch: 1, forwardRun: -1, passRisk: 1 })
    cm.role = 'cm_destroyer'
    expect(anyEngine.rolePreferences(cm)).toMatchObject({ screen: 1, press: 1, forwardRun: -1 })
    cm.role = 'cm_box2box'
    expect(anyEngine.rolePreferences(cm)).toMatchObject({ lateRun: 1, press: 1, forwardRun: 1 })

    const cb = place(home, 'cbl', 30, 28)
    cb.role = 'cb_ball'
    expect(anyEngine.rolePreferences(cb)).toMatchObject({ longSwitch: 1, passRisk: 1, dribble: 1 })
    cb.role = 'cb_stopper'
    expect(anyEngine.rolePreferences(cb)).toMatchObject({ stepUp: 1, press: 1, markTight: 1 })
    cb.role = 'cb_cover'
    expect(anyEngine.rolePreferences(cb)).toMatchObject({ sweepCover: 1, forwardRun: -1, press: -1 })
  })

  it('W 无球形状：内切边锋收窄进肋部，边锋贴边更深，翼卫套边深于边后卫，内收边卫留后', () => {
    const roles: RoleId[] = ['w_winger', 'w_support', 'w_inside', 'w_back', 'w_cover_back', 'w_wingback']
    const targets = new Map<RoleId, { x: number; y: number }>()
    for (const role of roles) {
      const scene = attackScene(55, 34, (home) => {
        const lw = place(home, 'lw', 58, 10)
        lw.role = role
        return lw
      })
      targets.set(role, scene.target)
    }
    const width = (role: RoleId) => widthFromCenter(targets.get(role)!)
    // 内切边锋比突击边路/边路接应更靠肋部；突击边路贴边；内收边卫最靠中路。
    expect(width('w_inside')).toBeLessThan(width('w_support') - 1)
    expect(width('w_winger')).toBeGreaterThan(width('w_inside') + 1.5)
    expect(width('w_cover_back')).toBeLessThan(width('w_winger') - 4)
    // 进攻翼卫套边压上比普通边后卫更深，内收边卫留后最深。
    expect(targets.get('w_wingback')!.x).toBeGreaterThan(targets.get('w_back')!.x + 1.5)
    expect(targets.get('w_wingback')!.x).toBeGreaterThan(targets.get('w_support')!.x + 2)
    expect(targets.get('w_cover_back')!.x).toBeLessThan(targets.get('w_back')!.x - 2)
  })

  it('CM 无球形状：肋部前腰拉向半空间并后插，前插中场更深，节拍器拖后，防守中场屏障中路', () => {
    const attackX = (role: RoleId) =>
      attackScene(70, 34, (home) => {
        const cm = place(home, 'cm', 58, 32)
        cm.role = role
        return cm
      })
    const mezzala = attackX('cm_mezzala')
    const box2box = attackX('cm_box2box')
    const regista = attackX('cm_regista')
    const destroyer = attackX('cm_destroyer')
    const organizer = attackX('cm_organizer')
    // 肋部前腰明显偏离中路，落在半空间。
    expect(widthFromCenter(mezzala.target)).toBeGreaterThan(widthFromCenter(organizer.target) + 4)
    expect(widthFromCenter(mezzala.target)).toBeGreaterThan(9)
    // 球进前场：肋部前腰与后插中场都压到节拍器/防守中场身前。
    expect(box2box.target.x).toBeGreaterThan(regista.target.x + 8)
    expect(box2box.target.x).toBeGreaterThan(destroyer.target.x + 4)
    expect(mezzala.target.x).toBeGreaterThan(regista.target.x + 8)
    expect(regista.target.x).toBeLessThan(organizer.target.x + 2)

    // 防守时 screen 让防守中场留在中路屏障，不被球拉到边路。
    const destroyerDef = defenceScene(35, 8, 'cm', 'cm_destroyer')
    const box2boxDef = defenceScene(35, 8, 'cm', 'cm_box2box')
    expect(Math.abs(destroyerDef.target.y - GOAL_Y)).toBeLessThan(Math.abs(box2boxDef.target.y - GOAL_Y) - 1)
  })

  it('CB 职责：上抢中卫更靠前且优先成为压迫者，拖后中卫更深，出球中卫控球时前提', () => {
    const stopperDef = defenceScene(35, 34, 'cbl', 'cb_stopper')
    const coverDef = defenceScene(35, 34, 'cbl', 'cb_cover')
    expect(stopperDef.target.x).toBeGreaterThan(coverDef.target.x + 1.5)

    // 条件对等（两名中卫与持球人距离一致）时，上抢中卫因 stepUp/press 偏好被选为第一压迫者。
    const { engine, home, away, anyEngine } = setup433()
    const carrier = place(away, 'cml', 38, 34)
    carrier.role = 'cm_organizer'
    for (const player of away.players) {
      if (player === carrier || player.position === 'GK') continue
      player.x = 75
      player.y = player.y < 32 ? 16 : 52
    }
    place(away, 'gk', 96, 34)
    const stopper = place(home, 'cbl', 34, 29)
    stopper.role = 'cb_stopper'
    const cover = place(home, 'cbr', 34, 39)
    cover.role = 'cb_cover'
    for (const player of home.players) {
      if (player === stopper || player === cover || player.position === 'GK') continue
      player.x = 8
      player.y = player.y < 32 ? 12 : 56
    }
    giveBall(engine, carrier)
    expect(anyEngine.pickPresser(home, carrier)).toBe(stopper.id)

    const ballDef = attackScene(55, 34, (home) => {
      const cb = place(home, 'cbl', 30, 28)
      cb.role = 'cb_ball'
      return cb
    })
    const coverAtt = attackScene(55, 34, (home) => {
      const cb = place(home, 'cbl', 30, 28)
      cb.role = 'cb_cover'
      return cb
    })
    expect(ballDef.target.x).toBeGreaterThan(coverAtt.target.x + 1.5)
  })

  it('cb_ball 出球中卫更倾向长传转移与向前推进，cb_cover 稳健短传', () => {
    const tally = (role: RoleId) => {
      let longPasses = 0
      let passes = 0
      for (let seed = 1; seed <= 40; seed++) {
        const { engine, anyEngine, home, away } = setup433(seed)
        const carrier = place(home, 'cbl', 45, 34)
        carrier.role = role
        const wide = place(home, 'rw', 78, 8)
        wide.role = 'w_winger'
        const short = place(home, 'cm', 50, 34)
        short.role = 'cm_organizer'
        for (const player of home.players) {
          if (player === carrier || player === wide || player === short || player.position === 'GK') continue
          player.x = 25
          player.y = player.y < 32 ? 16 : 52
        }
        for (const player of away.players) {
          if (player.position === 'GK') continue
          player.x = 95
          player.y = player.y < 32 ? 14 : 54
        }
        place(away, 'gk', 99, 34)
        giveBall(engine, carrier)
        const decision = anyEngine.chooseAction(home, away, carrier) as { choice: { kind: string; type?: string } }
        if (decision.choice.kind === 'pass') {
          passes++
          if (decision.choice.type === 'long') longPasses++
        }
      }
      return { longPasses, passes }
    }
    const ball = tally('cb_ball')
    const cover = tally('cb_cover')
    expect(ball.longPasses).toBeGreaterThan(cover.longPasses)
    expect(ball.longPasses).toBeGreaterThan(2)
  })

  it('FB 职责：翼卫套边压上、内收边卫收中留后，边路接应回追比边锋更深', () => {
    const fbTargets = new Map<RoleId, { x: number; y: number }>()
    for (const role of ['w_back', 'w_cover_back', 'w_wingback'] as RoleId[]) {
      const scene = attackScene(55, 20, (home) => {
        const lb = place(home, 'lb', 30, 10)
        lb.role = role
        return lb
      })
      fbTargets.set(role, scene.target)
    }
    const width = (role: RoleId) => widthFromCenter(fbTargets.get(role)!)
    expect(fbTargets.get('w_wingback')!.x).toBeGreaterThan(fbTargets.get('w_back')!.x + 1.5)
    expect(width('w_cover_back')).toBeLessThan(width('w_back') - 2)
    expect(fbTargets.get('w_cover_back')!.x).toBeLessThan(fbTargets.get('w_wingback')!.x - 2)

    // trackBack 偏好：边路接应回防落位比突击边路更深。
    const supportDef = defenceScene(45, 20, 'lw', 'w_support')
    const wingerDef = defenceScene(45, 20, 'lw', 'w_winger')
    expect(supportDef.target.x).toBeLessThan(wingerDef.target.x - 1.5)
  })

  it('w_inside 持球更爱向肋部内切，w_winger 更爱沿边线向前下底', () => {
    const sample = (role: RoleId) => {
      let cutInside = 0
      let forwardWide = 0
      let dribbles = 0
      const trials = 30
      for (let seed = 1; seed <= trials; seed++) {
        const { engine, anyEngine, home, away } = setup433(seed)
        const carrier = place(home, 'lw', 55, 10)
        carrier.role = role
        for (const player of home.players) {
          if (player === carrier || player.position === 'GK') continue
          player.x = 35
          player.y = player.y < 32 ? 18 : 48
        }
        for (const player of away.players) {
          if (player.position === 'GK') continue
          player.x = 88
          player.y = player.y < 32 ? 14 : 54
        }
        place(away, 'gk', 98, 34)
        giveBall(engine, carrier)
        const decision = anyEngine.chooseAction(home, away, carrier) as { choice: { kind: string; point: { x: number; y: number } } }
        if (decision.choice.kind !== 'dribble') continue
        dribbles++
        const startWidth = Math.abs(carrier.y - GOAL_Y)
        const endWidth = Math.abs(decision.choice.point.y - GOAL_Y)
        if (endWidth <= startWidth - 3) cutInside++
        if (decision.choice.point.x > carrier.x + 3 && endWidth >= startWidth - 1) forwardWide++
      }
      return { cutInside: cutInside / trials, forwardWide: forwardWide / trials, dribbles }
    }
    const inside = sample('w_inside')
    const winger = sample('w_winger')
    expect(inside.cutInside).toBeGreaterThan(winger.cutInside + 0.08)
    expect(winger.forwardWide).toBeGreaterThan(inside.forwardWide)
  })

  it('cm_destroyer 更愿意跨步上抢持球人：持球对抗时优先成为防守者', () => {
    const duel = (role: RoleId | null) => {
      const { engine, anyEngine, home, away } = setup433()
      const carrier = place(home, 'cm', 50, 34)
      carrier.role = 'cm_box2box'
      const cb = place(away, 'cbl', 52, 34)
      cb.role = 'cb_cover'
      const mid = place(away, 'cm', 53, 35)
      mid.role = role ?? 'cm_box2box'
      for (const player of away.players) {
        if (player === cb || player === mid || player.position === 'GK') continue
        player.x = 85
        player.y = player.y < 32 ? 16 : 52
      }
      place(away, 'gk', 97, 34)
      for (const player of home.players) {
        if (player === carrier || player.position === 'GK') continue
        player.x = 25
        player.y = player.y < 32 ? 18 : 50
      }
      giveBall(engine, carrier)
      anyEngine.resolveDribble(home, away, carrier, choice('dribble', { x: 52, y: 34 }), 4)
      return { destroyerAttempts: mid.stats.tackleAttempts, cbAttempts: cb.stats.tackleAttempts }
    }
    const destroyer = duel('cm_destroyer')
    expect(destroyer.destroyerAttempts).toBeGreaterThan(0)
    expect(destroyer.cbAttempts).toBe(0)
    const control = duel(null)
    expect(control.cbAttempts).toBeGreaterThan(0)
    expect(control.destroyerAttempts).toBe(0)
  })

  it('rebalanceV2 下远处 cm_destroyer 不会覆盖贴身防守者导致持球人白嫖过人', () => {
    const { roster, lineup } = makeTeams(200, '4-3-3')
    const engine = new MatchEngine({
      seed: 11,
      home: inputFor(roster, lineup, 'home', 'Home'),
      away: inputFor(roster, lineup, 'away', 'Away'),
      knockout: false,
      rebalanceV2: true,
    })
    const anyEngine = engine as any
    const home = engine.state.teams[0]
    const away = engine.state.teams[1]
    const carrier = place(home, 'cm', 50, 34)
    carrier.role = 'cm_box2box'
    const cb = place(away, 'cbl', 53, 34) // 3m 贴身防守者
    cb.role = 'cb_cover'
    const destroyer = place(away, 'cm', 60, 34) // 10m 外的防守中场
    destroyer.role = 'cm_destroyer'
    for (const player of away.players) {
      if (player === cb || player === destroyer || player.position === 'GK') continue
      player.x = 88
      player.y = player.y < 32 ? 14 : 54
    }
    place(away, 'gk', 97, 34)
    giveBall(engine, carrier)
    anyEngine.resolveDribble(home, away, carrier, choice('dribble', { x: 52, y: 34 }), 4)
    expect(cb.stats.tackleAttempts).toBe(1)
    expect(destroyer.stats.tackleAttempts).toBe(0)
  })
})
