import { PITCH_CARDS } from '../game/events/pitch-cards/cards.ts'
import { PITCH_CARDS_MAX_BOARD_PLAYERS, PITCH_CARDS_MAX_ZONE_PLAYERS, totalBoardOutfield } from '../game/events/pitch-cards/engine.ts'
import type { PitchCardSideState, PitchCardZone } from '../game/events/pitch-cards/types.ts'

const naturalZones = { DEF: 0, MID: 1, FWD: 2 } as const

export function planDeployment(me: PitchCardSideState, handIndex: number, manualZone?: PitchCardZone) {
  const pos = PITCH_CARDS[me.hand[handIndex]].pos
  if (!pos || pos === 'GK') return { type: 'play_card', handIndex } as const
  const zone = manualZone ?? naturalZones[pos]
  if (me.zones[zone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS || totalBoardOutfield(me) >= PITCH_CARDS_MAX_BOARD_PLAYERS) {
    return { type: 'substitute', zone } as const
  }
  return { type: 'play_card', handIndex, zone } as const
}
