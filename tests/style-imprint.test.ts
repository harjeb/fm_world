import { describe, expect, it } from 'vitest'
import { preserveStyleImprints } from '../server/style-imprint-guard.ts'
import { addTrainedCard, equipCard, untrainedPlayer } from '../src/game/cards.ts'
import { startTraining } from '../src/game/actions.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { buildMatchTeam, toMatchPlayer } from '../src/game/match/team.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { PITCH_POSITIONS } from '../src/game/pitch-zones.ts'
import { playerFixture, simulateFixture } from '../src/game/season.ts'
import { createInitialGame } from '../src/game/state.ts'
import { awardStyleImprintXp, ensureAIStyleImprints, selectStyleImprint, STYLE_IMPRINT_GROUPS, styleImprintTier } from '../src/game/style-imprint.ts'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'

function gameInSeasonFive(seed = 105) {
  const game = createInitialGame(seed)
  game.season.index = 5
  return game
}

describe('S5 球员风格烙印', () => {
  it('21 条路线覆盖 13 个位置；只允许为本队球员选择，重选不清零、换路线才清零', () => {
    expect(STYLE_IMPRINT_GROUPS.flatMap(g => [...g.positions]).sort()).toEqual([...PITCH_POSITIONS].sort())
    expect(new Set(STYLE_IMPRINT_GROUPS.flatMap(g => g.routes.map(([id]) => id))).size).toBe(21)
    const game = gameInSeasonFive()
    const player = game.roster.find(p => !p.basePositions.GK)!
    const gk = game.roster.find(p => p.basePositions.GK > 0)!
    game.season.index = 4
    expect(selectStyleImprint(game, player.id, 'half-turn').ok).toBe(false)
    game.season.index = 5
    expect(selectStyleImprint(game, 'someone-else', 'half-turn').ok).toBe(false)
    expect(selectStyleImprint(game, player.id, '__proto__').ok).toBe(false)
    expect(selectStyleImprint(game, player.id, 'seal-angle').ok).toBe(false)
    expect(selectStyleImprint(game, gk.id, 'seal-angle').ok).toBe(true)
    expect(selectStyleImprint(game, player.id, 'half-turn', true).ok).toBe(false)
    expect(selectStyleImprint(game, player.id, 'half-turn')).toEqual({ ok: true, changed: true })
    player.styleImprint!.xp = 80
    expect(selectStyleImprint(game, player.id, 'half-turn')).toEqual({ ok: true, changed: false })
    expect(player.styleImprint!.xp).toBe(80)
    expect(selectStyleImprint(game, player.id, 'box-wall')).toEqual({ ok: true, changed: true })
    expect(player.styleImprint).toEqual({ id: 'box-wall', xp: 0 })
  })

  it('换卡与剥离卡片保留经验，新路线优先且不写入角色卡', () => {
    const game = gameInSeasonFive()
    const player = game.roster.find(p => !p.basePositions.GK)!
    expect(startTraining(game, player.id, 702).ok).toBe(true)
    const session = game.training[player.id]
    session.routeId = 'safe_organization'
    const card = addTrainedCard(game, session)
    expect(equipCard(game, player.id, card.id).ok).toBe(true)
    expect(toMatchPlayer(player, 'home', 'cm_organizer', 'cm', 'CM').routeId).toBe('safe_organization')
    selectStyleImprint(game, player.id, 'half-turn')
    player.styleImprint!.xp = 126
    expect(card).not.toHaveProperty('styleImprint')
    expect(toMatchPlayer(player, 'home', 'cm_organizer', 'cm', 'CM')).toMatchObject({ styleImprint: { id: 'half-turn', xp: 126 } })
    expect(toMatchPlayer(player, 'home', 'cm_organizer', 'cm', 'CM').routeId).toBeUndefined()
    expect(untrainedPlayer(player).styleImprint).toEqual(player.styleImprint)
    expect(equipCard(game, player.id, null).ok).toBe(true)
    expect(equipCard(game, player.id, card.id).ok).toBe(true)
    expect(player.styleImprint).toEqual({ id: 'half-turn', xp: 126 })
  })

  it('按位置、正式比赛与实际分钟结算，经验与等级有正确边界', () => {
    const game = gameInSeasonFive()
    const player = game.roster.find(p => !p.basePositions.GK)!
    selectStyleImprint(game, player.id, 'half-turn')
    const stat = { sourceId: player.id, styleImprintId: 'half-turn', position: 'CB', minutes: 44, side: 'home' } as PlayerMatchStats
    const record = { seasonIndex: 5, isLeague: true, playerStats: [stat] }
    const award = (match: Partial<MatchRecord> = {}) => awardStyleImprintXp(game.roster, { ...record, ...match }, 'home')
    for (const mode of ['friendly', 'legend', 'peak', 'cup'] as const) expect(award({ isLeague: false, mode })).toEqual([])
    expect(award({ isLeague: false, mode: 'cup', cupId: 'season-event-draft' })).toEqual([])
    expect(award({ seasonIndex: 4 })).toEqual([])
    expect(award({ playerStats: [{ ...stat, minutes: 4.99 }, { ...stat, position: 'GK' }, { ...stat, styleImprintId: 'box-wall' }] })).toEqual([])
    expect(award({ isLeague: false, mode: 'cup', cupId: 'season-cross' })[0]).toMatchObject({ base: 5, actionXp: 0, after: 5 })
    expect(award({ playerStats: [{ ...stat, minutes: 4, styleImprintActions: 2 }] })[0]).toMatchObject({ base: 0, actionXp: 4, after: 9 })
    player.styleImprint!.xp = 60
    const quick = { ...stat, minutes: 45, styleImprintActions: 10 }
    expect(award({ playerStats: [quick, quick] })).toEqual([expect.objectContaining({ base: 8, actionXp: 20, before: 60, after: 80 })])
    expect(styleImprintTier(79)).toBe('learning')
    expect(styleImprintTier(80)).toBe('gold')
    for (let i = 0; i < 20; i++) award({ playerStats: [{ ...stat, minutes: 45 }] })
    expect(player.styleImprint!.xp).toBe(240)
    expect(styleImprintTier(240)).toBe('rainbow')
    expect(award()).toEqual([])
  })

  it('AI 分配稳定合法；真实单机联赛的重复结算不再增加出场经验', () => {
    const game = gameInSeasonFive()
    const fixture = playerFixture(game)!
    const opponent = game.aiTeams.find(t => t.id === (fixture.homeId === 'player' ? fixture.awayId : fixture.homeId))!
    const copy = structuredClone(opponent.players)
    expect(ensureAIStyleImprints(copy, 4)).toBe(false)
    ensureAIStyleImprints(copy, 5)
    const player = game.roster.find(p => p.id === game.lineup.starters[0].playerId)!
    expect(selectStyleImprint(game, player.id, 'seal-angle').ok).toBe(true)
    const record = simulateFixture(game, fixture, true)!
    expect(record.styleImprintGains?.find(gain => gain.playerId === player.id)?.base).toBe(8)
    expect(opponent.players.map(p => p.styleImprint?.id)).toEqual(copy.map(p => p.styleImprint?.id))
    expect(opponent.players.some(p => (p.styleImprint?.xp ?? 0) > 0)).toBe(true)
    const xp = player.styleImprint!.xp
    expect(simulateFixture(game, fixture, true)).toBeNull()
    expect(player.styleImprint!.xp).toBe(xp)
  })

  it('普通联机保存不能升档、换路线、删除经验或经挂牌 / 自由市场注入假经验', () => {
    const previous = gameInSeasonFive()
    const player = previous.roster[0]
    player.styleImprint = { id: 'seal-angle', xp: 72 }
    const incoming = structuredClone(previous)
    incoming.roster[0].styleImprint = { id: 'box-wall', xp: 240 }
    const release = incoming.roster.pop()!
    release.styleImprint = { id: 'half-turn', xp: 240 }
    incoming.freeStars.push(release)
    incoming.market = { listings: [{ player: structuredClone(incoming.roster[0]), price: 50_000 }], lastSettledRound: 0 }
    expect(preserveStyleImprints(previous, incoming, [])).toBe(true)
    expect(incoming.roster[0].styleImprint).toEqual(player.styleImprint)
    expect(incoming.market.listings[0].player.styleImprint).toEqual(player.styleImprint)
    expect(release.styleImprint).toBeUndefined()
    delete incoming.roster[0].styleImprint
    expect(preserveStyleImprints(previous, incoming, [])).toBe(true)
    expect(incoming.roster[0].styleImprint).toEqual(player.styleImprint)
  })

  it.each([false, true])('封角者在单刀时只增加对应评分，排除点球、任意球和失位（simV2=%s）', simV2 => {
    const inputs = baselineTeams(1)
    const home = buildMatchTeam(inputs.home, 'home'), away = buildMatchTeam(inputs.away, 'away')
    const shooter = home.players.find(p => p.position !== 'GK')!
    const keeper = away.players.find(p => p.position === 'GK')!
    away.players = [keeper]
    keeper.x = 98; keeper.y = 32
    const opts = { point: { x: 90, y: 32 }, penalty: false, freeKick: false, header: false }
    const kernel = new SettlementKernel({ eff: () => 60, traitConditionMet: () => false }, { simV2, legacyRules: false, markSkill: () => {} })
    const shot = (overrides = {}) => kernel.shotModel(shooter, home, away, { ...opts, ...overrides })
    const baseline = shot()
    expect(baseline.chance.type).toBe('clear_chance')
    keeper.styleImprint = { id: 'seal-angle', xp: 0 }
    expect(shot().gkScore).toBe(baseline.gkScore)
    expect(shot().sealAngleKeeperId).toBe(keeper.id)
    keeper.styleImprint.xp = 80
    expect(shot().gkScore - baseline.gkScore).toBeCloseTo(simV2 ? 0.4 * 4.5 + 0.35 * 2 : 0.55 * 4.5 + 0.3 * 2)
    keeper.styleImprint.xp = 240
    expect(shot().gkScore - baseline.gkScore).toBeCloseTo(simV2 ? 0.4 * 5.5 + 0.35 * 2 : 0.55 * 5.5 + 0.3 * 2)
    for (const overrides of [{ penalty: true }, { freeKick: true }, { point: { x: 84.9, y: 32 } }]) expect(shot(overrides).sealAngleKeeperId).toBeUndefined()
    keeper.x = 86
    expect(shot().sealAngleKeeperId).toBeUndefined()
  })

  it('PES 只在同一脚射门真实扑救时登记一次，摘高球不算', () => {
    const { home, away } = baselineTeams(1)
    away.starters[0].player.styleImprint = { id: 'seal-angle', xp: 0 }
    const g = new PesGame({ seed: 715, home, away, durationSeconds: 60 })
    const keeper = g.state.teams[1].players.find(p => p.position === 'GK')!
    const pid = g.match.teams[1].players.find(p => p.slot === 0)!.pid
    const m = g.match
    const shot = { type: 'shot' as const, from: m.teams[0].players[1].pid, result: 'save' as const, sealAnglePid: pid }
    m.ball.meta = shot
    const save = (meta: { claim?: boolean } = {}) => g.settlement.onEvent(m, { t: m.time, type: 'save', ti: 1, actors: [pid, shot.from], meta })
    save({ claim: true })
    expect(keeper.stats.styleImprintActions).toBeUndefined()
    save()
    save()
    expect(keeper.stats.styleImprintActions).toBe(1)
  })
})
