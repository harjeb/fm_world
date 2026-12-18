import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { styleByRevision, legacyTacticsFromInstructions } from '../src/game/pes/tactics.ts'
import { assignDefensiveRoles, buildDefensiveMarking, isFullback } from '../src/game/match/tactical-counters.ts'
import { progressOf } from '../src/game/match/pitch.ts'
import { GOAL_Y, PITCH_LENGTH } from '../src/game/match/team.ts'
import { makeTeams, inputFor } from './helpers.ts'
import type { MatchPlayerState, MatchTeamState } from '../src/game/match/types.ts'
import type { FormationId } from '../src/game/types.ts'

function makeEngine(homeFormation: FormationId = '4-3-3', awayFormation: FormationId = '4-3-3', seed = 41) {
  const homeTeams = makeTeams(200, homeFormation)
  const awayTeams = makeTeams(200, awayFormation)
  return new MatchEngine({
    seed,
    home: inputFor(homeTeams.roster, homeTeams.lineup, 'home', 'Home'),
    away: inputFor(awayTeams.roster, awayTeams.lineup, 'away', 'Away'),
    knockout: false,
    rulesVersion: 2,
  })
}

function bySlot(team: MatchTeamState, slotId: string): MatchPlayerState {
  const player = team.players.find((p) => p.onPitch && p.slotId === slotId)
  if (!player) throw new Error(`missing on-pitch slot ${slotId}`)
  return player
}

function place(player: MatchPlayerState, x: number, y: number) {
  player.x = x
  player.y = y
}

/** 摆好 4-3-3 的常规站位：主队守 x=0 球门，客队进攻 -x 方向。 */
function standardShape(engine: MatchEngine) {
  const [home, away] = engine.state.teams
  place(bySlot(home, 'gk'), 4, GOAL_Y)
  place(bySlot(home, 'lb'), 32, 6)
  place(bySlot(home, 'cbl'), 32, 26)
  place(bySlot(home, 'cbr'), 32, 38)
  place(bySlot(home, 'rb'), 32, 58)
  place(bySlot(home, 'cml'), 44, 26)
  place(bySlot(home, 'cm'), 44, 32)
  place(bySlot(home, 'cmr'), 44, 38)
  place(bySlot(home, 'lw'), 70, 10)
  place(bySlot(home, 'st'), 80, 32)
  place(bySlot(home, 'rw'), 70, 54)
  place(bySlot(away, 'gk'), 97, GOAL_Y)
  place(bySlot(away, 'lb'), 82, 8)
  place(bySlot(away, 'cbl'), 82, 26)
  place(bySlot(away, 'cbr'), 82, 38)
  place(bySlot(away, 'rb'), 82, 56)
  place(bySlot(away, 'cml'), 66, 26)
  place(bySlot(away, 'cm'), 66, 32)
  place(bySlot(away, 'cmr'), 66, 38)
  place(bySlot(away, 'lw'), 50, 6)
  place(bySlot(away, 'st'), 60, 32)
  place(bySlot(away, 'rw'), 50, 54)
  return { home, away }
}

