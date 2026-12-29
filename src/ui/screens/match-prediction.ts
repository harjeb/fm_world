import '../match-prediction.css'
import {
  MATCH_PREDICTION_MIN_SEASON,
  PREDICTION_FREE_GOALS_SHOP_POINTS,
  PREDICTION_FREE_HIT_GOLD,
  PREDICTION_FREE_SWEEP_GOLD,
  PREDICTION_FREE_SWEEP_SHOP_POINTS,
  PREDICTION_GOALS_BAND_MULTIPLIER,
  PREDICTION_GOALS_SWEEP_SHOP_POINTS,
  PREDICTION_MASTER_SWEEP_TARGET,
  PREDICTION_PERFECT_SWEEP_SHOP_POINTS,
  PREDICTION_SLOT_META,
  PREDICTION_SLOTS,
  PREDICTION_STAKES,
  PREDICTION_SWEEP_BONUS_RATE,
  beijingDateKey,
  ensureOfflinePredictionSlates,
  ensurePlayerPredictions,
  isMatchPredictionUnlocked,
  slateIdFor,
  validateAndSubmitPredictionTicket,
  type DailyPredictionFixture,
  type DailyPredictionSlate,
  type MatchPredictionGoalsBand,
  type MatchPredictionOutcome,
  type PlayerPredictionPick,
  type PredictionLeaderboardSnapshot,
  type PredictionSlotId,
} from '../../game/events/match-prediction.ts'
import { availableClubOperatingFunds, transferBudgetAvailable } from '../../game/board.ts'
import { economyOf } from '../../game/economy.ts'
import { worldTierLabel } from '../../game/world.ts'
import { fetchPredictionsOnline, isOnlineMode, serverNow, submitPredictionOnline } from '../../online.ts'
import { crest, icon, panel, tag } from '../components.ts'
import { countdownText, esc, kickoffTimeLabel } from '../format.ts'
import { game, setGame, ui } from '../state.ts'

type PredictionViewTab = 'slate' | 'leaderboard' | 'history'

interface PredictionDraftPick {
  outcome?: MatchPredictionOutcome
  goalsBand?: MatchPredictionGoalsBand
  stake: number
}

interface PredictionUiCache {
  slates: DailyPredictionSlate[]
  leaderboard?: PredictionLeaderboardSnapshot
  fetchedAt: number
  loading: boolean
  submitting: boolean
  activeTab: PredictionViewTab
  activeSlot: PredictionSlotId
  drafts: Record<string, Record<string, PredictionDraftPick>>
}

const cache: PredictionUiCache = {
  slates: [],
  fetchedAt: 0,
  loading: false,
  submitting: false,
  activeTab: 'slate',
  activeSlot: 'day',
  drafts: {},
}

let inFlightFetch: Promise<void> | null = null

export function shouldRefreshPredictions(now = isOnlineMode() ? serverNow() : Date.now()): boolean {
  if (!isOnlineMode()) return false
  if (!isMatchPredictionUnlocked(game.world?.seasonIndex ?? game.season.index)) return false
  return !cache.loading && now - cache.fetchedAt > 30_000
}

export function refreshPredictionsAsync(rerender: () => void, force = false): void {
  if (!isOnlineMode()) return
  const now = serverNow()
  if (!force && (cache.loading || now - cache.fetchedAt < 15_000)) return
  if (inFlightFetch) return
  cache.loading = true
  inFlightFetch = fetchPredictionsOnline()
    .then((res) => {
      cache.slates = res.slates
      cache.leaderboard = res.leaderboard
      cache.fetchedAt = serverNow()
      if (res.game) setGame(res.game)
    })
    .catch(() => {})
    .finally(() => {
      cache.loading = false
      inFlightFetch = null
      rerender()
    })
}

function currentSlates(now: number): DailyPredictionSlate[] {
  if (isOnlineMode()) return cache.slates
  return ensureOfflinePredictionSlates(game, now)
}

