import { PITCH_CARDS } from './cards.ts'
import { LANES, lanePower, PITCH_CARDS_MAX_ZONE_PLAYERS } from './lanes.ts'
import type { LanePlay, PitchCardSideState } from './types.ts'

// Deliberately receives only the last revealed opposing formation.
export function planLaneTurn(bot: PitchCardSideState, visible: PitchCardSideState['zones'], seed: number): LanePlay[] {
  const zones = bot.zones.map(lane => [...lane])
  const hand = [...bot.hand]
  const plan: LanePlay[] = []
  let budget = bot.ap
  while (budget > 0) {
    let best: { index: number; play: LanePlay; weight: number } | undefined
    for (const [index, cardId] of hand.entries()) {
      const card = PITCH_CARDS[cardId]
      if (card.cost > budget) continue
      for (const zone of LANES) {
        const lane = zones[zone], enemy = visible[zone]
        if (lane.length >= PITCH_CARDS_MAX_ZONE_PLAYERS) continue
        const margin = (own: typeof lane) => lanePower(own, enemy, zone) - lanePower(enemy, own, zone)
        const before = margin(lane), after = margin([...lane, cardId])
        const flip = before <= 0 && after > 0
        const style = bot.coachStyle === 'high_press' ? Number(before < 0) : bot.coachStyle === 'park_bus' ? Number(before > 0 && before < 4) : 0
        const weight = after - before + (flip ? 4 : 0) + style - Math.abs(before) * .35 + ((seed + zone) % 3) * .01
        if (!best || weight > best.weight) best = { index, play: { cardId, zone }, weight }
      }
    }
    if (!best) break
    const { cardId, zone } = best.play
    plan.push(best.play)
    hand.splice(best.index, 1)
    zones[zone].push(cardId)
    budget -= PITCH_CARDS[cardId].cost
  }
  return plan
}
