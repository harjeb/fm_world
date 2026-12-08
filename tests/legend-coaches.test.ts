import { describe, expect, it } from 'vitest'
import { startTraining } from '../src/game/actions.ts'
import { simulateAITrainingSession } from '../src/game/ai-training.ts'
import { effectiveTrainingCeilings } from '../src/game/cup-rewards.ts'
import { AI_TEAM_DEFS } from '../src/game/data/ai-teams.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { LEGEND_COACHES, legendCoachCeilingBonus, legendCoachForClub } from '../src/game/legend-coaches.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { evaluateShoutReactions, SHOUT_KINDS, shoutCooldownSeconds } from '../src/game/match/shouts.ts'
import { teamInputFromAI } from '../src/game/match/setup.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { HIDDEN_ATTR_HARD_MAX, hiddenCeilingBonusFromMain, isMainAttr } from '../src/game/scale.ts'
import { createInitialGame } from '../src/game/state.ts'
import { trainingOptions } from '../src/game/training-calendar.ts'
import { createTrainingSession, planTraining, trainingQualityChances } from '../src/game/training.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES } from '../src/game/types.ts'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'

const facilities = { stadium: 25, academy: 25, medical: 25, shop: 25, sponsor: 25, psychology: 25, tactics: 25 }

function trainingPlayer(position: 'W' | 'GK' = 'W') {
  const player = createRandomPlayer({ seed: 262, position, tier: 2, idPrefix: 'coach-test' })
  player.skills = []
  for (const key of ALL_ATTRIBUTES) {
    const main = isMainAttr(key, position === 'GK')
    player.attrs[key] = main ? 300 : 7
    player.ceilings[key] = main ? (key === 'passing' ? 1850 : 1500) : 20
  }
  player.baseAttrs = { ...player.attrs }
  return player
}

describe('传奇教练培养', () => {
  it('20 支原冠联队绑定不同历史教练，只有 3 位双彩', () => {
    expect(Object.keys(LEGEND_COACHES)).toEqual(AI_TEAM_DEFS.map(({ id }) => id))
    const coaches = Object.values(LEGEND_COACHES)
    expect(new Set(coaches.map((coach) => coach.name)).size).toBe(20)
    expect(coaches.filter((c) => c.training.tier === 'rainbow' && c.command.tier === 'rainbow')).toHaveLength(3)
    expect(coaches.filter((c) => c.training.tier === 'gold' && c.command.tier === 'gold')).toHaveLength(0)
    expect(legendCoachForClub('d1_01')).toBeUndefined()
  })

  it.each(['W', 'GK'] as const)('金彩上限覆盖所有适用主属性且与奖杯加算 (%s)', (position) => {
    const session = createTrainingSession(trainingPlayer(position), 1)
    session.cupCeilingBonus = 100
    const base = effectiveTrainingCeilings(session)
    for (const [id, bonus] of [['ai_06', 200], ['ai_12', 100]] as const) {
      const capped = effectiveTrainingCeilings({ ...session, legendCoachClubId: id })
      expect(legendCoachCeilingBonus(id)).toBe(bonus)
      for (const key of ALL_ATTRIBUTES) {
        const expected = isMainAttr(key, position === 'GK')
          ? Math.min(2000, base[key] + bonus)
          : base[key] > 0
            ? Math.min(HIDDEN_ATTR_HARD_MAX, Math.round((base[key] + hiddenCeilingBonusFromMain(bonus)) * 10) / 10)
            : 0
        expect(capped[key]).toBe(expected)
      }
    }
    expect(session.candidate.ceilings.dribbling).toBe(position === 'GK' ? 20 : 1500)
  })

  it('盘带大师只增加匹配课程的基础收益，不放大设施或陪练', () => {
    const session = createTrainingSession(trainingPlayer(), 9, facilities)
    while (session.action < 30 && !trainingOptions(session).some((a) => a.id === 'dribbling')) session.action++
    expect(session.action).toBeLessThan(30)
    const coached = { ...session, legendCoachClubId: 'ai_06' }
    const req = { kind: 'activity', activityId: 'dribbling' } as const
    const regular = planTraining(session, req, undefined, 0, true)
    const upgraded = planTraining(coached, req, undefined, 0, true)
    const extra = upgraded.gains.dribbling! - regular.gains.dribbling!
    expect(extra).toBeGreaterThan(10)
    expect(extra).toBeLessThan(13)
    expect(upgraded.gains.acceleration).toBe(regular.gains.acceleration)
    const withPartner = planTraining(coached, req, undefined, 3, true)
    const regularWithPartner = planTraining(session, req, undefined, 3, true)
    expect(withPartner.gains.dribbling! - regularWithPartner.gains.dribbling!).toBeCloseTo(extra, 0)
  })

  it('完美率只在指定课程且体力达标时提高，手动与 AI 都冻结教练', () => {
    const session = createTrainingSession(trainingPlayer(), 9)
    session.legendCoachClubId = 'ai_01'
    expect(trainingQualityChances(session, 60, 'shooting').perfect).toBeCloseTo(.04)
    expect(trainingQualityChances(session, 59, 'shooting').perfect).toBeCloseTo(.01)
    expect(trainingQualityChances(session, 100, 'passing').perfect).toBeCloseTo(.01)
    expect(trainingQualityChances(session, 30, 'shooting').perfect).toBe(0)

    const { world } = createOwnerlessWorld(313, 0)
    const game = createWorldGameFromWorld(world, 'ai_01', 313, 0, [], [])
    const player = game.roster[0]
    expect(startTraining(game, player.id, 33, [], 0, false, 0).ok).toBe(true)
    expect(game.training[player.id].legendCoachClubId).toBe('ai_01')
    const ai = simulateAITrainingSession(trainingPlayer(), 17, facilities, 1, 0, undefined, undefined, 'ai_06')
    expect(ai.legendCoachClubId).toBe('ai_06')
    expect(ai.completed).toBe(true)
  })
})

