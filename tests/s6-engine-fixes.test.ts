import { describe, expect, it, vi } from 'vitest'
import { computeMatchJob } from '../server/match-job.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { createInitialGame } from '../src/game/state.ts'
import { buildSuperAiMatchPlanRules } from '../src/game/super-ai-matchday.ts'

const sides = baselineTeams(1)

function fixture(extra: Partial<MatchTeamInput>) {
  const { home, away } = structuredClone(sides)
  Object.assign(home, extra)
  return {
    home, away, seed: 17, durationSeconds: 900, offside: true, knockout: false,
    recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true, homeAtmosphereScale: 0.5,
    rebalanceV2: true, normalShotGoalBase: 0.28,
  }
}

function runCost(engine: MatchEngine | PesEngine) {
  if (engine instanceof PesEngine) {
    const m = engine.game.match
    return m.teams[0].players.map(p => {
      p.target = { x: p.pos.x + 20, y: p.pos.y }
      p.urgency = 1
      const before = p.stamina
      for (let i = 0; i < 40; i++) m['move'](p, 0.05)
      return before - p.stamina
    })
  }
  return engine.state.teams[0].players.map(p => {
    const before = p.stamina
    engine['moveRunnerToward'](p, p.x + 5, p.y, 2)
    return before - p.stamina
  })
}

const deliveries = ['cross', 'cutback', 'ordinary', 'restart', 'restart cross', 'delayed shot'] as const

// Keep the receiver, defenders and shot location fixed. Let each engine rate a real
// pass and shot, observing the probabilities before the seeded outcome is rolled.
function followUp(engine: MatchEngine | PesEngine, delivery: typeof deliveries[number]) {
  const shot = vi.spyOn(SettlementKernel.prototype, 'shotSettlement')
  const cross = delivery === 'cross' || delivery === 'restart cross'
  const restart = delivery === 'restart' || delivery === 'restart cross'
  const ordinary = delivery === 'ordinary'
  const req = { header: cross, penalty: false, freeKick: false }
  try {
    if (engine instanceof PesEngine) {
      const { match: m, settlement } = engine.game
      for (const p of m.teams[1].players) if (p.role !== 'GK') p.pos.x = -10
      const winger = m.players[5], striker = m.players[9]
      Object.assign(winger.pos, { x: ordinary ? 32 : 48, y: ordinary ? -5 : -18 })
      Object.assign(striker.pos, { x: 40, y: 0 })
      m.ball.owner = winger.pid
      m.ball.frozen = false
      if (restart) m.ball.restartStart = true
      else delete m.ball.restartStart
      if (cross) {
        m['execCross'](winger, striker, striker.pos)
        expect(m.ball.meta?.cross).toBe(true)
        settlement.onEvent(m, { type: 'aerial', t: m.time, ti: 0, actors: [striker.pid] })
      } else {
        m['execPass'](winger, striker, 0, striker.pos)
        expect(m.ball.meta?.result).toBe('ok')
        m.ball.lastTouch = m.ball.owner = striker.pid
        m.ball.meta = null
        if (delivery === 'delayed shot') m.time += 9
      }
      m['execShot'](striker, 0.3, req)
    } else {
      const [team, opp] = engine.state.teams
      for (const p of opp.players) if (p.position !== 'GK') p.x = 40
      // 留一名边路防守队员拖在球门侧远端，让禁区内接球人处于合法不越位位置且不干扰射门线路。
      const onsideKeeper = opp.players.find((p) => p.position !== 'GK')
      if (onsideKeeper) Object.assign(onsideKeeper, { x: 92, y: 60 })
      const winger = team.players[5], striker = team.players[9]
      Object.assign(winger, { x: ordinary ? 82 : 96, y: ordinary ? 27 : 15 })
      Object.assign(striker, { x: 88, y: 32 })
      engine.state.ball.ownerId = winger.id
      engine['resolvePass'](team, opp, winger, {
        kind: 'pass', type: cross ? 'cross' : 'short', targetId: striker.id, point: striker,
        label: '', estimatedP: 1, successValue: 0, failureValue: 0, estimatedTime: 1,
      }, restart ? undefined : { receiveAt: 1 })
      if (!cross) {
        expect(engine.state.ball.ownerId).toBe(striker.id)
        engine.state.step += delivery === 'delayed shot' ? 2 : 1
        engine['resolveShot'](striker, team, opp, { ...req, point: striker })
      }
    }
    expect(shot).toHaveBeenCalledOnce()
    return shot.mock.results[0].value.model.onTarget as number
  } finally {
    shot.mockRestore()
  }
}

