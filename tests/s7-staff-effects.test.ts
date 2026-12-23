import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { awardRoundIncome, economyOf } from '../src/game/economy.ts'
import {
  ensureStaffMarket,
  hireClubStaff,
  renewClubStaff,
  settleStaffSeasonSalaries,
  staffAwayComposureBonus,
  staffBuyPriceMultiplier,
  staffInjuryDurationMultiplier,
  staffInjuryRiskMultiplier,
  staffScoutPrecisionMultiplier,
  staffScoutingTimeMultiplier,
  type StaffRoleId,
} from '../src/game/club-staff.ts'
import { SCOUT_LEVELS, startScouting, staffAdjustedScoutConfig } from '../src/game/scouting.ts'
import { buildMatchEngineForGame } from '../src/game/match/setup.ts'
import type { MatchEngine } from '../src/game/match/engine.ts'
import { clubSaleTerms } from '../src/game/market.ts'
import { buildAssistantDiagnosis, buildAssistantDiagnosisForGame } from '../src/game/review.ts'
import type { MatchRecord } from '../src/game/types.ts'

function worldGame(seed: number, name = '员工联') {
  const game = createWorldGame(seed, undefined, name)
  game.season.index = 7
  if (game.world) game.world.seasonIndex = 7
  economyOf(game).balance = 50_000_000
  return game
}

function hireRole(game: ReturnType<typeof worldGame>, role: StaffRoleId) {
  const state = ensureStaffMarket(game)
  const candidate = state.market.filter((item) => item.role === role).sort((a, b) => b.stars - a.stars)[0]
  expect(candidate).toBeDefined()
  const hired = hireClubStaff(game, candidate.id)
  expect(hired.ok).toBe(true)
  return hired.ok ? hired.staff : undefined
}

function makeDiagnosisRecord(): MatchRecord {
  return {
    id: 'm-staff-test',
    seed: 99,
    createdAt: 1,
    seasonIndex: 7,
    durationSeconds: 900,
    isLeague: true,
    round: 2,
    homeId: 'ai_1',
    awayId: 'player',
    homeName: '对手',
    awayName: '员工联',
    score: { home: 1, away: 0 },
    result: 'loss',
    stats: {
      home: { possession: 55, passes: 300, passesCompleted: 250, shots: 11, shotsOnTarget: 5, goals: 1, interceptions: 10, tackles: 13, fouls: 8, corners: 4, xg: 1.4, distance: 95, yellowCards: 1, redCards: 0 },
      away: { possession: 45, passes: 250, passesCompleted: 175, shots: 8, shotsOnTarget: 3, goals: 0, interceptions: 8, tackles: 11, fouls: 9, corners: 3, xg: 0.9, distance: 92, yellowCards: 2, redCards: 0 },
    },
    playerStats: [
      { playerId: 'p1', name: '前锋甲', side: 'away', minutes: 90, passes: 25, passesCompleted: 18, shots: 4, goals: 0, tackles: 1, interceptions: 1, distance: 9.5, staminaLeft: 48, touches: 39, rating: 6.5 },
    ],
    skillStats: [],
    failureStats: [],
    keyEvents: [],
    commentary: [],
    instructions: [],
    lineup: { formationId: '4-3-3', starters: [] } as unknown as MatchRecord['lineup'],
    opponentId: 'ai_1',
  }
}

