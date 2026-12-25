import type { Player } from '../game/types.ts'
import { basePlayerMarketValue, valuationSeasonOf } from '../game/pricing.ts'
import { goalCriterionText } from '../game/satisfaction-goals.ts'
import { forcedStrikeListingPrice, isSatisfactionStrike, satisfactionDialogueOptionsFor, satisfactionStateOf } from '../game/satisfaction-game.ts'
import { SATISFACTION_ROLE_MIN_SHARE, type SatisfactionBand, type SatisfactionConcernKind, type SatisfactionState } from '../game/satisfaction.ts'
import { isYouthTrainee } from '../game/youth.ts'
import { game } from './state.ts'
import { esc } from './format.ts'
import { icon, meter, tag } from './components.ts'

const BAND_LABELS: Record<SatisfactionBand, string> = {
  happy: '满意',
  stable: '稳定',
  unhappy: '不满',
  critical: '严重不满',
}
const BAND_TONE: Record<SatisfactionBand, string> = { happy: 'good', stable: '', unhappy: 'warn', critical: 'bad' }
const CONCERN_LABELS: Record<SatisfactionConcernKind, string> = {
  'playing-time': '出场时间',
  ambition: '赛季目标',
  'blocked-transfer': '转会受阻',
  'broken-promise': '承诺未兑现',
  renewal: '续约',
}
const STATUS_LABELS: Record<string, string> = {
  active: '进行中',
  fulfilled: '已兑现',
  breached: '已违约',
  cancelled: '已取消',
  open: '待回应',
  discussing: '沟通中',
  monitoring: '观察中',
  resolved: '已解决',
}
const REASON_LABELS: Record<string, string> = {
  'result:win': '球队取胜',
  'result:draw': '球队战平',
  'result:loss': '球队失利',
  'participation:eligible': '具备出场资格',
  'participation:exempt': '伤停/停赛豁免',
  'participation:unknown': '资格未知，不计样本',
  'promise-fulfilled': '承诺兑现',
  'promise-breached': '承诺违约',
  'season-goal-fulfilled': '赛季目标达成',
  'season-goal-breached': '赛季目标未达成',
  'hard-reject': '强硬拒绝沟通',
  'concern-not-answered': '诉求超时未回应',
  'role-renegotiated': '双方重新协商定位',
  'release:manager-rejected': '拒绝合格报价',
  'release:transfer-completed': '完成承诺转会',
  'release:no-qualifying-offer': '窗口内无合格报价',
  'renewal:fulfilled': '续约达成',
  'renewal:breached': '续约低于约定',
}

function reasonText(reason: string): string {
  if (REASON_LABELS[reason]) return REASON_LABELS[reason]
  if (reason.startsWith('minute-share:')) return `出场份额 ${Math.round(Number(reason.slice(13)) * 100)}%`
  if (reason.startsWith('board:')) return `董事会考核 ${reason.slice(6)}`
  return reason
}

function shareOf(state: SatisfactionState): number | null {
  if (!state.appearances.length) return null
  return state.appearances.reduce((sum, item) => sum + item.minuteShare, 0) / state.appearances.length
}

function promiseRows(state: SatisfactionState): string {
  const rows: string[] = []
  for (const promise of state.promises.playingTime) {
    const share = promise.progress.matches ? promise.progress.minuteShareSum / promise.progress.matches : 0
    rows.push(`<li><b>出场承诺</b> ${STATUS_LABELS[promise.status] ?? promise.status} · ${promise.progress.matches}/${promise.targetMatches} 场 · 剩余 ${Math.max(0, promise.targetMatches - promise.progress.matches)} 场 · 出场份额 ${Math.round(share * 100)}% / 目标 ${Math.round(promise.targetShare * 100)}%</li>`)
  }
  for (const promise of state.promises.seasonGoals) {
    rows.push(`<li><b>赛季目标</b> 第 ${promise.season} 赛季 · ${goalCriterionText(promise.criterion)} · ${STATUS_LABELS[promise.status] ?? promise.status}</li>`)
  }
  for (const promise of state.promises.releases) {
    rows.push(`<li><b>放行承诺</b> ${STATUS_LABELS[promise.status] ?? promise.status} · 保证转会费 ≥ ${promise.terms.minGuaranteedFee.toLocaleString()} · 最低首付 ${promise.terms.minUpfrontFee.toLocaleString()}</li>`)
  }
  for (const promise of state.promises.renewals) {
    rows.push(`<li><b>续约承诺</b> ${STATUS_LABELS[promise.status] ?? promise.status} · 周薪 ≥ ${promise.minWage.toLocaleString()} · 至少 ${promise.minYears} 年</li>`)
  }
  return rows.join('')
}

