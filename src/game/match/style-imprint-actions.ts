import { styleImprintTier } from '../style-imprint.ts'
import { progressOf } from './pitch.ts'
import { PITCH_WIDTH } from './team.ts'
import { LOGIC_MATCH_SECONDS } from './time.ts'
import type { MatchPlayerState } from './types.ts'

export function touchlineLockAt(defender: MatchPlayerState, carrier: MatchPlayerState): boolean {
  return defender.styleImprint?.id === 'touchline-lock' && defender.position !== 'GK'
    && defender.onPitch && carrier.onPitch && defender.side !== carrier.side
    && progressOf(defender.side, carrier.x) < 0.5
    && (carrier.y <= PITCH_WIDTH / 4 || carrier.y >= PITCH_WIDTH * 3 / 4)
}

export function halfTurnAt(receiver: MatchPlayerState, nearestOpponentDistance: number): boolean {
  return receiver.styleImprint?.id === 'half-turn' && receiver.onPitch && receiver.position !== 'GK' && nearestOpponentDistance <= 2.5
}

export function halfTurnReceiveBonus(xp: number): { firstTouch: number; composure: number } {
  return styleImprintTier(xp) === 'learning' ? { firstTouch: 0, composure: 0 } : { firstTouch: 4.5, composure: 2 }
}

/** 调用方只传这次接球产生的球权窗口，转移球权或开始带球即丢弃。 */
export function shortPassAfterReception(player: MatchPlayerState, receivedAt: number | undefined, releaseAt: number, durationSeconds: number): { passingBonus: number; oneTouchLink?: true } | undefined {
  const imprint = player.styleImprint
  if (receivedAt === undefined || player.position === 'GK' || !imprint || (imprint.id !== 'half-turn' && imprint.id !== 'one-touch-link')) return
  const elapsed = releaseAt - receivedAt
  const window = (imprint.id === 'half-turn' ? 2 : 1.5) * durationSeconds / LOGIC_MATCH_SECONDS
  if (elapsed < 0 || elapsed > window + 1e-6) return
  const tier = styleImprintTier(imprint.xp)
  if (imprint.id === 'half-turn') return tier === 'rainbow' ? { passingBonus: 1.5 } : undefined
  return { oneTouchLink: true, passingBonus: tier === 'learning' ? 0 : tier === 'gold' ? 4.5 : 5.5 }
}
