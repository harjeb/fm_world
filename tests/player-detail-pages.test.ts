import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { chemistryKey } from '../src/game/chemistry.ts'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'
import { game as previousGame, setGame, ui } from '../src/ui/state.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { comparisonCandidates } from '../src/ui/screens/player-comparison.ts'

const originalGame = previousGame
const originalUi = { ...ui }

afterEach(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
})

function setup() {
  const game = createInitialGame(771)
  setGame(game)
  const [player, other] = game.roster.filter((p) => p.positions.GK === 0)
  Object.assign(ui, { detailPlayerId: player.id, playerDetailView: 'profile', playerCompareId: other.id, playerCompareTab: 'overview', playerPerformancePeriod: 'season', playerPerformanceCompetition: 'all', screen: 'home' })
  const row = (id: string, goals: number): PlayerMatchStats => ({ playerId: `home:${id}`, sourceId: id, name: id, side: 'home', minutes: 90, goals, assists: 1, shots: 4, passes: 10, passesCompleted: 8, tackles: 2, interceptions: 1, distance: 600, touches: 14, staminaLeft: 70, yellowCards: 0, redCards: 0 })
  game.matchHistory = [{ id: 'league-one', seasonIndex: game.season.index, isLeague: true, score: { home: 2, away: 0 }, playerStats: [row(player.id, 2), row(other.id, 0)] } as MatchRecord]
  game.challengeHistory = [
    { id: 'cup-one', seasonIndex: game.season.index, isLeague: false, mode: 'cup', cupId: 'season-community', score: { home: 0, away: 1 }, playerStats: [row(player.id, 0)] } as MatchRecord,
    { id: 'ch-friendly', seasonIndex: game.season.index, isLeague: false, mode: 'friendly', score: { home: 9, away: 0 }, playerStats: [row(player.id, 99), row(other.id, 99)] } as MatchRecord,
    { id: 'ch-legend', seasonIndex: game.season.index, isLeague: false, mode: 'legend', score: { home: 9, away: 0 }, playerStats: [row(player.id, 99), row(other.id, 99)] } as MatchRecord,
    { id: 'ch-peak', seasonIndex: game.season.index, isLeague: false, mode: 'peak', stage: 1, score: { home: 9, away: 0 }, playerStats: [row(player.id, 99), row(other.id, 99)] } as MatchRecord,
    { id: 'ch-pve-cup', seasonIndex: game.season.index, isLeague: false, mode: 'cup', cupId: 'champions', score: { home: 9, away: 0 }, playerStats: [row(player.id, 99), row(other.id, 99)] } as MatchRecord,
  ]
  return { game, player, other }
}

