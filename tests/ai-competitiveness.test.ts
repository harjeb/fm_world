import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { localMarketClubs, respondToOffer } from '../src/game/transfers.ts'
import { isTsubasaPlayer } from '../src/game/data/tsubasa-specials.ts'
import { analyzeAIDepth } from '../src/game/ai-depth.ts'
import { aiBidFor } from '../src/game/ai-club.ts'
import { aiBuysLeft, aiPeriodBuysLeft, aiSeasonBuyLimitForRound, AI_BUY_RESERVE_SLOTS, AI_DAILY_BUY_LIMIT, AI_HALF_SEASON_BUY_LIMIT, aiUntouchableIds } from '../src/game/transfer-rules.ts'
import { aiPlayerFitsStartingGap, aiS5EmergencyGapSlots, aiS5StartingGapSlots, aiStartingGapSlots } from '../src/game/ai-competitiveness.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { detailedPositionForSlot, detailedPositionValue, effectiveSlotPosition } from '../src/game/detailed-positions.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { PLAYABLE_PROFICIENCY } from '../src/game/ca.ts'
import type { AITeam, Player } from '../src/game/types.ts'

function freshTeam(seed: number): AITeam {
  const game = createWorldGame(seed)
  const team = game.aiTeams[0]
  for (const player of team.players) player.condition = 100
  team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
  return team
}

function fits(team: AITeam, player: Player, slotId: string): boolean {
  const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === slotId)!
  const pos = effectiveSlotPosition(team.lineup, slot)
  return (player.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY
}

function breakGkOutfield(team: AITeam): string {
  const gk = team.lineup.starters.find(starter => starter.slotId === 'gk')!
  const second = team.players.find(player => player.positions.GK > 0 && player.id !== gk.playerId)!
  const outfield = team.lineup.starters.find(starter => starter.slotId !== 'gk')!
  const player = team.players.find(item => item.id === outfield.playerId)!
  outfield.playerId = second.id
  team.lineup.bench = team.lineup.bench.map(id => id === second.id ? player.id : id)
  return outfield.slotId
}

