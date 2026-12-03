import { describe, expect, it } from 'vitest'
import { caOf } from '../src/game/ca.ts'
import { autoFillLineup, validateLineup } from '../src/game/squad.ts'
import { applyClassicCupAction, classicEntryOf, closeClassicCupEnrollment, createClassicCup, projectClassicCup } from '../src/game/events/classic-cup.ts'
import { NATIONAL_TEMPLATE_IDS, NATIONAL_TEMPLATES, nationalTeam } from '../src/game/events/national-templates.ts'

const startedAt = Date.UTC(2026, 10, 1, 2)
const season = { index: 5, startedAt }

function teamAverages(templateId: (typeof NATIONAL_TEMPLATE_IDS)[number]) {
  const team = nationalTeam(templateId, `fair-${templateId}`)
  const starters = new Set(team.lineup.starters.map(starter => starter.playerId))
  const values = team.players.map(player => ({ player, ca: caOf(player.attrs, player.positions.GK > 0), starter: starters.has(player.id) }))
  const average = (items: typeof values) => items.reduce((sum, item) => sum + item.ca, 0) / items.length
  return {
    team,
    average20: average(values),
    average11: average(values.filter(item => item.starter)),
    min: Math.min(...values.map(item => item.ca)),
    max: Math.max(...values.map(item => item.ca)),
  }
}

