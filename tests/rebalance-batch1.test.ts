import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { MatchRatings } from '../src/game/match/ratings.ts'
import { teamInputFromAI, teamInputFromLineup } from '../src/game/match/setup.ts'
import type { MatchState } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES, type PesEvent, type PesMatchSnapshot } from '../src/game/pes/spec.ts'
import { createInitialGame } from '../src/game/state.ts'

const teams = baselineTeams(1)
const inputs = () => ({ home: structuredClone(teams.home), away: structuredClone(teams.away) })
const game = (rules: { alternateHalfKickoff?: boolean; keeperOnTargetXg?: boolean } = {}) =>
  new PesGame({ ...inputs(), seed: 917, durationSeconds: 180, noInjuries: true, rules })
const fire = (g: PesGame, event: PesEvent) => g.settlement.onEvent(g.match, event)
const endHalf = (g: PesGame) => (g.match as unknown as { onHalfEnd(): void }).onHalfEnd()

describe('版本化的半场开球', () => {
  it('新比赛下半场客队开球，旧快照缺少开关时仍由主队开球', () => {
    const fresh = game()
    expect(fresh.match.kickoffTi).toBe(0)
    const snapshot = fresh.serialize()
    const oldSnapshot = structuredClone(snapshot)
    delete oldSnapshot.rules.alternateHalfKickoff
    const legacy = PesGame.restore(oldSnapshot)
    const resumed = PesGame.restore(JSON.parse(JSON.stringify(snapshot)) as PesMatchSnapshot)
    endHalf(fresh)
    endHalf(resumed)
    endHalf(legacy)
    expect(fresh.match.half).toBe(2)
    expect(fresh.match.kickoffTi).toBe(1)
    expect(fresh.match.restart).toMatchObject({ type: 'kickoff', ti: 1 })
    expect(resumed.serialize()).toEqual(fresh.serialize())
    expect(legacy.match.kickoffTi).toBe(0)
    expect(legacy.match.restart).toMatchObject({ type: 'kickoff', ti: 0 })
  })

  it('旧快照缺少开关时整场续跑与显式关闭新规则一致', () => {
    const source = game({ alternateHalfKickoff: false, keeperOnTargetXg: false })
    source.advance(40)
    const explicit = source.serialize()
    const old = structuredClone(explicit)
    delete old.rules.alternateHalfKickoff
    delete old.rules.keeperOnTargetXg
    const legacy = PesGame.restore(old)
    const control = PesGame.restore(explicit)
    legacy.run()
    control.run()
    expect(legacy.state).toEqual(control.state)
    expect(legacy.match.events).toEqual(control.match.events)
    expect(legacy.match.rng.toJSON()).toEqual(control.match.rng.toJSON())
  })
})

