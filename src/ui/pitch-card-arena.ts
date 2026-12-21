import './pitch-card-arena.css'
import { AUTO_REVEAL_SECONDS } from './pitch-card-countdown.ts'
import { LANES, LANE_NAMES, PITCH_CARDS, PITCH_CARDS_MAX_ROUNDS, PITCH_CARDS_MAX_ZONE_PLAYERS, laneScores, type PitchCardMatchState, type PitchCardId } from '../game/events/pitch-cards/index.ts'
import { effectBadge, effectLabel, foilCard, pitchArtwork, pitchType } from './pitch-card-art.ts'
import { deploymentPreview } from './pitch-card-deployment.ts'
import { renderReveals } from './pitch-card-plays.ts'
import { coachHint } from './pitch-card-tutorial.ts'
import { esc } from './format.ts'

function piece(id: PitchCardId, status: string) {
  const card = PITCH_CARDS[id]
  const label = esc([pitchType(card), card.name, `基础战力 ${card.power}`, effectLabel(card), card.desc].filter(Boolean).join(' · '))
  return `<button type="button" data-action="pc-inspect" data-card="${id}" aria-label="查看${label}" class="pc-piece rarity-${card.rarity} ${status}" data-card-type="${card.type}" title="${label}">
    <span class="pc-token-art">${pitchArtwork(card)}</span>
    <b>${card.power}</b>${effectBadge(card)}<small>${esc(card.name)}</small>
  </button>`
}