function concernActions(state: SatisfactionState, concernId: string): string {
  const concern = state.concerns.find(item => item.id === concernId)
  if (!concern || concern.status === 'resolved') return ''
  const player = game.roster.find(item => item.id === state.playerId)
  const suggested = Math.max(1000, Math.round(player?.transferSettings?.askingPrice || (player ? basePlayerMarketValue(player, valuationSeasonOf(game)) : 1000)))
  const newRole = state.role === 'star' ? 'first-team' : state.role === 'first-team' ? 'rotation' : undefined
  const options = satisfactionDialogueOptionsFor(game, state.playerId, concern.id)
  if (state.clock.matchSequence < concern.nextDiscussibleMatchSequence) {
    return `<p class="hint">${esc(options[0]?.disabledReason ?? `还需 ${concern.nextDiscussibleMatchSequence - state.clock.matchSequence} 场正式比赛才能再次沟通`)}。</p>`
  }
  const byChoice = new Map(options.map(item => [item.choice, item]))
  const btn = (choice: typeof options[number]['choice'], label: string, extraAttrs = '', ghost = false) => {
    const opt = byChoice.get(choice)
    const enabled = opt?.enabled ?? false
    const tip = opt?.disabledReason ?? opt?.description ?? ''
    const cls = `btn small${ghost ? ' ghost' : ''}`
    return enabled
      ? `<button class="${cls}" data-action="satisfaction-dialogue" data-player="${esc(state.playerId)}" data-concern="${esc(concern.id)}" data-choice="${choice}"${extraAttrs} title="${esc(tip)}">${label}</button>`
      : `<button class="${cls}" disabled title="${esc(tip)}">${label}</button>`
  }
  const buttons: string[] = []
  buttons.push(btn('explain', '解释并安抚'))
  if (state.role && state.role !== 'prospect') {
    buttons.push(btn('promise-playing-time', '承诺 5 场改善出场'))
  }
  if (concern.kind === 'blocked-transfer') {
    buttons.push(`<input type="number" class="compact" min="1" step="1000" value="${suggested}" data-satisfaction-asking="${esc(state.playerId)}" aria-label="承诺放行最低转会费">${btn('promise-release', '承诺达到该价放行')}`)
  }
  if (newRole) {
    buttons.push(btn('lower-role', `协商降为${newRole === 'first-team' ? '常规首发' : '重要轮换'}`, ` data-new-role="${newRole}"`))
  }
  if (playerContractWage(state.playerId)) {
    buttons.push(btn('renew', '提议加薪续约'))
  }
  buttons.push(btn('hard-reject', '强硬拒绝', '', true))
  return `<div class="toolbar satisfaction-actions">${buttons.join('')}</div>`
}

function playerContractWage(playerId: string): string | undefined {
  return game.roster.find(item => item.id === playerId)?.contract?.wage?.toString()
}

const ROLE_LABELS: Record<Exclude<SatisfactionState['role'], null>, string> = {
  star: '绝对核心',
  'first-team': '常规首发',
  rotation: '重要轮换',
  prospect: '培养球员',
}

export function satisfactionRoleBrief(player: Player): string {
  const state = satisfactionStateOf(game, player.id)
  if (!state?.role) return ''
  const label = ROLE_LABELS[state.role]
  if (state.role === 'prospect') return `定位 ${label}`
  const share = shareOf(state)
  const threshold = SATISFACTION_ROLE_MIN_SHARE[state.role]
  if (share === null) return `定位 ${label} · 暂无有效样本`
  return `定位 ${label} · 近 ${state.appearances.length} 场 ${Math.round(share * 100)}%/${Math.round(threshold * 100)}%`
}

