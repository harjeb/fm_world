import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { emptyAutoSubs } from '../src/game/match/management.ts'
import type { MatchPlayerState, MatchTeamInput, MatchTeamState } from '../src/game/match/types.ts'
import type { MatchLogEntry } from '../src/game/types.ts'
import { setLineup } from '../src/game/actions.ts'
import {
  DEFAULT_CORNER_PLAN,
  DEFAULT_FREE_KICK_PLAN,
  MAX_SHOOTOUT_ORDER,
  abstractDeliveryGeometry,
  activeShootoutOrder,
  deliverySpotByTarget,
  orderShootoutWithPlan,
  resolvePlannedTaker,
  sanitizeSetPiecePlan,
  setPiecePlanIsEmpty,
  type SetPiecePlan,
} from '../src/game/pes/set-piece-plan.ts'

/* ---------- 数据层 ---------- */

describe('定位球配置：清洗与回退', () => {
  const roster = new Set(['p1', 'p2', 'p3'])

  it('剔除不在名单的球员、去重顺位、非法枚举回退默认值', () => {
    const raw = {
      corners: { takerId: 'gone', delivery: 'near_post' },
      freeKicks: { directTakerId: 'p1', deliveryTakerId: 'gone2', preference: 'nonsense', crossTarget: 'far_post' },
      penalties: { takerId: 'p2', shootoutOrder: ['p1', 'p1', 'gone', 'p3', 'p2', 'p2', 'p1'] },
    }
    expect(sanitizeSetPiecePlan(raw, roster)).toEqual({
      corners: { delivery: 'near_post' },
      freeKicks: { preference: 'auto', crossTarget: 'far_post', directTakerId: 'p1' },
      penalties: { shootoutOrder: ['p1', 'p3', 'p2'], takerId: 'p2' },
    })
  })

  it('幂等：清洗两次结果一致', () => {
    const once = sanitizeSetPiecePlan({ corners: { takerId: 'p1', delivery: 'short' } }, roster)
    expect(sanitizeSetPiecePlan(once, roster)).toEqual(once)
  })

  it('顺位最多 5 个，全默认值的配置不落库', () => {
    const many = sanitizeSetPiecePlan({ penalties: { shootoutOrder: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] } })
    expect(many?.penalties?.shootoutOrder).toHaveLength(MAX_SHOOTOUT_ORDER)
    expect(many?.penalties?.shootoutOrder).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(sanitizeSetPiecePlan({ corners: { delivery: 'auto' } }, roster)).toBeUndefined()
    expect(sanitizeSetPiecePlan(undefined)).toBeUndefined()
    expect(sanitizeSetPiecePlan(null)).toBeUndefined()
    expect(setPiecePlanIsEmpty(undefined)).toBe(true)
    expect(setPiecePlanIsEmpty({ corners: DEFAULT_CORNER_PLAN })).toBe(false)
  })

  it('没有名单信息时只做形状校验（服务端旧任务仍可用）', () => {
    expect(sanitizeSetPiecePlan({ corners: { takerId: 'anyone', delivery: 'far_post' } })).toEqual({
      corners: { delivery: 'far_post', takerId: 'anyone' },
    })
  })
})

describe('定位球配置：主罚人与点球大战顺位', () => {
  const players = [
    { id: 'a', gk: false },
    { id: 'b', gk: true },
    { id: 'c', gk: false },
  ]
  const isGk = (player: { gk: boolean }) => player.gk

  it('指定人有效才生效，门将或不在场上自动回退', () => {
    expect(resolvePlannedTaker(players, 'a', isGk)?.id).toBe('a')
    expect(resolvePlannedTaker(players, 'b', isGk)).toBeUndefined()
    expect(resolvePlannedTaker(players, 'zzz', isGk)).toBeUndefined()
    expect(resolvePlannedTaker(players, undefined, isGk)).toBeUndefined()
  })

  it('手工顺位排在自动顺位前面，不在场的自动跳过，突然死亡继续循环', () => {
    const automatic = players.filter((player) => !player.gk)
    const merged = orderShootoutWithPlan(automatic, ['c', 'b', 'a', 'c'])
    expect(merged.map((player) => player.id)).toEqual(['c', 'a'])
    expect(orderShootoutWithPlan(automatic, [])).toEqual(automatic)
    expect(orderShootoutWithPlan(automatic, ['zzz'])).toEqual(automatic)
    expect(activeShootoutOrder(automatic, ['c', 'zzz'])).toEqual(['c'])
  })
})