describe('待校准的实验开关', () => {
  it('主场加成按本场配置生效，并随快照恢复；客队不受影响', () => {
    const sample = inputs()
    sample.home.stadiumStage = 25
    const g = new PesGame({ ...sample, seed: 19, durationSeconds: 180, noInjuries: true, rules: { homeAtmosphereScale: 0.5 } })
    const ratings = new MatchRatings(() => g.state, () => g.state.durationSeconds)
    const home = g.state.teams[0].players[1]
    const away = g.state.teams[1].players[1]
    // 重新创建满级主场（比例 1.0）以验证物理运动能力按比例生效。
    const fullInput = inputs()
    fullInput.home.stadiumStage = 25
    const fullStadium = new PesGame({ ...fullInput, seed: 19, durationSeconds: 180, noInjuries: true, rules: { homeAtmosphereScale: 1 } })
    expect(g.match.teams[0].players[1].ab.passing).toBeLessThan(fullStadium.match.teams[0].players[1].ab.passing)
    expect(g.match.teams[1].players[1].ab.passing).toBe(fullStadium.match.teams[1].players[1].ab.passing)
    const h = ratings.eff(home, 'passing')
    const a = ratings.eff(away, 'passing')
    const restored = PesGame.restore(JSON.parse(JSON.stringify(g.serialize())) as PesMatchSnapshot)
    const restoredRatings = new MatchRatings(() => restored.state, () => restored.state.durationSeconds)
    expect(restored.state.homeAtmosphereScale).toBe(0.5)
    expect(restored.match.rules.homeAtmosphereScale).toBe(0.5)
    expect(restoredRatings.eff(restored.state.teams[0].players[1], 'passing')).toBe(h)
    delete g.state.homeAtmosphereScale
    expect(ratings.eff(home, 'passing') - h).toBeCloseTo(1.5)
    expect(ratings.eff(away, 'passing')).toBe(a)
  })

  it('射门谨慎度只作用于受阻或角度不佳的机会，不惩罚清晰单刀', () => {
    const g = new PesGame({ ...inputs(), seed: 13, durationSeconds: 180, rules: { shotDecisionCaution: 1 } })
    const evaluate = (clear: boolean, blockers: number, distance = 12, press = 0.2) => (g.match as unknown as {
      contestedShotPenalty(view: { clear: boolean; blockers: number; distance: number }, pressure: number): number
    }).contestedShotPenalty({ clear, blockers, distance }, press)
    expect(evaluate(true, 0, 12, 0.2)).toBe(0)
    expect(evaluate(false, 1, 18, 0.5)).toBeGreaterThan(0)
    expect(evaluate(false, 2, 18, 0.5)).toBeGreaterThan(evaluate(false, 1, 18, 0.5))
  })

  it('普通射门基础转化率实验不会改变点球或旧规则，并随快照保存', () => {
    const trial = new PesGame({ ...inputs(), seed: 31, durationSeconds: 180, rules: { normalShotGoalBase: 0.31 } })
    const current = new PesGame({ ...inputs(), seed: 31, durationSeconds: 180 })
    const legacy = new PesGame({ ...inputs(), seed: 31, durationSeconds: 180, rules: { normalShotGoalBase: undefined, rebalanceV2: false } })
    const chance = (g: PesGame, penalty: boolean) => g.settlement.settlementKernel.classifyShotChance(
      g.state.teams[0].players[1], g.state.teams[1], { x: 80, y: 32 },
      { header: false, penalty, freeKick: false },
    )
    expect(chance(trial, false)).toMatchObject({ type: 'normal', goalBase: 0.31 })
    expect(chance(current, false)).toMatchObject({ type: 'normal', goalBase: GAME_RULES.normalShotGoalBase })
    expect(chance(legacy, false)).toMatchObject({ type: 'normal', goalBase: 0.38 })
    expect(chance(trial, true)).toEqual(chance(legacy, true))
    const restored = PesGame.restore(JSON.parse(JSON.stringify(trial.serialize())) as PesMatchSnapshot)
    expect(chance(restored, false)).toMatchObject({ type: 'normal', goalBase: 0.31 })
  })
})

