import { describe, expect, it } from 'vitest'
import { HOUR_MS, kickoffAtForRound, postseasonStartAt } from '../src/game/calendar.ts'
import { advanceSeasonCup, applySeasonCupPlan, groupedCupKnockoutSlots, planSeasonCups, seasonCupEntrants, type SeasonCup } from '../src/game/season-cups.ts'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'
import { buildSeasonCupBracket } from '../src/ui/season-cup-bracket.ts'
import { seasonCupRoundLabel } from '../src/ui/format.ts'
import { renderSeasonCups } from '../src/ui/season-cup-view.ts'
import { game as currentGame, setGame } from '../src/ui/state.ts'

const start = Date.UTC(2026, 10, 9, 2)
function setup() {
  const data = createOwnerlessWorld(2026, start)
  for (const d of data.world.divisions) for (const f of d.fixtures) if (f.round <= 6) {
    f.played = true; f.score = { home: 1, away: 0 }
  }
  data.world.seasonCupMode = 1
  const now = kickoffAtForRound(start, 6) + 600_000
  return { ...data, now }
}

describe('星联杯 32 队小组赛和 16 强起主客场淘汰赛', () => {
  it('固定资格，四档抽签，每队小组赛三场且主客兼有，16 强交叉且同组前两名分居两半', () => {
    const { world, now } = setup()
    const plan = planSeasonCups(world, 1234, now)!
    const cup = plan.cups.find(cup => cup.id === 'cross')!
    expect(cup.entrants).toEqual(seasonCupEntrants(world, 6).cross)
    expect(cup.crossFormatVersion).toBe(1)
    expect(cup.dates).toHaveLength(10)
    expect(cup.dates.every(at => [0, 12].includes(new Date(at + 8 * HOUR_MS).getUTCHours()))).toBe(true)
    expect(cup.dates.slice(1).every((at, i) => at - cup.dates[i] >= 12 * HOUR_MS)).toBe(true)
    expect(cup.groups?.map(group => group.name)).toEqual(['A 组', 'B 组', 'C 组', 'D 组', 'E 组', 'F 组', 'G 组', 'H 组'])
    expect(new Set(cup.groups!.flatMap(group => group.teamIds)).size).toBe(32)
    for (const group of cup.groups!) {
      expect(group.teamIds.map(team => Math.floor(cup.entrants.indexOf(team) / 8)).sort()).toEqual([0, 1, 2, 3])
    }
    expect(planSeasonCups(world, 1234, now)).toEqual(plan)
    const ties = groupedCupKnockoutSlots(cup)
    const groupIds = (slice: typeof ties) => slice.flatMap(([g1, , g2]) => [g1, g2]).sort()
    expect(groupIds(ties.slice(0, 4))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(groupIds(ties.slice(4))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    const initial = buildSeasonCupBracket(cup, plan.drawSeed)!
    expect(initial.tieTitle).toBe('决赛 · 单场')
    expect(initial.children![0].children![0].children![0]).toMatchObject({ homePlaceholder: 'A 组第 1', awayPlaceholder: 'B 组第 2', tieTitle: '16 强 · 两回合' })
    expect(initial.children![1].children![0].children![0].awayPlaceholder).toBe('A 组第 2')

    for (let step = 0; step < 10 && !cup.championId; step++) {
      const round = cup.rounds.at(-1)!
      const before = structuredClone(cup)
      advanceSeasonCup(cup, world.seasonIndex, plan.drawSeed!)
      expect(cup).toEqual(before) // 所有比赛公布前不生成下一轮。
      expect(new Set(round.fixtures.flatMap(f => [f.homeId, f.awayId])).size).toBe(round.fixtures.length * 2)
      if (round.leg === 2) {
        const previous = cup.rounds[round.round - 2]
        for (const [i, f] of round.fixtures.entries()) {
          expect(f).toMatchObject({ homeId: previous.fixtures[i].awayId, awayId: previous.fixtures[i].homeId, aggregateOffset: { home: 0, away: 2 } })
        }
      }
      for (const f of round.fixtures) {
        f.played = true
        f.score = { home: round.stage === 'group' ? 0 : 2, away: 0 }
        if (round.leg === 2) f.shootout = { home: 5, away: 4 }
        if (round.stage !== 'group' && round.leg !== 1) f.winnerId = f.homeId
      }
      advanceSeasonCup(cup, world.seasonIndex, plan.drawSeed!)
    }
    expect(cup.championId).toBeTruthy()
    expect(cup.rounds.map(r => r.fixtures.length)).toEqual([16, 16, 16, 8, 8, 4, 4, 2, 2, 1])
    expect(cup.rounds.map(r => r.leg)).toEqual([undefined, undefined, undefined, 1, 2, 1, 2, 1, 2, undefined])
    expect(seasonCupRoundLabel(cup, cup.rounds[3])).toBe('16 强 · 首回合')
    expect(seasonCupRoundLabel(cup, cup.rounds[4])).toBe('16 强 · 次回合')
    expect(seasonCupRoundLabel(cup, cup.rounds[9])).toBe('决赛')
    for (const [i, [g1, r1, g2, r2]] of ties.entries()) {
      expect(cup.rounds[3].fixtures[i]).toMatchObject({ homeId: cup.groups![g2].table[r2].teamId, awayId: cup.groups![g1].table[r1].teamId })
    }
    for (const group of cup.groups!) {
      expect(group.table.every(row => row.played === 3 && row.points === 3)).toBe(true)
      const games = cup.rounds.slice(0, 3).flatMap(round => round.fixtures.filter(f => f.groupIndex === group.index))
      expect(new Set(games.map(f => [f.homeId, f.awayId].sort().join('|'))).size).toBe(6)
      expect(group.teamIds.every(team => games.some(f => f.homeId === team) && games.some(f => f.awayId === team))).toBe(true)
    }
    expect(buildSeasonCupBracket(cup, plan.drawSeed)?.fixture?.winnerId).toBe(cup.championId)
  })

  it('已抽签旧星联杯不重排，仍按旧单场淘汰晋级', () => {
    const { world, now } = setup()
    const plan = planSeasonCups(world, 1234, now)!
    const dates = Array.from({ length: 2 }, (_, i) => now + (2 + i * 12) * HOUR_MS)
    const legacy: SeasonCup = {
      id: 'cross', name: '星联杯', entrants: ['a', 'b', 'c', 'd'], dates, rounds: [{ round: 1, kickoffAt: dates[0], byes: [], fixtures: [['a', 'b'], ['c', 'd']].map(([homeId, awayId], i) => ({
        id: `legacy-${i}`, cupId: 'cross', round: 1, kickoffAt: dates[0], homeId, awayId, played: true, score: { home: 1, away: 0 }, winnerId: homeId,
      })) }],
    }
    plan.cups[3] = legacy
    applySeasonCupPlan(world, plan)
    expect(planSeasonCups(world, 1234, now)).toBeUndefined()
    const saved = world.seasonCups!.cups[3]
    expect(saved).toEqual(legacy)
    advanceSeasonCup(saved, world.seasonIndex, 1234)
    expect(saved.rounds[1].fixtures[0].leg).toBeUndefined()
    expect(saved.groups).toBeUndefined()
    expect(saved.dates).toEqual(dates)
  })

  it('星联杯页面显示 8 组和 16 强双回合签位，不借用传奇杯专属奖励', () => {
    const { world, now, freeStars, reserveStars } = setup()
    const plan = planSeasonCups(world, 1234, now)!
    applySeasonCupPlan(world, plan)
    const game = createWorldGameFromWorld(world, world.divisions[0].clubIds![0], 2026, start, freeStars, reserveStars)
    const previous = currentGame
    try {
      setGame(game)
      const html = renderSeasonCups(game, 'cross')
      expect(html).toContain('8 组单循环')
      expect(html.match(/class="sc-group-fx-list"/g)).toHaveLength(8)
      expect(html.match(/class="cup-fixture-pair"/g)).toHaveLength(16)
      expect(html).toContain('<div class="cup-fixture-score num-text"><b>VS</b></div>')
      expect(html).toContain('16 强 · 两回合')
      expect(html).toContain('H 组第 2')
      expect(html).not.toContain('传奇之星')
      expect(game.world!.seasonCups!.cups.find(cup => cup.id === 'cross')!.dates.at(-1)!).toBeLessThan(postseasonStartAt(start))
    } finally { if (previous) setGame(previous) }
  })
})