describe('S7 staff gameplay integration', () => {
  it('applies assistant away execution only in away matches and adds postgame diagnostics when hired', () => {
    const game = worldGame(9101)
    const assistant = hireRole(game, 'assistant_coach')
    expect(assistant).toBeDefined()
    expect(staffAwayComposureBonus(game)).toBeGreaterThan(0)

    const ai = game.aiTeams[0]
    const baseContext = {
      isLeague: true,
      round: 1,
      opponentId: ai.id,
      opponentName: ai.name,
      seed: 4242,
      durationSeconds: 900,
      offside: true,
    } as const
    const awayEngine = buildMatchEngineForGame(game, { ...baseContext, homeAway: 'away' }, ai, 1_000, undefined, 2) as MatchEngine
    const homeEngine = buildMatchEngineForGame(game, { ...baseContext, homeAway: 'home' }, ai, 1_000, undefined, 2) as MatchEngine
    const awayTeam = awayEngine.state.teams[1]
    expect(awayTeam.id).toBe('player')
    expect(awayTeam.awayComposureBonus).toBe(staffAwayComposureBonus(game))
    expect(homeEngine.state.teams[0].awayComposureBonus).toBeUndefined()
    expect(homeEngine.state.teams[1].awayComposureBonus).toBeUndefined()

    // Actual rating difference on composure/decisions, while unrelated execution keys stay neutral.
    const player = awayTeam.players[0]
    const boosted = awayEngine.eff(player, 'composure')
    const shootingWithBonus = awayEngine.eff(player, 'shooting')
    const originalBonus = awayTeam.awayComposureBonus
    delete awayTeam.awayComposureBonus
    const normal = awayEngine.eff(player, 'composure')
    const shootingWithoutBonus = awayEngine.eff(player, 'shooting')
    awayTeam.awayComposureBonus = originalBonus
    expect(boosted).toBeGreaterThan(normal)
    expect(shootingWithBonus).toBe(shootingWithoutBonus)

    const record = makeDiagnosisRecord()
    const baseline = buildAssistantDiagnosis(record)
    expect(baseline.length).toBeGreaterThan(0)
    const withAssistant = buildAssistantDiagnosisForGame(record, game)
    expect(withAssistant).toHaveLength(baseline.length + 1)
    expect(withAssistant.at(-1)?.tag).toContain('助教')
    expect(withAssistant.at(-1)?.detail).toContain(`${assistant!.stars}★`)
    expect(withAssistant.slice(0, -1)).toEqual(baseline)
  })

  it('applies medical injury risk and duration multipliers to player matches without touching old saves', () => {
    const withStaff = worldGame(9102)
    hireRole(withStaff, 'physio_director')
    const riskMul = staffInjuryRiskMultiplier(withStaff)
    const durationMul = staffInjuryDurationMultiplier(withStaff)
    expect(riskMul).toBeLessThan(1)
    expect(durationMul).toBeLessThan(1)

    const withoutStaff = worldGame(9102)
    const ai = withStaff.aiTeams[0]
    const context = {
      isLeague: true,
      round: 1,
      opponentId: ai.id,
      opponentName: ai.name,
      seed: 5151,
      homeAway: 'away',
      durationSeconds: 900,
      offside: true,
    } as const
    const staffEngine = buildMatchEngineForGame(withStaff, context, ai, 2_000, undefined, 2) as MatchEngine
    const baseEngine = buildMatchEngineForGame(withoutStaff, context, ai, 2_000, undefined, 2) as MatchEngine
    const staffTeam = staffEngine.state.teams[1]
    const baseTeam = baseEngine.state.teams[1]
    expect(staffTeam.injuryRiskMultiplier).toBe(riskMul)
    expect(staffTeam.injuryDurationMultiplier).toBe(durationMul)
    expect(baseTeam.injuryRiskMultiplier).toBeUndefined()
    expect(baseTeam.injuryDurationMultiplier).toBeUndefined()

    const staffPlayer = staffTeam.players[0]
    const basePlayer = baseTeam.players[0]
    const staffRisk = (staffEngine as any).kernel.injuryOdds(staffPlayer).risk as number
    const baseRisk = (baseEngine as any).kernel.injuryOdds(basePlayer).risk as number
    expect(staffRisk).toBeLessThan(baseRisk)
    expect(staffRisk / baseRisk).toBeCloseTo(riskMul, 5)

    const rng = () => ({ int: (max: number) => max - 1 })
    const baseDays = (baseEngine as any).recoveryDays(rng(), basePlayer) as number
    const staffDays = (staffEngine as any).recoveryDays(rng(), staffPlayer) as number
    expect(staffDays).toBe(baseDays)
    const minor = () => ({ int: (max: number) => max === 100 ? 69 : max - 1 })
    const minorDays = (baseEngine as any).recoveryDays(minor(), basePlayer) as number
    expect(minorDays).toBe(5)
    expect((staffEngine as any).recoveryDays(minor(), staffPlayer)).toBeLessThan(minorDays)
  })

  it('uses scout director to shorten scouting time and narrow report precision errors', () => {
    const game = worldGame(9103)
    const player = game.aiTeams[0].players.find((item) => item.positions.GK === 0)!
    const target = { source: 'club' as const, clubId: game.aiTeams[0].id }
    const level = 3
    const baseConfig = SCOUT_LEVELS.find((item) => item.level === level)!
    const baseline = startScouting(game, player, target, level, 100)
    expect(baseline.ok).toBe(true)

    hireRole(game, 'chief_scout')
    expect(staffScoutingTimeMultiplier(game)).toBeLessThan(1)
    expect(staffScoutPrecisionMultiplier(game)).toBeLessThan(1)
    const adjusted = staffAdjustedScoutConfig(game, baseConfig)
    expect(adjusted.peakCaError).toBeLessThan(baseConfig.peakCaError)
    expect(adjusted.ceilingError!).toBeLessThan(baseConfig.ceilingError!)
    expect(adjusted.maxError).toBeLessThan(baseConfig.maxError)
    const exactConfig = SCOUT_LEVELS.find((item) => item.level === 5)!
    const adjustedExact = staffAdjustedScoutConfig(game, exactConfig)
    expect(adjustedExact.peakCaError).toBe(0)
    expect(adjustedExact.ceilingError).toBe(0)

    const baselineReport = baseline.report!
    const baselineDuration = baselineReport.readyAt - 100
    const startedAt = baselineReport.readyAt
    const improved = startScouting(game, player, target, level, startedAt)
    expect(improved.ok).toBe(true)
    const improvedReport = improved.report!
    expect(improvedReport.readyAt - startedAt).toBeLessThan(baselineDuration)
    const widths = Object.values(improvedReport.mainCeilings?.attrs ?? {}).map((entry) => entry.max - entry.min)
    expect(widths.length).toBeGreaterThan(0)
    expect(widths.every((width) => width <= adjusted.ceilingError! * 2)).toBe(true)
  })

  it('applies negotiation director discount to AI club buying asking price', () => {
    const game = worldGame(9104)
    let baseline: { teamId: string; playerId: string; asking: number } | undefined
    for (const team of game.aiTeams) {
      for (const player of team.players) {
        const terms = clubSaleTerms(game, team, player)
        if (terms.asking !== null && terms.asking > 1) {
          baseline = { teamId: team.id, playerId: player.id, asking: terms.asking }
          break
        }
      }
      if (baseline) break
    }
    expect(baseline).toBeDefined()
    hireRole(game, 'negotiation_director')
    const multiplier = staffBuyPriceMultiplier(game)
    expect(multiplier).toBeLessThan(1)
    const team = game.aiTeams.find((item) => item.id === baseline!.teamId)!
    const player = team.players.find((item) => item.id === baseline!.playerId)!
    const discounted = clubSaleTerms(game, team, player)
    expect(discounted.asking).toBe(Math.max(1, Math.round(baseline!.asking * multiplier)))
    expect(discounted.asking!).toBeLessThan(baseline!.asking)
  })

  it('applies prepayment once and restores suspended benefits when league income covers arrears', () => {
    const game = worldGame(9106)
    hireRole(game, 'assistant_coach')
    const staff = game.staff!.slots.assistant_coach!
    const replacement = game.staff!.market.find(c => c.role === 'assistant_coach')!
    const balance = economyOf(game).balance
    expect(hireClubStaff(game, replacement.id).ok).toBe(false)
    expect(economyOf(game).balance).toBe(balance)
    expect(game.staff!.slots.assistant_coach).toBe(staff)
    staff.expiresSeason = 8
    expect(renewClubStaff(game, 'assistant_coach').ok).toBe(true)
    expect(staff.expiresSeason).toBe(9)
    expect(settleStaffSeasonSalaries(game, 8).charged).toBe(0)
    game.season.index = game.world!.seasonIndex = 9
    const economy = economyOf(game)
    economy.balance = staff.seasonSalary - 1
    expect(settleStaffSeasonSalaries(game).charged).toBe(0)
    expect(staffAwayComposureBonus(game)).toBe(0)
    const income = awardRoundIncome(game, 1)
    expect(income).toBeGreaterThan(0)
    expect(economy.balance).toBe(income - 1)
    expect(staffAwayComposureBonus(game)).toBeGreaterThan(0)
    expect(settleStaffSeasonSalaries(game).charged).toBe(0)
  })

  it('collects active staff annual salaries once per season and cleans expired contracts idempotently', () => {
    const game = worldGame(9105)
    const state = ensureStaffMarket(game)
    const multiYear = state.market.find((item) => item.contractSeasons >= 2)!
    expect(multiYear).toBeDefined()
    const hired = hireClubStaff(game, multiYear.id)
    expect(hired.ok).toBe(true)
    const role = multiYear.role
    const balanceBefore = economyOf(game).balance
    const staff = game.staff!.slots[role]!
    expect(staff.paidThroughSeason).toBe(7)

    const first = settleStaffSeasonSalaries(game, 8)
    expect(first.charged).toBe(staff.seasonSalary)
    expect(economyOf(game).balance).toBe(balanceBefore - staff.seasonSalary)
    expect(staff.paidThroughSeason).toBe(8)

    const duplicate = settleStaffSeasonSalaries(game, 8)
    expect(duplicate.charged).toBe(0)
    expect(economyOf(game).balance).toBe(balanceBefore - staff.seasonSalary)

    staff.expiresSeason = 8
    game.season.index = 9
    if (game.world) game.world.seasonIndex = 9
    const afterExpiry = settleStaffSeasonSalaries(game, 9)
    expect(afterExpiry.charged).toBe(0)
    expect(economyOf(game).balance).toBe(balanceBefore - staff.seasonSalary)
    ensureStaffMarket(game)
    expect(game.staff!.slots[role]).toBeUndefined()
  })
})
