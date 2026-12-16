import './pitch-card-arena.css'
import {
  COACH_STYLE_LABELS, defenderGuardValue, goalLineDefense, ownBackZone, PITCH_CARDS, PITCH_CARDS_MAX_ZONE_PLAYERS,
  zoneLabelForPlayer, zonePower,
  type PitchCardBoardPlayer, type PitchCardMatchState, type PitchCardSide, type PitchCardSideState, type PitchCardZone,
} from '../game/events/pitch-cards/index.ts'
import { esc } from './format.ts'
import { cardPortrait } from './pitch-card-art.ts'
import { opponentPlays } from './pitch-card-plays.ts'

interface ArenaOptions {
  deploying?: boolean
  subZone?: PitchCardZone | null
}

function teamBadge(team: PitchCardSideState): string {
  const away = team.side === 1
  const name = esc(team.ownerName)
  const deck = esc(team.deckName)
  return `<div class="pc-team ${away ? 'is-opp' : ''}">
    <svg viewBox="0 0 42 48" aria-hidden="true">
      <path d="M21 2 40 8V23Q39 37 21 46Q3 37 2 23V8Z" fill="#0e1b26" stroke="currentColor" stroke-width="2"/>
      <path fill="currentColor" d="${away
        ? 'M7 11 21 7 35 11V16L21 12 7 16ZM7 20 21 16 35 20V26L21 21 7 26ZM11 30 21 26 31 30 21 39Z'
        : 'M7 12 13 10V31L7 23ZM18 9 21 8 24 9V37L21 40 18 37ZM29 10 35 12V23L29 31Z'}"/>
    </svg>
    <div><strong title="${name}">${name}</strong><small title="${deck}">${deck} · ${COACH_STYLE_LABELS[team.coachStyle]}</small></div>
  </div>`
}

function keeper(team: PitchCardSideState, defense: number): string {
  const gk = PITCH_CARDS[team.gkId]
  return `<div class="pc-goal-box ${team.side ? 'is-opp' : ''}" title="${esc(gk.desc)}">
    <span class="pc-goal-label">${team.side ? '敌方' : '己方'}球门</span>
    <img src="${cardPortrait(gk)}" alt="" draggable="false">
    <strong>${esc(gk.name)}</strong>
    <span>扑救 ${gk.save}</span>
    <b>防线 ${defense}</b>
  </div>`
}

function token(bp: PitchCardBoardPlayer, side: PitchCardSide, zone: PitchCardZone, canSub: boolean): string {
  const card = PITCH_CARDS[bp.cardId]
  const name = esc(card.name)
  const guard = !bp.locked && zone === ownBackZone(side) ? defenderGuardValue(card) : 0
  const dots = Array.from({ length: bp.maxStamina }, (_, i) =>
    `<i class="pc-stam-dot ${i < bp.stamina ? '' : 'is-empty'}"></i>`).join('')
  const status = bp.locked ? '盯防锁定' : bp.shield ? '铁人护盾' : ''
  return `<div data-key="unit-${bp.uid}" class="pc-unit ${bp.locked ? 'is-locked' : ''} ${canSub ? 'is-sub-target' : ''}"
    title="${name} · 战力 ${card.power} · 体能 ${bp.stamina}/${bp.maxStamina} ${status}｜${esc(card.desc)}">
    <div class="pc-token">
      <img src="${cardPortrait(card)}" alt="" draggable="false">
      <b aria-label="战力 ${card.power}">${card.power}</b>
      ${status ? `<span aria-label="${status}">${bp.locked ? '🔒' : '🛡️'}</span>` : ''}
    </div>
    <strong>${name}</strong>
    <span class="pc-stamina" aria-label="体能 ${bp.stamina}/${bp.maxStamina}">${dots}${guard ? ` 协+${guard}` : ''}</span>
    ${canSub ? `<button class="pc-field-target" data-action="pc-sub-victim" data-zone="${zone}" data-uid="${bp.uid}" aria-label="换下${name}"></button>` : ''}
  </div>`
}

