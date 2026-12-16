import './pitch-card-plays.css'
import {
  applyPitchCardMove, PITCH_CARDS, runPitchCardAiTurn, stealValue, zoneLabelForPlayer, zonePower,
  type PitchCardMatchState, type PitchCardMove, type PitchCardOpponentPlay,
} from '../game/events/pitch-cards/index.ts'
import { cardPortrait, emblem } from './pitch-card-art.ts'
import { esc } from './format.ts'

// Capture the contest before paying the card or removing exhausted players.
export function captureTackle(match: PitchCardMatchState, move: PitchCardMove) {
  const [me, opp] = match.sides
  const card = move.type === 'play_card' ? PITCH_CARDS[me.hand[move.handIndex]] : null
  const effect = card?.actionEffect
  if (move.type !== 'base_steal' && effect?.kind !== 'steal') return
  const zone = match.ballZone
  const bonus = effect?.kind === 'steal' ? effect.bonus : 0
  const pressing = me.zones[zone].filter(p => !p.locked).map(p => PITCH_CARDS[p.cardId])
  const specialist = pressing.sort((a, b) => stealValue(b) - stealValue(a))[0]
  const type = card ? `动作卡 · 逼抢 +${bonus}`
    : specialist && stealValue(specialist) ? `${specialist.name} · 逼抢 +${stealValue(specialist)}` : '基础操作'
  return {
    card, zone, type, matchId: match.matchId,
    power: zonePower(match, me, zone, 'steal') + bonus,
    defense: zonePower(match, opp, zone, 'defend'),
  }
}

type Tackle = NonNullable<ReturnType<typeof captureTackle>>

export function describeOurTackle(tackle: Tackle, match: PitchCardMatchState) {
  const { card, zone, type, power, defense } = tackle
  const won = match.ballOwner === 0
  const outcome = won ? `抢断成功 ${power} > ${defense}` : `逼抢未果 ${power} ≤ ${defense}`
  const possession = !won ? '对手持球' : zone === match.ballZone ? '我方持球' : `快攻至${zoneLabelForPlayer(match.ballZone)}`
  return { card, type, name: card?.name ?? '基础逼抢', result: `${zoneLabelForPlayer(zone)}${outcome} · ${possession}`, turnover: won }
}

export function showOurTackle(tackle: Tackle, match: PitchCardMatchState) {
  if (match.matchId === tackle.matchId) showCues(match, [describeOurTackle(tackle, match)], '我方')
}

export function describeOpponentPlay(play: PitchCardOpponentPlay) {
  const { action, zone, ballZone, owner, scored } = play
  const card = action === 'base_advance' || action === 'base_shot' || action === 'base_steal' ? null : PITCH_CARDS[action]
  const name = card?.name ?? (action === 'base_advance' ? '基础推进' : action === 'base_shot' ? '基础射门' : '基础逼抢')
  const kind = card?.actionEffect?.kind
  const tackle = kind === 'steal' || action === 'base_steal'
  const from = zoneLabelForPlayer(zone)
  const to = zoneLabelForPlayer(ballZone)
  const type = !card ? '基础操作' : card.type === 'player' ? '球员卡' : card.type === 'shout' ? '喊话卡' : '动作卡'
  let result = card?.desc ?? ''
  if (scored) result = '对手射门得分！'
  else if (kind === 'shot' || action === 'base_shot') result = '我方门将扑救成功 · 我方持球'
  else if (tackle) {
    result = !owner ? `${from}逼抢未果 · 我方持球`
      : zone === ballZone ? `${from}抢断成功 · 对手持球` : `${from}抢断成功 · 快攻至${to}`
  } else if (kind === 'advance' || kind === 'direct_pass' || action === 'base_advance') {
    result = zone === ballZone ? `${from}推进受阻` : `推进成功 · ${from} → ${to}`
  } else if (kind === 'clear_ball') result = `解围至${to} · 对手持球`
  else if (kind === 'pull_enemy_out') result = '对手拉扯我方后场防守'
  else if (kind === 'move_ally_forward') result = '对手球员向前移动一区'
  else if (kind === 'sap_stamina') result = '对手消耗我方球员体能'
  else if (card?.type === 'player') {
    result = card.pos === 'GK' ? `更换门将 · 扑救 ${card.save}` : `部署在${from} · 战力 ${card.power}`
  }
  return { card, type, name, result, turnover: tackle && owner === 1 }
}

// Older running servers return the final match without the individual moves.
// Replay only a private copy, and never show a prediction that disagrees with the server.
export function recoverOpponentPlays(before: PitchCardMatchState, after: PitchCardMatchState) {
  if (before.matchId !== after.matchId) return []
  const copy = structuredClone(before)
  if (!applyPitchCardMove(copy, 0, { type: 'end_turn' }).ok || copy.ended) return []
  runPitchCardAiTurn(copy, 1)
  if (copy.round !== after.round || copy.ballOwner !== after.ballOwner || copy.ballZone !== after.ballZone ||
      copy.rngState !== after.rngState || copy.logs.length !== after.logs.length ||
      copy.logs.some((log, i) => log.text !== after.logs[i].text)) return []
  return copy.opponentPlays ?? []
}

let recovered: { id: string; round: number; plays: PitchCardOpponentPlay[] } | undefined

export function opponentPlays(match: PitchCardMatchState) {
  if (match.opponentPlays) return match.opponentPlays
  return recovered?.id === match.matchId && recovered.round === match.round ? recovered.plays : []
}

export function showOpponentPlays(match: PitchCardMatchState, options: { before?: PitchCardMatchState; replay?: boolean } = {}) {
  const { before, replay } = options
  if (!match.opponentPlays && before) {
    recovered = { id: match.matchId, round: match.round, plays: recoverOpponentPlays(before, match) }
  }
  showCues(match, opponentPlays(match).map(describeOpponentPlay), replay ? '回放 · 对手' : '对手')
}

function showCues(match: PitchCardMatchState, plays: ReturnType<typeof describeOpponentPlay>[], label: string) {
  if (!plays.length) return
  const friendly = label === '我方'
  requestAnimationFrame(() => {
    const layer = document.querySelector<HTMLElement>('.pc-play-layer')
    if (!layer || layer.dataset.key !== match.matchId) return
    const bounds = layer.getBoundingClientRect()
    if (bounds.top < 120 || bounds.bottom > innerHeight - 80) {
      layer.closest('.pc-arena')?.scrollIntoView({ block: 'center' })
    }
    const show = (index: number) => {
      if (!layer.isConnected) return
      const { card, type, name, result, turnover } = plays[index]
      const art = !card ? '⚽' : card.pos ? `<img alt="" src="${cardPortrait(card)}">` : emblem(card)
      const duration = friendly ? 2100 : plays.length === 1 ? 2700 : plays.length <= 3 ? 2100 : 1650
      layer.innerHTML = `<div class="pc-play-cue ${friendly ? 'is-friendly' : ''} ${turnover ? 'is-turnover' : ''}" style="--cue-time:${duration}ms">
        <div class="pc-play-art" aria-hidden="true">${art}</div>
        <div><small>${label} · ${esc(type)}${friendly ? '' : `　${index + 1} / ${plays.length}`}</small>
          <strong>${esc(name)}</strong><span>${esc(result)}</span>
        </div>
      </div>`
      const cue = layer.firstElementChild
      window.setTimeout(() => {
        // A new playback or a player action may already have replaced this cue.
        if (!cue?.isConnected) return
        cue.remove()
        if (index + 1 < plays.length) show(index + 1)
      }, duration)
    }
    show(0)
  })
}
