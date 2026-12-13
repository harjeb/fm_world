import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { economyOf } from '../src/game/economy.ts'
import { deleteScoutReport, MAX_SCOUT_REPORTS, startScouting, visibleScoutReports } from '../src/game/scouting.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderScoutControls, renderScoutPanel, renderScoutReport } from '../src/ui/screens/scouting.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { clubRosterPanel } from '../src/ui/club-view.ts'

const oldUi = { ...ui }
afterEach(() => { setGame(originalGame); Object.assign(ui, oldUi) })

describe('球探 UI', () => {
  it('单机报告在期限前隐藏，完成显示估计；脱敏报告到期后仍不显示', () => {
    const game = createInitialGame(123); economyOf(game).balance = 100000
    const player = game.aiTeams[0].players[0]
    const report = startScouting(game, player, { source: 'club', clubId: 'opponent' }, 2, 100).report!
    expect(renderScoutReport(report, game.roster, report.readyAt - 1)).not.toContain('估计属性有随机误差')
    const redacted = visibleScoutReports(game, 100)[0]
    expect(renderScoutReport(redacted, game.roster, report.readyAt + 1)).toContain('等待报告刷新')
    const done = renderScoutReport(report, game.roster, report.readyAt)
    expect(done).toContain('估计属性有随机误差'); expect(done).toContain('相对当前联赛'); expect(done).toContain(report.snapshotLabel)
  })
  it('控件按目标隔离，面板保留离开市场的报告', () => {
    const game = createInitialGame(123); economyOf(game).balance = 100000; setGame(game)
    const p = game.aiTeams[0].players[0]
    startScouting(game, p, { source: 'club', clubId: 'team' }, 1, 100)
    startScouting(game, p, { source: 'transfer', clubId: 'team' }, 2, 200)
    const club = renderScoutControls(p.id, 'club', 'team')
    expect(club).toContain('data-source="club"'); expect(club).toContain('data-club="team"'); expect(club).toContain('data-scout-level'); expect(club).not.toContain('2级 · 发起')
    expect(renderScoutControls(p.id, 'transfer', 'team')).toContain('data-source="transfer"')
    const panel = renderScoutPanel(); expect(panel).toContain('data-action="scout-refresh"'); expect(panel.indexOf('转会')).toBeLessThan(panel.indexOf('球队'))
  })
  it('定点报告按发起时间倒序每页 5 份，保留总数，删空末页后自动回退', () => {
    const game = createInitialGame(123)
    economyOf(game).balance = 100000
    const report = startScouting(game, game.aiTeams[0].players[0], { source: 'club', clubId: 'team' }, 1, 100).report!
    const times = [1, 9, 5, 3, 8, 2, 10, 7, 4, 11, 6]
    game.scoutReports = times.map(startedAt => ({ ...report, id: String(startedAt), startedAt }))
    setGame(game)
    const ids = (html: string) => [...html.matchAll(/data-report="(\d+)"/g)].map(match => Number(match[1]))
    const first = renderScoutPanel()
    expect(ids(first)).toEqual([11, 10, 9, 8, 7])
    expect(first).toContain(`11/${MAX_SCOUT_REPORTS}`)
    expect(first).toContain('data-action="scout-report-page" data-page="1"')
    expect(game.scoutReports.map(item => item.startedAt)).toEqual(times)
    ui.scoutReportPage = 1
    expect(ids(renderScoutPanel())).toEqual([6, 5, 4, 3, 2])
    ui.scoutReportPage = 2
    const last = renderScoutPanel()
    expect(ids(last)).toEqual([1])
    expect(last).toContain('data-page="3" disabled')
    expect(deleteScoutReport(game, '1', report.readyAt).ok).toBe(true)
    expect(ids(renderScoutPanel())).toEqual([6, 5, 4, 3, 2])
    expect(ui.scoutReportPage).toBe(1)
    game.scoutReports = game.scoutReports.slice(0, 5)
    expect(renderScoutPanel()).not.toContain('data-action="scout-report-page"')
    expect(ui.scoutReportPage).toBe(0)
  })
  it('外派记录独立分页，查看历史时仍能识别进行中的外派', () => {
    const game = createInitialGame(123)
    game.scoutExpeditions = Array.from({ length: 6 }, (_, index) => ({
      id: `exp-${index}`, startedAt: index, readyAt: index === 5 ? Date.now() + 60000 : 100,
      position: 'ALL', level: 1, fee: 5000, expiresAt: 200, candidates: [],
    }))
    setGame(game)
    const first = renderScoutPanel()
    expect(first.match(/scout-expedition-item/g)).toHaveLength(5)
    expect(first).not.toContain('data-expedition="exp-0"')
    expect(first).toContain('data-action="scout-expedition-page"')
    expect(first).not.toContain('data-action="scout-report-page"')
    ui.scoutExpeditionPage = 1
    const last = renderScoutPanel()
    expect(last.match(/scout-expedition-item/g)).toHaveLength(1)
    expect(last).toContain('data-expedition="exp-0"')
    expect(last).toMatch(/data-action="scout-expedition-start" disabled>外派进行中/)
  })
  it('球队名单与自由市场详情提供控件且无外队比较入口', () => {
    const game = createInitialGame(123); setGame(game)
    const p = game.freeStars[0]
    Object.assign(ui, { screen: 'transfer', transferTab: 'free', detailPlayerId: p.id, playerDetailView: 'profile' })
    const html = renderDetailOverlay()
    expect(html).toContain('data-source="market"'); expect(html).not.toContain('data-player-detail-view="compare"')
    const other = game.aiTeams[0].players[0]
    const club = { id: 'test', name: 'test', players: [{ ...other, ca: 50 }] } as any
    const roster = clubRosterPanel(club, other.id)
    expect(roster).toContain('data-source="club"'); expect(roster).toContain('data-club="test"')
  })
  it('运动科学实验室的隐藏属性清晰区隔当前值与个人上限（含 LV2/LV3/LV4）', () => {
    const game = createInitialGame(456)
    game.season.index = 4
    const p = game.roster.find(item => item.positions.GK === 0)!
    p.attrs.firstTouch = 16
    setGame(game)
    Object.assign(ui, { screen: 'squad', detailPlayerId: p.id, playerDetailView: 'profile' })

    economyOf(game).analytics = 6 // LV2
    const lv2 = renderDetailOverlay()
    expect(lv2).toContain('隐藏属性（<b class="lab-legend-cur">当前</b> / 个人上限分档')
    expect(lv2).toContain('<b class="lab-cur">16</b><span class="lab-sep">/</span><span class="lab-cap"><b class="lab-cap-val">')

    economyOf(game).analytics = 11 // LV3
    const lv3 = renderDetailOverlay()
    expect(lv3).toContain('个人上限估值 ±2')
    expect(lv3).toContain('<b class="lab-cur">16</b><span class="lab-sep">/</span><span class="lab-cap"><b class="lab-cap-val">≈')

    economyOf(game).analytics = 20 // LV4
    const lv4 = renderDetailOverlay()
    expect(lv4).toContain('隐藏属性（<b class="lab-legend-cur">当前</b> / 基础上限 → 有效上限 · LV4+ 精确值）')
    expect(lv4).toContain('<span class="lab-attr-name">第一脚触球</span><b class="lab-cur">16</b><span class="lab-sep">/</span><span class="lab-cap">')
    expect(lv4).toMatch(/lab-hidden-chip tone-(?:gold|good|info|dim)/)
  })
})