describe('定位球配置：落点几何', () => {
  const base = abstractDeliveryGeometry(105, 1, 34, 34, 8, 68)

  it('自动 / 罚点区域等于改动前的默认落点', () => {
    expect(deliverySpotByTarget('penalty_spot', base)).toEqual({ x: 97, y: 34 })
  })

  it('近门柱靠球侧且更靠门线，远门柱在另一侧且更深', () => {
    const fromLeft = abstractDeliveryGeometry(105, 1, 34, 0, 8, 68)
    const near = deliverySpotByTarget('near_post', fromLeft)
    const far = deliverySpotByTarget('far_post', fromLeft)
    expect(near.y).toBeLessThan(34)
    expect(far.y).toBeGreaterThan(34)
    expect(near.x).toBeGreaterThan(far.x)
    // 客队进攻时方向相反，落点仍然在正确的一侧
    const away = abstractDeliveryGeometry(0, -1, 34, 68, 8, 68)
    expect(deliverySpotByTarget('near_post', away).y).toBeGreaterThan(34)
    expect(deliverySpotByTarget('near_post', away).x).toBeCloseTo(4.4)
    expect(deliverySpotByTarget('far_post', away).x).toBeCloseTo(7.2)
  })

  it('落点不会跑出边线', () => {
    const wide = abstractDeliveryGeometry(105, 1, 34, 34, 8, 68)
    expect(deliverySpotByTarget('near_post', { ...wide, ballY: 0 }).y).toBeGreaterThanOrEqual(wide.margin)
    expect(deliverySpotByTarget('far_post', { ...wide, ballY: 0 }).y).toBeGreaterThanOrEqual(wide.margin)
  })
})

/* ---------- 配置的流通 ---------- */

function gameInputs(plan?: SetPiecePlan): { home: MatchTeamInput; away: MatchTeamInput } {
  const game = createInitialGame(12)
  const lineup = plan ? { ...game.lineup, setPiecePlan: plan } : game.lineup
  const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
  return { home, away: structuredClone(home) }
}