describe('防守职责分配：边后卫内收、中卫/自由人保护、跑动者回追', () => {
  it('对方前锋插入防线身后形成单刀时：中卫回追，最近边后卫内收保护且不再滞留边线', () => {
    const engine = makeEngine()
    const { home, away } = standardShape(engine)
    const st = bySlot(away, 'st')
    place(st, 16, 28) // 客队中锋插到主队中卫线（x=32）身后

    const roles = assignDefensiveRoles(home, away)
    const cbAssignments = home.players.filter((p) => p.onPitch && p.position === 'CB').map((p) => roles.get(p.id)!)
    const runnerMarks = cbAssignments.filter((a) => a.markId === st.id)
    expect(runnerMarks).toHaveLength(1)
    expect(runnerMarks[0].responsibility).toBe('track')
    // 另一名中卫留作保护/自由人，不被拉去盯中场。
    for (const a of cbAssignments.filter((item) => item.markId !== st.id)) {
      expect(a.markId).toBeNull()
      expect(['cover', 'spare']).toContain(a.responsibility)
    }

    const lb = bySlot(home, 'lb')
    const lbRole = roles.get(lb.id)!
    expect(lbRole.markId).toBe(st.id)
    expect(['cover', 'track']).toContain(lbRole.responsibility)
    // 边路威胁仍在，但边后卫优先收进中路保护单刀跑动者。
    expect(lbRole.markId).not.toBe(bySlot(away, 'lw').id)

    const marking = buildDefensiveMarking(home, away)
    expect(marking.get(lb.id)).toBe(st.id)
    expect([...marking.keys()].every((id) => {
      const p = home.players.find((q) => q.id === id)!
      return p.position === 'CB' || p.position === 'CM' || isFullback(p)
    })).toBe(true)
  })

  it('三中卫对单前锋：只派一名中卫上抢，其余中卫拖后保护/自由人，中场负责对方中场', () => {
    const engine = makeEngine('3-5-2', '4-3-3')
    const [home, away] = engine.state.teams
    place(bySlot(home, 'gk'), 4, GOAL_Y)
    place(bySlot(home, 'cbl'), 32, 20)
    place(bySlot(home, 'cbc'), 32, 32)
    place(bySlot(home, 'cbr'), 32, 44)
    place(bySlot(home, 'lwb'), 34, 6)
    place(bySlot(home, 'rwb'), 34, 58)
    place(bySlot(home, 'cml'), 44, 20)
    place(bySlot(home, 'cm'), 44, 32)
    place(bySlot(home, 'cmr'), 44, 44)
    place(bySlot(home, 'stl'), 80, 28)
    place(bySlot(home, 'str'), 80, 36)
    place(bySlot(away, 'gk'), 97, GOAL_Y)
    place(bySlot(away, 'st'), 22, 32)
    place(bySlot(away, 'lw'), 42, 6)
    place(bySlot(away, 'rw'), 42, 58)
    place(bySlot(away, 'cml'), 48, 26)
    place(bySlot(away, 'cm'), 48, 32)
    place(bySlot(away, 'cmr'), 48, 38)
    for (const slot of ['lb', 'cbl', 'cbr', 'rb']) place(bySlot(away, slot), 80, 20 + 8 * ['lb', 'cbl', 'cbr', 'rb'].indexOf(slot))

    const roles = assignDefensiveRoles(home, away)
    const st = bySlot(away, 'st')
    const awayCm = bySlot(away, 'cm')
    const cbs = home.players.filter((p) => p.onPitch && p.position === 'CB')
    const cbRoles = cbs.map((p) => roles.get(p.id)!)
    expect(cbRoles.filter((a) => a.markId === st.id)).toHaveLength(1)
    expect(cbRoles.filter((a) => a.markId === awayCm.id)).toHaveLength(0)
    const spare = cbRoles.filter((a) => a.markId !== st.id)
    expect(spare.length).toBeGreaterThanOrEqual(2)
    for (const a of spare) {
      expect(a.markId).toBeNull()
      expect(['cover', 'spare']).toContain(a.responsibility)
    }
    expect(spare.some((a) => a.responsibility === 'cover')).toBe(true)
    // 对方中场由本方中场认领，而不是中卫被拉出防线。
    const cmRoles = home.players.filter((p) => p.onPitch && p.position === 'CM').map((p) => roles.get(p.id)!)
    expect(cmRoles.some((a) => a.markId === awayCm.id && a.responsibility === 'mark')).toBe(true)
  })

  it('没有中路威胁时边后卫保持宽度盯防同侧边锋，中卫不离开中路', () => {
    const engine = makeEngine()
    const { home, away } = standardShape(engine)
    place(bySlot(away, 'st'), 72, 32) // 中锋回撤到对方半场，不构成身后威胁
    place(bySlot(away, 'lw'), 40, 6)
    place(bySlot(away, 'rw'), 40, 54)

    const roles = assignDefensiveRoles(home, away)
    const lbRole = roles.get(bySlot(home, 'lb').id)!
    const rbRole = roles.get(bySlot(home, 'rb').id)!
    expect(lbRole.markId).toBe(bySlot(away, 'lw').id)
    expect(lbRole.responsibility).toBe('mark')
    expect(rbRole.markId).toBe(bySlot(away, 'rw').id)
    expect(rbRole.responsibility).toBe('mark')
    for (const cb of home.players.filter((p) => p.onPitch && p.position === 'CB')) {
      const role = roles.get(cb.id)!
      expect(role.markId).toBeNull()
      expect(['cover', 'spare']).toContain(role.responsibility)
    }
  })

  it('防守转换/快攻阶段会扩大回追范围：正常站位只是中场跟防，转换为反击时中卫/边后卫回追', () => {
    const normalEngine = makeEngine()
    const normal = standardShape(normalEngine)
    for (const p of normal.home.players) {
      if (p.position === 'CB' || isFullback(p)) place(p, 40, p.y)
    }
    place(bySlot(normal.away, 'st'), 74, 32)
    place(bySlot(normal.away, 'lw'), 74, 10)
    place(bySlot(normal.away, 'rw'), 74, 54)
    const runner = bySlot(normal.away, 'cm')
    place(runner, 39, 32) // 刚踩到主队防线（x=40）身后 1 米，尚在常规跟防范围内

    const normalRoles = assignDefensiveRoles(normal.home, normal.away)
    const normalRunnerMarks = [...normalRoles.values()].filter((a) => a.markId === runner.id)
    expect(normalRunnerMarks.some((a) => a.responsibility === 'track')).toBe(false)
    expect(normalRunnerMarks.every((a) => {
      const d = normal.home.players.find((p) => p.id === a.defenderId)!
      return d.position === 'CM'
    })).toBe(true)

    const counterEngine = makeEngine()
    const counter = standardShape(counterEngine)
    for (const p of counter.home.players) {
      if (p.position === 'CB' || isFullback(p)) place(p, 40, p.y)
    }
    place(bySlot(counter.away, 'st'), 74, 32)
    place(bySlot(counter.away, 'lw'), 74, 10)
    place(bySlot(counter.away, 'rw'), 74, 54)
    const counterRunner = bySlot(counter.away, 'cm')
    counter.away.tactics.tempo = 'fast'
    counter.away.instructions = undefined
    place(counterRunner, 39, 32)

    const counterRoles = assignDefensiveRoles(counter.home, counter.away)
    const tracked = [...counterRoles.values()].filter((a) => a.markId === counterRunner.id)
    expect(tracked.some((a) => a.responsibility === 'track')).toBe(true)
    expect(tracked.some((a) => {
      const d = counter.home.players.find((p) => p.id === a.defenderId)!
      return d.position === 'CB' || isFullback(d)
    })).toBe(true)
  })
  it('传入持球人 id 时：中卫/中场不再把持球人当作盯人对象，边后卫仍可协防内收', () => {
    const engine = makeEngine()
    const { home, away } = standardShape(engine)
    const st = bySlot(away, 'st')
    place(st, 22, 32)
    const withoutCarrier = assignDefensiveRoles(home, away)
    expect([...withoutCarrier.values()].some((a) => a.markId === st.id && home.players.find((p) => p.id === a.defenderId)?.position === 'CB')).toBe(true)

    const withCarrier = assignDefensiveRoles(home, away, st.id)
    for (const [defenderId, assignment] of withCarrier) {
      if (assignment.markId !== st.id) continue
      const defender = home.players.find((p) => p.id === defenderId)!
      expect(['CB', 'CM']).not.toContain(defender.position)
      expect(isFullback(defender)).toBe(true)
    }
    expect(buildDefensiveMarking(home, away, st.id).get(bySlot(home, 'lb').id)).toBe(st.id)
  })

  it('真实比赛状态采样：对手前锋插入防线身后时，总有边后卫内收协防，而不是全部滞留边线', () => {
    const engine = makeEngine()
    let situations = 0
    let covered = 0
    let guard = 0
    while (!engine.state.finished && guard++ < 4000) {
      engine.step()
      if (guard % 5 !== 0) continue
      const [home, away] = engine.state.teams
      for (const [def, att] of [[home, away], [away, home]] as const) {
        const depth = (p: MatchPlayerState) => progressOf(def.side, p.x) * PITCH_LENGTH
        const cbs = def.players.filter((p) => p.onPitch && p.position === 'CB')
        const lineDepth = cbs.length ? Math.min(...cbs.map(depth)) : 40
        const runners = att.players.filter((p) =>
          p.onPitch && p.position !== 'GK'
          && Math.abs(p.y - GOAL_Y) <= 16
          && depth(p) < lineDepth - 1
          && depth(p) < 55)
        if (!runners.length) continue
        situations++
        const roles = assignDefensiveRoles(def, att)
        const fbs = def.players.filter((p) => p.onPitch && isFullback(p))
        const tucked = fbs.some((fb) => {
          const role = roles.get(fb.id)
          return !!role?.markId
            && runners.some((runner) => runner.id === role.markId)
            && (role.responsibility === 'cover' || role.responsibility === 'track')
        })
        if (tucked) covered++
      }
    }
    expect(situations).toBeGreaterThan(5)
    expect(covered).toBe(situations)
  })
})