function activeSlateForSlot(slates: readonly DailyPredictionSlate[], slot: PredictionSlotId, now: number): DailyPredictionSlate | undefined {
  const todayKey = beijingDateKey(now)
  const todayId = slateIdFor(todayKey, slot)
  const exact = slates.find(s => s.slateId === todayId)
  if (exact) return exact
  // 优先选该档期最新的一期（例如 22:00 过后预开的明日白昼档或最近已结算期）
  const sameSlot = slates.filter(s => s.slot === slot).sort((a, b) => b.kickoffAt - a.kickoffAt)
  return sameSlot[0]
}

function draftMapFor(slate: DailyPredictionSlate): Record<string, PredictionDraftPick> {
  if (!cache.drafts[slate.slateId]) {
    const existing = game.predictions?.tickets.find(t => t.slateId === slate.slateId && t.seasonIndex === slate.seasonIndex)
    const map: Record<string, PredictionDraftPick> = {}
    for (const fix of slate.fixtures) {
      const saved = existing?.picks.find(p => p.matchId === fix.matchId)
      map[fix.matchId] = saved
        ? { outcome: saved.outcome, goalsBand: saved.goalsBand, stake: saved.stake }
        : { stake: 0 }
    }
    cache.drafts[slate.slateId] = map
  }
  return cache.drafts[slate.slateId]
}

function stakeLabel(stake: number, idx: number): string {
  if (stake <= 0) return '免费档'
  const prefix = idx === 1 ? '轻注' : '重注'
  return `${prefix} ${(stake / 1000).toFixed(0)}K`
}

function outcomeLabel(o: MatchPredictionOutcome): string {
  return o === 'home' ? '主胜' : o === 'draw' ? '平局' : '客胜'
}

function goalsBandLabel(b: MatchPredictionGoalsBand): string {
  return b === '0-1' ? '0–1 球' : b === '2-3' ? '2–3 球' : '4+ 球'
}