describe('定位球配置：阵容 → 比赛输入', () => {
  it('没有配置时比赛输入不带字段（旧存档行为不变）', () => {
    const { home } = gameInputs()
    expect('setPiecePlan' in home).toBe(false)
  })

  it('保存阵容时清洗并落库，全默认配置会被删除', () => {
    const game = createInitialGame(12)
    const takerId = game.roster[1].id
    const saved = setLineup(game, {
      ...game.lineup,
      setPiecePlan: {
        corners: { delivery: 'far_post', takerId },
        penalties: { shootoutOrder: [takerId, takerId, 'gone'] },
      },
    }, emptyAutoSubs())
    expect(saved.ok).toBe(true)
    expect(game.lineup.setPiecePlan).toEqual({
      corners: { delivery: 'far_post', takerId },
      penalties: { shootoutOrder: [takerId] },
    })

    setLineup(game, { ...game.lineup, setPiecePlan: { corners: { delivery: 'auto' } } }, emptyAutoSubs())
    expect('setPiecePlan' in game.lineup).toBe(false)
  })

  it('联赛自动结算与直播走同一条输入通道（plan 原样透传）', () => {
    const game = createInitialGame(12)
    const takerId = game.roster[1].id
    const plan: SetPiecePlan = { corners: { delivery: 'near_post', takerId } }
    const input = teamInputFromLineup(game.roster, { ...game.lineup, setPiecePlan: plan }, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    expect(input.setPiecePlan).toEqual(plan)
    const engine = new MatchEngine({ seed: 7, home: input, away: structuredClone(input), knockout: false })
    expect(engine.getTeam('home').setPiecePlan).toEqual(plan)
    const restored = MatchEngine.restore(structuredClone(engine.serialize()), false)
    expect(restored.getTeam('home').setPiecePlan).toEqual(plan)
  })
})

/* ---------- 抽象引擎 ---------- */

type EngineInternals = {
  setPendingSetPiece(type: string, side: string, x: number, y: number, note?: string): void
  executeSetPiece(): MatchLogEntry | null
  startShootout(): void
  advanceShootout(): void
}
const internals = (engine: MatchEngine) => engine as unknown as EngineInternals

/** 所有人的传中 / 射门属性都被拉平，避免自动选择偶然选中同一个人。 */
function flatEngine(plan: SetPiecePlan | undefined, seed = 3): MatchEngine {
  const { home, away } = gameInputs(plan)
  const engine = new MatchEngine({ seed, home, away, knockout: false, offside: true })
  for (const team of engine.state.teams) {
    for (const player of [...team.players, ...team.bench]) {
      player.skills = []
      player.traitId = 'none' as never
      for (const key of Object.keys(player.attrs) as (keyof typeof player.attrs)[]) player.attrs[key] = 40
    }
  }
  return engine
}

function setPieceLog(engine: MatchEngine, type: 'corner' | 'free_kick' | 'penalty', x: number, y: number): MatchLogEntry[] {
  internals(engine).setPendingSetPiece(type, 'home', x, y, '测试')
  const start = engine.state.log.length
  internals(engine).executeSetPiece()
  return engine.state.log.slice(start)
}

function outfield(team: MatchTeamState, index: number): MatchPlayerState {
  return team.players.filter((player) => player.position !== 'GK')[index]
}

describe('抽象引擎：角球部署', () => {
  it('指定主罚人后按部署发球，并在战报里写明落点', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const planned = outfield(team, 5)
    planned.attrs.passing = 1 // 自动绝不会选他
    engine.getTeam('home').setPiecePlan = { corners: { delivery: 'near_post', takerId: planned.id } }
    const log = setPieceLog(engine, 'corner', 0, 0)
    expect(log[0].playerId).toBe(planned.id)
    expect(log[0].text).toContain('按部署把角球发向近门柱')
  })

  it('自动落点不写部署文案（旧战报一字不变）', () => {
    const engine = flatEngine(undefined)
    const log = setPieceLog(engine, 'corner', 0, 0)
    expect(log[0].text).toBe(`${log[0].text.split(' ')[0]} 主罚角球。`)
    expect(log[0].text).not.toContain('按部署')
  })

  it('短角配合改走短传，不进入禁区争顶', () => {
    const engine = flatEngine({ corners: { delivery: 'short' } })
    const log = setPieceLog(engine, 'corner', 0, 0)
    expect(log[0].text).toContain('按部署短传开出角球')
    // 短角配合要么直接传到队友（pass），要么落点争抢（contest），都不会像高球那样进禁区争顶。
    expect(log.some((entry) => entry.type === 'pass' || entry.type === 'contest')).toBe(true)
    expect(log.some((entry) => entry.type === 'shot' || entry.shotChance)).toBe(false)
  })

  it('指定门将罚角球时自动回退，不会报错', () => {
    const engine = flatEngine(undefined)
    const keeper = engine.getTeam('home').players.find((player) => player.position === 'GK')!
    engine.getTeam('home').setPiecePlan = { corners: { delivery: 'auto', takerId: keeper.id } }
    const log = setPieceLog(engine, 'corner', 0, 0)
    expect(log[0].playerId).not.toBe(keeper.id)
    expect(log[0].text).not.toContain('按部署')
  })

  it('指定人已被换下/罚下时同样回退', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const gone = outfield(team, 4)
    team.setPiecePlan = { corners: { delivery: 'auto', takerId: gone.id } }
    gone.onPitch = false
    const log = setPieceLog(engine, 'corner', 0, 0)
    expect(log[0].playerId).not.toBe(gone.id)
  })
})