export function hasPendingSatisfactionAttention(player: Player): boolean {
  const state = satisfactionStateOf(game, player.id)
  if (!state) return false
  return state.transferRequest?.status === 'active'
    || state.concerns.some(concern => concern.status !== 'resolved')
}

export function satisfactionSummaryTag(player: Player): string {
  const state = satisfactionStateOf(game, player.id)
  if (!state) return ''
  const last = state.history.at(-1)
  const trend = last ? (last.after > last.before ? ' ↑' : last.after < last.before ? ' ↓' : ' →') : ''
  const reason = last ? last.reasonCodes.map(reasonText).join('、') : '暂无变化记录'
  const hasRequest = state.transferRequest?.status === 'active'
  const onStrike = isSatisfactionStrike(state)
  const hasOpen = state.concerns.some(concern => concern.status === 'open')
  const statusTag = onStrike
    ? `<button type="button" class="tag bad satisfaction-talk-tag" data-action="open-satisfaction" data-player="${esc(player.id)}" title="关系彻底破裂正在罢赛（禁止出场并强制按原始身价 80% 挂牌），点击立即沟通">罢赛 · 强挂80%</button>`
    : hasRequest
      ? `<button type="button" class="tag bad satisfaction-talk-tag" data-action="open-satisfaction" data-player="${esc(player.id)}" title="点击立即处理${esc(player.name)}的转会请求与诉求">转会请求 · 沟通</button>`
      : hasOpen
        ? `<button type="button" class="tag warn satisfaction-talk-tag" data-action="open-satisfaction" data-player="${esc(player.id)}" title="点击立即与${esc(player.name)}沟通">待沟通</button>`
        : ''
  return `<span title="${esc(reason)}">${tag(`${BAND_LABELS[state.band]}${trend}`, BAND_TONE[state.band])}${statusTag}</span>`
}

/** 首页 / 合同页提示条：汇总所有待沟通或提出转会请求的球员，提供一键直达沟通按钮。 */
export function renderPendingSatisfactionBanner(): string {
  const pending: { player: Player; label: string; isRequest: boolean }[] = []
  for (const player of game.roster) {
    if (isYouthTrainee(player)) continue
    const state = satisfactionStateOf(game, player.id)
    if (!state) continue
    const isRequest = state.transferRequest?.status === 'active'
    const openConcern = state.concerns.find(c => c.status === 'open')
    if (!isRequest && !openConcern) continue
    const kind = isRequest
      ? state.concerns.find(c => c.id === state.transferRequest?.concernId)?.kind ?? openConcern?.kind
      : openConcern?.kind
    pending.push({
      player,
      label: kind ? CONCERN_LABELS[kind] : '诉求',
      isRequest,
    })
  }
  if (!pending.length) return ''
  const hasAnyRequest = pending.some(item => item.isRequest)
  const buttons = pending.slice(0, 6).map(({ player, label, isRequest }) =>
    `<button type="button" class="btn small ${isRequest ? 'danger' : 'primary'}" data-action="open-satisfaction" data-player="${esc(player.id)}">与${esc(player.name)}沟通（${esc(label)}）</button>`,
  ).join('')
  const extra = pending.length > 6 ? `<span class="muted small">等共 ${pending.length} 人</span>` : ''
  return `<section class="offer-alert satisfaction-alert${hasAnyRequest ? ' is-request' : ''}" role="status">
    <div class="offer-alert-head">${icon('alert', 18)}<b>有 ${pending.length} 名球员待沟通</b>
      <span class="muted">点击下方按钮可直接打开沟通面板处理球员诉求。</span>
    </div>
    <div class="satisfaction-alert-actions">${buttons}${extra}</div>
  </section>`
}

