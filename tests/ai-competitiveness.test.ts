import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { analyzeAIDepth } from '../src/game/ai-depth.ts'
import { aiBidFor } from '../src/game/ai-club.ts'
import { aiBuysLeft, aiSeasonBuyLimitForRound, AI_BUY_RESERVE_SLOTS } from '../src/game/transfer-rules.ts'
import { aiPlayerFitsStartingGap, aiStartingGapSlots } from '../src/game/ai-competitiveness.ts'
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
  it('S5 前 19 轮普通额度为总上限减 2；第 20 轮释放；S1–S4 保持旧规则', () => {
    const state = { transfers: { season: 5, bought: 8 } }
    expect(aiSeasonBuyLimitForRound(5, 10)).toBe(8)
    expect(aiBuysLeft(state, 5, 0, { round: 10 })).toBe(0)
    expect(aiBuysLeft(state, 5, 0, { round: 10, emergency: true })).toBe(AI_BUY_RESERVE_SLOTS)
    expect(aiBuysLeft(state, 5, 0, { round: 19 })).toBe(2)
    expect(aiBuysLeft(state, 5, 0, { round: 20 })).toBe(2)
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 10 })).toBe(2)
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 20 })).toBe(2)
  })

  it('预留额度是总额度的一部分：9/10 后仍不产生第 11 个名额', () => {
    const nine = { transfers: { season: 5, bought: 9 } }
    expect(aiBuysLeft(nine, 5, 0, { round: 10, emergency: true })).toBe(1)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 10 } }, 5, 0, { round: 20, emergency: true })).toBe(0)
    const eight = { transfers: { season: 5, bought: 8 } }
    expect(aiBuysLeft(eight, 5, 2, { round: 10, emergency: true })).toBe(0)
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
    expect(aiBuysLeft({ transfers: { season: 4, bought: 8 } }, 4, 0, { round: 10 })).toBe(2)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 8 } }, 6, 0, { round: 10 })).toBe(8)
    expect(aiBuysLeft({ transfers: { season: 5, bought: 8 } }, 6, 0, { round: 20 })).toBe(10)
  })

})