function renderFixtureCard(
  slate: DailyPredictionSlate,
  fix: DailyPredictionFixture,
  draft: PredictionDraftPick,
  locked: boolean,
  freeOnlyReason: string,
): string {
  const settled = fix.settled
  const hitOutcome = Boolean(settled && draft.outcome && settled.outcome === draft.outcome)
  const hitGoals = Boolean(settled && draft.goalsBand && settled.goalsBand === draft.goalsBand)
  const cardCls = `mp-card${settled ? (hitOutcome ? ' is-hit' : '') : draft.outcome ? ' is-picked' : ''}`
  const replayId = settled && game.matchHistory.some(r => r.id === fix.replayRecordId) ? fix.replayRecordId : undefined
  const review = !settled ? '' : replayId
    ? `<button type="button" class="btn small ghost" data-action="open-review" data-record="${esc(replayId)}">查看赛后复盘</button>`
    : `<details class="mp-card-actions"><summary>查看赛后复盘</summary>
        <p>${esc(fix.homeName)} ${settled.homeGoals} : ${settled.awayGoals} ${esc(fix.awayName)} · 总进球 ${settled.homeGoals + settled.awayGoals}</p>
        ${fix.scorers?.length ? `<p>进球球员 · ${fix.scorers.map(s => esc(s.name) + ' × ' + s.goals).join('、')}</p>` : ''}
      </details>`

  const formDots = (form: readonly ('W' | 'D' | 'L')[]) =>
    form.length
      ? `<span class="mp-form-dots">${form.map(r => `<i data-r="${r}">${r === 'W' ? '胜' : r === 'D' ? '平' : '负'}</i>`).join('')}</span>`
      : '<span class="muted small">暂无近况</span>'

  const outcomes: readonly MatchPredictionOutcome[] = ['home', 'draw', 'away']
  const bands: readonly MatchPredictionGoalsBand[] = ['0-1', '2-3', '4+']

  return `<article class="${cardCls}" data-mp-match="${esc(fix.matchId)}">
    <div class="mp-card-head">
      <span>${tag(worldTierLabel(fix.tier), fix.tier === 'champions' ? 'gold' : fix.tier === 'division1' ? 'info' : '')} 第 ${fix.round} 轮</span>
      <span>${settled ? (hitOutcome ? tag('胜平负命中', 'good') : draft.outcome ? tag('未命中', 'bad') : tag('未参与', '')) : esc(kickoffTimeLabel(fix.kickoffAt))}</span>
    </div>
    <div class="mp-matchup">
      <div class="mp-team">
        <span class="mp-team-id">${crest({ name: fix.homeName, color: fix.homeColor }, 20)}<b title="${esc(fix.homeName)}">${esc(fix.homeName)}</b></span>
        <span class="mp-team-meta">第 ${fix.homePos} 名 · 战力 ${fix.homeRank}</span>
        ${formDots(fix.homeForm)}
      </div>
      <div class="mp-vs">
        ${settled ? `<span class="mp-score">${settled.homeGoals} : ${settled.awayGoals}</span><small>${outcomeLabel(settled.outcome)}</small>` : '<span>VS</span><small>AI 焦点</small>'}
      </div>
      <div class="mp-team is-away">
        <span class="mp-team-id">${crest({ name: fix.awayName, color: fix.awayColor }, 20)}<b title="${esc(fix.awayName)}">${esc(fix.awayName)}</b></span>
        <span class="mp-team-meta">第 ${fix.awayPos} 名 · 战力 ${fix.awayRank}</span>
        ${formDots(fix.awayForm)}
      </div>
    </div>
    ${fix.envSummary ? `<div class="mp-env">${icon('weather', 13)}<span>${esc(fix.envSummary)}</span></div>` : ''}
    ${fix.briefing ? `<div class="mp-env">${icon('search', 13)}<span><b>球探简报</b> · ${esc(fix.briefing)}</span></div>` : ''}
    <div>
      <div class="mp-section-label"><span>必选 · 胜平负（1X2）</span><span class="muted">固定参考赔率</span></div>
      <div class="mp-1x2">
        ${outcomes.map((o) => {
          const isSel = draft.outcome === o
          const isCorr = Boolean(settled && settled.outcome === o)
          return `<button type="button" class="mp-odd-btn${isSel ? ' is-selected' : ''}${isCorr ? ' is-correct' : ''}" data-action="mp-pick-outcome" data-slate="${esc(slate.slateId)}" data-match="${esc(fix.matchId)}" data-outcome="${o}" ${locked ? 'disabled' : ''}>
            <span>${outcomeLabel(o)}</span>
            <b>${fix.odds[o].toFixed(2)}</b>
          </button>`
        }).join('')}
      </div>
    </div>
    <div>
      <div class="mp-section-label"><span>进阶 · 总进球区间（可选）</span><span class="muted">${settled && hitGoals ? '<span class="up">进球命中</span>' : '猜中另享加成'}</span></div>
      <div class="mp-chips">
        ${bands.map((b) => {
          const isSel = draft.goalsBand === b
          const isCorr = Boolean(settled && settled.goalsBand === b)
          const mult = PREDICTION_GOALS_BAND_MULTIPLIER[b]
          return `<button type="button" class="mp-chip${isSel ? ' is-selected' : ''}${isCorr ? ' is-correct' : ''}" data-action="mp-pick-goals" data-slate="${esc(slate.slateId)}" data-match="${esc(fix.matchId)}" data-band="${b}" ${locked ? 'disabled' : ''} title="金币档额外 +${Math.round(mult * 100)}% 注码；免费档 +${PREDICTION_FREE_GOALS_SHOP_POINTS} 商店点券">${goalsBandLabel(b)}</button>`
        }).join('')}
      </div>
    </div>
    <div>
      <div class="mp-section-label"><span>注码档位</span><span class="muted">${draft.stake > 0 ? `${draft.stake.toLocaleString()} 金币` : '0 成本参与'}</span></div>
      <div class="mp-chips">
        ${PREDICTION_STAKES.map((s, idx) => {
          const isSel = draft.stake === s
          const blocked = s > 0 && Boolean(freeOnlyReason)
          return `<button type="button" class="mp-chip${isSel ? ' is-selected' : ''}" data-action="mp-pick-stake" data-slate="${esc(slate.slateId)}" data-match="${esc(fix.matchId)}" data-stake="${s}" ${locked || blocked ? 'disabled' : ''} ${blocked ? `title="${esc(freeOnlyReason)}"` : ''}>${stakeLabel(s, idx)}</button>`
        }).join('')}
      </div>
    </div>
    ${review}
  </article>`
}

