import type { AttrKey, GameState, Player } from './types.ts'
import { awardFans, economyOf } from './economy.ts'
import { PEAK_MILESTONE_BY_STAGE, PEAK_MILESTONES, peakStageReward } from './data/peak-rewards.ts'
import { PEAK_KIT_REWARDS } from './data/kit-rewards.ts'
import { unlockKitReward } from './club-cosmetics.ts'
import { clubCeilingBonus } from './cup-rewards.ts'
import { legendCoachCeilingBonus, legendCoachClubId } from './legend-coaches.ts'
import {
  ATTR_BREAKTHROUGH_AMOUNT,
  MAX_ATTR_BREAKTHROUGHS_PER_ATTR,
  MAX_TOTAL_CEILING_BONUS,
  attrHardLimit,
  mainAttrsFor,
  playerAttrBreakthroughCount,
  playerEmbeddedCeilingBonus,
} from './rating.ts'

export { ATTR_BREAKTHROUGH_AMOUNT, MAX_ATTR_BREAKTHROUGHS_PER_ATTR, MAX_TOTAL_CEILING_BONUS, playerAttrBreakthroughCount, playerEmbeddedCeilingBonus }

export function playerAttrBreakthroughRemaining(player: Pick<Player, 'attrBreakthroughCounts'>, attr: AttrKey): number {
  return Math.max(0, MAX_ATTR_BREAKTHROUGHS_PER_ATTR - playerAttrBreakthroughCount(player, attr))
}

/** 俱乐部当前生效的全局主属性上限奖励（杯赛最高档 + 成就独立叠加 + 传奇教练）。 */
export function clubAndCoachCeilingBonus(game: Pick<GameState, 'pve' | 'achievements' | 'world'>): number {
  return clubCeilingBonus(game) + legendCoachCeilingBonus(legendCoachClubId(game))
}

/** 在「所有上限奖励合计封顶 +500」规则下，某名球员某项主属性还能通过突破卡/突破书吃进多少有效上限。 */
export function remainingCeilingBonusRoom(
  game: Pick<GameState, 'pve' | 'achievements' | 'world'>,
  player: Pick<Player, 'ceilings' | 'positions' | 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
  attr: AttrKey,
): number {
  const gk = player.positions.GK > 0
  const hard = attrHardLimit(attr, gk)
  const personal = Number.isFinite(player.ceilings?.[attr]) && player.ceilings[attr] > 0 ? Math.min(player.ceilings[attr], hard) : hard
  const embedded = playerEmbeddedCeilingBonus(player, attr, personal)
  return Math.max(0, MAX_TOTAL_CEILING_BONUS - clubAndCoachCeilingBonus(game) - embedded)
}

function ensurePeakRewardState(game: GameState): boolean {
  if (!game.pve?.peak) return false
  let changed = false
  if (!Array.isArray(game.pve.peak.claimedMilestones)) {
    game.pve.peak.claimedMilestones = []
    changed = true
  }
  if (!Number.isInteger(game.pve.peak.breakthroughCards) || game.pve.peak.breakthroughCards! < 0) {
    game.pve.peak.breakthroughCards = 0
    changed = true
  }
  return changed
}

function applyReward(game: GameState, reward: { kind: 'money' | 'fans'; amount: number; breakthroughCards?: number }): void {
  const economy = economyOf(game)
  if (reward.kind === 'money') economy.balance += reward.amount
  else awardFans(economy, reward.amount, game.season.index)
  if (reward.breakthroughCards) game.pve!.peak.breakthroughCards = (game.pve!.peak.breakthroughCards ?? 0) + reward.breakthroughCards
}

