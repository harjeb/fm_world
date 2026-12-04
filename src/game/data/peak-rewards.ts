import { PEAK_KIT_REWARDS, type KitReward } from './kit-rewards.ts'

/** 巅峰之路里程碑：金币和球迷交替，不同时发；属性突破卡共 5 张。 */
export type PeakMilestone = {
  stage: number
  kind: 'money' | 'fans'
  amount: number
  breakthroughCards?: number
  kit?: KitReward
}

export const PEAK_MILESTONES: PeakMilestone[] = [
  { stage: 10, kind: 'money', amount: 300_000 },
  { stage: 20, kind: 'fans', amount: 500 },
  { stage: 30, kind: 'money', amount: 500_000, breakthroughCards: 1 },
  { stage: 40, kind: 'fans', amount: 800, breakthroughCards: 1 },
  { stage: 50, kind: 'money', amount: 800_000 },
  { stage: 60, kind: 'fans', amount: 1200, breakthroughCards: 1 },
  { stage: 70, kind: 'money', amount: 1_500_000, breakthroughCards: 1 },
  { stage: 80, kind: 'fans', amount: 1800, breakthroughCards: 1 },
  { stage: 90, kind: 'money', amount: 2_200_000 },
  { stage: 100, kind: 'fans', amount: 3000 },
]

export const PEAK_MILESTONE_BY_STAGE = new Map(PEAK_MILESTONES.map((reward) => [reward.stage, reward]))

import { PEAK_FIXED_STAGE_COUNT } from './peak-config.ts'

export { PEAK_FIXED_STAGE_COUNT }
/** 无尽之路前段：101–200 关每关首通 200 球迷。 */
export const PEAK_ENDLESS_FULL_FAN_LAST_STAGE = 200
export const PEAK_ENDLESS_FULL_FANS = 200
/** 201 关起每关首通 20 球迷。 */
export const PEAK_ENDLESS_TAIL_FANS = 20

/** 新版首通把第 100 关并入无尽路段（200 球迷）；已经结算过第 100 关的旧账本保留原来的 300。 */
export const PEAK_NEW_RULE_STAGE = 100

/**
 * 每关首通奖励。
 * 1–99 关：原有金币/球迷分成十份，整数余数优先分给该段前面的关卡，特殊奖励仍在原里程碑。
 * 100–200 关：新版首通每关 200 球迷（第 100 关已结算的旧账本保留原来的 300）。
 * 201 关起：每关 20 球迷。
 */
export function peakStageReward(stage: number): PeakMilestone | undefined {
  if (!Number.isInteger(stage) || stage < 1) return undefined
  if (stage >= PEAK_NEW_RULE_STAGE) {
    const kit = PEAK_KIT_REWARDS.get(stage)
    return { stage, kind: 'fans', amount: stage <= PEAK_ENDLESS_FULL_FAN_LAST_STAGE ? PEAK_ENDLESS_FULL_FANS : PEAK_ENDLESS_TAIL_FANS, ...(kit && { kit }) }
  }
  const end = Math.ceil(stage / 10) * 10
  const milestone = PEAK_MILESTONE_BY_STAGE.get(end)
  if (!milestone) return undefined
  const index = stage - (end - 10)
  const amount = Math.floor(milestone.amount / 10) + (index <= milestone.amount % 10 ? 1 : 0)
  return { stage, kind: milestone.kind, amount, ...(stage === end && milestone.breakthroughCards ? { breakthroughCards: milestone.breakthroughCards } : {}) }
}