for (const Engine of [MatchEngine, PesEngine]) {
  describe(Engine.name + ' S6 training facilities', () => {
    it('reduces running cost for both fullbacks and wingers, not central players', () => {
      const baseline = new Engine(fixture({}))
      const costs = runCost(baseline)
      for (const [w, scale] of [[10, 0.96], [20, 0.93]]) {
        const actual = runCost(new Engine(fixture({ positionComplex: { w } })))
        baseline.state.teams[0].players.forEach((p, i) => {
          expect(costs[i]).toBeGreaterThan(0)
          expect(actual[i] / costs[i]).toBeCloseTo(p.position === 'W' ? scale : 1, 3)
        })
      }
    })

    it('reduces the remaining parry risk rather than adding catch percentage points', () => {
      function parry(gk: number) {
        const engine = new Engine(fixture({ positionComplex: { gk } }))
        const kernel = engine instanceof PesEngine ? engine.game.settlement['kernel'] : engine['kernel']
        const [home, away] = engine.state.teams
        return 1 - kernel.keeperCatchChance(kernel.teamGoalkeeper(home)!, away.players[9])
      }
      const base = parry(0)
      expect(parry(4)).toBe(base)
      expect(parry(5)).toBeCloseTo(base * 0.96, 8)
      expect(parry(19)).toBeCloseTo(base * 0.96, 8)
      expect(parry(20)).toBeCloseTo(base * 0.92, 8)
    })

    it.each(deliveries)('rates the follow-up to a %s', delivery => {
      const chance = (w: number) => followUp(new Engine(fixture({ positionComplex: { w } })), delivery)
      if (delivery === 'cross' || delivery === 'cutback') expect(chance(20)).toBeGreaterThan(chance(19))
      else expect(chance(20)).toBe(chance(19))
    })
  })
}

function superMatch(conserve = true) {
  return new MatchEngine(fixture({ aiCoach: true, matchPlanRules: buildSuperAiMatchPlanRules(conserve) }))
}

function evaluate(engine: MatchEngine, minute: number, home: number, away: number) {
  engine.state.clock = minute * 10
  engine.state.half = minute < 45 ? 1 : 2
  Object.assign(engine.state.score, { home, away })
  engine['applyMatchPlans'](false)
  return engine.state.teams[0]
}

describe('Super AI in CPU-only fixtures', () => {
  it('carries an away Super AI plan through the match job and into the report', () => {
    const [home, away] = createInitialGame(707).aiTeams
    const rules = buildSuperAiMatchPlanRules(true)
    away.lineup.matchPlanRules = rules
    const locked = { injuries: {}, suspended: [], medical: 1, ai: true, lineupLocked: true }
    const result = computeMatchJob({
      id: 's6-second-leg', season: 6, divisionId: 'D1', round: 2,
      kickoffAt: 1800000, lockedAt: 0, seed: 71, gameDayMs: 86400000,
      competition: {
        kind: 'seasonCup', cupId: 'champions', fixtureId: 'second-leg', stage: 'knockout',
        leg: 2, aggregateOffset: { home: 0, away: 2 },
      },
      home: { ...locked, team: home },
      away: { ...locked, team: away, superAi: { restBelow: 70, shouts: [], conserveStamina: true } },
    })
    expect(result.initialState).toBeUndefined()
    expect(result.record.instructions).toContainEqual(expect.objectContaining({
      side: 'away', step: 0, autoReason: 'plan', planRuleName: rules[0].name, mentality: 'defend',
    }))
  })

  it('uses the locked rules, logs once per change and restores the base plan', () => {
    const engine = superMatch()
    const base = structuredClone(engine.state.teams[0].tactics)
    const team = evaluate(engine, 30, 2, 0)
    expect(team.planRuleState?.activeRuleId).toBe('super_ai_lead2_protect')
    expect(team.mentality).toBe('defend')
    expect(team.instructions?.possession.tempo).toBe('slow')
    expect(team.instructions?.defense).toMatchObject({ intensity: 'low', line: 'low' })
    evaluate(engine, 31, 2, 0)
    expect(engine.state.instructions.filter(i => i.side === 'home' && i.autoReason === 'plan')).toHaveLength(1)
    evaluate(engine, 32, 2, 1)
    expect(team.activeRuleName).toBeUndefined()
    expect(team.tactics).toEqual(base)
    expect(team.mentality).toBe('balanced')
    expect(evaluate(engine, 60, 2, 3).planRuleState?.activeRuleId).toBe('super_ai_trail_push')
    expect(evaluate(engine, 72, 2, 4).instructions?.defense.line).toBe('high')
    expect(team.instructions?.possession.tempo).toBe('fast')
  })

  it.each([true, false])('respects the one-goal closeout time (conserve: %s)', conserve => {
    const engine = superMatch(conserve)
    const minute = conserve ? 65 : 70
    expect(evaluate(engine, minute - 1, 1, 0).activeRuleName).toBeUndefined()
    expect(evaluate(engine, minute, 1, 0).planRuleState?.activeRuleId).toBe('super_ai_lead1_closeout')
  })

  it('weights match load by time under each plan and changes running cost', () => {
    const engine = superMatch()
    const team = evaluate(engine, 30, 2, 0)
    const defender = team.players[2]
    const low = engine['staminaFactor'](defender)
    engine['advanceClock'](30)
    expect(team.planConditionFactor).toBeLessThan(1)
    evaluate(engine, 72, 0, 2)
    expect(engine['staminaFactor'](defender)).toBeGreaterThan(low)
    engine['advanceClock'](10)
    expect(team.planLoadTicks).toBe(40)
    expect(team.planConditionFactor).toBeCloseTo((30 * 0.84 + 10 * 1.132) / 40, 3)
    expect(engine.state.teams[1].planConditionFactor).toBeUndefined()
  })

  it('does not bill the portion of an action played past half-time or full-time', () => {
    const state = superMatch().simulate()
    expect(state.teams[0].planLoadTicks).toBeCloseTo(state.durationSeconds, 6)
  })
})