function renderSlateView(slates: readonly DailyPredictionSlate[], now: number): string {
  const slate = activeSlateForSlot(slates, cache.activeSlot, now)
  if (!slate) {
    return panel('暂无可预测场次', `<p class="hint pad">当前档期（${PREDICTION_SLOT_META[cache.activeSlot].label}）暂无未开球的纯 AI vs AI 联赛对阵，可能正处于休赛期或等待赛程刷新。可切换另一档期查看。</p>`, { flush: true })
  }
  const tier = game.season?.tier ?? 'division2'
  const eco = economyOf(game)
  const debtArrears = Math.max(0, Math.round(eco.transferDebtArrears ?? 0))
  const freeOnlyReason = (eco.ffpTaxArrears ?? 0) > 0 || debtArrears > 0 || (eco.wageArrears ?? 0) > 0
    ? '俱乐部存在未结清欠薪/欠税/欠款，当前仅可使用免费档'
    : ''
  const debtAvail = availableClubOperatingFunds(game)
  const debtTb = transferBudgetAvailable(game)
  const debtPayBanner = debtArrears > 0
    ? `<div class="banner warn" role="alert"><b>存在转会分期欠款 ${debtArrears.toLocaleString()}</b><span>还清后即可恢复金币档竞猜（${debtTb > 0 ? `可用资金 ${debtAvail.toLocaleString()}，含转会预算 ${debtTb.toLocaleString()} + 余额 ${eco.balance.toLocaleString()}` : `当前余额 ${eco.balance.toLocaleString()}`}）。</span><button type="button" class="btn small primary" data-action="pay-transfer-debt-arrears" ${debtAvail >= debtArrears ? '' : `disabled title="可用资金不足，还差 ${Math.max(0, debtArrears - debtAvail).toLocaleString()}"`}>一键还清分期</button></div>`
    : ''
  const existingTicket = game.predictions?.tickets.find(t => t.slateId === slate.slateId && t.seasonIndex === slate.seasonIndex)
  const locked = Boolean(slate.settledAt) || now >= slate.lockAt
  const drafts = draftMapFor(slate)

  const cardsHtml = slate.fixtures
    .map(fix => renderFixtureCard(slate, fix, drafts[fix.matchId] ?? { stake: 0 }, locked, freeOnlyReason))
    .join('')

  const selectedCount = slate.fixtures.filter(f => Boolean(drafts[f.matchId]?.outcome)).length
  const totalStake = slate.fixtures.reduce((s, f) => s + (drafts[f.matchId]?.outcome ? (drafts[f.matchId]?.stake ?? 0) : 0), 0)
  const estMaxPayout = slate.fixtures.reduce((sum, f) => {
    const d = drafts[f.matchId]
    if (!d?.outcome) return sum
    let line = d.stake > 0 ? Math.round(d.stake * f.odds[d.outcome]) : (PREDICTION_FREE_HIT_GOLD[tier] ?? 2_500)
    if (d.goalsBand && d.stake > 0) line += Math.round(d.stake * PREDICTION_GOALS_BAND_MULTIPLIER[d.goalsBand])
    return sum + line
  }, 0)
  const estSweepBonus = selectedCount >= 3
    ? (totalStake > 0 ? Math.round(estMaxPayout * PREDICTION_SWEEP_BONUS_RATE) : (PREDICTION_FREE_SWEEP_GOLD[tier] ?? 10_000))
    : 0

  const settledBanner = existingTicket?.settled
    ? `<div class="mp-result-banner">
        <div>
          ${tag('本期已结算', 'good')}
          <b>胜平负命中 ${existingTicket.settled.outcomeHits} / ${existingTicket.settled.totalPicked}</b>
          ${existingTicket.settled.goalsHits > 0 ? ` · 进球区间命中 <b>${existingTicket.settled.goalsHits}</b> 场` : ''}
          ${existingTicket.settled.perfectSweep ? ` · ${tag('完美预言家 6/6', 'gold')}` : existingTicket.settled.sweepHit ? ` · ${tag('三场全中 +30%', 'gold')}` : ''}
        </div>
        <div class="num-text">
          实得 <b class="up">+${(existingTicket.settled.payoutGold + existingTicket.settled.bonusGold).toLocaleString()}</b> 金币
          ${existingTicket.settled.bonusShopPoints > 0 ? ` · <b class="up">+${existingTicket.settled.bonusShopPoints}</b> 商店点券` : ''}
          ${(existingTicket.settled.bonusYouthRefreshTickets ?? 0) > 0 ? ` · +${existingTicket.settled.bonusYouthRefreshTickets} 青训招募刷新券` : ''}
        </div>
      </div>`
    : ''

  const statusText = slate.settledAt
    ? '本期已结算'
    : now >= slate.lockAt
      ? `已封盘 · 距开球 ${countdownText(Math.max(0, slate.kickoffAt - now))}`
      : `开盘中 · 距 ${PREDICTION_SLOT_META[slate.slot].lockText} 封盘还有 ${countdownText(Math.max(0, slate.lockAt - now))}`

  const checkoutHtml = `<div class="mp-checkout">
    <div class="mp-checkout-info">
      <span>${tag(PREDICTION_SLOT_META[slate.slot].label, slate.slot === 'day' ? 'info' : 'gold')} ${esc(statusText)}</span>
      <span>已选 <b class="num-text">${selectedCount} / ${slate.fixtures.length}</b> 场</span>
      <span>总注码 <b class="num-text">${totalStake.toLocaleString()}</b> 金币</span>
      <span>全中预计最高 <b class="num-text up">${(estMaxPayout + estSweepBonus).toLocaleString()}</b> 金币${selectedCount >= 3 && totalStake === 0 ? ` + ${PREDICTION_FREE_SWEEP_SHOP_POINTS} 点券` : ''}</span>
    </div>
    <button type="button" class="btn primary" data-action="mp-submit" data-slate="${esc(slate.slateId)}" ${locked || selectedCount === 0 || cache.submitting ? 'disabled' : ''}>
      ${cache.submitting ? '提交中…' : existingTicket ? (locked ? '已提交 · 已封盘' : '更新本期预测') : (locked ? '已封盘' : '提交本期预测')}
    </button>
  </div>`

  return `${debtPayBanner}${settledBanner}<div class="mp-cards">${cardsHtml}</div>${checkoutHtml}`
}

