import { LANE_NAMES, PITCH_CARDS, type LanePlay, type PitchCardMatchState } from '../game/events/pitch-cards/index.ts'
import { esc } from './format.ts'

export function describePlays(plays: LanePlay[]) {
  return plays.map(p => LANE_NAMES[p.zone] + ' · ' + esc(PITCH_CARDS[p.cardId].name)).join('，') || '跳过'
}

export function renderReveals(match: PitchCardMatchState) {
  const last = match.reveals.at(-1)
  if (!last) return ''
  return `<details class="pc-reveals"><summary>第 ${match.reveals.length} 回合 · 对手：${describePlays(last[1])}　▾ 记录</summary>
    ${match.reveals.map(([mine, theirs], i) => `<p>第 ${i + 1} 回合　我方：${describePlays(mine)}　对手：${describePlays(theirs)}</p>`).join('')}
  </details>`
}
