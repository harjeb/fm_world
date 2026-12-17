import { PITCH_CARDS } from './cards.ts'
import type { PitchCardId, PitchCardZone } from './types.ts'

export const LANES = [0, 1, 2] as const
export const LANE_NAMES = ['左路', '中路', '右路']
export const PITCH_CARDS_MAX_ZONE_PLAYERS = 4
export const PITCH_CARDS_MAX_ROUNDS = 6

// Continuous modifiers always read the same board, never the other side's modified power.
export function lanePower(own: PitchCardId[], enemy: PitchCardId[], zone: PitchCardZone): number {
  let power = 0
  let protectedLane = false
  for (const id of own) {
    const card = PITCH_CARDS[id]
    power += card.power
    switch (card.effect) {
      case 'wing': if (zone !== 1) power += 2; break
      case 'center': if (zone === 1) power += 3; break
      case 'team': power += own.length - 1; break
      case 'solo': if (own.length === 1) power += 3; break
      case 'rally': if (enemy.length >= 2) power += 3; break
      case 'shield': protectedLane = true; break
    }
  }
  if (!protectedLane) for (const id of enemy) if (PITCH_CARDS[id].effect === 'press') power -= 2
  return Math.max(0, power)
}