function renderLeaderboardView(): string {
  const lb = cache.leaderboard
  if (!isOnlineMode()) {
    return panel('全服神预测榜', '<p class="hint pad">联机模式下开放全服神预测榜，按累计命中数、三场全中次数与命中率实时排名。</p>', { flush: true })
  }
  if (!lb || !lb.entries.length) {
    return panel('全服神预测榜', '<p class="hint pad">尚无已结算的赛事预测记录，完成首期 14:00 或 22:00 结算后将在此展示排名。</p>', { flush: true })
  }
  const rows = lb.entries.map((r) => `<tr class="${r.isSelf ? 'is-own' : ''}">
    <td class="num strong">${r.rank}</td>
    <td><b>${esc(r.clubName)}</b>${r.isSelf ? ` ${tag('我', 'gold')}` : ''}</td>
    <td class="num">${r.outcomeHits} / ${r.totalPicks}</td>
    <td class="num up">${r.hitRate.toFixed(1)}%</td>
    <td class="num">${r.threeOfThreeCount}</td>
    <td class="num">${r.perfectSweepCount}</td>
    <td class="num">${r.bestFullStreak}</td>
  </tr>`).join('')
  return panel('全服神预测榜', `<div class="table-scroll"><table class="dt"><thead><tr>
    <th class="num">#</th><th>俱乐部</th><th class="num">胜平负命中</th><th class="num">命中率</th><th class="num">三场全中</th><th class="num">完美 6/6</th><th class="num">最佳连中</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`, { flush: true })
}