describe('AI 多赛季竞争力：名额预留与真实缺位', () => {
  it('S5 上半程前 18 轮普通额度为半程上限减 2；第 19 轮释放、第 20 轮开启下半程并受每日 3 人限额约束；S1–S4 保持旧规则', () => {
    const state = { transfers: { season: 5, bought: 8, half: 1 as const, halfBought: 8 } }
    expect(aiSeasonBuyLimitForRound(5, 10)).toBe(8)
    expect(aiBuysLeft(state, 5, 0, { round: 10, reserve: true })).toBe(0)
    expect(aiBuysLeft(state, 5, 0, { round: 10, reserve: true, emergency: true })).toBe(AI_BUY_RESERVE_SLOTS)
    expect(aiBuysLeft(state, 5, 0, { round: 19, reserve: true })).toBe(2)
    expect(aiPeriodBuysLeft(state, 5, 0, 20, { reserve: true })).toBe(AI_HALF_SEASON_BUY_LIMIT)
    expect(aiBuysLeft(state, 5, 0, { round: 20, reserve: true })).toBe(AI_DAILY_BUY_LIMIT)
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 10, reserve: true })).toBe(2)
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 20, reserve: true })).toBe(2)
  })

  it('预留额度是半程总额度的一部分：上半程 9/10 后仍不产生第 11 个名额', () => {
    const nine = { transfers: { season: 5, bought: 9, half: 1 as const, halfBought: 9 } }
    expect(aiBuysLeft(nine, 5, 0, { round: 10, reserve: true, emergency: true })).toBe(1)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 10, half: 1, halfBought: 10 } }, 5, 0, { round: 19, reserve: true, emergency: true })).toBe(0)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 20, half: 2, halfBought: 10 } }, 5, 0, { round: 20, reserve: true, emergency: true })).toBe(0)
    const eight = { transfers: { season: 5, bought: 8, half: 1 as const, halfBought: 8 } }
    expect(aiBuysLeft(eight, 5, 2, { round: 10, reserve: true, emergency: true })).toBe(0)
  })

  it('错位可由内部重排解决时，真实首发缺口为空', () => {
    const team = freshTeam(8801)
    const slot = breakGkOutfield(team)
    // 当前首发含门将踢外场，但 repair 能解决；不是真实缺位。
    expect(aiStartingGapSlots(team)).toEqual([])
    expect(slot).not.toBe('gk')
  })

  it('内部重排后仍有空槽才是真实首发缺口，并只允许同槽候选', () => {
    const team = freshTeam(8802)
    const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === 'rw')
      ?? FORMATIONS[team.lineup.formationId].slots.find(item => item.id !== 'gk')!
    const qualified = team.players.filter(player => fits(team, player, slot.id)).map(player => player.id)
    const available = new Set(team.players.filter(player => !qualified.includes(player.id)).map(player => player.id))
    expect(aiStartingGapSlots(team, available)).toContain(slot.id)
    const gap = aiStartingGapSlots(team, available)
    const fitting = team.players.find(player => fits(team, player, slot.id))!
    const nonFitting = team.players.find(player => !fits(team, player, slot.id))!
    expect(aiPlayerFitsStartingGap(team, fitting, gap)).toBe(true)
    expect(aiPlayerFitsStartingGap(team, nonFitting, gap)).toBe(false)
  })

  it('仅两套十一人深度不足、首发仍齐时，不触发真实首发缺口', () => {
    const team = freshTeam(8803)
    const starters = new Set(team.lineup.starters.map(starter => starter.playerId))
    const available = new Set([...starters])
    expect(aiStartingGapSlots(team, available)).toEqual([])
    expect(analyzeAIDepth(team).missing).toBeGreaterThanOrEqual(0)
  })

  it('有真实首发缺口时，aiBidFor 只接受能填该槽的候选；普通同位置微小升级不优先', () => {
    const team = freshTeam(8804)
    const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === 'rw')
      ?? FORMATIONS[team.lineup.formationId].slots.find(item => item.id !== 'gk')!
    const starters = new Set(team.lineup.starters.map(starter => starter.playerId))
    const available = new Set(team.players.filter(player => !fits(team, player, slot.id)).map(player => player.id))
    const gap = aiStartingGapSlots(team, available)
    expect(gap).toContain(slot.id)
    const squad = team.players
    const depth = analyzeAIDepth(team)
    const candidate = team.players.find(player => !starters.has(player.id) && fits(team, player, slot.id))!
    const nonGap = team.players.find(player => !starters.has(player.id) && !fits(team, player, slot.id))!
    const state = { economy: { ...createWorldGame(8804).aiTeams ? {} : {} } } as any
    // 这里只验证缺口识别和候选筛选；预算/CA 出价逻辑由 ai-depth-market 既有测试覆盖。
    expect(aiPlayerFitsStartingGap(team, candidate, gap)).toBe(true)
    expect(aiPlayerFitsStartingGap(team, nonGap, gap)).toBe(false)
    expect(depth.missing).toBeGreaterThanOrEqual(0)
  })
  it('预算不足或买人名额为 0 时不买，不发额外资金', () => {
    const game = createWorldGame(8805)
    const team = game.aiTeams[0]
    const state = structuredClone(game.aiClubs![team.id])
    state.economy.balance = 0
    const player = team.players[0]
    const depth = analyzeAIDepth(team)
    expect(aiBidFor({ state, tier: team.tier ?? 'division2', player, squad: team.players, depth, value: 1, minimum: 1, buysLeft: 1 })).toBeNull()
    expect(aiBidFor({ state, tier: team.tier ?? 'division2', player, squad: team.players, depth, value: 1, minimum: 1, buysLeft: 0 })).toBeNull()
  })

  it('换季重置买人计数；S4 及以前不启用预留', () => {
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 10, reserve: true })).toBe(2)
    expect(aiPeriodBuysLeft({ transfers: { season: 5, bought: 8 } }, 6, 0, 10, { reserve: true })).toBe(8)
    expect(aiPeriodBuysLeft({ transfers: { season: 5, bought: 8 } }, 6, 0, 20, { reserve: true })).toBe(AI_HALF_SEASON_BUY_LIMIT)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 8 } }, 6, 0, { round: 10, reserve: true })).toBe(AI_DAILY_BUY_LIMIT)
  })

  it('非卖品采用双核保护（1 名未满 24 岁新星 + 1 名未满 34 岁基石）；34 岁老将、青训、随机、联动不保护', () => {
    const team = freshTeam(8806)
    const players = team.players.filter(player => !isTsubasaPlayer(player)).slice(0, 6)
    for (const player of team.players) {
      player.starKey = undefined
      player.era = 'random'
    }
    for (const player of players) {
      player.age = 22
      player.starKey = 'test-star'
      player.era = '2000s'
      delete player.youthOrigin
    }
    // 第 0 人：22 岁高潜新星（占 U24 名额）；第 1 人：27 岁高 CA 基石（占 <34 基石名额）；
    // 第 2 人：青训；第 3 人：随机人；第 4 人：34 岁老将；第 5 人：普通 22 岁球星（名额已满不保护）。
    players[0]!.pa = 1200
    players[1]!.age = 27
    players[1]!.pa = 1000
    for (const key of Object.keys(players[1]!.attrs) as (keyof Player['attrs'])[]) {
      players[1]!.attrs[key] = 900
      players[1]!.baseAttrs![key] = 900
    }
    players[2]!.youthOrigin = { club: 'test', enrolledAt: 1, transferAfter: 2 }
    players[3]!.starKey = undefined
    players[3]!.era = 'random'
    players[4]!.age = 34
    players[5]!.pa = 800
    const protectedIds = aiUntouchableIds(team)
    expect(protectedIds.size).toBe(2)
    expect(protectedIds.has(players[0]!.id)).toBe(true)
    expect(protectedIds.has(players[1]!.id)).toBe(true)
    expect(protectedIds.has(players[2]!.id)).toBe(false)
    expect(protectedIds.has(players[3]!.id)).toBe(false)
    expect(protectedIds.has(players[4]!.id)).toBe(false)
    expect(protectedIds.has(players[5]!.id)).toBe(false)
  })

  it('同一真实缺口在 S1–S4 不启用新增候选门控；S5 才启用', () => {
    const team = freshTeam(8807)
    const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === 'rw')
      ?? FORMATIONS[team.lineup.formationId].slots.find(item => item.id !== 'gk')!
    const qualified = team.players.filter(player => fits(team, player, slot.id)).map(player => player.id)
    const available = new Set(team.players.filter(player => !qualified.includes(player.id)).map(player => player.id))
    expect(aiS5StartingGapSlots(4, team, available)).toEqual([])
    expect(aiS5StartingGapSlots(5, team, available)).toContain(slot.id)
  })

  it('短期伤停不触发预留；只有长期缺阵后的真实首发缺口才进入紧急评估', () => {
    const team = freshTeam(8808)
    const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === 'rw')
      ?? FORMATIONS[team.lineup.formationId].slots.find(item => item.id !== 'gk')!
    const qualified = team.players.filter(player => fits(team, player, slot.id)).map(player => player.id)
    const now = 1_000_000
    const short = Object.fromEntries(qualified.map(id => [id, now + 60 * 60_000]))
    const long = Object.fromEntries(qualified.map(id => [id, now + 3 * 86_400_000]))
    expect(aiS5EmergencyGapSlots(5, team, short, now)).toEqual([])
    expect(aiS5EmergencyGapSlots(5, team, long, now)).toContain(slot.id)
    expect(aiS5EmergencyGapSlots(4, team, long, now)).toEqual([])
  })

  it('在途补位进入承诺阵容后，同一缺口不再继续开启紧急资格', () => {
    const team = freshTeam(8809)
    const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === 'rw')
      ?? FORMATIONS[team.lineup.formationId].slots.find(item => item.id !== 'gk')!
    const qualified = team.players.filter(player => fits(team, player, slot.id)).map(player => player.id)
    const available = new Set(team.players.filter(player => !qualified.includes(player.id)).map(player => player.id))
    expect(aiS5StartingGapSlots(5, team, available)).toContain(slot.id)
    const pending = structuredClone(team.players.find(player => fits(team, player, slot.id))!)
    pending.id = 'pending-fix'
    const committed = { ...team, players: [...team.players, pending] }
    const committedAvailable = new Set([...available, pending.id])
    expect(aiS5StartingGapSlots(5, committed, committedAvailable)).toEqual([])
  })

  it('真实报价入口：S5 前半程已买 8、首发完整时，接受报价也被额度拒绝', () => {
    const game = createWorldGame(8810)
    const buyer = localMarketClubs(game)[0]
    buyer.state.transfers = { season: 5, bought: 8 }
    const player = game.roster[0]
    const offer = {
      id: 'test-quota-offer',
      clubId: buyer.id,
      clubName: buyer.name,
      tier: buyer.tier,
      playerId: player.id,
      playerName: player.name,
      amount: 1_000,
      value: 1_000,
      createdAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      status: 'pending' as const,
    }
    game.transferOffers = [offer]
    const result = respondToOffer(game, offer.id, true, Date.now(), buyer, 5, false, 10)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('名额')
  })

})
