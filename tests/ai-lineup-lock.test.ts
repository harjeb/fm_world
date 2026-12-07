import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { computeMatchJob } from '../server/match-job.ts'
import { buildMatchEngineForGame, simulateAIvsAIState } from '../src/game/match/setup.ts'
import { autoFillLineup, repairAIStartingLineup, validateLineup } from '../src/game/squad.ts'
import { detailedPositionForSlot, detailedPositionValue, effectiveSlotPosition } from '../src/game/detailed-positions.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { PLAYABLE_PROFICIENCY } from '../src/game/ca.ts'
import type { AITeam, Lineup } from '../src/game/types.ts'
import type { MatchJob } from '../server/match-job.ts'

function freshTeam(seed: number): { game: ReturnType<typeof createWorldGame>; team: AITeam } {
  const game = createWorldGame(seed)
  for (const ai of game.aiTeams) for (const player of ai.players) player.condition = 100
  return { game, team: game.aiTeams[0] }
}

function starterAt(team: AITeam, slotId: string): string | undefined {
  return team.lineup.starters.find(starter => starter.slotId === slotId)?.playerId
}

function outfieldStarter(team: AITeam): Lineup['starters'][number] {
  return team.lineup.starters.find(starter => starter.slotId !== 'gk')!
}

function breakWithGkOutfield(team: AITeam): { slotId: string; injuredGk: string; healthyGk: string } {
  const gk = starterAt(team, 'gk')!
  const healthyGk = team.players.find(player => player.positions.GK > 0 && player.id !== gk)!
  const outfield = outfieldStarter(team)
  const original = team.players.find(player => player.id === outfield.playerId)!
  outfield.playerId = healthyGk.id
  team.lineup.bench = team.lineup.bench.map(id => id === healthyGk.id ? original.id : id)
  return { slotId: outfield.slotId, injuredGk: gk, healthyGk: healthyGk.id }
}

function gkAt(team: AITeam, players: { id?: string; sourceId?: string; slotId?: string }[]): string | undefined {
  return players.find(player => player.slotId === 'gk')?.sourceId ?? players.find(player => player.slotId === 'gk')?.id
}