function grantStage(game: GameState, stage: number): boolean {
  const reward = peakStageReward(stage)
  const peak = game.pve?.peak
  if (!reward || !peak || peak.claimedStageRewards!.includes(stage)) return false
  // 旧里程碑可能已发过突破卡，即使账本被修复也不能再发。
  applyReward(game, peak.claimedMilestones!.includes(stage) ? { ...reward, breakthroughCards: undefined } : reward)
  peak.claimedStageRewards!.push(stage)
  if (PEAK_MILESTONE_BY_STAGE.has(stage) && !peak.claimedMilestones!.includes(stage)) peak.claimedMilestones!.push(stage)
  return true
}

/** 首次通关各关时发奖；重打不重复发放。 */
export function awardPeakMilestone(game: GameState, stage: number): boolean {
  const peak = game.pve?.peak
  if (!peak) return false
  if (peak.stageRewardVersion !== 2 || !Array.isArray(peak.claimedStageRewards)) ensurePeakMilestones(game)
  const granted = grantStage(game, stage)
  const kit = PEAK_KIT_REWARDS.get(stage)
  return (kit !== undefined && stage <= peak.cleared && unlockKitReward(game, kit)) || granted
}

/** Reconstruct earned appearance rewards without reissuing stage currency. */
export function syncPeakKitRewards(game: GameState): boolean {
  const cleared = game.pve?.peak.cleared ?? 0
  let changed = false
  for (const [stage, kit] of PEAK_KIT_REWARDS) {
    if (stage <= cleared && unlockKitReward(game, kit)) changed = true
  }
  return changed
}

/**
 * 旧存档迁移：先按旧规则补齐已通关但未领的整十关；整段视为已发，
 * 仅对当前未满十关的已通关部分补发拆分奖励。迁移后只按逐关账本补发。
 */
export function ensurePeakMilestones(game: GameState): boolean {
  const peak = game.pve?.peak
  if (!peak) return false
  let changed = ensurePeakRewardState(game)
  if (peak.stageRewardVersion === 2 && !Array.isArray(peak.claimedStageRewards)) {
    // 新版账本损坏时保守标记已通关，不把已领过的奖励再发一次。
    peak.claimedStageRewards = Array.from({ length: Math.max(0, Math.min(100, peak.cleared)) }, (_, index) => index + 1)
    changed = true
  }
  if (peak.stageRewardVersion !== 2) {
    // 旧版本曾对已过关但漏标记的里程碑补发整笔，先沿用这一规则。
    for (const reward of PEAK_MILESTONES) {
      if (peak.cleared >= reward.stage && !peak.claimedMilestones!.includes(reward.stage)) {
        applyReward(game, reward)
        peak.claimedMilestones!.push(reward.stage)
      }
    }
    const covered = new Set<number>()
    for (const end of peak.claimedMilestones!) if (PEAK_MILESTONE_BY_STAGE.has(end)) {
      for (let stage = end - 9; stage <= end; stage++) covered.add(stage)
    }
    peak.claimedStageRewards = [...covered].sort((a, b) => a - b)
    peak.stageRewardVersion = 2
    changed = true
  }
  // 进度是连续推进的：从最小的未领取关卡开始补，正常存档每次只扫到 0 个新关。
  // 旧账本出现空洞时也能补齐（例如 [1,2,5] 会补 3、4）。
  const claimed = new Set(peak.claimedStageRewards!)
  let start = 1
  while (start <= peak.cleared && claimed.has(start)) start++
  for (let stage = start; stage <= peak.cleared; stage++) if (grantStage(game, stage)) changed = true
  return syncPeakKitRewards(game) || changed
}

export type PeakBreakthroughResult =
  | { ok: true; playerName: string; attr: AttrKey; amount: number; effectiveAmount: number; usedCount: number; limit: number }
  | { ok: false; error: string }