function renderHistoryView(): string {
  const tickets = game.predictions?.tickets ?? []
  if (!tickets.length) {
    return panel('我的预测记录', '<p class="hint pad">暂无历史预测记录。挑好白昼档（14:00）或夜场档（22:00）的 3 场焦点战，点击提交即可参与。</p>', { flush: true })
  }
  const rows = tickets.map((t) => {
    const stake = t.picks.reduce((s, p) => s + p.stake, 0)
    const status = t.settled
      ? `${t.settled.outcomeHits}/${t.settled.totalPicked} 命中${t.settled.perfectSweep ? ' · 完美 6/6' : t.settled.sweepHit ? ' · 三场全中' : ''}`
      : '待结算'
    const reward = t.settled
      ? `+${(t.settled.payoutGold + t.settled.bonusGold).toLocaleString()} 金币${t.settled.bonusShopPoints > 0 ? ` + ${t.settled.bonusShopPoints} 点券` : ''}${(t.settled.bonusYouthRefreshTickets ?? 0) > 0 ? ` + ${t.settled.bonusYouthRefreshTickets} 刷新券` : ''}`
      : '—'
    return `<tr>
      <td class="num">${esc(t.dateKey)}</td>
      <td>${tag(PREDICTION_SLOT_META[t.slot]?.shortLabel ?? t.slot, t.slot === 'day' ? 'info' : 'gold')}</td>
      <td class="num">${t.picks.length} 场</td>
      <td class="num">${stake > 0 ? stake.toLocaleString() : '免费档'}</td>
      <td>${esc(status)}</td>
      <td class="num ${t.settled && (t.settled.payoutGold + t.settled.bonusGold > 0) ? 'up' : 'muted'}">${esc(reward)}</td>
    </tr>`
  }).join('')
  return panel('我的预测记录（近 40 期）', `<div class="table-scroll"><table class="dt"><thead><tr>
    <th class="num">日期</th><th>档期</th><th class="num">场次</th><th class="num">总注码</th><th>结果</th><th class="num">结算收益</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`, { flush: true })
}