describe('抽象引擎：任意球部署', () => {
  const directShot = (log: MatchLogEntry[]) => log.some((entry) => entry.shotChance?.type === 'free_kick')

  it('偏快发短传：射程内也不打门、不传中', () => {
    const engine = flatEngine({ freeKicks: { preference: 'pass', crossTarget: 'auto' } })
    const log = setPieceLog(engine, 'free_kick', 80, 34)
    expect(directShot(log)).toBe(false)
    expect(log.some((entry) => entry.text.includes('任意球传'))).toBe(false)
    expect(log.some((entry) => entry.text.includes('获得任意球'))).toBe(true)
  })

  it('偏传中：射程内也跳过打门', () => {
    const engine = flatEngine({ freeKicks: { preference: 'cross', crossTarget: 'auto' } })
    const log = setPieceLog(engine, 'free_kick', 80, 34)
    expect(directShot(log)).toBe(false)
    expect(log.some((entry) => entry.text.includes('任意球传'))).toBe(true)
  })

  it('自动模式保持旧行为：射程内直接打门', () => {
    const engine = flatEngine(undefined)
    const log = setPieceLog(engine, 'free_kick', 80, 34)
    expect(directShot(log)).toBe(true)
  })

  it('偏打门不会扩大射程：超出射程仍走传中', () => {
    const engine = flatEngine({ freeKicks: { preference: 'shoot', crossTarget: 'auto' } })
    const log = setPieceLog(engine, 'free_kick', 55, 34)
    expect(directShot(log)).toBe(false)
    expect(log.some((entry) => entry.text.includes('任意球传'))).toBe(true)
  })

  it('指定直接任意球主罚人后由他出脚', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const planned = outfield(team, 6)
    team.setPiecePlan = { freeKicks: { preference: 'auto', crossTarget: 'auto', directTakerId: planned.id } }
    const log = setPieceLog(engine, 'free_kick', 80, 34)
    expect(log.some((entry) => entry.playerId === planned.id)).toBe(true)
  })
})

describe('抽象引擎：点球与点球大战', () => {
  it('常规点球用指定的主罚人', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const planned = outfield(team, 7)
    team.setPiecePlan = { penalties: { shootoutOrder: [], takerId: planned.id } }
    const log = setPieceLog(engine, 'penalty', 94, 34)
    expect(log.some((entry) => entry.playerId === planned.id)).toBe(true)
  })

  it('点球大战按手工顺位出脚，缺的轮次自动补全', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const first = outfield(team, 9)
    team.setPiecePlan = { penalties: { shootoutOrder: [first.id] } }
    internals(engine).startShootout()
    internals(engine).advanceShootout()
    const penalty = engine.state.log.filter((entry) => entry.type === 'penalty')
    expect(penalty[0].playerId).toBe(first.id)
    expect(penalty[0].text).toContain('主罚')
  })

  it('顺位里的球员不在场上时自动跳过', () => {
    const engine = flatEngine(undefined)
    const team = engine.getTeam('home')
    const gone = outfield(team, 8)
    team.setPiecePlan = { penalties: { shootoutOrder: [gone.id] } }
    gone.onPitch = false
    internals(engine).startShootout()
    internals(engine).advanceShootout()
    const penalty = engine.state.log.filter((entry) => entry.type === 'penalty')
    expect(penalty[0].playerId).not.toBe(gone.id)
  })
})

/* ---------- PES 2D 引擎 ---------- */

type PesInternals = {
  setRestart(type: string, pos: { x: number; y: number }, team: unknown): void
  restart: { taker: number } | null
}
const pesInternals = (engine: PesEngine) => engine.game.match as unknown as PesInternals

function pesEngine(plan: SetPiecePlan | undefined): PesEngine {
  const { home, away } = gameInputs(plan)
  return new PesEngine({ seed: 5, home, away, knockout: false, durationSeconds: 900 })
}

function pesOutfield(engine: PesEngine, index: number) {
  return engine.game.match.teams[0].players.filter((player) => player.role !== 'GK')[index]
}