describe('球员详情中的表现与对比页面', () => {
  it('保留原有档案并显示四个可用入口', () => {
    setup()
    const html = renderDetailOverlay()
    expect(html).toContain('data-player-detail-view="profile" class="active" aria-pressed="true"')
    expect(html).toContain('data-player-detail-view="performance"')
    expect(html).toContain('data-player-detail-view="chemistry"')
    expect(html).not.toContain('class="player-chemistry"')
    expect(html).toContain('data-player-detail-view="compare"')
    expect(html).toContain('位置熟练度')
  })
  it('队友默契页显示空状态和全部已建立默契的搭档', () => {
    const { game, player } = setup()
    ui.playerDetailView = 'chemistry'
    game.chemistry = {}
    expect(renderDetailOverlay()).toContain('共同上场')
    for (const partner of game.roster.filter(p => p.id !== player.id).slice(0, 9)) {
      game.chemistry[chemistryKey(player.id, partner.id)] = {
        players: [player.id, partner.id], minutes: 360, training: 0, lastAt: Date.now(),
      }
    }
    const html = renderDetailOverlay()
    expect(html).toContain('data-player-detail-view="chemistry" class="active"')
    expect(html.match(/data-action="chemistry-detail"/g)).toHaveLength(9)
    expect(html).toContain('5.5%')
    expect(html).not.toContain('位置熟练度')
    const pair = Object.values(game.chemistry)[0]!
    pair.minutes = 5400
    game.chemistryLocks = { [player.id]: [pair.players[1]] }
    const awakened = renderDetailOverlay()
    expect(awakened).toContain('data-action="toggle-chemistry-lock"')
    expect(awakened).toContain('取消锁定')
  })
  it('对比中的球员和数据来自真实战报，支持两侧选择和各分类', () => {
    const { player, other } = setup()
    ui.playerDetailView = 'compare'
    let html = renderDetailOverlay()
    expect(html).toContain('data-player-compare-base')
    expect(html).toContain('data-player-compare-select')
    expect(html).toContain(`value="${player.id}" selected`)
    expect(html).toContain(`value="${other.id}" selected`)
    expect(html).toContain('出场 2　进球 2　助攻 2')
    expect(html).toContain('出场 1　进球 0　助攻 1')
    ui.playerCompareTab = 'stats'
    html = renderDetailOverlay()
    expect(html).toContain('<th>出场</th><td>2</td><td>1</td>')
    expect(html).toContain('<th>进球</th><td>2</td><td>0</td>')
    expect(html).toContain('<th>传球成功率</th><td>80%</td><td>80%</td>')
    expect(html).toContain('<th>评分</th><td>—</td><td>—</td>')
  })
  it('对比页显示有记录场次的高级数据和平均评分', () => {
    const { game, player } = setup()
    Object.assign(game.matchHistory[0].playerStats[0], { shotsOnTarget: 3, xg: 0.5, chancesCreated: 2, chancesConverted: 1, xa: 0.3, tackleAttempts: 4, rating: 7.5 })
    ui.playerDetailView = 'compare'
    ui.playerCompareTab = 'stats'
    const html = renderDetailOverlay()
    expect(html).toContain('<th>射正</th><td>3（1/2 场）</td>')
    expect(html).toContain('<th>预期进球</th><td>0.50（1/2 场）</td>')
    expect(html).toContain('<th>评分</th><td>7.5（1/2 场）</td>')
    expect(html).toContain('<th>抢断成功率</th><td>50%（1/2 场）</td>')
    expect(player.id).toBe(game.matchHistory[0].playerStats[0].sourceId)
  })
  it('表现页面按选择的赛事汇总，不使用其他赛事的数据', () => {
    setup()
    ui.playerDetailView = 'performance'
    ui.playerPerformanceCompetition = 'league'
    const html = renderDetailOverlay()
    expect(html).toContain('data-player-detail-view="performance" class="active"')
    expect(html).toContain('data-performance-competition="league" aria-pressed="true"')
    expect(html).toContain('aria-label="射门转化率 50%"')
    expect(html).toContain('aria-label="传球成功率 80%"')
    expect(html).toContain('预期进球')
    expect(html).not.toMatch(/NaN|Infinity/)
  })
  it('转会页面禁止外队对比，本队选择器不能注入外队球员', () => {
    const { game, player: own } = setup()
    const [player, other] = game.aiTeams[0].players.filter(item => !game.roster.some(p => p.id === item.id))
    other.name = '外队唯一球员名'
    Object.assign(ui, { screen: 'transfer', detailPlayerId: player.id, playerCompareId: other.id, playerDetailView: 'compare', playerCompareTab: 'attributes' })
    const foreignHtml = renderDetailOverlay()
    expect(foreignHtml).not.toContain('data-player-detail-view="compare"')
    expect(foreignHtml).not.toContain('data-player-detail-view="chemistry"')
    ui.playerDetailView = 'chemistry'
    expect(renderDetailOverlay()).toContain('位置熟练度')
    ui.playerDetailView = 'compare'
    expect(foreignHtml).not.toContain('pc-root')
    expect(foreignHtml).toContain('位置熟练度')
    expect(foreignHtml).toContain('转会不包含球员卡')

    ui.detailPlayerId = own.id
    const ownHtml = renderDetailOverlay()
    expect(ownHtml).toContain('data-player-detail-view="compare"')
    expect(ownHtml).toContain('data-player-compare-select')
    expect(ownHtml).toContain('value="" selected')
    expect(ownHtml).not.toContain(`value="${other.id}"`)
    expect(ownHtml).not.toContain('外队唯一球员名')
  })
  it('候选列表去重并优先本队球员', () => {
    const { game, player } = setup()
    game.freeStars.push({ ...player, name: '重复记录' })
    const candidates = comparisonCandidates().filter(item => item.id === player.id)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toBe(player)
  })
})
