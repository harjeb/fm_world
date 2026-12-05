import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { Player, MatchContext, TraitId, Tactics } from '../src/game/types.ts'
import { ALL_ATTRIBUTES } from '../src/game/types.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { createInitialGame } from '../src/game/state.ts'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'
import { DEFAULT_FORMATION, FORMATIONS } from '../src/game/data/formations.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { caOf } from '../src/game/ca.ts'
import { isMainAttr, MAIN_ATTR_SCALE, MAIN_ATTR_HARD_MAX, MAX_ATTR_RATING, HIDDEN_ATTR_MAX } from '../src/game/scale.ts'
import { legendCoachForClub } from '../src/game/legend-coaches.ts'
import {
  COACH_BOND_ATTR_MULTIPLIER,
  COACH_BOND_MAX_PLAYERS,
  coachBondIdsFor,
  pickCoachBondIds,
} from '../src/game/legend-coach-bond.ts'
import { teamInputFromAI, teamInputFromLineup, buildMatchEngineForGame, simulateAIvsAIState } from '../src/game/match/setup.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { MotionRatings } from '../src/game/pes/ability.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { computeMatchJob, type LockedTeam, type MatchJob } from '../server/match-job.ts'
import { legendCoachPanel } from '../src/ui/legend-coach.ts'

/** 造一名可控球员：全部主属性同一评分、全部隐藏属性满值，可指定年龄与位置熟练度。 */
function craftedPlayer(id: string, options: { age?: number; rating?: number; gk?: boolean; positionValue?: number } = {}): Player {
  const player = createRandomPlayer({ seed: 101, position: options.gk ? 'GK' : 'ST', tier: 2, idPrefix: 'bond' })
  const gk = !!options.gk
  const rating = options.rating ?? 90
  const value = Math.round(rating * MAIN_ATTR_SCALE)
  player.id = id
  player.seedId = id
  player.age = options.age ?? 19
  player.condition = 100
  player.skills = []
  player.traitId = 'none' as unknown as TraitId
  delete player.routeId
  // 统一位置熟练度：删掉生成时自带的具体位置表，回退到粗位置全 100，保证双胞胎对照的精度可控。
  delete player.detailedPositions
  delete player.baseDetailedPositions
  delete player.detailedPositionsVersion
  delete player.positionProfile
  const all = options.positionValue ?? 100
  player.positions = gk ? { GK: all, CB: 0, W: 0, CM: 0, ST: 0 } : { GK: 0, CB: all, W: all, CM: all, ST: all }
  player.basePositions = { ...player.positions }
  for (const key of ALL_ATTRIBUTES) {
    player.attrs[key] = isMainAttr(key, gk) ? value : HIDDEN_ATTR_MAX
    player.ceilings[key] = isMainAttr(key, gk) ? MAIN_ATTR_HARD_MAX : HIDDEN_ATTR_MAX
  }
  player.baseAttrs = { ...player.attrs }
  return player
}


/** 名单解析测试用的最小球队载体（缓存写在其 coachBond 字段上）。 */
type BondHolder = { id: string; players: Player[]; coachBond?: { season: number; ids: string[] } }

/** 手工组一支比赛输入：完全掌控首发/替补与磨合名单。 */
function manualInput(
  id: string,
  starters: Player[],
  bench: Player[],
  coachBondIds?: readonly string[],
): MatchTeamInput {
  const formation = FORMATIONS[DEFAULT_FORMATION]
  const tactics: Tactics = { ...createInitialGame(3).lineup.tactics }
  return {
    id,
    name: id,
    color: '#ffffff',
    accent: '#000000',
    formationId: DEFAULT_FORMATION,
    tactics,
    starters: formation.slots.map((slot, index) => ({ player: starters[index], role: slot.defaultRole, slotId: slot.id })),
    bench,
    ...(coachBondIds?.length ? { coachBondIds: [...coachBondIds] } : {}),
  }
}

/** 一整套带双胞胎对照组的阵容：GK + 10 名外场，外加替补。评分取得较低以免运动能力被钳到上限。 */
function twinSquad(bondedIds: string[]) {
  const gkA = craftedPlayer('gk-a', { gk: true })
  const gkB = craftedPlayer('gk-b', { gk: true })
  const field = (id: string) => craftedPlayer(id, { rating: 45 })
  const starters = [gkA, field('f-a'), field('f-b'), field('f-c'), field('f-d'), field('f-e'), field('f-f'), field('f-g'), field('f-h'), field('f-i'), gkB]
  const bench = [field('bench-a'), field('bench-b')]
  return { starters, bench, bondedIds }
}