describe('门将面对射正的预期失球', () => {
  it('保留射前 xG、记录最终条件概率，重复事件与出击摘球不重复累计', () => {
    const g = game()
    const shooter = g.match.teams[0].players[1]
    const keeper = g.match.teams[1].players[0]
    const stats = g.settlement.gamePlayer(keeper.pid).stats
    fire(g, { type: 'shot', ti: 0, t: 1, actors: [shooter.pid], xg: 0.12, meta: { result: 'save', keeperOnTargetXg: 0.456789 } })
    const saved = JSON.parse(JSON.stringify(g.serialize())) as PesMatchSnapshot
    const resumed = PesGame.restore(saved)
    const save: PesEvent = { type: 'save', ti: 1, t: 2, actors: [keeper.pid, shooter.pid], meta: { hold: true } }
    fire(g, save)
    fire(resumed, save)
    fire(g, save)
    fire(g, { type: 'save', ti: 1, t: 3, actors: [keeper.pid], meta: { claim: true } })
    expect(stats).toMatchObject({ saves: 1, claims: 1 })
    expect(stats.xgConceded).toBeCloseTo(0.456789, 8)
    expect(resumed.settlement.gamePlayer(keeper.pid).stats.xgConceded).toBeCloseTo(0.456789, 8)
    expect(g.settlement.gamePlayer(shooter.pid).stats.xg).toBeCloseTo(0.12)
    expect(g.state.stats.home.xg).toBeCloseTo(0.12)

    fire(g, { type: 'shot', ti: 0, t: 4, actors: [shooter.pid], xg: 0.23, meta: { result: 'goal', penalty: true, keeperOnTargetXg: 0.73 } })
    g.match.teams[0].score = 1
    const goal: PesEvent = { type: 'goal', ti: 0, t: 5, actors: [shooter.pid] }
    fire(g, goal)
    fire(g, goal)
    expect(stats.goalsConceded).toBe(1)
    expect(stats.xgConceded).toBeCloseTo(1.186789, 8)
    expect(g.state.stats.home.goals).toBe(1)

    fire(g, { type: 'shot', ti: 0, t: 6, actors: [shooter.pid], xg: 0.2, meta: { result: 'miss', keeperOnTargetXg: 0.8 } })
    fire(g, { type: 'goal', ti: 0, t: 7, actors: [keeper.pid], meta: { own: true } })
    expect(stats.xgConceded).toBeCloseTo(1.186789, 8)
  })

  it('封堵、射偏、无关射手和过期事件不会借用前一脚射门的条件概率', () => {
    const g = game()
    const [shooter, other] = g.match.teams[0].players.slice(1, 3)
    const keeper = g.match.teams[1].players[0]
    const stats = g.settlement.gamePlayer(keeper.pid).stats
    for (const result of ['block', 'miss'] as const) {
      fire(g, { type: 'shot', ti: 0, t: 1, actors: [shooter.pid], xg: 0.2, meta: { result, keeperOnTargetXg: 0.6 } })
      fire(g, { type: 'save', ti: 1, t: 2, actors: [keeper.pid, shooter.pid] })
    }
    fire(g, { type: 'shot', ti: 0, t: 3, actors: [shooter.pid], xg: 0.2, meta: { result: 'save', keeperOnTargetXg: 0.6 } })
    fire(g, { type: 'save', ti: 1, t: 4, actors: [keeper.pid, other.pid] })
    fire(g, { type: 'save', ti: 1, t: 12, actors: [keeper.pid, shooter.pid] })
    expect(stats.xgConceded).toBe(0)
  })

  it('守门员不在场时，进球不会计入已经离场门将的预期失球', () => {
    const g = game()
    const shooter = g.match.teams[0].players[1]
    const keeper = g.match.teams[1].players[0]
    g.settlement.gamePlayer(keeper.pid).onPitch = false
    fire(g, { type: 'shot', ti: 0, t: 1, actors: [shooter.pid], xg: 0.4, meta: { result: 'goal', keeperOnTargetXg: 1 } })
    g.match.teams[0].score = 1
    fire(g, { type: 'goal', ti: 0, t: 2, actors: [shooter.pid] })
    expect(g.settlement.gamePlayer(keeper.pid).stats.xgConceded).toBe(0)
    expect(g.state.score.home).toBe(1)
  })

  it('旧快照及缺条件概率的事件保留原来的射前 xG', () => {
    const g = game()
    const old = g.serialize()
    delete old.rules.keeperOnTargetXg
    const restored = PesGame.restore(old)
    const shooter = restored.match.teams[0].players[1]
    const keeper = restored.match.teams[1].players[0]
    fire(restored, { type: 'shot', ti: 0, t: 1, actors: [shooter.pid], xg: 0.2, meta: { result: 'save', keeperOnTargetXg: 0.6 } })
    fire(restored, { type: 'save', ti: 1, t: 2, actors: [keeper.pid, shooter.pid] })
    expect(restored.settlement.gamePlayer(keeper.pid).stats.xgConceded).toBeCloseTo(0.2)

    const current = game()
    fire(current, { type: 'shot', ti: 0, t: 1, actors: [shooter.pid], xg: 0.3, meta: { result: 'save' } })
    fire(current, { type: 'save', ti: 1, t: 2, actors: [keeper.pid, shooter.pid] })
    expect(current.settlement.gamePlayer(keeper.pid).stats.xgConceded).toBeCloseTo(0.3)
  })

  it('PES 评分开关不改变比赛轨迹、赛果或随机数状态', () => {
    const mk = (keeperOnTargetXg: boolean) => new PesGame({ ...inputs(), seed: 917, durationSeconds: 450, noInjuries: true, rules: { alternateHalfKickoff: false, keeperOnTargetXg } })
    const old = mk(false)
    const revised = mk(true)
    old.run()
    revised.run()
    expect(revised.state.score).toEqual(old.state.score)
    expect(revised.state.stats).toEqual(old.state.stats)
    expect(revised.match.rng.toJSON()).toEqual(old.match.rng.toJSON())
    const events = revised.match.events.map(event => {
      const copy = structuredClone(event)
      if (copy.meta) delete copy.meta.keeperOnTargetXg
      return copy
    })
    expect(events).toEqual(old.match.events)
    const sum = (g: PesGame) => g.state.teams.flatMap(team => team.players).reduce((n, player) => n + (player.stats.xgConceded ?? 0), 0)
    expect(sum(revised)).toBeGreaterThan(sum(old))
    const onTargetXg = revised.match.events
      .filter(event => event.type === 'shot' && (event.meta?.result === 'goal' || event.meta?.result === 'save'))
      .reduce((n, event) => n + Number(event.meta?.keeperOnTargetXg), 0)
    expect(sum(revised)).toBeCloseTo(onTargetXg, 8)
  })

  it('自动喊话开启时，评分口径调整也不改变喊话反应、赛果与加时', () => {
    const initial = createInitialGame(123)
    const home = teamInputFromLineup(initial.roster, initial.lineup, { id: 'player', name: initial.clubName, color: '#123456', accent: '#ffffff' })
    const away = teamInputFromAI(initial.aiTeams[0])
    expect(away.autoShout).toBeTruthy()
    const create = (keeperOnTargetXg: boolean) => new PesGame({ seed: 19, home: structuredClone(home), away: structuredClone(away), knockout: true, extraTimeVersion: 1, durationSeconds: 300, noInjuries: true, rules: { keeperOnTargetXg } })
    const old = create(false)
    const revised = create(true)
    old.run()
    revised.run()
    expect(revised.state.score).toEqual(old.state.score)
    expect(revised.state.extraTimePlayed).toBe(old.state.extraTimePlayed)
    expect(revised.state.shootout).toEqual(old.state.shootout)
    expect(revised.state.instructions).toEqual(old.state.instructions)
    expect(revised.match.rng.toJSON()).toEqual(old.match.rng.toJSON())
    const events = revised.match.events.map(event => {
      const copy = structuredClone(event)
      if (copy.meta) delete copy.meta.keeperOnTargetXg
      return copy
    })
    expect(events).toEqual(old.match.events)
    const oldKeepers = old.state.teams.map(team => team.players.find(player => player.position === 'GK')!)
    const revisedKeepers = revised.state.teams.map(team => team.players.find(player => player.position === 'GK')!)
    const oldTotal = oldKeepers.reduce((sum, player) => sum + (player.stats.xgConceded ?? 0), 0)
    const revisedTotal = revisedKeepers.reduce((sum, player) => sum + (player.stats.xgConceded ?? 0), 0)
    expect(oldTotal).toBeGreaterThan(0)
    expect(revisedTotal).toBeGreaterThan(oldTotal)
    for (let i = 0; i < oldKeepers.length; i++) {
      expect(revisedKeepers[i].shoutXgConceded ?? 0).toBeCloseTo(oldKeepers[i].stats.xgConceded ?? 0, 8)
    }
    const interrupted = create(true)
    while (!interrupted.finished && interrupted.match.time < 150) interrupted.step()
    const resumed = PesGame.restore(JSON.parse(JSON.stringify(interrupted.serialize())) as PesMatchSnapshot)
    resumed.run()
    expect(resumed.state.score).toEqual(revised.state.score)
    expect(resumed.state.instructions).toEqual(revised.state.instructions)
    expect(resumed.match.events).toEqual(revised.match.events)
  })

  it('抽象引擎的新口径可续档，且不改变比分或比赛统计', () => {
    const base = { ...inputs(), seed: 193, knockout: false, durationSeconds: 240, noInjuries: true, rulesVersion: 2, recordPlayback: true }
    const old = new MatchEngine(base)
    const revised = new MatchEngine({ ...inputs(), ...base, keeperOnTargetXg: true })
    for (let i = 0; i < 8; i++) revised.step()
    const resumed = MatchEngine.restore(JSON.parse(JSON.stringify(revised.serialize())) as MatchState, false)
    old.simulate()
    revised.simulate()
    resumed.simulate()
    expect(JSON.parse(JSON.stringify(resumed.state))).toEqual(JSON.parse(JSON.stringify(revised.state)))
    expect(revised.state.score).toEqual(old.state.score)
    expect(revised.state.stats).toEqual(old.state.stats)
    expect(revised.state.resultRng).toEqual(old.state.resultRng)
    const sum = (engine: MatchEngine) => engine.state.teams.flatMap(team => team.players).reduce((n, player) => n + (player.stats.xgConceded ?? 0), 0)
    expect(sum(revised)).toBeGreaterThan(sum(old))
  })

  it('抽象引擎的自动喊话不因门将统计口径改变', () => {
    const initial = createInitialGame(123)
    const home = teamInputFromLineup(initial.roster, initial.lineup, { id: 'player', name: initial.clubName, color: '#123456', accent: '#ffffff' })
    const away = teamInputFromAI(initial.aiTeams[0])
    const play = (keeperOnTargetXg: boolean) => {
      const engine = new MatchEngine({ seed: 19, home: structuredClone(home), away: structuredClone(away), knockout: false, durationSeconds: 900, noInjuries: true, rulesVersion: 2, recordPlayback: false, keeperOnTargetXg })
      engine.simulate()
      return engine
    }
    const old = play(false)
    const revised = play(true)
    expect(revised.state.score).toEqual(old.state.score)
    expect(revised.state.stats).toEqual(old.state.stats)
    expect(revised.state.instructions).toEqual(old.state.instructions)
    expect(revised.state.resultRng).toEqual(old.state.resultRng)
    const oldKeepers = old.state.teams.map(team => team.players.find(player => player.position === 'GK')!)
    const revisedKeepers = revised.state.teams.map(team => team.players.find(player => player.position === 'GK')!)
    expect(oldKeepers.reduce((n, player) => n + (player.stats.xgConceded ?? 0), 0)).toBeGreaterThan(0)
    for (let i = 0; i < oldKeepers.length; i++) {
      expect(revisedKeepers[i].shoutXgConceded ?? 0).toBeCloseTo(oldKeepers[i].stats.xgConceded!, 8)
    }
  })
})