describe('AI 正式联赛最终锁阵：伤停、缺口与位置口径', () => {
  it('单机玩家对 AI 联赛：受伤门将不出现在开球首发，健康替补门将出现在门将槽位', () => {
    const { game, team } = freshTeam(9921)
    const gk = starterAt(team, 'gk')!
    const gkCandidates = team.players.filter(player => player.positions.GK > 0 && player.id !== gk)
    const healthy = gkCandidates[0]!
    const now = Date.now()
    game.injuries = { ...(game.injuries ?? {}) }
    // 让这名替补成为唯一健康门将，验证它确实被选入开球首发。
    for (const player of gkCandidates) game.injuries[player.id] = now + 120_000
    delete game.injuries[healthy.id]
    game.injuries[gk] = now + 120_000

    const engine = buildMatchEngineForGame(game, {
      isLeague: true,
      opponentId: team.id,
      opponentName: team.name,
      seed: 9921,
      homeAway: 'home',
    }, team, now)
    const aiPlayers = engine.state.teams[1].players
    expect(gkAt(team, aiPlayers)).toBe(healthy.id)
    expect(aiPlayers.some(player => (player.sourceId ?? player.id) === gk)).toBe(false)
  })

  it('单机 AI 对 AI 联赛：按开球时伤停选阵，受伤门将不首发，健康替补门将在门将槽位', () => {
    const { game, team } = freshTeam(9922)
    const away = game.aiTeams[1]
    const gk = starterAt(team, 'gk')!
    const gkCandidates = team.players.filter(player => player.positions.GK > 0 && player.id !== gk)
    const healthy = gkCandidates[0]!
    const now = Date.now()
    const injuries: Record<string, number> = {}
    for (const player of gkCandidates) injuries[player.id] = now + 120_000
    delete injuries[healthy.id]
    injuries[gk] = now + 120_000

    const state = simulateAIvsAIState(
      team, away, 9922, 0, injuries, now, new Set(), true,
      undefined, 86_400_000, undefined, 5, undefined, undefined, true,
    )
    const aiPlayers = state.teams[0].players
    expect(gkAt(team, aiPlayers)).toBe(healthy.id)
    expect(aiPlayers.some(player => (player.sourceId ?? player.id) === gk)).toBe(false)
  })

  it('没有同类别兜底时保留其他修复、只留下真实门将缺口，不重新带回不可用球员', () => {
    const { team } = freshTeam(9923)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const rw = team.lineup.starters.find(starter => starter.slotId === 'rw') ?? outfieldStarter(team)
    const rwPlayer = team.players.find(player => player.id === rw.playerId)!
    const gks = team.players.filter(player => player.positions.GK > 0)
    rw.playerId = gks[1]!.id
    team.lineup.bench = team.lineup.bench.map(id => id === gks[1]!.id ? rwPlayer.id : id)
    const available = new Set(team.players.filter(player => player.positions.GK === 0).map(player => player.id))

    const repaired = repairAIStartingLineup(team, { available })
    expect(repaired.impossible).toBe(true)
    expect(repaired.gapSlots).toEqual(['gk'])
    expect(repaired.lineup.starters).toHaveLength(11)
    const validation = validateLineup(team.players, repaired.lineup)
    expect(validation.valid).toBe(true)
    expect(validation.warnings.some(text => text.includes('不是门将'))).toBe(true)
    const emergency = repaired.lineup.starters.find(starter => starter.slotId === 'gk')!
    expect(team.players.find(player => player.id === emergency.playerId)!.positions.GK).toBe(0)
    expect(new Set(repaired.lineup.starters.map(starter => starter.playerId)).size).toBe(11)
    expect(repaired.lineup.starters.every(starter => available.has(starter.playerId))).toBe(true)
    expect(repaired.lineup.starters.some(starter => gks.some(gk => gk.id === starter.playerId))).toBe(false)
    const repairedRw = repaired.lineup.starters.find(starter => starter.slotId === rw.slotId)!
    expect(repairedRw.playerId).not.toBe(gks[1]!.id)
    expect((team.players.find(player => player.id === repairedRw.playerId)!.positions.GK > 0)).toBe(false)
  })

  it('所有门将不可用时，单机玩家对 AI 仍能开球，并由健康外场球员临时守门', () => {
    const { game, team } = freshTeam(9928)
    const now = Date.now()
    const gks = team.players.filter(player => player.positions.GK > 0)
    for (const gk of gks) game.injuries = { ...(game.injuries ?? {}), [gk.id]: now + 120_000 }
    const engine = buildMatchEngineForGame(game, {
      isLeague: true,
      opponentId: team.id,
      opponentName: team.name,
      seed: 9928,
      homeAway: 'home',
    }, team, now)
    const aiPlayers = engine.state.teams[1].players
    const emergency = aiPlayers.find(player => player.slotId === 'gk')!
    const roster = team.players.find(player => player.id === (emergency.sourceId ?? emergency.id))
    expect(roster?.positions.GK ?? 0).toBe(0)
    expect(aiPlayers).toHaveLength(11)
  })

  it('按实际战术位置判断：适合实际位置但默认位置不合格的首发保留', () => {
    const { team } = freshTeam(9924)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const formation = FORMATIONS[team.lineup.formationId]
    const rw = formation.slots.find(slot => slot.id === 'rw') ?? formation.slots.find(slot => slot.id !== 'gk')!
    const lw = formation.slots.find(slot => slot.id === 'lw') ?? rw
    const starters = new Set(team.lineup.starters.map(starter => starter.playerId))
    const actualFit = team.players.find(player => !starters.has(player.id)
      && player.positions.GK === 0
      && detailedPositionValue(player, 'LWF') >= PLAYABLE_PROFICIENCY
      && detailedPositionValue(player, 'RWF') < PLAYABLE_PROFICIENCY)!
    const defaultOnly = team.players.find(player => !starters.has(player.id)
      && player.positions.GK === 0
      && detailedPositionValue(player, 'RWF') >= PLAYABLE_PROFICIENCY
      && detailedPositionValue(player, 'LWF') < PLAYABLE_PROFICIENCY)!
    team.lineup.customPositions = { [rw.id]: { x: lw.x, y: lw.y } }
    const rwStarter = team.lineup.starters.find(starter => starter.slotId === rw.id)!
    const original = rwStarter.playerId
    rwStarter.playerId = actualFit.id
    team.lineup.bench = [original, ...team.lineup.bench.filter(id => id !== actualFit.id && id !== original)].slice(0, 7)
    expect(effectiveSlotPosition(team.lineup, rw)).toBe('LWF')
    expect(validateLineup(team.players, team.lineup).errors).toEqual([])
    const repaired = repairAIStartingLineup(team, { available: new Set(team.players.map(player => player.id)) })
    expect(repaired.changed).toBe(false)
    expect(repaired.lineup.starters.find(starter => starter.slotId === rw.id)?.playerId).toBe(actualFit.id)
    expect(defaultOnly).toBeDefined()
  })

  it('按实际战术位置判断：只适合默认位置、不适合实际位置的首发有合格替补时换下', () => {
    const { team } = freshTeam(9925)
    team.lineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const formation = FORMATIONS[team.lineup.formationId]
    const rw = formation.slots.find(slot => slot.id === 'rw') ?? formation.slots.find(slot => slot.id !== 'gk')!
    const lw = formation.slots.find(slot => slot.id === 'lw') ?? rw
    const starters = new Set(team.lineup.starters.map(starter => starter.playerId))
    const defaultOnly = team.players.find(player => !starters.has(player.id)
      && player.positions.GK === 0
      && detailedPositionValue(player, 'RWF') >= PLAYABLE_PROFICIENCY
      && detailedPositionValue(player, 'LWF') < PLAYABLE_PROFICIENCY)!
    team.lineup.customPositions = { [rw.id]: { x: lw.x, y: lw.y } }
    const rwStarter = team.lineup.starters.find(starter => starter.slotId === rw.id)!
    const original = rwStarter.playerId
    rwStarter.playerId = defaultOnly.id
    team.lineup.bench = [original, ...team.lineup.bench.filter(id => id !== defaultOnly.id && id !== original)].slice(0, 7)
    const repaired = repairAIStartingLineup(team, { available: new Set(team.players.map(player => player.id)) })
    expect(repaired.changed).toBe(true)
    const after = repaired.lineup.starters.find(starter => starter.slotId === rw.id)!
    expect(after.playerId).not.toBe(defaultOnly.id)
    expect(detailedPositionValue(team.players.find(player => player.id === after.playerId)!, effectiveSlotPosition(repaired.lineup, rw))).toBeGreaterThanOrEqual(PLAYABLE_PROFICIENCY)
    expect(repaired.lineup.customPositions?.[rw.id]).toEqual({ x: lw.x, y: lw.y })
  })

  it('默认不修复：模拟入口需要调用方显式开启；开启后才修复', () => {
    const { game, team } = freshTeam(9926)
    const away = game.aiTeams[1]
    const { slotId, healthyGk } = breakWithGkOutfield(team)
    const now = Date.now()
    const noRepair = simulateAIvsAIState(team, away, 9926, 0, undefined, now, new Set(), true)
    expect(noRepair.teams[0].players.some(player => player.slotId === slotId && player.positions.GK > 0)).toBe(true)

    const repaired = simulateAIvsAIState(team, away, 9926, 0, undefined, now, new Set(), true, undefined, 86_400_000, undefined, 5, undefined, undefined, true)
    expect(repaired.teams[0].players.some(player => player.slotId === slotId && player.positions.GK > 0)).toBe(false)
    expect(repaired.teams[0].players.some(player => player.sourceId === healthyGk && player.slotId !== 'gk')).toBe(false)
  })
  it('联机新任务 lineupLocked：PES 开球 11 个 ID/槽位与锁阵快照一致', () => {
    const { game, team } = freshTeam(9927)
    const human = structuredClone(game.aiTeams[1])
    human.id = 'human-fixture'
    human.name = '真人夹具'
    const lockLineup = autoFillLineup(team.players, team.lineup.formationId, team.lineup.tactics, team.lineup)
    const now = Date.now()
    const job: MatchJob = {
      id: 'lineup-lock-test',
      season: 1,
      divisionId: 'test',
      round: 1,
      kickoffAt: now,
      lockedAt: now - 30 * 60_000,
      seed: 9927,
      gameDayMs: 86_400_000,
      home: { team: { ...structuredClone(team), lineup: lockLineup }, injuries: {}, suspended: [], medical: 25, tacticsStage: 25, stadiumStage: 25, ai: true, lineupLocked: true },
      away: { team: human, injuries: {}, suspended: [], medical: 25, tacticsStage: 25, stadiumStage: 25, coachId: 'human' },
    }
    const result = computeMatchJob(job)
    expect(result.initialState).toBeDefined()
    const engineStarters = result.initialState!.teams[0].players.map(player => ({ id: player.sourceId ?? player.id, slot: player.slotId }))
    const lockStarters = lockLineup.starters.map(starter => ({ id: starter.playerId, slot: starter.slotId }))
    expect(engineStarters).toEqual(lockStarters)
  })

})
