import { ensureShop } from './shop.ts'
import type { GameState } from './types.ts'
import { S4_YOUTH_COMPENSATION_ID, settleYouth, youthCA, youthPlayer, YOUTH_ADVANCED_GUIDANCE_MULTIPLIER, type YouthMember } from './youth.ts'

export const YOUTH_GUIDANCE_OFFERS = {
  advanced: { name: '青训高级指导', price: 100, description: `使球员之后的青训成长速度 ×${YOUTH_ADVANCED_GUIDANCE_MULTIPLIER}，不提高潜力上限。` },
  elite: { name: '青训特级指导', price: 200, description: '球员留营到期时，必定成长到个人潜力上限。' },
} as const

export type YouthGuidanceId = keyof typeof YOUTH_GUIDANCE_OFFERS
export function isYouthGuidanceId(value: unknown): value is YouthGuidanceId {
  return typeof value === 'string' && Object.hasOwn(YOUTH_GUIDANCE_OFFERS, value)
}

export function youthGuidanceIssue(game: GameState, member: YouthMember, id: YouthGuidanceId, now: number): string | undefined {
  if (now >= member.endsAt) return '该球员的青训已结束'
  if (id === 'elite' && member.compensationId === S4_YOUTH_COMPENSATION_ID) return '该球员留营到期必达潜力上限，无需特级指导'
  if (id === 'advanced' ? member.guidance?.advancedAt !== undefined : member.guidance?.elite) return '该球员已获得此指导'
  if (youthCA(youthPlayer(game, member)) >= member.ceiling - 1e-8) return '该球员已达到潜力上限'
}

type YouthGuidancePurchase =
  | { ok: true; guidanceId: YouthGuidanceId; playerId: string; price: number; points: number; usedTicket: boolean }
  | { ok: false; error: string }

/** 购买与应用为同一笔操作；已结算或购买前的成长不加倍。 */
export function buyYouthGuidance(game: GameState, guidanceId: unknown, playerId: unknown, now = Date.now()): YouthGuidancePurchase {
  if (!isYouthGuidanceId(guidanceId)) return { ok: false, error: '青训指导无效' }
  if (typeof playerId !== 'string' || !playerId) return { ok: false, error: '请选择在营球员' }
  const member = game.youth?.members.find(item => item.player.id === playerId)
  if (!member) return { ok: false, error: '球员不在青训营' }
  const initialIssue = youthGuidanceIssue(game, member, guidanceId, now)
  if (initialIssue) return { ok: false, error: initialIssue }
  const usedTicket = guidanceId === 'elite' && (game.youthEliteGuidanceTickets ?? 0) > 0
  const price = usedTicket ? 0 : YOUTH_GUIDANCE_OFFERS[guidanceId].price
  ensureShop(game)
  const shop = game.shop!
  if (shop.points < price) return { ok: false, error: `商店碎片不足：需要 ${price} 碎片，当前 ${shop.points} 碎片` }
  settleYouth(game, now)
  const issue = youthGuidanceIssue(game, member, guidanceId, now)
  if (issue) return { ok: false, error: issue }
  member.guidance = { ...member.guidance, ...(guidanceId === 'advanced' ? { advancedAt: now } : { elite: true }) }
  if (usedTicket) game.youthEliteGuidanceTickets!--
  shop.points -= price
  return { ok: true, guidanceId, playerId, price, points: shop.points, usedTicket }
}
