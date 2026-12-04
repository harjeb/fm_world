import { afterEach, describe, expect, it } from 'vitest'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'
import { advanceSeasonCup, applySeasonCupPlan, planSeasonCups, seasonCupEntrants, type SeasonCup } from '../src/game/season-cups.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { game as originalGame, setGame } from '../src/ui/state.ts'
import { onlineState } from '../src/online.ts'
import { renderSeasonCups } from '../src/ui/season-cup-view.ts'

const status = onlineState.status
afterEach(() => { setGame(originalGame); onlineState.status = status })

function setup() {
  const seed = 412, start = Date.UTC(2026, 10, 9, 12)
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, start)
  for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.round <= 6) { fixture.played = true; fixture.score = { home: 1, away: 0 } }
  const plan = planSeasonCups(world, seed, kickoffAtForRound(start, 6) + 600_000)!
  applySeasonCupPlan(world, plan)
  world.seasonCupMode = 1
  const own = world.seasonCups!.cups.find(cup => cup.id === 'community')!.rounds[0].fixtures[0].homeId
  const game = createWorldGameFromWorld(world, own, seed, start, freeStars, reserveStars)
  setGame(game)
  onlineState.status = 'online'
  return { game, own }
}

function entrantsBadge(html: string): string {
  return html.match(/<span class="sc-entrants-badge[^>]*>[^<]*<\/span>/)?.[0] ?? ''
}

describe('独立杯赛页', () => {
  it('暂定名单只随最新完整联赛轮次更新，并显示较上轮的进出球队', () => {
    const { game } = setup()
    const world = game.world!
    delete world.seasonCups
    for (const division of world.divisions) for (const fixture of division.fixtures) {
      fixture.played = false
      delete fixture.score
    }
    expect(entrantsBadge(renderSeasonCups(game))).toContain('待首轮结算')
    const finishRound = (round: number) => {
      for (const division of world.divisions) for (const fixture of division.fixtures) {
        if (fixture.round !== round) continue
        fixture.played = true
        fixture.score = round === 1 ? { home: 1, away: 0 } : { home: 0, away: 12 }
      }
    }
    finishRound(1)
    const afterOne = entrantsBadge(renderSeasonCups(game))
    expect(afterOne).toContain('暂定 16 队')
    expect(afterOne).toContain('按联赛第 1 轮完整积分榜推算')
    const early = world.divisions[0].fixtures.find(f => f.round === 2)!
    early.played = true
    early.score = { home: 0, away: 12 }
    expect(entrantsBadge(renderSeasonCups(game))).toBe(afterOne)

    finishRound(2)
    const afterTwo = entrantsBadge(renderSeasonCups(game))
    const entered = seasonCupEntrants(world, 2).community.find(id => !seasonCupEntrants(world, 1).community.includes(id))
    expect(entered).toBeTruthy()
    expect(afterTwo).toContain('按联赛第 2 轮完整积分榜推算')
    expect(afterTwo).toContain('本轮进入：')
    expect(afterTwo).toContain(world.clubs.find(club => club.id === entered)!.name)
    expect(afterTwo).toContain('本轮跌出：')
    expect(afterTwo).toContain('第 6 轮后以官方公布为准')
  })

  it('签表公布后列出实际参赛名单，并在 tooltip 保留已公布的各轮球队', () => {
    const { game } = setup()
    const season = game.world!.seasonCups!
    const cup = season.cups.find(item => item.id === 'community')!
    const initial = entrantsBadge(renderSeasonCups(game))
    expect(initial).toContain('当前参赛队伍 · 16 强 16 队')
    expect(initial).toContain('已公布')
    expect(initial).not.toContain('暂定')
    for (const fixture of cup.rounds[0].fixtures) {
      fixture.played = true
      fixture.score = { home: 2, away: 1 }
      fixture.winnerId = fixture.homeId
    }
    advanceSeasonCup(cup, season.seasonIndex, season.drawSeed!)
    const next = entrantsBadge(renderSeasonCups(game))
    expect(next).toContain('当前参赛队伍 · 四分之一决赛 8 队')
    expect(next).toContain('16 强 · 16 队：')
    expect(next).not.toContain('半决赛')
  })
  it('四项杯赛可切换，树图含真实对阵、球队队徽与执教人像', () => {
    const { game } = setup()
    const html = renderSeasonCups(game, 'community')
    expect(html).toContain('aria-label="选择杯赛"')
    for (const id of ['community', 'league', 'champions', 'cross']) expect(html).toContain(`data-season-cup-tab="${id}"`)
    expect(html).toContain('淘汰赛对阵图')
    expect(html).toContain('aria-label="社区杯淘汰赛对阵树"')
    expect(html).toContain('data-cup-node=')
    expect(html).toContain('class="crest"')
    expect(html).toContain('class="human-mark')
    expect(html).toContain('每场参赛金')
    expect(html).toContain('50,000')
    expect(html).toContain('300,000')
    expect(html).toContain('轮空不发')
    expect(html).toContain('射手榜')
    expect(html).toContain('助攻榜')
    expect(html).toContain('射门榜')
    expect(html).toContain('抢断榜')
    expect(html).toContain('扑救榜')
    const cross = renderSeasonCups(game, 'cross')
    expect(cross).toContain('星联杯')
    expect(cross).toContain('1,500,000')
    expect(cross).toContain('+250')
    expect(cross).toContain('data-season-cup-tab="cross" class="active"')
  })

  it('缺少抽签种子时退回真实对阵而不伪造晋级树', () => {
    const { game } = setup()
    const season = game.world!.seasonCups!
    delete season.drawSeed
    const cup = season.cups.find(item => item.id === 'community')!
    const fixture = cup.rounds[0].fixtures[0]
    fixture.played = true
    fixture.score = { home: 12, away: 3 }
    const html = renderSeasonCups(game, 'community')
    expect(html).toContain('签表来源未完整记录')
    expect(html).not.toContain('data-cup-node=')
    expect(html.match(/class="cup-fixture-pair"/g)).toHaveLength(cup.rounds[0].fixtures.length)
    expect(html).toMatch(/class="cup-fixture-pair">\s*<span class="cup-fixture-team"><button[^>]*data-club-open="player"[^>]*>[^\n]+<\/span>\s*<div class="cup-fixture-score num-text"><b>12:3<\/b><\/div>\s*<span class="cup-fixture-team"><button[^>]*data-club-open=/)
    expect(html).toContain('<div class="cup-fixture-score num-text"><b>VS</b></div>')
  })

  it('精英升级附加赛两回合共用对阵网格，未公布次回合也按主客对调显示', () => {
    const { game, own } = setup()
    const season = game.world!.seasonCups!
    const community = season.cups.find(cup => cup.id === 'community')!
    const opponent = community.rounds[0].fixtures[0].awayId
    const [firstDate, secondDate] = community.dates
    const cup: SeasonCup = {
      id: 'd1-promotion', name: '精英升级附加赛', entrants: [own, opponent], dates: [firstDate, secondDate],
      rounds: [{
        round: 1, kickoffAt: firstDate, stage: 'knockout', leg: 1, byes: [],
        fixtures: [{
          id: 'd1-leg1', cupId: 'd1-promotion', round: 1, kickoffAt: firstDate, stage: 'knockout', leg: 1,
          homeId: own, awayId: opponent, played: false,
        }],
      }],
    }
    season.cups.push(cup)

    const scheduled = renderSeasonCups(game, 'd1-promotion')
    const rows = [...scheduled.matchAll(/<span class="sc-group-fx-label muted small">(首回合|次回合)<\/span>\s*<div class="cup-fixture-pair">([\s\S]*?)<span class="sc-group-fx-meta">\s*<time/g)]
    expect(rows.map(row => row[1])).toEqual(['首回合', '次回合'])
    expect(rows.map(row => [...row[2].matchAll(/<span class="cup-fixture-team"><button[^>]*data-club-open="([^"]+)"/g)].map(team => team[1]))).toEqual([
      ['player', opponent],
      [opponent, 'player'],
    ])
    expect(rows[1][2]).toContain('<div class="cup-fixture-score num-text"><b>VS</b></div>')

    Object.assign(cup.rounds[0].fixtures[0], { played: true, score: { home: 1, away: 1 } })
    advanceSeasonCup(cup, season.seasonIndex, season.drawSeed!)
    Object.assign(cup.rounds[1].fixtures[0], { played: true, score: { home: 1, away: 1 }, shootout: { home: 4, away: 5 } })
    expect(renderSeasonCups(game, 'd1-promotion')).toContain('<div class="cup-fixture-score num-text"><b>1:1</b><small>点球 4:5</small></div>')
  })
})