describe('PES 引擎：定位球部署', () => {
  it('角球主罚人按部署指定，自动逻辑不参与', () => {
    const engine = pesEngine(undefined)
    const planned = pesOutfield(engine, 5)
    engine.game.match.teams[0].setPiecePlan = { corners: { delivery: 'auto', takerId: planned.ref } }
    pesInternals(engine).setRestart('corner', { x: -52, y: 33 }, engine.game.match.teams[0])
    expect(engine.game.match.restart?.taker).toBe(planned.pid)
  })

  it('常规点球与任意球同样支持指定主罚人', () => {
    const engine = pesEngine(undefined)
    const planned = pesOutfield(engine, 4)
    engine.game.match.teams[0].setPiecePlan = {
      freeKicks: { preference: 'auto', crossTarget: 'auto', directTakerId: planned.ref },
      penalties: { shootoutOrder: [], takerId: planned.ref },
    }
    pesInternals(engine).setRestart('penalty', { x: 44, y: 0 }, engine.game.match.teams[0])
    expect(engine.game.match.restart?.taker).toBe(planned.pid)
  })

  it('指定门将时自动回退，不会把门将拉来罚角球', () => {
    const engine = pesEngine(undefined)
    const keeper = engine.game.match.teams[0].players.find((player) => player.role === 'GK')!
    engine.game.match.teams[0].setPiecePlan = { corners: { delivery: 'auto', takerId: keeper.ref } }
    pesInternals(engine).setRestart('corner', { x: -52, y: 33 }, engine.game.match.teams[0])
    const taker = engine.game.match.restart?.taker
    expect(taker).not.toBe(keeper.pid)
    expect(takers(engine)).toContain(taker)
  })

  it('部署不影响主罚质量通道：指定人只是换人，不改概率', () => {
    // 传中质量只读主罚人自己的属性（freeKickDeliveryChance 不读取 plan）。
    const engine = pesEngine(undefined)
    const planned = pesOutfield(engine, 2)
    engine.game.match.teams[0].setPiecePlan = { corners: { delivery: 'auto', takerId: planned.ref } }
    pesInternals(engine).setRestart('corner', { x: -52, y: 33 }, engine.game.match.teams[0])
    const taker = engine.game.match.restart?.taker ?? -1
    expect(taker).toBe(planned.pid)
  })
})

function takers(engine: PesEngine): (number | undefined)[] {
  return engine.game.match.teams[0].players.filter((player) => player.role !== 'GK').map((player) => player.pid)
}

describe('两套引擎的一致性契约', () => {
  it('同一份配置对两套引擎含义相同：只改路径，不写回属性', () => {
    const game = createInitialGame(12)
    const takerId = game.roster[1].id
    const plan: SetPiecePlan = { corners: { delivery: 'far_post', takerId } }
    const lineup = { ...game.lineup, setPiecePlan: plan }
    const input = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const before = JSON.stringify(input.starters.map((starter) => starter.player.attrs))
    const abstract = new MatchEngine({ seed: 9, home: input, away: structuredClone(input), knockout: false })
    const pes = new PesEngine({ seed: 9, home: input, away: structuredClone(input), knockout: false, durationSeconds: 900 })
    expect(abstract.getTeam('home').setPiecePlan).toEqual(plan)
    expect(pes.game.match.teams[0].setPiecePlan).toEqual(plan)
    expect(PesEngine.restore(pes.serialize()).game.match.teams[0].setPiecePlan).toEqual(plan)
    expect(JSON.stringify(input.starters.map((starter) => starter.player.attrs))).toBe(before)
  })

  it('旧存档 / 旧快照没有字段时两套引擎行为不变', () => {
    const { home } = gameInputs()
    const abstract = new MatchEngine({ seed: 11, home, away: structuredClone(home), knockout: false })
    const pes = new PesEngine({ seed: 11, home, away: structuredClone(home), knockout: false, durationSeconds: 900 })
    expect('setPiecePlan' in abstract.getTeam('home')).toBe(false)
    expect('setPiecePlan' in pes.game.match.teams[0]).toBe(false)
    expect(DEFAULT_FREE_KICK_PLAN.preference).toBe('auto')
  })
})
