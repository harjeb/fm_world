import type { AchievementClaimResult, AchievementSummary } from '../game/achievements.ts'
import { clubTitle, kitDecal, kitPattern } from '../game/club-cosmetics.ts'

export function achievementClaimNotice(result: Extract<AchievementClaimResult, { ok: true }>): string[] {
  const parts: string[] = []
  if (result.money) parts.push(`金币 +${result.money.toLocaleString()}`)
  if (result.shopPoints) parts.push(`商店点券 +${result.shopPoints}`)
  if (result.fans) parts.push(`球迷 +${result.fans.toLocaleString()}`)
  if (result.ceilingBonus) parts.push(`主属性上限 +${result.ceilingBonus}`)
  if (result.youthEliteGuidanceTickets) parts.push(`免费青训特级指导券 ×${result.youthEliteGuidanceTickets}`)
  if (result.youthRefreshTickets) parts.push(`青训招募刷新券 ×${result.youthRefreshTickets}`)
  if (result.skillBooks.length) parts.push(`彩虹技能书 ×${result.skillBooks.length}`)
  if (result.duplicateSkillBooks.length) parts.push(`已拥有的 ${result.duplicateSkillBooks.length} 本彩书已折为刷新券`)
  parts.push(...result.clubTitles.map(id => `头衔「${clubTitle(id)?.name ?? id}」`))
  const decals = result.kitDecals ?? []
  if (result.kitPatterns.length > 3) parts.push(`球衣花纹 ×${result.kitPatterns.length}`)
  else parts.push(...result.kitPatterns.map(id => `球衣花纹「${kitPattern(id)?.name ?? id}」`))
  if (decals.length > 3) parts.push(`球衣贴花 ×${decals.length}`)
  else parts.push(...decals.map(id => `球衣贴花「${kitDecal(id)?.name ?? id}」`))
  return parts
}

export function pendingAchievementRewards(summary: AchievementSummary): string[] {
  const parts: string[] = []
  if (summary.pendingMoney) parts.push(`金币 +${summary.pendingMoney.toLocaleString()}`)
  if (summary.pendingShopPoints) parts.push(`商店点券 +${summary.pendingShopPoints}`)
  if (summary.pendingCeilingBonus) parts.push(`主属性上限 +${summary.pendingCeilingBonus}`)
  if (summary.pendingFans) parts.push(`球迷 +${summary.pendingFans.toLocaleString()}`)
  if (summary.pendingEliteGuidanceTickets) parts.push(`特级指导券 ×${summary.pendingEliteGuidanceTickets}`)
  if (summary.pendingRefreshTickets) parts.push(`招募刷新券 ×${summary.pendingRefreshTickets}`)
  if (summary.pendingSkillBooks) parts.push(`彩虹技能书 ×${summary.pendingSkillBooks}`)
  if (summary.pendingClubTitles) parts.push(`俱乐部头衔 ×${summary.pendingClubTitles}`)
  if (summary.pendingKitPatterns) parts.push(`球衣花纹 ×${summary.pendingKitPatterns}`)
  if (summary.pendingKitDecals) parts.push(`球衣贴花 ×${summary.pendingKitDecals}`)
  return parts
}
