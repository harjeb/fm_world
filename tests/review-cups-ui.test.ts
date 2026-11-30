import { afterEach, describe, expect, it } from 'vitest'
import { emptyTeamStats } from '../src/game/pes/settle.ts'
import type { SeasonCups } from '../src/game/season-cups.ts'
import type { MatchRecord } from '../src/game/types.ts'
import { renderReview } from '../src/ui/screens/review.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

const original = game

function record(id: string, createdAt: number, overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id, createdAt, seed: 1, seasonIndex: 1, isLeague: false, homeId: 'player', awayId: 'cup-opponent',
    homeName: '我队', awayName: '杯赛对手', opponentId: 'cup-opponent',
    score: { home: 1, away: 1 }, result: 'draw', stats: { home: emptyTeamStats(), away: emptyTeamStats() },
    lineup: original.lineup, playerStats: [], skillStats: [], failureStats: [], keyEvents: [], instructions: [],
    ...overrides,
  }
}

const final = record('official-cup', 40, {
  mode: 'cup', cupId: 'season-champions', cupFixtureId: 'champions-final', round: 1,
  shootout: { home: 5, away: 4 }, result: 'win', hasReplay: true, detailDeferred: true,
})

function rows(html: string): string[] {
  return Array.from(html.matchAll(/data-action="open-review" data-record="([^"]+)"/g), match => match[1])
}

function show(matchHistory: MatchRecord[], challengeHistory: MatchRecord[], seasonCupHistory?: SeasonCups[]): void {
  setGame({ ...original, matchHistory, challengeHistory, world: { ...original.world!, seasonCups: undefined, seasonCupHistory } })
  ui.reviewId = null
  ui.reviewFilter = 'all'
}

afterEach(() => {
  setGame(original)
  ui.reviewId = null
  ui.reviewFilter = 'all'
})

describe('复盘赛事筛选', () => {
  it('全部比赛按时间混排，杯赛筛选包含正式杯、旧杯赛和轮抽杯，不把友谊赛算成杯赛', () => {
    const league = record('league', 30, { isLeague: true, round: 6 })
    const friendly = record('friendly', 50)
    const oldCup = record('legacy-cup', 20, { mode: 'cup', cupId: 'community' })
    const draft = record('draft-cup', 10, { mode: 'friendly', cupId: 'season-event-draft' })
    show([league], [friendly, final, oldCup, draft])
    expect(rows(renderReview())).toEqual(['friendly', 'official-cup', 'league', 'legacy-cup', 'draft-cup'])
    ui.reviewFilter = 'cup'
    const cups = renderReview()
    expect(rows(cups)).toEqual(['official-cup', 'legacy-cup', 'draft-cup'])
    expect(cups).toContain('data-filter="cup" class="active" aria-pressed="true">杯赛 3')
    expect(cups).toContain('冠军杯 · 第 1 赛季 · 第 1 轮')
    expect(cups).toContain('社区杯')
    expect(cups).toContain('星秀轮抽杯')
    expect(cups).toContain('杯赛对手')
    expect(cups).toContain('点球 5:4')
    ui.reviewFilter = 'league'
    expect(rows(renderReview())).toEqual(['league'])
    ui.reviewFilter = 'other'
    expect(rows(renderReview())).toEqual(['friendly'])
  })

  it('读取已保存杯赛对应的历史轮次，可直达同一场战报和回放', () => {
    const archived: SeasonCups = { version: 1, seasonIndex: 1, qualificationRound: 6, createdAt: 0, delayedLeagueRounds: [], cups: [{
      id: 'champions', name: '冠军杯', entrants: ['player', 'cup-opponent'], dates: [40], rounds: [{
        round: 1, kickoffAt: 40, byes: [], fixtures: [{
          id: final.cupFixtureId!, cupId: 'champions', round: 1, kickoffAt: 40, played: true,
          homeId: final.homeId, awayId: final.awayId, matchId: final.id,
        }],
      }],
    }] }
    show([], [final], [archived])
    ui.reviewFilter = 'cup'
    expect(renderReview()).toContain('冠军杯 · 第 1 赛季 · 决赛')
    ui.reviewFilter = 'league' // 通过杯赛签表等外部入口打开时不受列表筛选影响。
    ui.reviewId = final.id
    const detail = renderReview()
    expect(detail).toContain('冠军杯 · 第 1 赛季 · 决赛')
    expect(detail).toContain('点球 5:4')
    expect(detail).toContain('2D')
    expect(detail).toContain('正在按需加载完整文字解说与复盘明细')
  })

  it('没有已保存杯赛时仍可切换筛选，提示战报须在比赛公布后查看', () => {
    show([record('league', 1, { isLeague: true, round: 1 })], [])
    ui.reviewFilter = 'cup'
    const html = renderReview()
    expect(rows(html)).toEqual([])
    expect(html).toContain('data-filter="cup" class="active" aria-pressed="true">杯赛 0')
    expect(html).toContain('暂无已保存的杯赛战报')
    expect(html).toContain('data-filter="all"')
  })
})