describe('02 经典国家队杯 · 8 支预设模板公平性', () => {
  it('8 支国家队都是 20 人固定名单，首发与整体 CA 落在同一竞技区间', () => {
    expect(NATIONAL_TEMPLATE_IDS).toHaveLength(8)
    const rows = NATIONAL_TEMPLATE_IDS.map(id => ({ id, ...teamAverages(id) }))
    for (const { id, team } of rows) {
      expect(team.players, id).toHaveLength(20)
      expect(new Set(team.players.map(player => player.id)).size, id).toBe(20)
      expect(team.lineup.starters, id).toHaveLength(11)
      expect(validateLineup(team.players, team.lineup).valid, id).toBe(true)
      expect(team.players.every(player => player.condition === 100 && !player.styleImprint && !player.contract), id).toBe(true)
    }
    const spread = (key: 'average20' | 'average11') => Math.max(...rows.map(row => row[key])) - Math.min(...rows.map(row => row[key]))
    // 目前 20 人均分差约 12.5、首发均分差约 13.0；超过 15 就会出现一眼可辨的选队优势。
    expect(spread('average20')).toBeLessThanOrEqual(15)
    expect(spread('average11')).toBeLessThanOrEqual(15)
    expect(Math.min(...rows.map(row => row.average11))).toBeGreaterThan(1000)
  })

  it('同一国家队模板在不同席位下属性、熟练度、技能、外观和默认阵型完全一致', () => {
    for (const id of NATIONAL_TEMPLATE_IDS) {
      const a = nationalTeam(id, 'alice')
      const b = nationalTeam(id, 'bob')
      const build = (team: typeof a) => team.players.map(player => ({
        name: player.name, enName: player.enName, number: player.number, style: player.style,
        attrs: player.attrs, positions: player.positions, detailedPositions: player.detailedPositions,
        skills: player.skills, skillTiers: player.skillTiers, appearanceId: player.appearanceId,
      }))
      expect(build(a), id).toEqual(build(b))
      expect(b.lineup.starters.map(starter => starter.role), id).toEqual(a.lineup.starters.map(starter => starter.role))
      expect(b.lineup.tacticalStyle, id).toBe(a.lineup.tacticalStyle)
      expect(a.players.some(player => b.players.some(other => other.id === player.id || other.seedId === player.seedId)), id).toBe(false)
      expect(NATIONAL_TEMPLATES[id].blurb.length, id).toBeGreaterThan(0)
    }
  })

  it('双人同选巴西、双人同选中国时，各自的阵型、战术和 20 人副本互不串号', () => {
    const cup = createClassicCup(season, 2002)
    const now = startedAt + 60_000
    expect(applyClassicCupAction(cup, 'alice', { action: 'enroll', templateId: 'bra' }, now).ok).toBe(true)
    expect(applyClassicCupAction(cup, 'bob', { action: 'enroll', templateId: 'bra' }, now + 1).ok).toBe(true)
    expect(applyClassicCupAction(cup, 'carol', { action: 'enroll', templateId: 'chn' }, now + 2).ok).toBe(true)
    expect(applyClassicCupAction(cup, 'dave', { action: 'enroll', templateId: 'chn' }, now + 3).ok).toBe(true)

    const alice = classicEntryOf(cup, 'alice')!
    const bob = classicEntryOf(cup, 'bob')!
    const carol = classicEntryOf(cup, 'carol')!
    const dave = classicEntryOf(cup, 'dave')!
    expect(alice.id).not.toBe(bob.id)
    expect(carol.id).not.toBe(dave.id)
    expect(alice.id).not.toBe(carol.id)

    const aliceView = projectClassicCup(cup, 'alice', now)
    const bobBefore = projectClassicCup(cup, 'bob', now)
    const carolView = projectClassicCup(cup, 'carol', now)
    const daveBefore = projectClassicCup(cup, 'dave', now)
    expect(bobBefore.own!.team.lineup.formationId).toBe('3-4-3')
    expect(daveBefore.own!.team.lineup.formationId).toBe('4-4-2')

    const aliceLineup = autoFillLineup(aliceView.own!.team.players, '4-4-2', aliceView.own!.team.tactics, aliceView.own!.team.lineup)
    aliceLineup.tacticalStyle = 'longBall'
    aliceLineup.matchPlan = 'allOutWin'
    aliceLineup.slotPreferences = { [aliceLineup.starters[1].slotId]: { shoot: 2 } }
    expect(applyClassicCupAction(cup, 'alice', { action: 'lineup', lineup: aliceLineup, expected: alice.lineage }, now + 10).ok).toBe(true)
    const carolLineup = autoFillLineup(carolView.own!.team.players, '3-4-3', carolView.own!.team.tactics, carolView.own!.team.lineup)
    carolLineup.tacticalStyle = 'highPress'
    carolLineup.matchPlan = 'parkTheBus'
    expect(applyClassicCupAction(cup, 'carol', { action: 'lineup', lineup: carolLineup, expected: carol.lineage }, now + 11).ok).toBe(true)

    expect(projectClassicCup(cup, 'alice', now + 20).own!.team.lineup).toMatchObject({ formationId: '4-4-2', tacticalStyle: 'longBall', matchPlan: 'allOutWin' })
    expect(projectClassicCup(cup, 'bob', now + 20).own!.team.lineup).toMatchObject({ formationId: '3-4-3' })
    expect(projectClassicCup(cup, 'carol', now + 20).own!.team.lineup).toMatchObject({ formationId: '3-4-3', tacticalStyle: 'highPress', matchPlan: 'parkTheBus' })
    expect(projectClassicCup(cup, 'dave', now + 20).own!.team.lineup).toMatchObject({ formationId: '4-4-2' })
    expect(bob.lineup).toBeUndefined()
    expect(dave.lineup).toBeUndefined()
    // 模板缓存也不能被某个玩家的自定义阵容污染。
    expect(nationalTeam('bra', 'fresh').lineup.formationId).toBe('3-4-3')
    expect(nationalTeam('chn', 'fresh').lineup.formationId).toBe('4-4-2')

    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    expect(cup.tables).toHaveLength(1)
    expect(cup.tables![0].seats).toHaveLength(32)
    expect(new Set(cup.tables![0].seats).size).toBe(32)
    expect(projectClassicCup(cup, 'alice', cup.enrollmentCloses).own!.team.lineup.formationId).toBe('4-4-2')
    expect(projectClassicCup(cup, 'bob', cup.enrollmentCloses).own!.team.lineup.formationId).toBe('3-4-3')
  })
})
