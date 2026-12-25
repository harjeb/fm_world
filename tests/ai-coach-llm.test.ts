import { describe, expect, it } from 'vitest'
import { createOwnerlessWorld, buildOwnerlessTeams } from '../src/game/world.ts'
import {
  createAiCoachDirector,
  evaluateAiCoachReviewTrigger,
  parseAiCoachPlan,
} from '../server/ai-coach-llm.ts'
import type { AIClubState } from '../src/game/types.ts'

describe('普通 AI 主教练 LLM 战术复盘', () => {
  it('parseAiCoachPlan 严格校验阵型与五项战术枚举，兼容代码块并拒绝非法输出', () => {
    const ok = parseAiCoachPlan('```json\n{"formationId":"4-2-3-1","tactics":{"attack":"wing","passing":"mixed","tempo":"fast","line":"mid","press":"high"},"reason":"保留边路进攻基因，微调双后腰稳固防守"}\n```')
    expect(ok).toEqual({
      formationId: '4-2-3-1',
      tactics: { attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'mid', press: 'high' },
      reason: '保留边路进攻基因，微调双后腰稳固防守',
    })
    expect(parseAiCoachPlan('{"formationId":"9-0-1","tactics":{"attack":"wing","passing":"mixed","tempo":"fast","line":"mid","press":"high"}}')).toBeNull()
    expect(parseAiCoachPlan('{"formationId":"4-3-3","tactics":{"attack":"chaos","passing":"mixed","tempo":"fast","line":"mid","press":"high"}}')).toBeNull()
    expect(parseAiCoachPlan('not json at all')).toBeNull()
  })

  it('evaluateAiCoachReviewTrigger 按开季 / 每 6 轮 / 连败或连续 3 场不胜（冷却 3 轮）触发', () => {
    const baseStanding = { rank: 5, totalClubs: 20, played: 10, points: 18, gd: 4, recentForm: ['W', 'W', 'D', 'W', 'W'] as ('W' | 'D' | 'L')[] }
    expect(evaluateAiCoachReviewTrigger(undefined, 6, baseStanding)).toBe('season_open')
    const recentReview: AIClubState['llmTacticalReview'] = {
      seasonIndex: 6,
      round: 8,
      trigger: 'season_open',
      formationId: '4-3-3',
      tactics: { attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'mid', press: 'high' },
      reason: 'ok',
      reviewedAt: 1,
    }
    // 刚复盘 2 轮且状态良好：不触发
    expect(evaluateAiCoachReviewTrigger(recentReview, 6, baseStanding)).toBeNull()
    // 间隔 6 轮：定期复盘
    expect(evaluateAiCoachReviewTrigger(recentReview, 6, { ...baseStanding, played: 14 })).toBe('periodic')
    // 间隔 3 轮且 2 连败：低迷复盘
    expect(evaluateAiCoachReviewTrigger(recentReview, 6, { ...baseStanding, played: 11, recentForm: ['W', 'W', 'W', 'L', 'L'] })).toBe('slump')
    // 间隔 3 轮且 3 场不胜：低迷复盘
    expect(evaluateAiCoachReviewTrigger(recentReview, 6, { ...baseStanding, played: 11, recentForm: ['W', 'W', 'D', 'L', 'D'] })).toBe('slump')
    // 仅间隔 2 轮即使 2 连败也受 3 轮冷却保护
    expect(evaluateAiCoachReviewTrigger(recentReview, 6, { ...baseStanding, played: 10, recentForm: ['W', 'W', 'W', 'L', 'L'] })).toBeNull()
    // 新赛季首轮再次触发 season_open
    expect(evaluateAiCoachReviewTrigger(recentReview, 7, { ...baseStanding, played: 0, recentForm: [] })).toBe('season_open')
  })

  it('createAiCoachDirector 只复盘指定级别普通 AI（跳过真人与超级 AI），保留教练偏好传入并持久化结果且幂等', async () => {
    const startedAt = Date.UTC(2026, 11, 20, 6)
    const { world } = createOwnerlessWorld(20260420, startedAt)
    world.seasonIndex = 6
    const teams = buildOwnerlessTeams(world, 20260420)
    const aiClubs: Record<string, AIClubState> = {}
    for (const club of world.clubs) {
      if (teams[club.id]) {
        aiClubs[club.id] = {
          economy: { balance: 10_000_000, fans: 100_000, lastIncomeRound: 0, lastRoundIncome: 0, facilities: { stadium: 10, training: 10, youth: 10, medical: 10, academy: 10, psychology: 10, tactics: 10, sportsLab: 10, allWeather: 10 } },
          progress: 0,
          cards: {},
          signings: [],
          trained: 0,
          upgrades: 0,
        }
      }
    }
    const champClubs = world.divisions.find((d) => d.tier === 'champions')!.clubIds
    const humanClubId = champClubs[0]
    const superClubId = champClubs[1]
    const badJsonClubId = champClubs[2]
    const targetClubId = champClubs[3]

    const seenClubs: Array<{ clubName: string; coachPhilosophy: string }> = []
    let persistCount = 0
    const director = createAiCoachDirector({
      sharedWorld: { world, teams, aiClubs },
      now: () => startedAt + 10_000,
      tiers: ['champions'],
      isOwned: (id) => id === humanClubId,
      isSuperAi: (id) => id === superClubId,
      persistWorld: () => { persistCount++ },
      completer: async (_system, user) => {
        const parsed = JSON.parse(user) as { clubName: string; coachPhilosophy: string }
        seenClubs.push({ clubName: parsed.clubName, coachPhilosophy: parsed.coachPhilosophy })
        const badName = world.clubs.find((c) => c.id === badJsonClubId)?.name
        if (parsed.clubName === badName) return 'invalid output'
        return JSON.stringify({
          formationId: '4-2-3-1',
          tactics: { attack: 'balanced', passing: 'direct', tempo: 'fast', line: 'low', press: 'high' },
          reason: '结合教练防反偏好，改用 4-2-3-1 平衡攻守',
        })
      },
    })

    const count1 = await director.tick()
    // 20 支冠联球队：跳过 1 支真人、1 支超级 AI、1 支非法输出 = 17 支成功复盘
    expect(count1).toBe(champClubs.length - 3)
    expect(persistCount).toBe(count1)
    expect(aiClubs[humanClubId].llmTacticalReview).toBeUndefined()
    expect(aiClubs[superClubId].llmTacticalReview).toBeUndefined()
    expect(aiClubs[badJsonClubId].llmTacticalReview).toBeUndefined()
    expect(teams[targetClubId].formationId).toBe('4-2-3-1')
    expect(teams[targetClubId].lineup.formationId).toBe('4-2-3-1')
    expect(teams[targetClubId].tactics.passing).toBe('direct')
    expect(aiClubs[targetClubId].llmTacticalReview?.trigger).toBe('season_open')
    expect(seenClubs.every((item) => item.coachPhilosophy.length > 0)).toBe(true)

    // 紧接着再跑一次 tick：已复盘的球队不再重复调用（仅上次失败的那 1 支会重试，这次也返回 invalid -> 0）
    const count2 = await director.tick()
    expect(count2).toBe(0)
    director.close()
  })
})