function applyMainAttrBreakthrough(game: GameState, playerId: string, attr: AttrKey): PeakBreakthroughResult {
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '球员不存在' }
  const gk = player.positions.GK > 0
  if (!mainAttrsFor(gk).includes(attr)) return { ok: false, error: '只能突破该球员的主属性' }
  const used = playerAttrBreakthroughCount(player, attr)
  if (used >= MAX_ATTR_BREAKTHROUGHS_PER_ATTR) {
    return { ok: false, error: `该球员的该项属性已达 ${MAX_ATTR_BREAKTHROUGHS_PER_ATTR} 次突破上限（突破卡与突破书共享）` }
  }
  const hard = attrHardLimit(attr, gk)
  const before = Number.isFinite(player.ceilings[attr]) && player.ceilings[attr] > 0 ? player.ceilings[attr] : hard
  if (before >= hard) return { ok: false, error: '该属性已经达到 2000 硬上限' }
  const bonusRoom = remainingCeilingBonusRoom(game, player, attr)
  if (bonusRoom <= 0) {
    return { ok: false, error: `当前俱乐部上限奖励与该属性已突破合计已达 +${MAX_TOTAL_CEILING_BONUS} 总封顶，无法继续突破` }
  }
  const amount = Math.min(ATTR_BREAKTHROUGH_AMOUNT, hard - before)
  const effectiveAmount = Math.min(amount, bonusRoom)
  const nextCount = used + 1
  const prevTrackedBonus = playerEmbeddedCeilingBonus(player, attr, before)
  const nextTrackedBonus = prevTrackedBonus + amount
  player.ceilings = { ...player.ceilings, [attr]: Math.min(hard, before + ATTR_BREAKTHROUGH_AMOUNT) }
  player.attrBreakthroughCounts = { ...player.attrBreakthroughCounts, [attr]: nextCount }
  player.attrBreakthroughBonus = { ...player.attrBreakthroughBonus, [attr]: nextTrackedBonus }
  const session = game.training[playerId]
  if (session && !session.completed) {
    const candidate = session.candidate
    const raw = candidate.ceilings?.[attr]
    const current = Number.isFinite(raw) && raw > 0 ? raw : hard
    const candTracked = playerEmbeddedCeilingBonus(candidate, attr, current)
    candidate.ceilings = { ...candidate.ceilings, [attr]: Math.min(hard, current + amount) }
    candidate.attrBreakthroughCounts = { ...candidate.attrBreakthroughCounts, [attr]: nextCount }
    candidate.attrBreakthroughBonus = { ...candidate.attrBreakthroughBonus, [attr]: candTracked + amount }
  }
  return { ok: true, playerName: player.name, attr, amount, effectiveAmount, usedCount: nextCount, limit: MAX_ATTR_BREAKTHROUGHS_PER_ATTR }
}

/** 使用一张单属性突破卡：只加该主属性上限 +100，不改变当前属性；与商店突破书共享每人单项 2 次上限。 */
export function applyPeakBreakthrough(game: GameState, playerId: string, attr: AttrKey): PeakBreakthroughResult {
  ensurePeakRewardState(game)
  const peak = game.pve?.peak
  if (!peak || (peak.breakthroughCards ?? 0) <= 0) return { ok: false, error: '没有可用的属性突破卡' }
  const result = applyMainAttrBreakthrough(game, playerId, attr)
  if (!result.ok) return result
  peak.breakthroughCards = (peak.breakthroughCards ?? 1) - 1
  return result
}

/** 使用一本商店兑换的指定主属性突破书：效果同属性突破卡（+100，硬顶 2000），与突破卡共享每人单项 2 次上限。 */
export function useAttrBreakthroughBook(game: GameState, playerId: string, attr: AttrKey): PeakBreakthroughResult {
  const owned = game.attrBreakthroughBooks?.[attr]
  if (typeof owned !== 'number' || !Number.isFinite(owned) || owned <= 0) {
    return { ok: false, error: '没有可用的该属性突破书' }
  }
  const result = applyMainAttrBreakthrough(game, playerId, attr)
  if (!result.ok) return result
  const next = Math.max(0, Math.floor(owned) - 1)
  const books = { ...game.attrBreakthroughBooks }
  if (next > 0) books[attr] = next
  else delete books[attr]
  game.attrBreakthroughBooks = Object.keys(books).length ? books : undefined
  return result
}
