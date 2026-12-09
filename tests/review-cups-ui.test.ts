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
  it('赛季杯赛只列正式杯，旧挑战杯、轮抽活动和友谊赛仍能在原有历史中找到', () => {
    const league = record('league', 30, { isLeague: true, round: 6 })
    const friendly = record('friendly', 50)
    const oldCup = record('legacy-cup', 20, { mode: 'cup', cupId: 'community' })
    const draft = record('draft-cup', 10, { mode: 'friendly', cupId: 'season-event-draft' })
    show([league], [friendly, final, oldCup, draft])
    expect(rows(renderReview())).toEqual(['friendly', 'official-cup', 'league', 'legacy-cup', 'draft-cup'])
    ui.reviewFilter = 'cup'
    const cups = renderReview()
    expect(rows(cups)).toEqual(['official-cup'])
    expect(cups).toContain('data-filter="cup" class="active" aria-pressed="true">赛季杯赛 1')
    expect(cups).toContain('冠军杯 · 第 1 赛季 · 第 1 轮')
    expect(cups).toContain('杯赛对手')
    expect(cups).toContain('点球 5:4')
    ui.reviewFilter = 'league'
    expect(rows(renderReview())).toEqual(['league'])
    expect(cups).not.toContain('data-filter="other"')
    ui.reviewId = oldCup.id // 从挑战记录打开旧杯赛战报仍正常。
    expect(renderReview()).toContain('杯赛 · 种子')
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
    expect(html).toContain('data-filter="cup" class="active" aria-pressed="true">赛季杯赛 0')
    expect(html).toContain('暂无已保存的赛季杯赛战报')
    expect(html).toContain('data-filter="all"')
  })

  it('联赛列显示赛季号区分跨赛季同轮次，且复盘页兜底对同 id 战报去重', () => {
    const s3Round25 = record('m-s3-r25', 100, { isLeague: true, seasonIndex: 3, round: 25, score: { home: 2, away: 0 }, result: 'win' })
    const s4Round25 = record('m-s4-r25', 200, { isLeague: true, seasonIndex: 4, round: 25, score: { home: 3, away: 0 }, result: 'win' })
    const dupOlder = record('m-dup-review', 300, { score: { home: 1, away: 0 }, result: 'win', detailDeferred: true })
    const dupNewer = record('m-dup-review', 400, { score: { home: 4, away: 1 }, result: 'win' })

    show([s3Round25, s4Round25], [dupOlder, dupNewer])
    const html = renderReview()
    expect(rows(html)).toEqual(['m-dup-review', 'm-s4-r25', 'm-s3-r25'])
    expect(html).toContain('第 3 赛季 · 联赛第 25 轮')
    expect(html).toContain('第 4 赛季 · 联赛第 25 轮')
    expect(html).toContain('<b>4 : 1</b>')
    expect(html).not.toContain('<b>1 : 0</b>')
  })
})