export function renderPitchArena(match: PitchCardMatchState, selected: number | null, teaching = false): string {
  const [me, rival] = match.sides
  const scores = laneScores(match, match.pending)
  const mine = scores.filter(([a,b]) => a > b).length
  const theirs = scores.filter(([a,b]) => b > a).length
  const card = selected === null ? undefined : PITCH_CARDS[me.hand[selected]]
  const canPlay = me.hand.some(id => PITCH_CARDS[id].cost <= me.ap) && me.zones.flat().length + match.pending.length < LANES.length * PITCH_CARDS_MAX_ZONE_PLAYERS
  const lanes = LANES.map(z => {
    const [a,b] = scores[z]
    const preview = deploymentPreview(match, selected, z)
    const pending = match.pending.filter(p => p.zone === z)
    const count = me.zones[z].length + pending.length
    const row = (i: 0 | 1) => {
      const cards = match.sides[i].zones[z]
      const fresh = match.reveals.at(-1)?.[i].filter(p => p.zone === z).length ?? 0
      const tokens = cards.map((id, j) => piece(id, j >= cards.length - fresh ? 'fresh' : ''))
      if (i === 0) tokens.push(...pending.map(p => piece(p.cardId, 'queued')))
      while (tokens.length < PITCH_CARDS_MAX_ZONE_PLAYERS) tokens.push('<span class="pc-slot" aria-hidden="true"></span>')
      // Keep piece nodes mounted so hand selection cannot restart reveal animations.
      return `<div class="pc-squad ${i ? 'away' : 'home'}"${card ? ' inert' : ''} role="group" aria-label="${i ? '对手' : '我方'}${LANE_NAMES[z]}">${tokens.join('')}</div>`
    }
    return `<div class="pc-route ${a > b ? 'ahead' : a < b ? 'behind' : ''} ${preview ? 'target' : ''}">
      <div class="pc-lane-title"><strong>${LANE_NAMES[z]}</strong><span>${a > b ? '领先' : a < b ? '落后' : '持平'}</span></div>
      ${row(1)}
      <div class="pc-duel"><span>我方</span><b>${a}</b><i>:</i><b>${b}</b><span>对手</span></div>
      ${row(0)}
      <span class="pc-drop">${preview ? `放这里 → ${preview[0]} : ${preview[1]}` : count === PITCH_CARDS_MAX_ZONE_PLAYERS ? '已满' : `我方 ${count} / 4`}</span>
      <button type="button" class="pc-target" data-action="pc-deploy-zone" data-zone="${z}" ${preview ? '' : 'disabled aria-disabled="true"'} aria-label="${LANE_NAMES[z]} 我方 ${a} 对手 ${b}${preview ? `，放置后 ${preview[0]} 比 ${preview[1]}` : ''}"></button>
    </div>`
  }).join('')
  const outcome = match.winReason === 'draw' ? '平局' : match.winner === 0 ? '胜利' : '落败'
  const totals = [0, 1].map(i => scores.reduce((n, s) => n + s[i], 0)).join(' : ')
  const countdown = canPlay ? '' : `data-auto-reveal="${esc(match.matchId)}:${match.round}:${match.pending.length}"`
  const hint = !canPlay ? (match.pending.length ? '本回合已无可出牌，倒计时结束自动翻牌。可撤回重选。' : '没有可出的牌，倒计时结束自动翻牌。')
    : teaching ? coachHint(match, selected) : card ? `${card.name} · 【${effectLabel(card)}】${card.desc}　点一路放置，预估分数不含对手暗牌。`
    : '点亮起的手牌，再选一路。赢下两路就赢！'
  const oppIsHuman = !teaching && (match.opponentIsHuman ?? match.opponentGhostId.startsWith('ghost:'))
  const oppBadge = teaching
    ? ''
    : `<em class="pc-opp-tag ${oppIsHuman ? 'is-human' : 'is-preset'}">${oppIsHuman ? '真人牌组' : '名帅幽灵'}${match.opponentMmr !== undefined ? ` · ${match.opponentMmr}分` : ''}</em>`
  return `<section class="pc-lane-arena">
    <div class="pc-ribbon pc-match-strip"><strong>${teaching ? '新手教学' : match.mode === 'practice' ? '练习' : '天梯'} · 第 ${match.round} / ${PITCH_CARDS_MAX_ROUNDS} 回合</strong>
      <span class="pc-match-score"><span>我方</span><b>${mine} : ${theirs}</b><span class="pc-opp-name">${esc(rival.ownerName)}${oppBadge}</span><small>${match.pending.length ? '预计' : ''}领先路数</small></span>
      ${teaching ? '<button class="btn small" data-action="pc-lesson-exit">退出教学</button>' : match.ended ? '' : '<button class="btn small" data-action="pc-forfeit">认输</button>'}
    </div>
    <div class="pc-routes">${lanes}</div>
    ${renderReveals(match)}
    ${match.ended ? `<div class="pc-ribbon"><strong>${outcome} · ${match.winReason === 'forfeit' ? '已认输' : match.winReason === 'lanes' ? '领先路数更多的一方获胜' : '路数相同，总战力 ' + totals}</strong>
      ${teaching ? '' : '<button class="btn primary" data-action="pc-lobby">返回大厅 · 查看结算</button>'}</div>`
    : `<div class="pc-ribbon"><strong>费用 ${me.ap} / ${match.round}<span class="pc-energy" aria-hidden="true">${Array.from({length:match.round}, (_,i) => `<i class="${i < me.ap ? 'lit' : ''}"></i>`).join('')}</span></strong><span aria-live="polite">${esc(hint)}</span>
      <button class="btn small" data-action="pc-undo" ${match.pending.length ? '' : 'disabled'}>撤回</button>
      <button class="btn primary" data-action="pc-end-turn" ${countdown}>${match.round === 6 ? '最后一轮 · ' : ''}同时翻牌${canPlay ? '' : `<span data-countdown> · ${AUTO_REVEAL_SECONDS}s</span>`}</button></div>
      <div class="pc-hand-grid">${me.hand.map((id,i) => `<button data-card-tilt class="pc-hand-card ${selected === i ? 'is-selected' : ''}" data-action="pc-card-click" data-index="${i}" aria-pressed="${selected === i}" ${PITCH_CARDS[id].cost > me.ap ? 'disabled' : ''}>${foilCard(PITCH_CARDS[id])}</button>`).join('')}</div>`}
  </section>`
}