describe('传奇教练临场指挥', () => {
  function matchTeams(seed = 42) {
    const game = createInitialGame(seed)
    const inter = game.aiTeams.find((team) => team.id === 'ai_07')!
    const rival = { ...game.aiTeams[0], id: 'd1_01' }
    return { home: teamInputFromAI(inter), away: teamInputFromAI(rival) }
  }

  it('不限制喊话种类：八种话术均可强化正面反应且不改变负面反应', () => {
    const engine = new MatchEngine({ ...matchTeams(), seed: 55, knockout: false, durationSeconds: 900 })
    const team = engine.state.teams[0]
    for (const p of team.players) {
      p.personality = { professionalism: 95, adaptability: 95, ambition: 95 }
      p.yellowCards = 1
      p.stats.goals = 1
    }
    for (const kind of SHOUT_KINDS) {
      let boosted = false
      for (const [home, away] of [[0, 0], [1, 0], [0, 2]]) {
        const params = { seed: 55, clock: 750, durationSeconds: 900, log: [], side: 'home' as const, kind, score: { home, away } }
        const coached = evaluateShoutReactions({ ...params, team })
        const regular = evaluateShoutReactions({ ...params, team: { ...team, legendCoachClubId: undefined } })
        expect(coached.record.reactions).toEqual(regular.record.reactions)
        for (const p of team.players) {
          const state = coached.states.get(p.id)!
          if (state.delta > 0) {
            boosted = true
            const gk = p.positions.GK > 0
            const affected = Object.keys(state.coachDeltas!) as (typeof ALL_ATTRIBUTES)[number][]
            expect(affected.length).toBeGreaterThan(0)
            expect(affected.every((key) => gk || !(GK_ATTRIBUTES as readonly string[]).includes(key))).toBe(true)
          } else expect(state.coachDeltas).toBeUndefined()
        }
      }
      expect(boosted, kind).toBe(true)
    }
  })

  it('落后时不分早晚三倍加射门，过期回落，下一次合法喊话仍可触发', () => {
    const engine = new MatchEngine({ ...matchTeams(), seed: 55, knockout: false, durationSeconds: 900 })
    engine.state.clock = 100
    engine.state.score = { home: 0, away: 1 }
    const team = engine.state.teams[0]
    const chosen = team.players.find((p) => p.position === 'ST')!
    const original = engine.eff(chosen, 'shooting')
    const result = engine.shout('encourage')
    expect(result.ok && result.record.legendCoach?.skill).toBe('逆境动员')
    const boost = chosen.shoutState!.coachDeltas!.shooting!
    expect(boost.value).toBeCloseTo(Math.min(14, 3 * chosen.shoutState!.delta), 1)
    expect(engine.eff(chosen, 'shooting')).toBeCloseTo(original + boost.value)
    engine.state.clock = boost.expiresAt
    expect(engine.eff(chosen, 'shooting')).toBeCloseTo(original)
    engine.state.clock = 100 + shoutCooldownSeconds(900)
    const again = engine.shout('encourage')
    expect(again.ok && again.record.legendCoach?.skill).toBe('逆境动员')
    expect(team.shoutsUsed).toBe(2)
    expect(engine.state.log.at(-1)?.shout?.legendCoach?.name).toBe('穆里尼奥')
  })

  it('PES 存档保留教练与临时评分；旧任务可以显式关闭教练', () => {
    const inputs = matchTeams()
    const engine = new PesEngine({ ...inputs, seed: 44, knockout: false, durationSeconds: 900 })
    engine.state.score = { home: 0, away: 1 }
    const called = engine.shout('encourage', 'home')
    expect(called.ok && called.record.legendCoach?.name).toBe('穆里尼奥')
    const restored = PesEngine.restore(engine.serialize())
    expect(restored.state.teams[0].legendCoachClubId).toBe('ai_07')
    expect(restored.state.teams[0].players.map((p) => p.shoutState?.coachDeltas)).toEqual(engine.state.teams[0].players.map((p) => p.shoutState?.coachDeltas))
    const inter = createInitialGame(42).aiTeams.find((team) => team.id === 'ai_07')!
    expect(teamInputFromAI(inter, undefined, { legendCoaches: false }).legendCoachClubId).toBeUndefined()
  })
})