describe('综合平衡更新 v2（rebalanceV2）机制与旧快照兼容', () => {
  it('vision、offBall 与 tackling 拦截重分配按零和生效，旧规则关闭时保持不变', () => {
    const setup = (rebalanceV2: boolean) => {
      const g = new PesGame({
        ...inputs(),
        seed: 42,
        durationSeconds: 180,
        noInjuries: true,
        rules: { rebalanceV2, homeAtmosphereScale: 1, normalShotGoalBase: undefined },
      })
      const [hTeam, aTeam] = g.state.teams
      for (const p of [...hTeam.players, ...aTeam.players]) {
        p.skills = []; p.skillTiers = {}; p.traitId = 'star_none'; p.stamina = p.maxStamina; p.positions[p.position] = 100; p.detailedPosition = undefined
        for (const key of ['passing', 'vision', 'composure', 'firstTouch', 'offBall', 'tackling', 'anticipation', 'defPos', 'agility', 'shooting', 'dribbling', 'strength'] as const) {
          p.attrs[key] = 65
        }
      }
      const passer = hTeam.players[5]
      const receiver = hTeam.players[9]
      const interceptor = aTeam.players[2]
      for (const p of aTeam.players) if (p !== interceptor && p.position !== 'GK') { p.x = 10; p.y = 5 }
      passer.x = 55; passer.y = 32
      receiver.x = 80; receiver.y = 32
      interceptor.x = 68; interceptor.y = 32.5
      return { g, k: g.settlement.settlementKernel, hTeam, aTeam, passer, receiver, interceptor }
    }

    const v2 = setup(true)
    const old = setup(false)

    // 均势 65v65 时传球攻防评分保持零膨胀
    const baseV2 = v2.k.passModel(v2.passer, v2.receiver, 'through', v2.aTeam, v2.passer, v2.receiver, false)
    const baseOld = old.k.passModel(old.passer, old.receiver, 'through', old.aTeam, old.passer, old.receiver, false)
    expect(baseV2.a).toBeCloseTo(baseOld.a, 4)
    expect(baseV2.d).toBeCloseTo(baseOld.d, 4)

    // vision 仅在 rebalanceV2 影响传球攻方评分
    v2.passer.attrs.vision = 90
    old.passer.attrs.vision = 90
    expect(v2.k.passModel(v2.passer, v2.receiver, 'through', v2.aTeam, v2.passer, v2.receiver, false).a).toBeGreaterThan(baseV2.a + 3)
    expect(old.k.passModel(old.passer, old.receiver, 'through', old.aTeam, old.passer, old.receiver, false).a).toBeCloseTo(baseOld.a, 6)
    v2.passer.attrs.vision = 65

    // offBall 在进攻半场接应与禁区内起脚提供零和脱身收益
    v2.receiver.attrs.offBall = 90
    expect(v2.k.passModel(v2.passer, v2.receiver, 'through', v2.aTeam, v2.passer, v2.receiver, false).c).toBeGreaterThan(baseV2.c + 2)
    v2.receiver.x = 90; v2.receiver.y = 32; v2.interceptor.x = 91.5; v2.interceptor.y = 32.5
    v2.receiver.attrs.offBall = 65
    const shotBase = v2.k.shotModel(v2.receiver, v2.hTeam, v2.aTeam, { point: v2.receiver, header: false, penalty: false, freeKick: false, foot: 'right' })
    v2.receiver.attrs.offBall = 90
    const shotHigh = v2.k.shotModel(v2.receiver, v2.hTeam, v2.aTeam, { point: v2.receiver, header: false, penalty: false, freeKick: false, foot: 'right' })
    expect(shotHigh.finishScore).toBeGreaterThan(shotBase.finishScore + 3)

    // anticipation 在 rebalanceV2 中分担传球拦截权重，减轻 tackling 单项垄断
    v2.receiver.x = 80; v2.receiver.y = 32; v2.interceptor.x = 68; v2.interceptor.y = 32.5
    v2.interceptor.attrs.anticipation = 90
    expect(v2.k.passModel(v2.passer, v2.receiver, 'short', v2.aTeam, v2.passer, v2.receiver, false).d).toBeGreaterThan(baseV2.d + 3)
  })

  it('低频技能兜底（伤病预防降耗、点球专家/门将/镇定兜底、挑射/吊射放宽）仅在 rebalanceV2 生效', () => {
    const g = new PesGame({ ...inputs(), seed: 43, durationSeconds: 180, noInjuries: true })
    const legacy = new PesGame({ ...inputs(), seed: 43, durationSeconds: 180, noInjuries: true, rules: { rebalanceV2: false } })
    const pV2 = g.state.teams[0].players[9]
    const pOld = legacy.state.teams[0].players[9]
    const pesV2 = g.match.teams[0].players.find(q => g.settlement.gamePlayer(q.pid).id === pV2.id)!
    const pesOld = legacy.match.teams[0].players.find(q => legacy.settlement.gamePlayer(q.pid).id === pOld.id)!
    pV2.skills = ['injury_prevention']; pV2.skillTiers = { injury_prevention: 'gold' }
    pOld.skills = ['injury_prevention']; pOld.skillTiers = { injury_prevention: 'gold' }
    expect(g.settlement.staminaDrainScale!(g.match, pesV2)).toBeCloseTo(1 - 0.04 * 1.2, 5)
    expect(legacy.settlement.staminaDrainScale!(legacy.match, pesOld)).toBeCloseTo(1, 5)

    // 75 分钟后平局时 sh_aux_penalty_calm 提供 +2.5×倍率 镇定兜底
    g.state.clock = g.state.durationSeconds * 0.88
    g.state.score = { home: 1, away: 1 }
    pV2.attrs.composure = 60
    const r = new MatchRatings(() => g.state, () => g.state.durationSeconds)
    pV2.skills = []
    const compBase = r.eff(pV2, 'composure', { penalty: false })
    pV2.skills = ['sh_aux_penalty_calm']; pV2.skillTiers = { sh_aux_penalty_calm: 'gold' }
    expect(r.eff(pV2, 'composure', { penalty: false }) - compBase).toBeCloseTo(2.5 * 1.2, 5)
  })
})