export function renderMatchPredictionScreen(): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const slates = currentSlates(now)
  const stats = ensurePlayerPredictions(game).stats
  const hitRate = stats.totalPicks > 0 ? `${((stats.outcomeHits / stats.totalPicks) * 100).toFixed(1)}%` : '—'

  const slotButtons = PREDICTION_SLOTS.map((slot) => {
    const meta = PREDICTION_SLOT_META[slot]
    const s = activeSlateForSlot(slates, slot, now)
    const stCls = !s ? '' : s.settledAt ? 'is-settled' : now >= s.lockAt ? 'is-locked' : 'is-open'
    const stText = !s ? '待开盘' : s.settledAt ? '已结算' : now >= s.lockAt ? '已封盘' : '开盘中'
    return `<button type="button" class="mp-slot-btn${cache.activeTab === 'slate' && cache.activeSlot === slot ? ' is-active' : ''}" data-action="mp-switch-slot" data-slot="${slot}">
      <span>${esc(meta.label)}</span>
      <span class="mp-slot-status ${stCls}">${stText}</span>
    </button>`
  }).join('')

  const body = cache.activeTab === 'leaderboard'
    ? renderLeaderboardView()
    : cache.activeTab === 'history'
      ? renderHistoryView()
      : renderSlateView(slates, now)

  const rulesHtml = panel('玩法规则与大满贯奖励', `<ul class="rule-list">
    <li>${icon('clock', 13)}每日固定 <b>2 期</b>：<b>白昼档（14:00 联赛，13:30 封盘）</b>与<b>夜场档（22:00 联赛，21:30 封盘）</b>，与联赛开球前 30 分钟锁阵同步；每期从冠联、精英、先锋各精选 1 场势均力敌的纯 AI vs AI 对阵（共 3 场/期）。</li>
    <li>${icon('coin', 13)}所有联赛每场均可选 <b>${PREDICTION_STAKES.map(stakeLabel).join(' / ')}</b>。免费档命中也能赢金币与商店点券，封盘前可随时修改预测与注码。</li>
    <li>${icon('star', 13)}单期 3 场胜平负全中触发 <b>三串一大满贯</b>（金币档额外 +${Math.round(PREDICTION_SWEEP_BONUS_RATE * 100)}% 回报，免费档额外 +${PREDICTION_FREE_SWEEP_SHOP_POINTS} 商店点券与保底金币）；3 场进球区间全中再奖 +${PREDICTION_GOALS_SWEEP_SHOP_POINTS} 点券；<b>胜平负 + 进球 6/6 全中</b>额外奖 +${PREDICTION_PERFECT_SWEEP_SHOP_POINTS} 点券、+1 青训招募刷新券并解锁称号「<b>绿茵预言家</b>」；累计 ${PREDICTION_MASTER_SWEEP_TARGET} 次三场全中解锁称号「<b>神机妙算</b>」。</li>
  </ul>`)

  return `
    <div class="mp-hero">
      <div class="mp-hero-left">
        <div class="mp-hero-title">
          ${tag(`S${game.season.index} 赛季活动`, 'gold')}
          <h1>每日赛事预测</h1>
          ${tag('每日 2 期 · 14:00 & 22:00', 'info')}
        </div>
        <p class="mp-hero-sub">纯 AI vs AI 势均力敌焦点战 · 双维度胜平负与进球区间预测 · 单期三场全中赢大满贯奖励</p>
      </div>
      ${isOnlineMode() ? `<button type="button" class="btn small ghost" data-action="mp-refresh">${icon('newgame', 13)}刷新题单</button>` : ''}
    </div>

    <div class="mp-stats-strip">
      <div class="mp-stat-tile"><span>胜平负命中 / 命中率</span><b class="num-text">${stats.outcomeHits} / ${stats.totalPicks} <small class="up">${hitRate}</small></b></div>
      <div class="mp-stat-tile"><span>三场全中（三串一）</span><b class="num-text">${stats.threeOfThreeCount} <small class="muted">/ ${PREDICTION_MASTER_SWEEP_TARGET} 称号</small></b></div>
      <div class="mp-stat-tile"><span>完美预言家（6/6）</span><b class="num-text">${stats.perfectSweepCount} 次</b></div>
      <div class="mp-stat-tile"><span>当前 / 最佳全中连胜</span><b class="num-text">${stats.currentFullStreak} / ${stats.bestFullStreak}</b></div>
    </div>

    <div class="mp-toolbar">
      <div class="mp-slot-tabs">${slotButtons}</div>
      <div class="seg" role="tablist" aria-label="赛事预测视图">
        <button type="button" class="${cache.activeTab === 'slate' ? 'active' : ''}" data-action="mp-switch-tab" data-tab="slate">本期竞猜</button>
        <button type="button" class="${cache.activeTab === 'leaderboard' ? 'active' : ''}" data-action="mp-switch-tab" data-tab="leaderboard">全服神预测榜</button>
        <button type="button" class="${cache.activeTab === 'history' ? 'active' : ''}" data-action="mp-switch-tab" data-tab="history">历史战绩</button>
      </div>
    </div>

    ${body}
    ${rulesHtml}
  `
}

/** 首页（总览）轻量赛事预测提醒条：仅 S7+ 展示。 */
export function renderHomePredictionStrip(): string {
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  if (!isMatchPredictionUnlocked(seasonIdx)) return ''
  const now = isOnlineMode() ? serverNow() : Date.now()
  const slates = currentSlates(now)
  const openSlate = PREDICTION_SLOTS
    .map(slot => activeSlateForSlot(slates, slot, now))
    .find(s => s && !s.settledAt && now < s.lockAt)
  if (!openSlate) return ''
  const ticket = game.predictions?.tickets.find(t => t.slateId === openSlate.slateId && t.seasonIndex === openSlate.seasonIndex)
  const meta = PREDICTION_SLOT_META[openSlate.slot]
  return `<div class="mp-home-strip">
    <div class="mp-home-strip-main">
      ${tag('每日赛事预测', 'gold')}
      <b>${esc(meta.label)}</b>
      <span>${ticket ? `已提交 ${ticket.picks.length} 场（封盘前可修改）` : `3 场 AI 焦点战已开盘 · 距 ${meta.lockText} 封盘还有 ${esc(countdownText(Math.max(0, openSlate.lockAt - now)))}`}</span>
    </div>
    <button type="button" class="btn small ${ticket ? 'ghost' : 'primary'}" data-nav="events">${ticket ? '查看预测' : '去预测'} ${icon('right', 12)}</button>
  </div>`
}