function renderLane(match: PitchCardMatchState, zone: PitchCardZone, options: ArenaOptions): string {
  const [me, opp] = match.sides
  const { subZone, deploying } = options
  const canSub = subZone != null && (zone === subZone || me.zones[subZone].length < PITCH_CARDS_MAX_ZONE_PLAYERS)
  const name = zoneLabelForPlayer(zone)
  const action = deploying ? `data-action="pc-deploy-zone" data-zone="${zone}"` : ''
  const mine = zonePower(match, me, zone, match.ballOwner === 0 ? 'attack' : 'steal')
  const theirs = zonePower(match, opp, zone, 'defend')
  return `<div class="pc-zone ${match.ballZone === zone ? 'has-ball' : ''} ${action ? 'is-selectable' : ''}">
    <b class="pc-zone-head">${name}</b>
    <div class="pc-zone-side is-opp">${opp.zones[zone].map(bp => token(bp, opp.side, zone, false)).join('')}</div>
    <div class="pc-zone-side">${me.zones[zone].map(bp => token(bp, me.side, zone, canSub)).join('')}</div>
    <div class="pc-zone-power" title="区域战力"><b>我 ${mine}</b> : <b>敌 ${theirs}</b></div>
    ${action ? `<button class="pc-field-target" ${action} aria-label="部署到${name}"></button>` : ''}
  </div>`
}

export function renderPitchArena(match: PitchCardMatchState, options: ArenaOptions = {}): string {
  const [me, opp] = match.sides
  const goal = match.lastGoalEvent
  return `<section class="pc-stadium" aria-label="对战球场">
    <div class="pc-scoreboard">
      ${teamBadge(me)}
      <div class="pc-score">
        <small>第 ${match.round} 回合</small>
        <strong aria-label="比分 ${me.score} : ${opp.score}">${me.score} <i>:</i> ${opp.score}</strong>
      </div>
      ${teamBadge(opp)}
    </div>
    <div class="pc-arena">
      <div class="pc-markings" aria-hidden="true"><i></i><i></i></div>
      ${keeper(me, goalLineDefense(match, me))}
      <div class="pc-lanes">
        ${([0, 1, 2] as const).map(z => renderLane(match, z, options)).join('')}
        <div class="pc-possession ${match.ballOwner ? 'is-opp' : ''}" data-ball-zone="${match.ballZone}">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="15" fill="#f4f7ee"/>
            <path fill="#1d303b" d="m16 9 7 5-3 8h-8l-3-8zM10 3q6-3 12 0l-6 3zM2 12l4 1-2 9q-4-5-2-10M30 12l-4 1 2 9q4-5 2-10M5 26l5-2 3 6q-5-1-8-4M27 26l-5-2-3 6q5-1 8-4"/>
            <path stroke="#1d303b" d="M16 5v5M5 13l5 1m12 0 5-1M9 26l4-5m6 0 4 5"/>
          </svg>${match.ballOwner ? '对手持球' : '我方持球'}
        </div>
      </div>
      ${keeper(opp, goalLineDefense(match, opp))}
      <div class="pc-play-layer" data-key="${esc(match.matchId)}" data-morph-skip role="status" aria-live="polite" aria-atomic="true"></div>
    </div>
    <div class="pc-sideline">
      <b>${match.ended ? '已终场' : match.activeSide ? '对手回合' : '我方回合'}</b>
      ${opponentPlays(match).length ? '<button type="button" class="pc-replay" data-action="pc-replay-opponent">↻ 对手回放</button>' : ''}
      <span>对手手牌 ${opp.hand.length} · 牌库 ${opp.deck.length}</span>
    </div>
    ${goal ? `<div class="pc-goal-banner" data-key="goal-${goal.seq}" role="status">
      <b>GOAL!</b> ${goal.scorerSide ? '对手' : '我方'} · ${esc(goal.scorerName)}破门！威力 ${goal.power} &gt; 防线 ${goal.defense}
    </div>` : ''}
  </section>`
}