describe('1v1 / 边路内切射门结算', () => {
  function isolatedShot(engine: MatchEngine, point: { x: number; y: number }) {
    const [home, away] = engine.state.teams
    const shooter = home.players.find((p) => p.onPitch && p.position !== 'GK')!
    const gk = away.players.find((p) => p.onPitch && p.position === 'GK')!
    shooter.position = 'ST'
    shooter.x = point.x
    shooter.y = point.y
    shooter.attrs.shooting = 65
    shooter.attrs.composure = 65
    gk.x = 99
    gk.y = GOAL_Y
    for (const p of away.players) if (p.id !== gk.id) { p.x = 4; p.y = 4 }
    const defender = away.players.find((p) => p.onPitch && p.position !== 'GK')!
    const classify = () => (engine as any).classifyShotChance(shooter, away, point, { header: false, penalty: false, freeKick: false })
    const shot = () => (engine as any).shotModel(shooter, home, away, { point, header: false, penalty: false, freeKick: false })
    return { home, away, shooter, defender, classify, shot }
  }

  it('被甩在身后的追防者不再把正面单刀降级为普通射门', () => {
    const engine = makeEngine()
    const { defender, classify, shot } = isolatedShot(engine, { x: 90, y: 32 })
    // 追防者在射手身后 5 米：离得近但不在球门侧，无法封堵。
    place(defender, 85, 32)
    const trailing = classify()
    expect(trailing.type).toBe('clear_chance')
    expect(trailing.pressure).toBeLessThan(0.05)
    const trailingShot = shot()
    expect(trailingShot.chance.type).toBe('clear_chance')

    // 换到球门侧 3 米处：真正能干扰单刀的防守者，机会被降级。
    place(defender, 93, 34)
    const covering = classify()
    expect(covering.type).not.toBe('clear_chance')
    expect(covering.pressure).toBeGreaterThan(0.2)
    const coveredShot = shot()
    expect(coveredShot.chance.type).toBe(covering.type)
    expect(trailingShot.goalGivenOnTarget).toBeGreaterThan(coveredShot.goalGivenOnTarget)
  })

  it('边路内切 1v1：身后追防不降低单刀质量，球门侧补防才降低', () => {
    const engine = makeEngine()
    const point = { x: 88, y: 24 } // 距门约 14.4 米、射门角度约 24°，属于有角度的边路内切单刀
    const { defender, shot } = isolatedShot(engine, point)
    place(defender, 84, 25) // 身后约 4.1 米
    const trailing = shot()
    expect(trailing.chance.type).toBe('clear_chance')
    expect(trailing.chance.pressure).toBeLessThan(0.05)
    expect(trailing.chance.blockers).toBe(0)

    place(defender, 90, 26) // 球门侧约 2.8 米
    const covered = shot()
    expect(covered.chance.type).not.toBe('clear_chance')
    expect(covered.chance.pressure).toBeGreaterThan(0.3)
    expect(covered.chance.blockers).toBe(1)
    expect(trailing.goalGivenOnTarget).toBeGreaterThan(covered.goalGivenOnTarget)
  })

  it('后台引擎接入完整战术指令：控球与密集短传（仅 onGain 不同）必须产生不同赛果', () => {
    const homeBase = makeTeams(200, '4-3-3')
    const awayBase = makeTeams(200, '4-3-3')
    const build = (base: typeof homeBase, id: string, name: string, styleId: 'control' | 'tikiTaka' | 'catenaccio') => {
      const style = styleByRevision(styleId, 3)
      const inp = inputFor(base.roster, base.lineup, id, name)
      inp.tactics = legacyTacticsFromInstructions(style.instructions)
      inp.instructions = structuredClone(style.instructions)
      return inp
    }
    const diffs: boolean[] = []
    for (let seed = 101; seed <= 108; seed++) {
      const a = new MatchEngine({ seed, home: build(homeBase, 'home', 'Home', 'control'), away: build(awayBase, 'away', 'Away', 'catenaccio'), knockout: false, rulesVersion: 2, rebalanceV2: true, noInjuries: true })
      const b = new MatchEngine({ seed, home: build(homeBase, 'home', 'Home', 'tikiTaka'), away: build(awayBase, 'away', 'Away', 'catenaccio'), knockout: false, rulesVersion: 2, rebalanceV2: true, noInjuries: true })
      while (!a.state.finished) a.step()
      while (!b.state.finished) b.step()
      diffs.push(a.state.score.home !== b.state.score.home || a.state.score.away !== b.state.score.away || a.state.stats.home.passes !== b.state.stats.home.passes)
    }
    expect(diffs.some(Boolean)).toBe(true)
  })
})