/** 处理每日赛事预测页所有按钮交互，返回 true 表示已消费该 action。 */
export async function handleMatchPredictionAction(
  action: string,
  el: HTMLElement,
  opts: { rerender: () => void; save: () => void; showNotice: (msg: string) => void },
): Promise<boolean> {
  if (!action.startsWith('mp-')) return false
  const now = isOnlineMode() ? serverNow() : Date.now()
  const slates = currentSlates(now)

  if (action === 'mp-refresh') {
    refreshPredictionsAsync(opts.rerender, true)
    return true
  }
  if (action === 'mp-switch-slot') {
    const slot = el.dataset.slot as PredictionSlotId
    if (slot === 'day' || slot === 'night') {
      cache.activeSlot = slot
      cache.activeTab = 'slate'
      opts.rerender()
    }
    return true
  }
  if (action === 'mp-switch-tab') {
    const tab = el.dataset.tab as PredictionViewTab
    if (tab === 'slate' || tab === 'leaderboard' || tab === 'history') {
      cache.activeTab = tab
      if (isOnlineMode() && tab === 'leaderboard') refreshPredictionsAsync(opts.rerender, false)
      opts.rerender()
    }
    return true
  }

  const slateId = el.dataset.slate ?? ''
  const matchId = el.dataset.match ?? ''
  const slate = slates.find(s => s.slateId === slateId)
  if (!slate) return true
  const drafts = draftMapFor(slate)

  if (action === 'mp-pick-outcome') {
    const outcome = el.dataset.outcome as MatchPredictionOutcome
    if (outcome === 'home' || outcome === 'draw' || outcome === 'away') {
      const cur = drafts[matchId] ?? { stake: 0 }
      drafts[matchId] = { ...cur, outcome: cur.outcome === outcome ? undefined : outcome }
      opts.rerender()
    }
    return true
  }
  if (action === 'mp-pick-goals') {
    const band = el.dataset.band as MatchPredictionGoalsBand
    if (band === '0-1' || band === '2-3' || band === '4+') {
      const cur = drafts[matchId] ?? { stake: 0 }
      drafts[matchId] = { ...cur, goalsBand: cur.goalsBand === band ? undefined : band }
      opts.rerender()
    }
    return true
  }
  if (action === 'mp-pick-stake') {
    const stake = Math.max(0, Math.round(Number(el.dataset.stake ?? 0)))
    const cur = drafts[matchId] ?? { stake: 0 }
    drafts[matchId] = { ...cur, stake }
    opts.rerender()
    return true
  }
  if (action === 'mp-submit') {
    const picks: PlayerPredictionPick[] = []
    for (const fix of slate.fixtures) {
      const d = drafts[fix.matchId]
      if (!d?.outcome) continue
      picks.push({
        matchId: fix.matchId,
        outcome: d.outcome,
        ...(d.goalsBand ? { goalsBand: d.goalsBand } : {}),
        stake: d.stake,
      })
    }
    if (!picks.length) {
      opts.showNotice('请至少选择 1 场比赛的胜平负结果')
      return true
    }
    if (isOnlineMode()) {
      if (cache.submitting) return true
      cache.submitting = true
      opts.rerender()
      try {
        const res = await submitPredictionOnline(slate.slateId, picks)
        cache.slates = res.slates
        cache.leaderboard = res.leaderboard
        cache.fetchedAt = serverNow()
        setGame(res.game)
        delete cache.drafts[slate.slateId]
        opts.showNotice(`已提交 ${PREDICTION_SLOT_META[slate.slot].label} 预测（${picks.length} 场）`)
      } catch (err) {
        opts.showNotice(err instanceof Error ? err.message : '提交预测失败，请稍后重试')
      } finally {
        cache.submitting = false
        opts.rerender()
      }
      return true
    }
    const outcome = validateAndSubmitPredictionTicket(game, slate, picks, now)
    if (!outcome.ok) {
      opts.showNotice(outcome.error)
      return true
    }
    delete cache.drafts[slate.slateId]
    opts.save()
    opts.showNotice(`已提交 ${PREDICTION_SLOT_META[slate.slot].label} 预测（${picks.length} 场）`)
    opts.rerender()
    return true
  }
  return false
}
