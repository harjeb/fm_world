import { describe, expect, it } from 'vitest'
import { computeMatchJob, type MatchJob } from '../server/match-job.ts'
import { DAY_MS, HOUR_MS, beijingDayIndex } from '../src/game/calendar.ts'
import { caOf } from '../src/game/ca.ts'
import { activeClassicFixtures, advanceClassicTable, applyClassicCupAction, CLASSIC_CUP_ID, CLASSIC_CUP_LOCK_MS, classicEntryOf, classicStandings, closeClassicCupEnrollment, createClassicCup, projectClassicCup, settleClassicFixture, type ClassicFixture } from '../src/game/events/classic-cup.ts'
import { playDueOfflineClassicRound, LOCAL_CLASSIC_COACH } from '../src/game/events/classic-cup-offline.ts'
import { createInitialGame } from '../src/game/state.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { NATIONAL_TEMPLATE_IDS, nationalTeam } from '../src/game/events/national-templates.ts'
import { isOfficialPlayerStatRecord } from '../src/game/player-stats.ts'
import { validateLineup } from '../src/game/squad.ts'
import { isStyleImprintMatch } from '../src/game/style-imprint.ts'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'

const start = Date.UTC(2026, 10, 1, 2) // 北京 10:00
const season = { index: 5, startedAt: start }
const freshCup = () => createClassicCup(season, 2002)
function result(fixture: ClassicFixture, score = { home: 1, away: 0 }, minutes = 90): Pick<MatchRecord, 'id' | 'score' | 'shootout' | 'keyEvents' | 'playerStats'> {
  return {
    id: `report-${fixture.id}`, score, keyEvents: [],
    playerStats: [
      { side: 'home', sourceId: `${fixture.homeId}-p1`, minutes },
      { side: 'away', sourceId: `${fixture.awayId}-p1`, minutes },
    ] as PlayerMatchStats[],
  }
}

