import { laneScores, PITCH_CARDS, PITCH_CARDS_MAX_ZONE_PLAYERS, type PitchCardMatchState, type PitchCardZone } from '../game/events/pitch-cards/index.ts'

export function deploymentPreview(match: PitchCardMatchState, index: number | null, zone: PitchCardZone) {
  const me = match.sides[0]
  if (index === null || !me.hand[index] || PITCH_CARDS[me.hand[index]].cost > me.ap) return
  if (me.zones[zone].length + match.pending.filter(p => p.zone === zone).length >= PITCH_CARDS_MAX_ZONE_PLAYERS) return
  return laneScores(match, [...match.pending, { cardId: me.hand[index], zone }])[zone]
}
