// node --import tsx scripts/pitch-card-balance.mjs [paired seeds per matchup]
import {
  STARTER_NEWBIE_DECK, STARTER_PITCH_CARD_DECKS, PITCH_CARDS, planLaneTurn,
  createPitchCardMatch, applyPitchCardMove, moveStamp, validatePitchCardDeck,
} from '../src/game/events/pitch-cards/index.ts'

const decks = [{ id: 'starter', cards: STARTER_NEWBIE_DECK, coachStyle: 'balanced' }, ...STARTER_PITCH_CARD_DECKS]
const seeds = Number(process.argv[2] ?? 250)
if (!Number.isInteger(seeds) || seeds < 1) throw Error('Invalid seed count')
const stats = decks.map(d => {
  if (!validatePitchCardDeck(d.cards).ok) throw Error(d.id)
  return { deck: d.id, curve: [1,2,3,4,5,6].map(c => d.cards.filter(id => PITCH_CARDS[id].cost === c).length).join('/'), wins: 0, draws: 0, played: 0, passes: 0 }
})

function play(i, j, seed) {
  const a = decks[i], b = decks[j]
  const m = createPitchCardMatch({
    mode: 'practice', seed, matchId: 'sim', playerName: a.id, playerDeckName: a.id,
    playerStyle: a.coachStyle, playerCards: a.cards, opponentGhostId: b.id,
    opponentName: b.id, opponentDeckName: b.id, opponentStyle: b.coachStyle, opponentCards: b.cards,
  })
  function move(data) {
    const res = applyPitchCardMove(m, 0, { ...moveStamp(m), ...data })
    if (!res.ok) throw Error(res.error)
  }
  while (!m.ended) {
    const [me, them] = m.sides
    for (const { cardId, zone } of planLaneTurn(me, them.zones, seed + m.round)) {
      move({ type: 'play_card', handIndex: me.hand.indexOf(cardId), zone })
    }
    move({ type: 'end_turn' })
  }
  for (const [side, idx] of [i,j].entries()) {
    const row = stats[idx]
    row.played++
    row.passes += m.reveals.filter(turn => !turn[side].length).length
    if (m.winner === side) row.wins++
    if (m.winner === undefined) row.draws++
  }
}
for (let i = 0; i < decks.length; i++) {
  for (let j = i + 1; j < decks.length; j++) {
    for (let seed = 1; seed <= seeds; seed++) {
      play(i,j,seed)
      play(j,i,seed)
    }
  }
}
console.table(stats.map(row => ({ ...row, pointsPct: ((row.wins + row.draws / 2) * 100 / row.played).toFixed(1) })))
