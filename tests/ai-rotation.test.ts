import { describe, expect, it } from 'vitest'
import { AI_REST_BELOW, aiRotatedLineup, autoFillLineup, repairAIStartingLineup, validateLineup } from '../src/game/squad.ts'
import { simulateAIvsAIState, teamInputFromAI } from '../src/game/match/setup.ts'
import { createWorldGame } from '../src/game/world.ts'
import { detailedPositionForSlot, detailedPositionValue } from '../src/game/detailed-positions.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { PLAYABLE_PROFICIENCY } from '../src/game/ca.ts'
import type { AITeam, Lineup } from '../src/game/types.ts'

function freshTeams(seed: number): AITeam[] {
  const game = createWorldGame(seed)
  for (const team of game.aiTeams) for (const player of team.players) player.condition = 100
  return game.aiTeams
}

const startersOf = (team: AITeam, input = teamInputFromAI(team, undefined, { rotate: true })) => input.starters.map((starter) => starter.player.id)

describe(`电脑球队体能低于 ${AI_REST_BELOW} 就轮换`, () => {
  it('体能都够时阵容不变；有人低于 80 就换上同位置体能够的人，存档里的阵容不动', () => {
    const [team] = freshTeams(7100)
    const stored = structuredClone(team.lineup)
    expect(startersOf(team)).toEqual(team.lineup.starters.map((starter) => starter.playerId))

    const tired = team.players.find((player) => player.id === team.lineup.starters.find((starter) => !starter.slotId.toLowerCase().includes('gk'))!.playerId)!
    tired.condition = AI_REST_BELOW - 1
    const rotated = startersOf(team)
    expect(rotated).not.toContain(tired.id)
    expect(rotated).toHaveLength(11)
    expect(team.lineup).toEqual(stored)
    // 不轮换（有教练的球队）照旧用存的阵容
    expect(startersOf(team, teamInputFromAI(team))).toContain(tired.id)
  })

  it('健康达标阵容能凑齐时不例外启用疲劳门将；全员疲劳时仍可排齐', () => {
    const [team] = freshTeams(7101)
    for (const player of team.players) if (player.positions.GK > 0) player.condition = 20
    const lineup = aiRotatedLineup(team.players, team.lineup.formationId, team.lineup.tactics)
    expect(validateLineup(team.players, lineup).valid).toBe(true)
    const keeper = team.players.find((player) => player.id === lineup.starters.find((starter) => starter.slotId === lineup.starters[0].slotId)!.playerId)!
    expect(keeper.positions.GK).toBe(0)
    expect(lineup.starters.every(s => team.players.find(p => p.id === s.playerId)!.condition! >= AI_REST_BELOW)).toBe(true)

    // 全队都累：还是能排出 11 人
    for (const player of team.players) player.condition = 10
    const exhausted = aiRotatedLineup(team.players, team.lineup.formationId, team.lineup.tactics)
    expect(exhausted.starters).toHaveLength(11)
    expect(validateLineup(team.players, exhausted).valid).toBe(true)
  })

  it('电脑球队之间的联赛默认轮换：累的首发这场不上', () => {
    const [home, away] = freshTeams(7102)
    const tiredIds = home.lineup.starters.slice(1, 5).map((starter) => starter.playerId)
    for (const id of tiredIds) home.players.find((player) => player.id === id)!.condition = 40
    const state = simulateAIvsAIState(home, away, 1)
    const onPitchAtKickoff = state.teams[0].players.map((player) => player.sourceId)
    for (const id of tiredIds) expect(onPitchAtKickoff).not.toContain(id)
  })
})
function unqualifiedStarters(team: AITeam, lineup: Lineup): string[] {
  const formation = FORMATIONS[team.lineup.formationId]
  return formation.slots.filter(slot => {
    const starter = lineup.starters.find(item => item.slotId === slot.id)
    const player = starter ? team.players.find(item => item.id === starter.playerId) : undefined
    const pos = detailedPositionForSlot(slot)
    return !player || !((player.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY)
  }).map(slot => slot.id)
}

describe('AI 最终锁阵首发修复', () => {
  it('同一批球员里把门将挪出外场；修复后 11 人合格、重复执行结果一致', () => {
    const [team] = freshTeams(7110)
    const gkStarter = team.lineup.starters.find(starter => starter.slotId === 'gk')!
    const secondGk = team.players.find(player => player.positions.GK > 0 && player.id !== gkStarter.playerId)!
    const outfieldStarter = team.lineup.starters.find(starter => starter.slotId !== 'gk')!
    const outfieldPlayer = team.players.find(player => player.id === outfieldStarter.playerId)!
    outfieldStarter.playerId = secondGk.id
    team.lineup.bench = team.lineup.bench.map(id => id === secondGk.id ? outfieldPlayer.id : id)

    expect(validateLineup(team.players, team.lineup).valid).toBe(true)
    expect(unqualifiedStarters(team, team.lineup)).toContain(outfieldStarter.slotId)

    const repaired = repairAIStartingLineup(team, { available: new Set(team.players.map(player => player.id)) })
    expect(repaired.changed).toBe(true)
    expect(repaired.gapSlots).toEqual([])
    expect(unqualifiedStarters(team, repaired.lineup)).toEqual([])
    expect(new Set(repaired.lineup.starters.map(starter => starter.playerId)).size).toBe(11)

    const again = repairAIStartingLineup({ ...team, lineup: repaired.lineup }, { available: new Set(team.players.map(player => player.id)) })
    expect(again.changed).toBe(false)
    expect(again.lineup.starters).toEqual(repaired.lineup.starters)
  })

  it('已有 11 人全部合格时原样保留，不按 CA 重排', () => {
    const [team] = freshTeams(7111)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const before = structuredClone(team.lineup.starters)
    const repaired = repairAIStartingLineup(team, { available: new Set(team.players.map(player => player.id)) })
    expect(repaired.changed).toBe(false)
    expect(repaired.lineup).toBe(team.lineup)
    expect(repaired.lineup.starters).toEqual(before)
  })

  it('最终 teamInputFromAI 使用修复后的阵容；伤停/停赛球员不会进入首发', () => {
    const [team] = freshTeams(7112)
    const gkStarter = team.lineup.starters.find(starter => starter.slotId === 'gk')!
    const secondGk = team.players.find(player => player.positions.GK > 0 && player.id !== gkStarter.playerId)!
    const outfieldStarter = team.lineup.starters.find(starter => starter.slotId !== 'gk')!
    const outfieldPlayer = team.players.find(player => player.id === outfieldStarter.playerId)!
    outfieldStarter.playerId = secondGk.id
    team.lineup.bench = team.lineup.bench.map(id => id === secondGk.id ? outfieldPlayer.id : id)
    const unavailable = new Set([secondGk.id])

    const input = teamInputFromAI(team, undefined, { rotate: true, injured: unavailable, repairLineup: true })
    const used = input.starters.map(starter => starter.player)
    expect(used).toHaveLength(11)
    expect(new Set(used.map(player => player.id)).size).toBe(11)
    expect(used.some(player => player.id === secondGk.id)).toBe(false)
    for (const starter of input.starters) {
      const slot = FORMATIONS[team.lineup.formationId].slots.find(item => item.id === starter.slotId)!
      const pos = detailedPositionForSlot(slot)
      expect((starter.player.positions.GK > 0) === (pos === 'GK')).toBe(true)
      expect(detailedPositionValue(starter.player, pos)).toBeGreaterThanOrEqual(PLAYABLE_PROFICIENCY)
    }
  })
  it('一个不可避免的左后卫缺口不应阻止修复右边锋的门将错位', () => {
    const [team] = freshTeams(7115)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const formation = FORMATIONS[team.lineup.formationId]
    const lb = formation.slots.find(slot => slot.id === 'lb')!
    const rw = formation.slots.find(slot => slot.id === 'rw') ?? formation.slots.find(slot => slot.id !== 'gk')!
    const fits = (playerId: string, slot: typeof lb) => {
      const player = team.players.find(item => item.id === playerId)!
      const pos = detailedPositionForSlot(slot)
      return (player.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY
    }
    // 左后卫没有任何合格可用人；右路则把门将放上去，且合格右边锋仍在替补。
    const lbCandidates = team.players.filter(player => fits(player.id, lb)).map(player => player.id)
    const available = new Set(team.players.filter(player => !lbCandidates.includes(player.id)).map(player => player.id))
    const gkStarter = team.lineup.starters.find(starter => starter.slotId === 'gk')!
    const secondGk = team.players.find(player => player.positions.GK > 0 && player.id !== gkStarter.playerId)!
    const rwStarter = team.lineup.starters.find(starter => starter.slotId === rw.id)!
    const rwPlayer = team.players.find(player => player.id === rwStarter.playerId)!
    rwStarter.playerId = secondGk.id
    team.lineup.bench = team.lineup.bench.map(id => id === secondGk.id ? rwPlayer.id : id)

    const repaired = repairAIStartingLineup(team, { available })
    expect(repaired.impossible).toBe(true)
    expect(repaired.gapSlots).toEqual(['lb'])
    expect(repaired.changed).toBe(true)
    const players = repaired.lineup.starters.map(starter => team.players.find(player => player.id === starter.playerId)!)
    expect(new Set(players.map(player => player.id)).size).toBe(11)
    expect(players.some(player => player.id === secondGk.id && repaired.lineup.starters.find(starter => starter.playerId === player.id)!.slotId !== 'gk')).toBe(false)
    // 右边锋必须被修成合格球员；左后卫是唯一保留的缺口。
    const rwRepaired = repaired.lineup.starters.find(starter => starter.slotId === rw.id)!
    const rwPlayerAfter = team.players.find(player => player.id === rwRepaired.playerId)!
    expect((rwPlayerAfter.positions.GK > 0) === (detailedPositionForSlot(rw) === 'GK')).toBe(true)
    expect(detailedPositionValue(rwPlayerAfter, detailedPositionForSlot(rw))).toBeGreaterThanOrEqual(PLAYABLE_PROFICIENCY)
    const stillBad = unqualifiedStarters(team, repaired.lineup)
    expect(stillBad).toEqual(['lb'])
  })

  it('唯一多面手不能同时占两个槽位；无法覆盖时返回原阵容且不重复', () => {
    const [team] = freshTeams(7113)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const formation = FORMATIONS[team.lineup.formationId]
    const fits = (playerId: string, slotId: string) => {
      const slot = formation.slots.find(item => item.id === slotId)!
      const player = team.players.find(item => item.id === playerId)!
      const pos = detailedPositionForSlot(slot)
      return (player.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY
    }
    let flex: string | undefined
    let pair: [string, string] | undefined
    for (let i = 0; i < formation.slots.length && !flex; i++) {
      for (let j = i + 1; j < formation.slots.length && !flex; j++) {
        const common = team.players.find(player => fits(player.id, formation.slots[i]!.id) && fits(player.id, formation.slots[j]!.id))
        if (common) { flex = common.id; pair = [formation.slots[i]!.id, formation.slots[j]!.id] }
      }
    }
    expect(pair).toBeDefined()
    const available = new Set(team.players.filter(player => player.id === flex || (!fits(player.id, pair![0]) && !fits(player.id, pair![1]))).map(player => player.id))
    const repaired = repairAIStartingLineup(team, { available })
    expect(repaired.impossible).toBe(true)
    expect(repaired.gapSlots.length).toBeGreaterThan(0)
    expect(new Set(repaired.lineup.starters.map(starter => starter.playerId)).size).toBe(11)
  })

  it('单机 AI 对 AI 的实际比赛状态使用修复后的首发', () => {
    const [home, away] = freshTeams(7114)
    const gkStarter = home.lineup.starters.find(starter => starter.slotId === 'gk')!
    const secondGk = home.players.find(player => player.positions.GK > 0 && player.id !== gkStarter.playerId)!
    const outfieldStarter = home.lineup.starters.find(starter => starter.slotId !== 'gk')!
    const outfieldPlayer = home.players.find(player => player.id === outfieldStarter.playerId)!
    outfieldStarter.playerId = secondGk.id
    home.lineup.bench = home.lineup.bench.map(id => id === secondGk.id ? outfieldPlayer.id : id)

    const state = simulateAIvsAIState(home, away, 42, undefined, undefined, undefined, undefined, true, undefined, undefined, undefined, undefined, undefined, undefined, true)
    const gkOutfield = state.teams[0].players.filter(player => player.positions.GK > 0 && player.slotId !== 'gk')
    expect(gkOutfield).toEqual([])
  })

})