export function renderSatisfactionPanel(player: Player, options?: { urgent?: boolean }): string {
  if (!game.roster.some(item => item.id === player.id)) return ''
  const state = satisfactionStateOf(game, player.id)
  if (!state) return ''
  const share = shareOf(state)
  const threshold = state.role && state.role !== 'prospect' ? SATISFACTION_ROLE_MIN_SHARE[state.role] : null
  const last = state.history.at(-1)
  const recentHistory = state.history.slice(-5).reverse()
  const concerns = state.concerns.filter(concern => concern.status !== 'resolved')
  const trend = last ? (last.after > last.before ? '↑' : last.after < last.before ? '↓' : '→') : '→'
  const exemptCount = Array.isArray(state.exemptAppearances) ? state.exemptAppearances.length : 0
  const exemptText = exemptCount > 0 ? ` · 已豁免 ${exemptCount} 场伤停/停赛/轮休` : ''
  const urgentClass = options?.urgent ? ' profile-satisfaction--urgent' : ''
  return `<section class="profile-satisfaction${urgentClass}" id="profile-satisfaction-section">
    <h3>满意度与沟通 <small>${BAND_LABELS[state.band]} · ${Math.round(state.score)} ${trend}${state.pendingBand ? ` · 状态观察中` : ''}</small></h3>
    <div class="satisfaction-score">${meter(state.score, 100, { good: 55, warn: 35 })}</div>
    <div class="tag-row">${tag(`赛果 ${state.factors.results > 0 ? '+' : ''}${Math.round(state.factors.results)}`, state.factors.results < 0 ? 'warn' : '')}${tag(`出场 ${state.factors.playingTime > 0 ? '+' : ''}${Math.round(state.factors.playingTime)}`, state.factors.playingTime < 0 ? 'warn' : '')}${tag(`目标 ${state.factors.ambition > 0 ? '+' : ''}${Math.round(state.factors.ambition)}`, state.factors.ambition < 0 ? 'warn' : '')}${tag(`关系 ${state.factors.relationship > 0 ? '+' : ''}${Math.round(state.factors.relationship)}`, state.factors.relationship < 0 ? 'warn' : '')}</div>
    <p class="hint">${state.role ? `定位：${state.role === 'star' ? '绝对核心' : state.role === 'first-team' ? '常规首发' : state.role === 'rotation' ? '重要轮换' : '培养球员'} · ` : '定位未记录 · '}${share === null ? '尚无有效出场样本' : `近 ${state.appearances.length} 场有效出场份额 ${Math.round(share * 100)}%${threshold !== null ? ` / 目标 ${Math.round(threshold * 100)}%` : ''}`}${exemptText}${state.roleWarning ? ' · 出场不足预警' : ''}</p>
    ${isSatisfactionStrike(state)
      ? `<div class="banner bad">${icon('alert', 14)}<span>关系彻底破裂已触发罢赛：该球员拒绝出战（比赛日自动移出名单），并已按原始身价 80%（${forcedStrikeListingPrice(player, valuationSeasonOf(game)).toLocaleString()}）强制挂牌出售，撤回转会申请前不可取消或设为非卖品。</span></div>`
      : state.transferRequest?.status === 'active'
        ? `<div class="banner warn">${icon('alert', 14)}<span>球员已提出转会请求：${esc(CONCERN_LABELS[state.concerns.find(item => item.id === state.transferRequest?.concernId)?.kind ?? 'playing-time'])}。若持续处于危机状态满 3 场，将触发罢赛并按原始身价 80% 强制挂牌。</span></div>`
        : ''}
    ${concerns.length ? `<div class="satisfaction-concerns">${concerns.map(concern => `<div class="satisfaction-concern"><div><b>${esc(CONCERN_LABELS[concern.kind])}</b> ${tag(STATUS_LABELS[concern.status] ?? concern.status, concern.status === 'monitoring' ? 'info' : 'warn')}${concern.status === 'open' ? ` <small class="dim">需在 ${Math.max(0, concern.respondByMatchSequence - state.clock.matchSequence)} 场正式比赛内处理</small>` : ''}</div>${concernActions(state, concern.id)}</div>`).join('')}</div>` : '<p class="hint">当前没有需要处理的诉求。</p>'}
    ${promiseRows(state) ? `<ul class="satisfaction-promises">${promiseRows(state)}</ul>` : ''}
    ${!player.contract?.promise?.goal && !state.promises.seasonGoals.length ? '<p class="hint">签约时的赛季目标未记录，不会事后补加要求。</p>' : ''}
    ${recentHistory.length ? `<ul class="satisfaction-history">${recentHistory.map(item => `<li class="hint">变化记录：${item.before} → ${item.after}（${item.reasonCodes.map(reasonText).map(esc).join('、')}）</li>`).join('')}</ul>` : ''}
  </section>`
}