describe('教练磨合名单评选', () => {
  it('只选 22 岁以下一线队球员，按 CA 降序取前 3，同分按稳定 id 排序；不足 3 人则有多少算多少', () => {
    const old = craftedPlayer('old', { age: 23, rating: 99 })
    const youngHigh = craftedPlayer('y-high', { age: 20, rating: 88 })
    const youngTie = craftedPlayer('y-tie', { age: 21, rating: 88 })
    const youngMid = craftedPlayer('y-mid', { age: 19, rating: 80 })
    const youngLow = craftedPlayer('y-low', { age: 18, rating: 70 })
    const youngGk = craftedPlayer('y-gk', { age: 17, rating: 95, gk: true })
    // 23 岁的球星再强也不参选。
    expect(pickCoachBondIds([old, youngLow])).toEqual([youngLow.id])
    // CA 降序前 3；同分按 id 升序（y-high < y-tie）；门将按门将属性计算 CA。
    expect(pickCoachBondIds([old, youngHigh, youngTie, youngMid, youngLow, youngGk]))
      .toEqual([youngGk.id, youngHigh.id, youngTie.id])
    // 不足 3 人。
    expect(pickCoachBondIds([youngMid, youngLow])).toEqual([youngMid.id, youngLow.id])
    expect(pickCoachBondIds([])).toEqual([])
  })

  it('没有传奇教练的球队恒为空名单，也不写缓存', () => {
    const players = [craftedPlayer('a', { age: 19 }), craftedPlayer('b', { age: 20 })]
    const holder: { coachBond?: { season: number; ids: string[] } } = {}
    expect(coachBondIdsFor('d1_01', holder, players, 1)).toEqual([])
    expect(coachBondIdsFor('player', holder, players, 1)).toEqual([])
    expect(coachBondIdsFor(undefined, holder, players, 1)).toEqual([])
    expect(holder.coachBond).toBeUndefined()
  })

  it('按赛季评选并缓存：赛季中途买入的球员不入选，要等下赛季重算', () => {
    const team: BondHolder = { id: 'ai_07', players: [craftedPlayer('a', { age: 19, rating: 90 }), craftedPlayer('b', { age: 20, rating: 80 }), craftedPlayer('c', { age: 30 })] }
    expect(legendCoachForClub('ai_07')).toBeDefined()
    expect(coachBondIdsFor('ai_07', team, team.players, 1)).toEqual(['a', 'b'])
    expect(team.coachBond).toEqual({ season: 1, ids: ['a', 'b'] })
    // 同一赛季内名单固定：新买入的更强年轻人不当场入选。
    team.players.push(craftedPlayer('new-star', { age: 18, rating: 99 }))
    expect(coachBondIdsFor('ai_07', team, team.players, 1)).toEqual(['a', 'b'])
    // 换赛季按新赛季阵容重新评选。
    expect(coachBondIdsFor('ai_07', team, team.players, 2)).toEqual(['new-star', 'a', 'b'])
    expect(team.coachBond).toEqual({ season: 2, ids: ['new-star', 'a', 'b'] })
  })

  it('卖出/解约/转会离队后立即失效：原队对其不再生效，空缺席位也不中途补人', () => {
    const sold = craftedPlayer('sold', { age: 19, rating: 95 })
    const keeper = craftedPlayer('keeper', { age: 20, rating: 85 })
    const third = craftedPlayer('third', { age: 21, rating: 75 })
    const fourth = craftedPlayer('fourth', { age: 18, rating: 60 })
    const team: BondHolder = { id: 'ai_06', players: [sold, keeper, third, fourth] }
    expect(coachBondIdsFor('ai_06', team, team.players, 1)).toEqual(['sold', 'keeper', 'third'])
    // 卖出：从名单里消失，磨合立即失效。
    team.players = team.players.filter((player) => player.id !== 'sold')
    expect(coachBondIdsFor('ai_06', team, team.players, 1)).toEqual(['keeper', 'third'])
    // 第四名年轻人不中途补位（下赛季重算时才评选）。
    expect(coachBondIdsFor('ai_06', team, team.players, 2)).toEqual(['keeper', 'third', 'fourth'])
  })

  it('换季后按新赛季阵容重算：到龄球员被淘汰，缓存随存档读写', () => {
    const a = craftedPlayer('a', { age: 21, rating: 95 })
    const b = craftedPlayer('b', { age: 20, rating: 85 })
    const c = craftedPlayer('c', { age: 19, rating: 75 })
    const team: BondHolder = { id: 'ai_07', players: [a, b, c] }
    expect(coachBondIdsFor('ai_07', team, team.players, 1)).toEqual(['a', 'b', 'c'])
    // 新赛季所有人长一岁：a 到 22 岁出局，重算后只剩 b、c。
    for (const player of team.players) player.age = (player.age ?? 20) + 1
    expect(coachBondIdsFor('ai_07', team, team.players, 2)).toEqual(['b', 'c'])
    // 旧存档读回（缓存丢失）时按当前赛季与阵容重新评选，结果一致。
    const restored: BondHolder = { id: 'ai_07', players: structuredClone(team.players) }
    expect(coachBondIdsFor('ai_07', restored, restored.players, 2)).toEqual(['b', 'c'])
  })

  it('冻结的共享 AI 球队对象在读取磨合名单时不抛 TypeError', () => {
    const frozenTeam = Object.freeze({
      id: 'ai_07',
      players: [craftedPlayer('a', { age: 19, rating: 90 }), craftedPlayer('b', { age: 20, rating: 80 }), craftedPlayer('c', { age: 30 })],
    }) as BondHolder
    expect(() => coachBondIdsFor('ai_07', frozenTeam, frozenTeam.players, 1)).not.toThrow()
    expect(coachBondIdsFor('ai_07', frozenTeam, frozenTeam.players, 1)).toEqual(['a', 'b'])
    expect(frozenTeam.coachBond).toBeUndefined()
  })
})

