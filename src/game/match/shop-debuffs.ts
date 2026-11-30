import { SHOP_DEBUFF_SKILLS, isShopDebuffSkill, type DebuffChannel, type DebuffTrigger } from '../data/shop-debuff-skills.ts'
import type { ShopDebuffSkillId } from '../types.ts'
import { distance, inBox, wideZone } from './pitch.ts'
import type { PassType } from './resolution.ts'
import { skillTierMultiplier } from './team.ts'
import type { MatchPlayerState } from './types.ts'

type Point = { x: number; y: number }
export type DebuffContact =
  | { kind: 'pass'; type: PassType | undefined; from: Point }
  | { kind: 'duel'; progress: number }
  | { kind: 'shot'; point: Point; distance: number; angle: number; header: boolean; keeperInPosition: boolean; inBox: boolean }

type Debuff = { player: MatchPlayerState; id: ShopDebuffSkillId; amount: number }

export function hasShopDebuff(player: MatchPlayerState | null): boolean {
  return !!player?.onPitch && !player.sentOff && player.skills.some(isShopDebuffSkill)
}

function triggers(trigger: DebuffTrigger, source: MatchPlayerState, target: MatchPlayerState, contact: DebuffContact): boolean {
  if (contact.kind === 'pass') {
    if (trigger === 'wideCross') return contact.type === 'cross' && wideZone(contact.from)
    if (distance(source, contact.from) > 5) return false
    switch (trigger) {
      case 'nearThrough': return contact.type === 'through'
      case 'nearShort': return contact.type === 'short'
      case 'nearCross': return contact.type === 'cross'
      case 'nearLong': return contact.type === 'long'
      case 'pressKeeper': return target.position === 'GK' && (contact.type === 'short' || contact.type === 'long')
      default: return false
    }
  }
  if (contact.kind === 'duel') {
    if (distance(source, target) > 5) return false
    const stamina = target.stamina / Math.max(1, target.maxStamina)
    switch (trigger) {
      case 'nearDribble': return true
      case 'centralDribble': return !wideZone(target)
      case 'wideDribble': return wideZone(target)
      case 'boxDribble': return inBox(target.side, target)
      case 'tiredTackler': return stamina < 0.55
      case 'earlyDribble': return contact.progress < 15 / 90
      case 'lateTiredDribble': return contact.progress >= 75 / 90 && stamina < 0.65
      default: return false
    }
  }
  const { point, header, keeperInPosition, inBox: inside, distance: range, angle } = contact
  switch (trigger) {
    case 'closeLongShot': return !header && !inside && distance(source, point) <= 5
    case 'markedHeader': return header && distance(source, point) <= 3.5
    case 'keeperVsCloseShot': case 'shooterVsKeeper': return keeperInPosition && !header && inside && range <= 12
    case 'keeperVsTightAngle': return keeperInPosition && !header && range <= 12 && angle < 36
    case 'keeperVsLongShot': return keeperInPosition && !header && !inside && range > 23
    case 'keeperVsHeader': return keeperInPosition && header
    default: return false
  }
}

/** Same channel never stacks: choose the strongest eligible effect for this opponent and action. */
export function strongestDebuff(
  channel: DebuffChannel, contact: DebuffContact, target: MatchPlayerState,
  source?: MatchPlayerState | null, alternate?: MatchPlayerState | null,
): Debuff | undefined {
  if (!target.onPitch || target.sentOff) return undefined
  let best: Debuff | undefined
  for (const player of [source, alternate]) {
    if (!player?.onPitch || player.sentOff || player.side === target.side) continue
    for (const id of player.skills) {
      if (!isShopDebuffSkill(id)) continue
      const rule = SHOP_DEBUFF_SKILLS[id]
      if (rule.channel !== channel) continue
      if (rule.scope !== 'any' && (rule.scope === 'gk') !== (player.position === 'GK')) continue
      if (!triggers(rule.trigger, player, target, contact)) continue
      const amount = rule.amount * skillTierMultiplier(player, id)
      if (!best || amount > best.amount || (amount === best.amount && id < best.id)) best = { player, id, amount }
    }
  }
  return best
}
