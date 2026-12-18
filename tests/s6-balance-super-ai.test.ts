/**
 * §八 超级AI 决策层回归：固定预录快照 → 规则必须在正确分钟触发、发出正确动作、并在比分变化后恢复主战术。
 *
 * 这些断言直接对应 `docs/S6-双引擎平衡性测试报告.md` §8.1 的表：
 * 领先2球 22′、领先1球 70′（保体档 65′）、落后反扑 60′、全力强攻 72′、被追平 63′ 回基线、
 * 两回合总比分 +2 → 开球即触发 lead2（去掉 offset 则 70′ 才 lead1）。
 *
 * 不跑引擎（纯函数 + 常量快照），因此很快；引擎层与隐加载对照由 `scripts/s6-balance/super-ai.ts` 负责。
 */
import { describe, expect, it } from 'vitest'

import {
  DECISION_STORIES,
  runDecisionStory,
  runAutoSubSnapshots,
  runHardeningSnapshots,
  runScheduleSnapshots,
} from '../scripts/s6-balance/super-ai.ts'

const story = (id: string) => {
  const found = DECISION_STORIES.find((s) => s.id === id)
  if (!found) throw new Error(`缺少剧本 ${id}`)
  return found
}

describe('§8 决策层：固定快照的触发分钟与动作', () => {
  it('领先2球：22′ 触发降速保体，动作是守势+降速', () => {
    const run = runDecisionStory(story('lead2-protect'), false)
    expect(run.firstTriggerMinute['super_ai_lead2_protect']).toBe(22)
    const firing = run.firings.find((f) => f.ruleId === 'super_ai_lead2_protect')
    expect(firing?.mentality).toBe('defend')
    expect(firing?.actionKeys).toContain('tempo=slow')
    expect(firing?.actionKeys).toContain('line=low')
  })

  it('领先1球终盘控场：常规 70′，保体档提前到 65′', () => {
    expect(runDecisionStory(story('lead1-closeout'), false).firstTriggerMinute['super_ai_lead1_closeout']).toBe(70)
    expect(runDecisionStory(story('lead1-closeout'), true).firstTriggerMinute['super_ai_lead1_closeout']).toBe(65)
  })

  it('落后：60′ 反扑，72′ 升级为全力强攻', () => {
    const run = runDecisionStory(story('trail-push-then-allout'), false)
    expect(run.firstTriggerMinute['super_ai_trail_push']).toBe(60)
    expect(run.firstTriggerMinute['super_ai_trail2_allout']).toBe(72)
    const ids = run.firings.map((f) => f.ruleId)
    expect(ids.indexOf('super_ai_trail_push')).toBeLessThan(ids.indexOf('super_ai_trail2_allout'))
    expect(run.firings.find((f) => f.ruleId === 'super_ai_trail2_allout')?.mentality).toBe('attack')
  })

  it('比分变化后恢复主战术：领先2球被追到 1 球时 63′ 回基线', () => {
    const run = runDecisionStory(story('lead2-then-collapse-recover'), false)
    expect(run.recoveredAtMinute).toBe(63)
    const recovery = run.firings.find((f) => f.recoveredToBase)
    expect(recovery?.mentality).toBeNull()
    expect(recovery?.ruleId).toBeNull()
    // 70′ 之后重新满足「领先1球控场」
    expect(run.firstTriggerMinute['super_ai_lead1_closeout']).toBe(70)
  })

  it('两回合总比分被消费：+2 时开球即 lead2，去掉 offset 则 70′ 才 lead1', () => {
    const withOffset = runDecisionStory(story('aggregate-leading'), false)
    const withoutOffset = runDecisionStory(story('aggregate-leading-no-offset'), false)
    expect(withOffset.firstTriggerMinute['super_ai_lead2_protect']).toBe(0)
    expect(withoutOffset.firings.some((f) => f.ruleId === 'super_ai_lead2_protect')).toBe(false)
    expect(withoutOffset.firstTriggerMinute['super_ai_lead1_closeout']).toBe(70)
  })

  it('两回合总比分落后：−2 时 72′ 升级强攻，−1 时不升级', () => {
    const minus2 = runDecisionStory(story('aggregate-trailing'), false)
    const minus1 = runDecisionStory(story('aggregate-trailing-no-offset'), false)
    expect(minus2.firstTriggerMinute['super_ai_trail2_allout']).toBe(72)
    expect(minus1.firings.some((f) => f.ruleId === 'super_ai_trail2_allout')).toBe(false)
    expect(minus1.firstTriggerMinute['super_ai_trail_push']).toBe(60)
  })

  it('每个剧本的期望规则都必须真的触发（没有静默失效的规则）', () => {
    for (const s of DECISION_STORIES) {
      const run = runDecisionStory(s, false)
      expect(run.missingRules, `${s.id} 缺规则`).toEqual([])
    }
  })
})

describe('§8 赛前层：护栏 / 自动换人 / 喊话 / 赛程', () => {
  it('体能轮换随 restBelow 提高而增加，且伤停首发一定被换下', () => {
    const runs = runHardeningSnapshots()
    expect(runs).toHaveLength(2)
    const normal = runs.find((r) => !r.conserveStamina)!
    const conserve = runs.find((r) => r.conserveStamina)!
    expect(normal.restBelow).toBe(70)
    expect(conserve.restBelow).toBe(74)
    expect(conserve.fixCounts['体能轮换']).toBeGreaterThanOrEqual(normal.fixCounts['体能轮换'])
    expect(normal.fixCounts['替换伤停']).toBe(1)
    // 替补席必须有门将，否则比赛中无法应对门将受伤
    expect(normal.benchPositions.GK).toBeGreaterThanOrEqual(1)
  })

  it('自动换人：常规档不定时换人，保体档 62′/68′ 各换一人且门槛更高', () => {
    const [normal, conserve] = runAutoSubSnapshots()
    expect(normal.conserveStamina).toBe(false)
    expect(normal.timed).toHaveLength(0)
    expect(conserve.timed.map((t) => t.atMinute)).toEqual([62, 68])
    expect(conserve.staminaBelow!).toBeGreaterThan(normal.staminaBelow!)
    expect(conserve.conditionRules.map((r) => r.staminaBelow)).toEqual([54, 54, 56])
  })

  it('喊话计划：分钟折算到引擎时钟，超过 85′ 被夹紧而不是丢弃', () => {
    const { shoutSchedule } = runScheduleSnapshots()
    expect(shoutSchedule.map((s) => s.atClock)).toEqual([10, 450, 750, 850])
    expect(shoutSchedule.every((s) => s.side === 'home')).toBe(true)
  })

  it('赛程密度：8 小时内还有比赛 → conserveStamina=true', () => {
    const { congestion } = runScheduleSnapshots()
    const near = congestion.find((c) => c.gapHours === 5)!
    const far = congestion.find((c) => c.gapHours === 30)!
    expect(near.conserveStamina).toBe(true)
    expect(near.hoursToNextMatch).toBe(5)
    expect(far.conserveStamina).toBe(false)
  })

  it('对手标签与交手记录按固定快照输出', () => {
    const { tags, headToHead } = runScheduleSnapshots()
    expect(tags[0]).toEqual(['fast_wings'])
    expect(headToHead).toMatchObject({ played: 3, wins: 1, draws: 1, losses: 1, gf: 3, ga: 4 })
  })
})