/** 把首发前几名设成全队仅有的年轻球员：名单评选结果 = 这几名首发，必然在本场名单里。 */
function deyoungToStarters(team: { players: Player[]; lineup: { starters: { playerId: string }[] } }, youngCount = 3): string[] {
  for (const player of team.players) player.age = 30
  const young = new Set(team.lineup.starters.slice(0, youngCount).map((starter) => starter.playerId))
  for (const player of team.players) if (young.has(player.id)) player.age = 19
  return [...young]
}

describe('教练磨合的赛内生效', () => {
  const hiddenAttrOf = 'vision' as const

  function twinEngines() {
    const squad = twinSquad(['f-a', 'bench-a'])
    const bonded = new MatchEngine({ seed: 21, home: manualInput('bonded', squad.starters, squad.bench, squad.bondedIds), away: manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    const plain = new MatchEngine({ seed: 21, home: manualInput('plain', structuredClone(squad.starters), structuredClone(squad.bench)), away: manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    return { squad, bonded, plain }
  }

  const squadMember = (engine: MatchEngine | PesEngine, side: 0 | 1, id: string) =>
    [...engine.state.teams[side].players, ...engine.state.teams[side].bench].find((p) => p.sourceId === id)!

  it('MatchEngine：羁绊球员全部主属性有效值 ×1.25，隐藏属性不变，非羁绊队友不受影响', () => {
    const { bonded, plain } = twinEngines()
    // 首发与替补上的羁绊球员都生效。
    for (const id of ['f-a', 'bench-a']) {
      const withBond = squadMember(bonded, 0, id)
      const without = squadMember(plain, 0, id)
      expect(withBond.coachBond).toBe(true)
      expect(without.coachBond).toBeUndefined()
      expect(without.attrs).toEqual(withBond.attrs)
      const gk = withBond.positions.GK > 0
      for (const key of ALL_ATTRIBUTES) {
        const a = bonded.eff(withBond, key)
        const b = plain.eff(without, key)
        if (isMainAttr(key, gk)) expect(a).toBeCloseTo(b * COACH_BOND_ATTR_MULTIPLIER, 9)
        else expect(a).toBe(b)
      }
    }
    // 未入选的双胞胎队友不受影响。
    const untouchedA = squadMember(bonded, 0, 'f-b')
    const untouchedB = squadMember(plain, 0, 'f-b')
    expect(untouchedA.coachBond).toBeUndefined()
    expect(bonded.eff(untouchedA, 'shooting')).toBe(plain.eff(untouchedB, 'shooting'))
  })

  it('门将按门将主属性集合生效：reflexes 等放大，外场主属性/隐藏属性不放大', () => {
    const squad = twinSquad(['gk-a'])
    const engine = new MatchEngine({ seed: 21, home: manualInput('gk-bond', squad.starters, squad.bench, squad.bondedIds), away: manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    const plain = new MatchEngine({ seed: 21, home: manualInput('gk-plain', structuredClone(squad.starters), structuredClone(squad.bench)), away: manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    const withBond = squadMember(engine, 0, 'gk-a')
    const without = squadMember(plain, 0, 'gk-a')
    expect(withBond.coachBond).toBe(true)
    expect(without.coachBond).toBeUndefined()
    for (const key of ALL_ATTRIBUTES) {
      const a = engine.eff(withBond, key)
      const b = plain.eff(without, key)
      if (isMainAttr(key, true)) expect(a).toBeCloseTo(b * COACH_BOND_ATTR_MULTIPLIER, 9)
      else expect(a).toBe(b)
    }
    // 外场球员的门将主属性不是他的主属性：即便入选也不放大。
    const fieldBond = squadMember(engine, 0, 'f-a')
    expect(fieldBond.coachBond).toBeUndefined()
    expect(engine.eff(fieldBond, 'reflexes')).toBeLessThanOrEqual(MAX_ATTR_RATING)
  })

  it('主属性有效值突破常规上限：MAX_ATTR_RATING ×1.25 而不是被 clamp 回 MAX_ATTR_RATING', () => {
    const maxed = (id: string) => craftedPlayer(id, { rating: MAIN_ATTR_HARD_MAX / MAIN_ATTR_SCALE })
    const starters = [craftedPlayer('gk', { gk: true }), maxed('max-a'), maxed('max-b'), maxed('max-c'), maxed('max-d'), maxed('max-e'), maxed('max-f'), maxed('max-g'), maxed('max-h'), maxed('max-i'), maxed('max-j')]
    const bench = [maxed('max-bench')]
    const engine = new MatchEngine({ seed: 33, home: manualInput('max', starters, bench, ['max-a', 'max-bench']), away: manualInput('away', structuredClone(starters), structuredClone(bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    const plain = new MatchEngine({ seed: 33, home: manualInput('plain', structuredClone(starters), structuredClone(bench)), away: manualInput('away', structuredClone(starters), structuredClone(bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    for (const id of ['max-a', 'max-bench']) {
      const bonded = [...engine.state.teams[0].players, ...engine.state.teams[0].bench].find((p) => p.sourceId === id)!
      const twin = [...plain.state.teams[0].players, ...plain.state.teams[0].bench].find((p) => p.sourceId === id)!
      const base = plain.eff(twin, 'shooting')
      expect(base).toBeCloseTo(MAX_ATTR_RATING, 6)
      const boosted = engine.eff(bonded, 'shooting')
      expect(boosted).toBeGreaterThan(MAX_ATTR_RATING)
      expect(boosted).toBeCloseTo(MAX_ATTR_RATING * COACH_BOND_ATTR_MULTIPLIER, 6)
      // 隐藏属性不放大，也不突破上限。
      expect(engine.eff(bonded, hiddenAttrOf)).toBeCloseTo(plain.eff(twin, hiddenAttrOf), 9)
    }
  })

  it('PesEngine（MotionRatings / 结算内核）：同一套放大生效，serialize & restore 后逐位一致', () => {
    const squad = twinSquad(['f-a', 'bench-a'])
    const home = manualInput('bonded', squad.starters, squad.bench, squad.bondedIds)
    const away = manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench))
    const engine = new PesEngine({ seed: 44, home, away, knockout: false, durationSeconds: 900 })
    const ratings = new MotionRatings(() => engine.state, () => engine.state.durationSeconds)
    const bonded = [...engine.state.teams[0].players, ...engine.state.teams[0].bench].find((p) => p.sourceId === 'f-a')!
    const twin = [...engine.state.teams[0].players, ...engine.state.teams[0].bench].find((p) => p.sourceId === 'f-b')!
    const gk = bonded.positions.GK > 0
    for (const key of ALL_ATTRIBUTES) {
      const a = ratings.eff(bonded, key)
      const b = ratings.eff(twin, key)
      if (isMainAttr(key, gk)) expect(a).toBeCloseTo(b * COACH_BOND_ATTR_MULTIPLIER, 9)
      else expect(a).toBe(b)
    }
    // 运动层能力同样吃到放大。
    const abilities = ratings.abilities(bonded)
    const twinAbilities = ratings.abilities(twin)
    expect(abilities.passing).toBeGreaterThan(twinAbilities.passing)
    expect(abilities.shooting).toBeGreaterThan(twinAbilities.shooting)
    expect(abilities.pace).toBeGreaterThan(twinAbilities.pace)
    // serialize → restore 后标记与有效值逐位一致（离线重算/直播回放同一份结果）。
    const restored = PesEngine.restore(engine.serialize())
    const restoredRatings = new MotionRatings(() => restored.state, () => restored.state.durationSeconds)
    const restoredBonded = [...restored.state.teams[0].players, ...restored.state.teams[0].bench].find((p) => p.sourceId === 'f-a')!
    expect(restoredBonded.coachBond).toBe(true)
    expect(restoredRatings.eff(restoredBonded, 'shooting')).toBe(ratings.eff(bonded, 'shooting'))
    expect(restoredRatings.abilities(restoredBonded)).toEqual(abilities)
  })

  it('不污染存档：整场模拟后球员 attrs、CA 与身价字段保持原样', () => {
    const squad = twinSquad(['f-a'])
    const snapshot = structuredClone(squad.starters)
    const engine = new MatchEngine({ seed: 55, home: manualInput('bonded', squad.starters, squad.bench, squad.bondedIds), away: manualInput('away', structuredClone(squad.starters), structuredClone(squad.bench)), knockout: false, durationSeconds: 90, rulesVersion: 2 })
    engine.simulate()
    expect(squad.starters).toEqual(snapshot)
    for (const player of squad.starters) {
      const original = snapshot.find((item) => item.id === player.id)!
      expect(caOf(player.attrs, player.positions.GK > 0)).toBe(caOf(original.attrs, original.positions.GK > 0))
    }
  })
})

describe('教练磨合的引擎接线', () => {
  it('teamInputFromAI 带上名单并兼容旧任务开关：legendCoaches: false 时名单不生效', () => {
    const game = createInitialGame(61)
    const inter = structuredClone(game.aiTeams.find((team) => team.id === 'ai_07')!)
    const young = deyoungToStarters(inter)
    const ids = coachBondIdsFor('ai_07', inter, inter.players, 1)
    expect(ids.length).toBe(COACH_BOND_MAX_PLAYERS)
    expect(new Set(ids)).toEqual(new Set(young))
    const input = teamInputFromAI(inter, undefined, { coachBondIds: ids })
    expect(input.coachBondIds).toEqual(ids)
    const team = buildMatchTeam(input, 'home')
    // 只有进入本场名单（首发 + 替补）的名单球员才会打标。
    const squad = new Set([...input.starters.map((s) => s.player.id), ...input.bench.map((p) => p.id)])
    const flagged = team.players.filter((p) => p.coachBond).map((p) => p.sourceId)
    expect(flagged.sort()).toEqual(ids.filter((id) => squad.has(id)).sort())
    expect(flagged.length).toBeGreaterThan(0)
    // 旧队列兼容开关：关掉教练时名单一并关闭。
    expect(teamInputFromAI(inter, undefined, { coachBondIds: ids, legendCoaches: false }).coachBondIds).toBeUndefined()
    // 非传奇教练俱乐部传了名单也不生效。
    const ordinary = structuredClone({ ...game.aiTeams[0], id: 'd1_01' })
    expect(teamInputFromAI(ordinary, undefined, { coachBondIds: ids }).coachBondIds).toBeUndefined()
  })

  it('AI 对 AI 的联赛模拟按赛季解析名单并缓存到球队，不给赛季号则完全不生效', () => {
    const game = createInitialGame(62)
    const home = structuredClone(game.aiTeams.find((team) => team.id === 'ai_07')!)
    const away = structuredClone(game.aiTeams[1])
    const young = deyoungToStarters(home)
    const expected = pickCoachBondIds(home.players)
    expect(new Set(expected)).toEqual(new Set(young))
    const before = structuredClone(home.players)
    const state = simulateAIvsAIState(home, away, 77, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 1)
    expect(home.coachBond).toEqual({ season: 1, ids: expected })
    expect(home.players).toEqual(before)
    // 首发与替补里的名单球员打标；名单外（未入本场名单）的球员不参战。
    const homeTeam = state.teams[0]
    const squad = new Set([...homeTeam.players, ...homeTeam.bench].map((p) => p.sourceId))
    const flagged = homeTeam.players.filter((p) => p.coachBond).map((p) => p.sourceId)
    expect(flagged.sort()).toEqual(expected.filter((id) => squad.has(id)).sort())
    expect(flagged.length).toBeGreaterThan(0)
    // 不给赛季号（旧调用/脚本）：不解析、不生效，结果与旧版一致。
    const legacy = structuredClone(game.aiTeams.find((team) => team.id === 'ai_07')!)
    legacy.players.forEach((player, index) => { player.age = index < 5 ? 18 : 30 })
    simulateAIvsAIState(legacy, away, 77)
    expect(legacy.coachBond).toBeUndefined()
  })

  it('玩家比赛（buildMatchEngineForGame）：双方名单按当前赛季解析并缓存进存档', () => {
    const { world } = createOwnerlessWorld(313, 0)
    const game = createWorldGameFromWorld(world, 'ai_01', 313, 0, [], [])
    expect(legendCoachForClub(legendCoachForClub('ai_01') ? 'ai_01' : 'player')).toBeDefined()
    const season = game.season.index
    const playerIds = coachBondIdsFor('ai_01', game, game.roster, season)
    expect(playerIds.length).toBeGreaterThan(0)
    expect(playerIds.length).toBeLessThanOrEqual(COACH_BOND_MAX_PLAYERS)
    expect(game.coachBond).toEqual({ season, ids: playerIds })
    const opponent = game.aiTeams.find((team) => team.id !== 'ai_01' && legendCoachForClub(team.id))!
    const context: MatchContext = { isLeague: true, homeAway: 'home', opponentId: opponent.id, opponentName: opponent.name, seed: 5, round: 1 }
    const engine = buildMatchEngineForGame(game, context, opponent)
    const home = engine.state.teams[0]
    const away = engine.state.teams[1]
    const flagged = [...home.players, ...home.bench].filter((p) => p.coachBond).map((p) => p.sourceId)
    expect(flagged.length).toBeGreaterThan(0)
    expect(flagged.every((id) => playerIds.includes(id))).toBe(true)
    const inSquad = new Set([...home.players, ...home.bench].map((p) => p.sourceId))
    expect(flagged.sort()).toEqual(playerIds.filter((id) => inSquad.has(id)).sort())
    // 对手（传奇教练俱乐部）同样按其名单打标。
    const opponentIds = coachBondIdsFor(opponent.id, opponent, opponent.players, season)
    const awayFlagged = [...away.players, ...away.bench].filter((p) => p.coachBond).map((p) => p.sourceId)
    const awayInSquad = new Set([...away.players, ...away.bench].map((p) => p.sourceId))
    expect(awayFlagged.sort()).toEqual(opponentIds.filter((id) => awayInSquad.has(id)).sort())
  })

  it('离线/联机 MatchJob：锁定名单随任务冻结，预计算可重算且逐位一致；旧任务不生效', () => {
    const game = createInitialGame(71)
    const home = structuredClone(game.aiTeams.find((team) => team.id === 'ai_07')!)
    const away = structuredClone(game.aiTeams[1])
    const young = deyoungToStarters(home)
    const ids = coachBondIdsFor('ai_07', home, home.players, 1)
    expect(new Set(ids)).toEqual(new Set(young))
    const lockedHome: LockedTeam = { team: home, injuries: {}, suspended: [], medical: 1, coachBond: ids }
    const lockedAway: LockedTeam = { team: away, injuries: {}, suspended: [], medical: 1, ai: true }
    const job: MatchJob = {
      id: 'q-bond-test', season: 1, divisionId: 'd-test', round: 1,
      kickoffAt: 1_700_000_000_000, lockedAt: 1_700_000_000_000 - 60_000, seed: 4242, gameDayMs: 7_200_000,
      legendCoachVersion: 1,
      home: lockedHome, away: lockedAway,
    }
    const result = computeMatchJob(job)
    // 有教练方走 PES 引擎并返回开球状态：名单里进入本场名单的球员带标记。
    expect(result.initialState).toBeDefined()
    const homeTeam = result.initialState!.teams[0]
    const squad = new Set([...homeTeam.players, ...homeTeam.bench].map((p) => p.sourceId))
    const flagged = homeTeam.players.filter((p) => p.coachBond === true).map((p) => p.sourceId)
    expect(flagged.sort()).toEqual(ids.filter((id) => squad.has(id)).sort())
    expect(flagged.length).toBeGreaterThan(0)
    expect(result.initialState!.teams[1].players.some((p) => p.coachBond)).toBe(false)
    // 预计算与直播重算逐位一致。
    expect(computeMatchJob(job)).toEqual(result)
    // 名单不同（同一锁定快照下空名单）→ 不生效；旧任务（无版本号/无名单）也不生效。
    const legacyJob = structuredClone({ ...job, id: 'q-bond-legacy' })
    delete legacyJob.legendCoachVersion
    const legacy = computeMatchJob(legacyJob as MatchJob)
    expect(legacy.initialState!.teams[0].players.some((p) => p.coachBond)).toBe(false)
    const noBondJob = structuredClone({ ...job, id: 'q-bond-none' })
    delete noBondJob.home.coachBond
    const noBond = computeMatchJob(noBondJob as MatchJob)
    expect(noBond.initialState!.teams[0].players.some((p) => p.coachBond)).toBe(false)
  })
})

describe('教练磨合对玩家不可见', () => {
  /** 递归收集目录下所有 TS 源码（不含测试）。 */
  function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name)
      return entry.isDirectory() ? sources(full) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : []
    })
  }

  it('UI、MCP 与 changelog 中不出现任何相关标记或文案', () => {
    const leaks: string[] = []
    const scanned = [
      ...sources(path.resolve('src/ui')),
      path.resolve('mcp/index.ts'),
      path.resolve('src/game/changelog.ts'),
    ]
    expect(scanned.length).toBeGreaterThan(10)
    for (const file of scanned) {
      const text = fs.readFileSync(file, 'utf8')
      for (const token of ['coachBond', 'CoachBond', 'COACH_BOND', '执教磨合', '磨合羁绊', 'legend-coach-bond']) {
        if (text.includes(token)) leaks.push(`${path.relative('.', file)}: ${token}`)
      }
    }
    expect(leaks).toEqual([])
  })

  it('传奇教练面板与比赛输入不渲染任何额外提示', () => {
    const panel = legendCoachPanel('ai_07', false)
    expect(panel).toContain('传奇教练')
    for (const token of ['coachBond', '执教磨合', '羁绊']) expect(panel).not.toContain(token)
    const game = createInitialGame(81)
    const inter = structuredClone(game.aiTeams.find((team) => team.id === 'ai_07')!)
    deyoungToStarters(inter)
    const ids = coachBondIdsFor('ai_07', inter, inter.players, 1)
    const input = teamInputFromAI(inter, undefined, { coachBondIds: ids })
    // 比赛输入只带内部标记字段，不携带任何文案。
    expect(Object.keys(input)).toContain('coachBondIds')
    expect(JSON.stringify(input)).not.toContain('磨合')
  })

  it('排除未正式提拔的青训临时征召球员，且联机公开投影剥离 coachBond 字段', async () => {
    const { projectAiTeam } = await import('../server/state-sync.ts')
    const game = createInitialGame(82)
    const team = structuredClone(game.aiTeams.find((item) => item.id === 'ai_07')!)
    for (const p of team.players) p.age = 26
    const trainee = team.players[0]
    trainee.age = 17
    trainee.youthOrigin = { club: team.name, enrolledAt: 1, transferAfter: 999 }
    const formalYoung = team.players[1]
    formalYoung.age = 20
    const ids = coachBondIdsFor('ai_07', team, team.players, 1)
    expect(ids).toEqual([formalYoung.id])
    expect(ids).not.toContain(trainee.id)
    expect(team.coachBond?.ids).toEqual([formalYoung.id])
    expect((projectAiTeam(team, false) as { coachBond?: unknown }).coachBond).toBeUndefined()
    expect((projectAiTeam(team, true) as { coachBond?: unknown }).coachBond).toBeUndefined()
  })
})