describe('02 经典国家队杯', () => {
  it('uses recognizable 2002 squad members while preserving entry player ids', () => {
    const expected = { bra: '罗纳尔多', ita: '布冯', chn: '于根伟', esp: '劳尔', por: '菲戈', arg: '巴蒂斯图塔', eng: '贝克汉姆', ger: '卡恩' }
    for (const [id, name] of Object.entries(expected)) {
      const team = nationalTeam(id as keyof typeof expected, 'entry')
      expect(team.players.map(player => player.name)).toContain(name)
      expect(new Set(team.players.map(player => player.enName)).size).toBe(20)
      expect(team.players.map(player => player.id)).toEqual(Array.from({ length: 20 }, (_, index) => `entry-p${index + 1}`))
    }
    expect(nationalTeam('chn', 'entry').players.some(player => player.name === '郝海东' || player.enName === 'Hao Haidong')).toBe(false)
  })
  it('8 套名单固定、各有 20 人且强度处于同一档；同模板席位的实力相同、身份完全隔离', () => {
    expect(NATIONAL_TEMPLATE_IDS).toHaveLength(8)
    const avgs = []
    for (const id of NATIONAL_TEMPLATE_IDS) {
      const a = nationalTeam(id, 'alice'), b = nationalTeam(id, 'bob')
      expect(a.players).toHaveLength(20)
      expect(new Set(a.players.map(p => p.id)).size).toBe(20)
      expect(validateLineup(a.players, a.lineup).valid).toBe(true)
      const skills = (team: typeof a) => team.players.map(p => ({ attrs: p.attrs, pos: p.detailedPositions, skills: p.skills, appearance: p.appearanceId }))
      expect(skills(a)).toEqual(skills(b))
      expect(a.players.every(p => p.condition === 100 && !p.styleImprint && !p.equippedCardId && !p.contract)).toBe(true)
      expect(a.players.every(p => !b.players.some(q => q.id === p.id || q.seedId === p.seedId))).toBe(true)
      avgs.push(a.players.slice(0, 11).reduce((sum, p) => sum + caOf(p.attrs, p.positions.GK > 0), 0) / 11)
    }
    expect(Math.max(...avgs) - Math.min(...avgs)).toBeLessThan(20)
  })

  it.each([2, 6, 10, 14, 18, 22])('开季=%i 点时仍在第 3 天 12:00 截止报名、公布对阵并锁阵', hour => {
    const startedAt = Date.UTC(2026, 10, 1, hour - 8)
    const cup = createClassicCup({ index: 5, startedAt }, 2002)
    expect(cup.enrollmentCloses).toBe(Date.UTC(2026, 10, 3, 4))
    expect(cup.kickoffs).toHaveLength(7)
    expect(cup.kickoffs.slice(0, 2)).toEqual([Date.UTC(2026, 10, 3, 4, 30), Date.UTC(2026, 10, 3, 12, 30)])
    expect(cup.kickoffs[0] - CLASSIC_CUP_LOCK_MS).toBe(cup.enrollmentCloses)
    expect(cup.kickoffs.every((at, i, all) => new Date(at).getUTCMinutes() === 30 && (!i || at - all[i - 1] >= 2 * HOUR_MS))).toBe(true)
    expect(cup.kickoffs.map(at => beijingDayIndex(at) - beijingDayIndex(startedAt))).toEqual([2, 2, 3, 4, 5, 6, 6])
    expect(startedAt + 7 * DAY_MS - cup.kickoffs[6]).toBeGreaterThanOrEqual(4 * HOUR_MS)

    const before = cup.enrollmentCloses - 1
    expect(applyClassicCupAction(cup, 'alice', { action: 'enroll', templateId: 'bra' }, before).ok).toBe(true)
    expect(closeClassicCupEnrollment(cup, before)).toBe(false)
    const preview = projectClassicCup(cup, 'alice', before)
    expect(preview).toMatchObject({ canEnroll: true, canEdit: true })
    expect(preview.opponent).toBeUndefined()
    expect(closeClassicCupEnrollment(cup, cup.enrollmentCloses)).toBe(true)
    const locked = projectClassicCup(cup, 'alice', cup.enrollmentCloses)
    expect(locked).toMatchObject({ canEnroll: false, canEdit: false })
    expect(locked.opponent).toBeDefined()
  })

  it('单机时钟偏移不会改变赛历显示的报名截止与开球时间', () => {
    const clockShift = 105 * 60_000
    const cup = createClassicCup({ ...season, startedAt: start - clockShift, clockShift }, 2002)
    expect(cup.enrollmentCloses + clockShift).toBe(Date.UTC(2026, 10, 3, 4))
    expect(cup.kickoffs.map(at => at + clockShift)).toEqual(freshCup().kickoffs)
  })

  it('报名可重复选同队但不串号，换队重置阵容、失效版本和锁阵后的修改会被拒绝', () => {
    const cup = freshCup()
    for (const coach of ['alice', 'bob']) expect(applyClassicCupAction(cup, coach, { action: 'enroll', templateId: 'bra' }, start).ok).toBe(true)
    const alice = classicEntryOf(cup, 'alice')!, bob = classicEntryOf(cup, 'bob')!
    const lineup = projectClassicCup(cup, 'alice', start).own!.team.lineup
    lineup.slotPreferences = { [lineup.starters[1].slotId]: { shoot: 2 } }
    expect(applyClassicCupAction(cup, 'bob', { action: 'lineup', lineup, expected: bob.lineage }, start).ok).toBe(false)
    expect(applyClassicCupAction(cup, 'alice', { action: 'lineup', lineup, expected: 1 }, start).ok).toBe(true)
    expect(applyClassicCupAction(cup, 'alice', { action: 'enroll', templateId: 'ita', expected: 1 }, start).ok).toBe(false)
    expect(applyClassicCupAction(cup, 'alice', { action: 'enroll', templateId: 'ita', expected: 2 }, start).ok).toBe(true)
    expect(alice.lineup).toBeUndefined()
    expect(bob.templateId).toBe('bra')
    expect(closeClassicCupEnrollment(cup, cup.enrollmentCloses)).toBe(true)
    expect(applyClassicCupAction(cup, 'alice', { action: 'lineup', lineup: nationalTeam('ita', alice.id).lineup, expected: 3 }, cup.kickoffs[0] - CLASSIC_CUP_LOCK_MS).ok).toBe(false)
    expect(applyClassicCupAction(cup, 'none', { action: 'enroll', templateId: 'chn' }, cup.enrollmentCloses).ok).toBe(false)
  })

  it('超过 32 名教练时分桌，AI 补至 32；一桌从 8 组单循环完整推进到决赛且不重复结算', () => {
    const cup = freshCup()
    for (let i = 0; i < 35; i++) expect(applyClassicCupAction(cup, `coach-${i}`, { action: 'enroll', templateId: NATIONAL_TEMPLATE_IDS[i % 8] }, start + i).ok).toBe(true)
    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    expect(cup.tables).toHaveLength(2)
    expect(cup.tables!.map(t => t.seats.length)).toEqual([32, 32])
    const [table] = cup.tables!
    expect(table.groups.every(g => g.length === 4 && new Set(g.map(id => cup.entries[id].templateId)).size === 4)).toBe(true)
    const groupFixtures = table.fixtures.slice()
    expect(groupFixtures).toHaveLength(48)
    expect(new Set(groupFixtures.map(f => [f.homeId, f.awayId].sort().join(','))).size).toBe(48)
    const counts = []
    for (let round = 1; round <= 7; round++) {
      const fixtures = activeClassicFixtures(table)
      counts.push(fixtures.length)
      for (const f of fixtures) {
        const record = result(f, { home: 0, away: 0 }, round >= 6 ? 120 : 90)
        if (round >= 4) record.shootout = { home: 5, away: 4 }
        expect(settleClassicFixture(cup, table, f, record)).toBe(true)
        expect(settleClassicFixture(cup, table, f, record)).toBe(false)
      }
      if (round === 1) expect(cup.entries[fixtures[0].homeId].condition?.[`${fixtures[0].homeId}-p1`]).toBe(30)
      expect(advanceClassicTable(cup, table)).toBe(true)
      if (round === 1) expect(cup.entries[fixtures[0].homeId].condition?.[`${fixtures[0].homeId}-p1`]).toBe(90)
      if (round === 3) {
        const bracket = activeClassicFixtures(table)
        const rows = classicStandings(cup, table)
        const left = new Set(bracket.slice(0, 4).flatMap(f => [f.homeId, f.awayId]))
        for (const { rows: [winner, runner] } of rows) expect(left.has(winner.teamId)).not.toBe(left.has(runner.teamId))
      }
      if (round === 6) {
        const id = fixtures[0].winnerId!
        expect(cup.entries[id].condition![`${id}-p1`]).toBeCloseTo(71)
      }
    }
    expect(counts).toEqual([16, 16, 16, 8, 4, 2, 1])
    expect(cup.entries[table.championId!].finish).toBe('champion')
    expect(Object.fromEntries(Object.entries(cup.entries).filter(([id]) => table.seats.includes(id)).reduce((map, [, entry]) => map.set(entry.finish, (map.get(entry.finish) ?? 0) + 1), new Map()))).toEqual({ champion: 1, 'runner-up': 1, 'semi-final': 2, 'quarter-final': 4, 'round-of-16': 8, group: 16 })
    expect(advanceClassicTable(cup, table)).toBe(false)
  })

  it('单机到期才结算，保留可复现的开球快照，主俱乐部不承担体能、伤停或烙印变化', () => {
    const game = createInitialGame(2002)
    game.season.index = 5
    const cup = game.classicCup = createClassicCup(game.season, game.seed)
    applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, { action: 'enroll', templateId: 'chn' }, cup.startsAt)
    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    const entry = classicEntryOf(cup, LOCAL_CLASSIC_COACH)!
    const [table] = cup.tables!
    // 其余场次用合成赛果补齐，保留玩家这场走真实引擎。
    for (const fixture of activeClassicFixtures(table)) if (![fixture.homeId, fixture.awayId].includes(entry.id)) {
      settleClassicFixture(cup, table, fixture, result(fixture))
    }
    game.roster[0].condition = 37
    game.roster[0].styleImprint = { id: 'seal-angle', xp: 80 }
    const club = structuredClone({ roster: game.roster, economy: game.economy, injuries: game.injuries, suspensions: game.suspensions })
    expect(playDueOfflineClassicRound(game, cup.kickoffs[0] - 1).ok).toBe(false)
    expect(playDueOfflineClassicRound(game, cup.kickoffs[0]).ok).toBe(true)
    expect({ roster: game.roster, economy: game.economy, injuries: game.injuries, suspensions: game.suspensions }).toEqual(club)
    const record = game.challengeHistory[0]
    expect(record.cupId).toBe(CLASSIC_CUP_ID)
    const saved = JSON.parse(JSON.stringify(game.classicCupReplays![record.id]))
    expect(PesEngine.restore(saved).simulate().score).toEqual(record.score)
    expect(playDueOfflineClassicRound(game, cup.kickoffs[0]).ok).toBe(false)
    expect(game.challengeHistory).toHaveLength(1)
  })

  it('真实 PES 活动任务可输出同权威快照开球，且战报不算俱乐部正式赛或烙印经验', () => {
    const team = (id: 'bra' | 'chn', seat: string) => ({ team: nationalTeam(id, seat), injuries: {}, suspended: [], medical: 1, tacticsStage: 1 })
    const job: MatchJob = {
      id: 'test-classic', season: 5, divisionId: 'classic-national', classicFixtureId: 'game-1', round: 1,
      kickoffAt: start, lockedAt: start - CLASSIC_CUP_LOCK_MS, seed: 2714, gameDayMs: DAY_MS,
      home: { ...team('bra', 'a'), coachId: 'alice' }, away: { ...team('chn', 'b'), ai: true },
    }
    const result = computeMatchJob(job)
    expect(result.initialState?.clock).toBe(0)
    expect(result.record).toMatchObject({ mode: 'cup', isLeague: false, cupId: CLASSIC_CUP_ID, cupFixtureId: 'game-1' })
    expect(result.record.shootout).toBeUndefined()
    expect(result.record.playerStats.length).toBeGreaterThanOrEqual(22)
    expect(isStyleImprintMatch(result.record)).toBe(false)
    expect(isOfficialPlayerStatRecord(result.record)).toBe(false)
  })
})
