import { PITCH_CARDS } from './cards.ts'
import { planLaneTurn } from './ai.ts'
import { LANES, lanePower, PITCH_CARDS_MAX_ROUNDS, PITCH_CARDS_MAX_ZONE_PLAYERS } from './lanes.ts'
import type { LanePlay, PitchCardCoachStyle, PitchCardId, PitchCardMatchState, PitchCardMove, PitchCardSideState } from './types.ts'
export * from './lanes.ts'

export const PITCH_CARDS_INITIAL_HAND = 5
export const PITCH_CARDS_MAX_HAND = 7

export function createPitchCardMatch(input: CreatePitchCardMatchInput): PitchCardMatchState {
  let state = input.seed
  function side(ownerName: string, deckName: string, coachStyle: PitchCardSideState['coachStyle'], cards: readonly PitchCardId[]): PitchCardSideState {
    const deck = [...cards]
    for (let i = deck.length - 1; i > 0; i--) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      const j = Math.floor((state / 4294967296) * (i + 1))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    const cheap = deck.findIndex(id => PITCH_CARDS[id].cost === 1)
    if (cheap >= PITCH_CARDS_INITIAL_HAND) [deck[0], deck[cheap]] = [deck[cheap], deck[0]]
    const hand = deck.splice(0, PITCH_CARDS_INITIAL_HAND)
    return { ownerName, deckName, coachStyle, deck, hand, zones: [[], [], []], ap: 1, score: 0 }
  }
  return {
    version: 3, matchId: input.matchId, seed: input.seed, mode: input.mode, opponentGhostId: input.opponentGhostId,
    ...(input.opponentMmr !== undefined ? { opponentMmr: input.opponentMmr } : {}),
    ...(input.opponentIsHuman !== undefined ? { opponentIsHuman: input.opponentIsHuman } : {}),
    round: 1, ended: false, pending: [], reveals: [],
    sides: [
      side(input.playerName, input.playerDeckName, input.playerStyle, input.playerCards),
      side(input.opponentName, input.opponentDeckName, input.opponentStyle, input.opponentCards),
    ],
  }
}

export function laneScores(match: PitchCardMatchState, preview: LanePlay[] = []) {
  const [home, away] = match.sides
  return LANES.map(z => {
    const mine = home.zones[z].concat(preview.filter(p => p.zone === z).map(p => p.cardId))
    const theirs = away.zones[z]
    return [lanePower(mine, theirs, z), lanePower(theirs, mine, z)] as const
  })
}

function reveal(match: PitchCardMatchState): void {
  const [me, bot] = match.sides
  const plans: [LanePlay[], LanePlay[]] = [
    match.pending.map(({ cardId, zone }) => ({ cardId, zone })),
    planLaneTurn(bot, me.zones, match.seed + match.round),
  ]
  for (const { cardId } of plans[1]) {
    bot.hand.splice(bot.hand.indexOf(cardId), 1)
    bot.ap -= PITCH_CARDS[cardId].cost
  }
  for (const i of [0, 1] as const) {
    for (const { cardId, zone } of plans[i]) match.sides[i].zones[zone].push(cardId)
  }
  match.pending = []
  match.reveals.push(plans)
  const scores = laneScores(match)
  me.score = scores.filter(([a, b]) => a > b).length
  bot.score = scores.filter(([a, b]) => a < b).length
  if (match.round === PITCH_CARDS_MAX_ROUNDS) {
    const diff = me.score - bot.score
    const result = diff || scores.reduce((sum, [a, b]) => sum + a - b, 0)
    match.ended = true
    match.winReason = diff ? 'lanes' : result ? 'total' : 'draw'
    if (result) match.winner = result > 0 ? 0 : 1
    return
  }
  match.round++
  for (const i of [0, 1] as const) {
    const side = match.sides[i]
    side.ap = match.round
    const count = 1 + plans[i].filter(p => PITCH_CARDS[p.cardId].effect === 'draw').length
    side.hand.push(...side.deck.splice(0, Math.min(count, PITCH_CARDS_MAX_HAND - side.hand.length)))
  }
}

export function moveStamp(match: PitchCardMatchState) {
  return { matchId: match.matchId, round: match.round, pendingCount: match.pending.length }
}

export function applyPitchCardMove(match: PitchCardMatchState, side: 0, move: PitchCardMove): { ok: true } | { ok: false; error: string } {
  if (side !== 0 || match.ended || !move || move.matchId !== match.matchId || move.round !== match.round || move.pendingCount !== match.pending.length)
    return { ok: false, error: '牌局已变化，请重新选择' }
  const me = match.sides[0]
  switch (move.type) {
    case 'play_card': {
      const { handIndex, zone } = move
      if (!Number.isInteger(handIndex) || !LANES.includes(zone) || !me.hand[handIndex]) return { ok: false, error: '请选择手牌和路线' }
      const cardId = me.hand[handIndex]
      const cost = PITCH_CARDS[cardId].cost
      if (cost > me.ap) return { ok: false, error: '费用不足' }
      if (me.zones[zone].length + match.pending.filter(p => p.zone === zone).length >= PITCH_CARDS_MAX_ZONE_PLAYERS)
        return { ok: false, error: '这一路已满，请换一路' }
      me.ap -= cost
      me.hand.splice(handIndex, 1)
      match.pending.push({ cardId, handIndex, zone })
      break
    }
    case 'undo': {
      const last = match.pending.pop()
      if (!last) return { ok: false, error: '本回合还没有出牌' }
      me.hand.splice(last.handIndex, 0, last.cardId)
      me.ap += PITCH_CARDS[last.cardId].cost
      break
    }
    case 'end_turn': reveal(match); break
    default: return { ok: false, error: '无效操作' }
  }
  return { ok: true }
}

export interface CreatePitchCardMatchInput {
  matchId: string
  mode: 'ranked' | 'practice'
  seed: number
  playerName: string
  playerDeckName: string
  playerStyle: PitchCardCoachStyle
  playerCards: readonly PitchCardId[]
  opponentGhostId: string
  opponentMmr?: number
  opponentIsHuman?: boolean
  opponentName: string
  opponentDeckName: string
  opponentStyle: PitchCardCoachStyle
  opponentCards: readonly PitchCardId[]
}
