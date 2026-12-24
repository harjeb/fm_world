import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey } from '../../game/types.ts'
import {
  MAX_SCOUT_REPORTS,
  SCOUT_EXPEDITION_LEVELS,
  SCOUT_LEVELS,
  effectiveScoutFee,
  formatScoutDuration,
  scoutCeilingTierLabel,
  scoutExpeditionQuota,
  seedHiddenCeilingsFor,
  type ScoutExpeditionCandidate,
  type ScoutExpeditionPosition,
  type ScoutMainCeilingReport,
  type ScoutSource,
  type VisibleScoutExpedition,
  type VisibleScoutReport,
} from '../../game/scouting.ts'
import {
  leaguePositionSubjects,
  positionReferences,
  preferredRatingsWithReferences,
  scoutReportRatingBasis,
  type PositionReferences,
  type ScoutPoolBasis,
  type ScoutSubject,
} from '../../game/scout-rating.ts'
import { DETAILED_POSITION_LABELS, mainDetailedPosition } from '../../game/detailed-positions.ts'
import { ROLES } from '../../game/data/roles.ts'
import { personalHiddenCeilingsOf } from '../../game/hidden-ceilings.ts'
import { activeFacilityStage, analyticsBonusExpeditions, analyticsScoutFeeScale, economyOf } from '../../game/economy.ts'
import { transferWindowOpen } from '../../game/market.ts'
import { isMainAttr, mainAttrsFor } from '../../game/scale.ts'
import { isOnlineMode, serverNow } from '../../online.ts'
import { game, ui } from '../state.ts'
import { attrHeat, caHeat, countryLabel, icon, playerPositionBadge, staffAvatar, tag, traitLabel, findAnyPlayer } from '../components.ts'
import { attrLabel, countdownText, esc } from '../format.ts'
import { starRating } from '../stars.ts'
import { styleImprintTableTag } from '../style-imprint-view.ts'
import { hasTalentGrantAfter, renderTalentWatchLine } from '../talent-view.ts'

const sourceName: Record<ScoutSource, string> = { club: '球队', transfer: '转会', market: '自由市场' }
const EXPEDITION_POS_OPTIONS: readonly { id: ScoutExpeditionPosition; label: string }[] = [
  { id: 'ALL', label: '不限位置' },
  { id: 'GK', label: '门将 (GK)' },
  { id: 'DF', label: '后卫 (DF)' },
  { id: 'MF', label: '中场 (MF)' },
  { id: 'FW', label: '前锋 (FW)' },
]
const EXPEDITION_POS_LABEL: Record<ScoutExpeditionPosition, string> = {
  ALL: '不限位置',
  GK: '门将',
  DF: '后卫',
  MF: '中场',
  FW: '前锋',
}

/** 只使用传入的属性，球探报告不能从真实球员补回隐藏值。 */
export function renderRelativePositionRatings(
  subject: ScoutSubject,
  pool: readonly ScoutSubject[],
  references?: PositionReferences,
  basis: ScoutPoolBasis = 'current',
): string {
  const refs = references ?? positionReferences(pool, basis)
  const ratings = preferredRatingsWithReferences(subject, refs)
  const primary = mainDetailedPosition(subject)
  const ordered = primary
    ? [...ratings.filter((r) => r.position === primary), ...ratings.filter((r) => r.position !== primary)]
    : ratings
  const stars = ordered.length
    ? ordered.map((r, i) => {
        const prefix = primary
          ? r.position === primary
            ? '<strong>最佳位置（有联赛参照）：</strong>'
            : '兼任参考：'
          : i === 0
            ? '<strong>最佳位置（有联赛参照）：</strong>'
            : ''
        return `<div>${prefix}${esc(DETAILED_POSITION_LABELS[r.position])} ${esc(r.position)} ${starRating(r.stars, `${DETAILED_POSITION_LABELS[r.position]}位置能力`, true)} <span class="muted small">${esc(ROLES[r.role].label)} · 同位置 ${r.sampleSize} 人参照 · 百分位 ${r.percentile.toFixed(1)}%</span></div>`
      }).join('')
    : '—（联赛参照未就绪、该位置无人可踢或属性未知）'
  const heading = basis === 'base' ? '相对当前联赛（基础属性对比）：' : '相对当前联赛：'
  const hint = basis === 'base'
    ? '按原始未培养属性与当前联赛同位置球员的基础版本排名打星，3 星是中游水平，百分位越高越靠前。总 CA 不直接决定位置星级；没有可用参照的位置不打分。'
    : '按职责适配与熟练度在联赛同位置球员中的排名打星，3 星是中游水平，百分位越高越靠前。总 CA 不直接决定位置星级；没有可用参照的位置不打分。'
  return `<div class="scout-ratings">${heading}${stars}</div><p class="hint">${hint}</p>`
}

/** 渲染主属性基础上限与无加成参考峰值 CA（按球探等级梯度展示）。 */
export function renderScoutMainCeilings(ceilings: ScoutMainCeilingReport | undefined, gk: boolean): string {
  if (!ceilings) return ''
  const peakText =
    ceilings.mode === 'exact' && ceilings.peakCa !== undefined
      ? `<b>${ceilings.peakCa}</b>（精确基础峰值）`
      : ceilings.mode === 'approx' && ceilings.peakCa !== undefined
        ? `<b>≈ ${ceilings.peakCa}</b>（${ceilings.peakCaMin}–${ceilings.peakCaMax}）`
        : `<b>${ceilings.peakCaMin}–${ceilings.peakCaMax}</b>`

  if (ceilings.mode === 'ca_range' || !ceilings.attrs) {
    return `<div class="scout-ceilings"><div class="scout-ceilings-head"><span>基础满练参考峰值 CA：${peakText}</span><small class="muted">不含俱乐部/教练/突破加成 · 3–5 级球探可查看各主属性上限</small></div></div>`
  }

  const modeHint =
    ceilings.mode === 'exact'
      ? '主属性精确基础上限（不含俱乐部/教练/突破加成）'
      : ceilings.mode === 'approx'
        ? '主属性基础上限估值（±20，不含俱乐部/教练/突破加成）'
        : '主属性基础上限区间（±50，不含俱乐部/教练/突破加成）'

  const chips = mainAttrsFor(gk).map((key) => {
    const entry = ceilings.attrs?.[key]
    if (!entry) return ''
    const display =
      ceilings.mode === 'exact'
        ? attrHeat(entry.value)
        : ceilings.mode === 'approx'
          ? `≈ ${attrHeat(entry.value)}`
          : `<b>${entry.min}–${entry.max}</b>`
    return `<span class="scout-ceiling-chip">${esc(attrLabel(key))} ${display}</span>`
  }).join('')

  return `<div class="scout-ceilings">
    <div class="scout-ceilings-head">
      <span>基础满练参考峰值 CA：${peakText}</span>
      <small class="muted">${modeHint}</small>
    </div>
    <div class="scout-ceiling-grid">${chips}</div>
  </div>`
}

/** 旧报告没有保存上限时，从当前权威存档或真实球星种子补算；找不到原球员时逐项显示 —。 */
function hiddenCeilingsFor(playerId: string, stored?: Partial<Record<AttrKey, number>>): Partial<Record<AttrKey, number>> | undefined {
  const player = findAnyPlayer(playerId)
  const fallback = player ? personalHiddenCeilingsOf(player) : seedHiddenCeilingsFor(playerId)
  if (!stored) return fallback
  if (!fallback) return stored
  return { ...fallback, ...stored }
}

function hiddenCeilingValue(ceilings: Partial<Record<AttrKey, number>> | undefined, key: AttrKey): string {
  const value = ceilings?.[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** Render only information actually delivered by the server and whose deadline has passed. */
export function renderScoutReport(
  report: VisibleScoutReport,
  roster: readonly ScoutSubject[],
  now: number,
  references?: PositionReferences,
  baseReferences?: PositionReferences,
): string {
  const ready = Number.isFinite(now) && report.readyAt <= now && 'estimatedAttrs' in report && !!report.estimatedAttrs
  const targetPlayer = findAnyPlayer(report.playerId)
  const reportTalentWatch = report.talentWatch === true
  const watchHtml = renderTalentWatchLine(targetPlayer ?? (reportTalentWatch && 'positions' in report && report.positions
    ? {
        talentWatch: true,
        positions: report.positions,
        ...('detailedPositions' in report && report.detailedPositions ? { detailedPositions: report.detailedPositions } : {}),
        ...('primaryDetailedPosition' in report && report.primaryDetailedPosition ? { primaryDetailedPosition: report.primaryDetailedPosition } : {}),
      }
    : undefined))
  const staleHtml = ready && hasTalentGrantAfter(targetPlayer, report.readyAt)
    ? '<p class="hint talent-report-stale">报告后能力资料有更新</p>'
    : ''
  const imprint = report.styleImprint ? `<div class="imprint-line">${styleImprintTableTag({ styleImprint: report.styleImprint })}</div>` : ''
  const heading = `<b>${esc(report.playerName)}</b> · ${sourceName[report.source]}${report.clubId ? ` (${esc(report.clubId)})` : ''} · ${report.level}级 · ${esc(report.snapshotLabel)} · 发起于 ${esc(new Date(report.startedAt).toLocaleString())}${imprint}`
  const deleteButton = Number.isFinite(now) && report.readyAt <= now ? `<button class="btn small scout-delete" data-action="scout-delete" data-report="${esc(report.id)}">删除报告</button>` : ''
  if (!ready) return `<article class="scout-report">${heading}${watchHtml}${deleteButton}<p>考察中 / 等待报告刷新 · <span data-countdown-end="${report.readyAt}">${countdownText(Math.max(0, report.readyAt - now))}</span></p></article>`
  const attrs = report.estimatedAttrs
  const gk = 'isGk' in report && report.isGk === true
  const hidden = ALL_ATTRIBUTES.filter(key => !isMainAttr(key, gk) && (gk || !(GK_ATTRIBUTES as readonly string[]).includes(key)))
  const basis = scoutReportRatingBasis(report.source)
  const rating = 'positions' in report && report.positions
    ? renderRelativePositionRatings({
        attrs,
        positions: report.positions,
        detailedPositions: 'detailedPositions' in report ? report.detailedPositions : undefined,
        ...('primaryDetailedPosition' in report && report.primaryDetailedPosition ? { primaryDetailedPosition: report.primaryDetailedPosition } : {}),
      }, roster, basis === 'base' ? baseReferences : references, basis)
    : '<p>位置评分：—（数据不足）</p>'
  const ceilings = 'mainCeilings' in report ? renderScoutMainCeilings(report.mainCeilings, gk) : ''
  const potential = 'hiddenPotential' in report && report.hiddenPotential
    ? `<p class="scout-potential">无形天花板：<strong>${esc(report.hiddenPotential.label)}</strong>${report.hiddenPotential.strengths.length ? ` · 突出潜力：${report.hiddenPotential.strengths.map(k => esc(attrLabel(k))).join('、')}` : ''}${report.hiddenPotential.limits?.length ? ` · 相对短板：${report.hiddenPotential.limits.map(k => esc(attrLabel(k))).join('、')}` : ''}</p>`
    : ''
  const hiddenCeilings = hiddenCeilingsFor(report.playerId, 'hiddenCeilings' in report ? report.hiddenCeilings : undefined)
  const hiddenRows = hidden.map(key => `<span class="hidden-attr">${esc(attrLabel(key))}上限 <b>${hiddenCeilingValue(hiddenCeilings, key)}</b></span>`).join('')
  return `<article class="scout-report">${heading}${watchHtml}${deleteButton}<p>报告产生时间 ${esc(new Date(report.readyAt).toLocaleString())} · 估计属性有随机误差（±${SCOUT_LEVELS.find(x => x.level === report.level)?.maxError ?? '—'}）</p>${staleHtml}${ceilings}${potential}${rating}<div class="scout-attrs"><small class="muted">隐藏属性个人上限：</small>${hiddenRows}</div></article>`
}

export function renderScoutControls(playerId: string, source: ScoutSource, clubId?: string): string {
  const now = serverNow()
  const watchHtml = renderTalentWatchLine(findAnyPlayer(playerId))
  const reports = (game.scoutReports ?? []).filter(r => r.playerId === playerId && r.source === source && (r.clubId ?? '') === (clubId ?? '')).sort((a, b) => b.startedAt - a.startedAt)
  const pending = reports.some(r => r.readyAt > now)
  const pool = leaguePositionSubjects(game)
  const basis = scoutReportRatingBasis(source)
  const references = basis === 'current' ? positionReferences(pool, 'current') : undefined
  const baseReferences = basis === 'base' ? positionReferences(pool, 'base') : undefined
  return `<section class="scout-section">${watchHtml}<div class="staff-lead">${staffAvatar('scout', 38, '首席球探')}<div><h3>球探考察</h3><p class="hint">${source === 'club' ? '考察当前装备版本。' : '考察可购买的原始版本。'}4–5 级球探 30/15 分钟出报告（短于 60 分钟竞拍），可查看主属性基础上限；报告完成后还会显示每项隐藏属性个人上限，考察不保证签约成功。</p></div></div><div class="scout-controls"><label>球探等级 <select data-scout-level data-keep-value>${SCOUT_LEVELS.map(x => {
    const fee = effectiveScoutFee(game, x.fee)
    const disc = fee < x.fee ? '（8折）' : ''
    return `<option value="${x.level}">${x.level}级 · ${fee.toLocaleString()}${disc} · ${formatScoutDuration(x.minutes)} · 隐藏±${x.maxError} · ${scoutCeilingTierLabel(x)}</option>`
  }).join('')}</select></label><button class="btn small primary" data-action="scout-start" data-player="${esc(playerId)}" data-source="${source}"${clubId ? ` data-club="${esc(clubId)}"` : ''} ${pending ? 'disabled' : ''}>确认考察</button></div>${reports.map(r => renderScoutReport(r, pool, now, references, baseReferences)).join('')}</section>`
}

function renderExpeditionCandidate(
  expId: string,
  candidate: ScoutExpeditionCandidate,
  expired: boolean,
  pool: readonly ScoutSubject[],
  references: PositionReferences,
  snapshotAt?: number,
): string {
  const online = isOnlineMode()
  const canTrade = transferWindowOpen(game) && (!game.activeMatch || !!game.activeMatch.context.isLeague)
  const targetPlayer = findAnyPlayer(candidate.playerId)
  const candidateTalentWatch = candidate.talentWatch === true
  const watchHtml = renderTalentWatchLine(targetPlayer ?? (candidateTalentWatch
      ? {
          talentWatch: true,
          positions: candidate.positions,
          ...(candidate.detailedPositions ? { detailedPositions: candidate.detailedPositions } : {}),
          ...(candidate.primaryDetailedPosition ? { primaryDetailedPosition: candidate.primaryDetailedPosition } : {}),
        }
      : undefined))
  const staleHtml = typeof snapshotAt === 'number' && Number.isFinite(snapshotAt) && hasTalentGrantAfter(targetPlayer, snapshotAt)
    ? '<p class="hint talent-report-stale">报告后能力资料有更新</p>'
    : ''
  const hidden = ALL_ATTRIBUTES.filter((key) => !isMainAttr(key, candidate.isGk) && (candidate.isGk || !(GK_ATTRIBUTES as readonly string[]).includes(key)))
  const mainCurrent = mainAttrsFor(candidate.isGk)
    .map((key) => `<span class="scout-cur-chip">${esc(attrLabel(key))} ${attrHeat(candidate.estimatedAttrs[key])}</span>`)
    .join('')
  const rating = renderRelativePositionRatings(
    {
      attrs: candidate.estimatedAttrs,
      positions: candidate.positions,
      ...(candidate.detailedPositions ? { detailedPositions: candidate.detailedPositions } : {}),
      ...(candidate.primaryDetailedPosition ? { primaryDetailedPosition: candidate.primaryDetailedPosition } : {}),
    },
    pool,
    references,
    'base',
  )
  const potential = `<p class="scout-potential">无形天花板：<strong>${esc(candidate.hiddenPotential.label)}</strong>${candidate.hiddenPotential.strengths.length ? ` · 突出潜力：${candidate.hiddenPotential.strengths.map((k) => esc(attrLabel(k))).join('、')}` : ''}${candidate.hiddenPotential.limits?.length ? ` · 相对短板：${candidate.hiddenPotential.limits.map((k) => esc(attrLabel(k))).join('、')}` : ''}</p>`
  const hiddenCeilings = hiddenCeilingsFor(candidate.playerId, candidate.hiddenCeilings)
  const hiddenRows = hidden.map((key) => `<span class="hidden-attr">${esc(attrLabel(key))}上限 <b>${hiddenCeilingValue(hiddenCeilings, key)}</b></span>`).join('')
  const actionHtml = candidate.launchedAt
    ? tag(online ? '已引入市场并首拍' : '已底价签下', 'good')
    : expired
      ? '<button class="btn small" disabled>已过 12 小时查看期</button>'
      : online
        ? `<span class="scout-exp-launch-box"><input class="bid-input" type="number" min="${candidate.openingBid}" step="1" value="${candidate.openingBid}" data-exp-bid-amount aria-label="首拍出价"><button class="btn small primary" data-action="scout-expedition-launch" data-expedition="${esc(expId)}" data-player="${esc(candidate.playerId)}" ${canTrade ? '' : 'disabled title="转会窗关闭或比赛进行中"'}>发起公开首拍（免手续费）</button></span>`
        : `<button class="btn small primary" data-action="scout-expedition-launch" data-expedition="${esc(expId)}" data-player="${esc(candidate.playerId)}" ${canTrade ? '' : 'disabled title="转会窗关闭或比赛进行中"'}>引入市场并底价签下（${candidate.openingBid.toLocaleString()}）</button>`

  return `<div class="scout-exp-card" data-exp-candidate="${esc(candidate.playerId)}">
    <div class="scout-exp-card-head">
      <div class="scout-exp-identity">
        ${playerPositionBadge({ positions: candidate.positions, detailedPositions: candidate.detailedPositions, primaryDetailedPosition: candidate.primaryDetailedPosition })}
        <b>${esc(candidate.playerName)}</b>
        <small class="muted">${esc(candidate.enName)} · ${esc(countryLabel({ country: candidate.country }))} · ${candidate.age}岁 · 原始 CA ${caHeat(candidate.baseCa)}</small>
        ${candidate.traitId ? traitLabel(candidate.traitId, true) : ''}
      </div>
      <div class="scout-exp-action">
        <span class="muted small">${online ? '起拍价' : '底价'} <b>${candidate.openingBid.toLocaleString()}</b></span>
        ${actionHtml}
      </div>
    </div>
    ${watchHtml}${staleHtml}
    <div class="scout-exp-current"><small class="muted">当前原始主属性：</small>${mainCurrent}</div>
    ${renderScoutMainCeilings(candidate.mainCeilings, candidate.isGk)}
    ${potential}
    ${rating}
    <div class="scout-attrs"><small class="muted">隐藏属性个人上限：</small>${hiddenRows}</div>
  </div>`
}

export function renderScoutExpeditionCard(
  exp: VisibleScoutExpedition,
  pool: readonly ScoutSubject[],
  now: number,
  references?: PositionReferences,
): string {
  const ready = Number.isFinite(now) && exp.readyAt <= now && 'candidates' in exp && Array.isArray(exp.candidates)
  const expired = Number.isFinite(now) && now >= exp.expiresAt
  const heading = `<b>${exp.level}级外派</b> · 目标：${EXPEDITION_POS_LABEL[exp.position]} · 发起于 ${esc(new Date(exp.startedAt).toLocaleString())}`
  const deleteButton = Number.isFinite(now) && exp.readyAt <= now ? `<button class="btn small scout-delete" data-action="scout-expedition-delete" data-expedition="${esc(exp.id)}">删除记录</button>` : ''
  if (!ready) {
    return `<article class="scout-report scout-expedition-item">${heading}${deleteButton}<p>外派寻人中 / 等待返回 · <span data-countdown-end="${exp.readyAt}">${countdownText(Math.max(0, exp.readyAt - now))}</span></p></article>`
  }
  const refs = references ?? positionReferences(pool, 'base')
  const windowInfo = expired
    ? '<span class="muted small">已超过 12 小时查看期</span>'
    : `<span class="muted small">查看与发起首拍剩余 <b data-countdown-end="${exp.expiresAt}">${countdownText(Math.max(0, exp.expiresAt - now))}</b></span>`
  return `<article class="scout-report scout-expedition-item" data-key="${esc(exp.id)}">
    <div class="scout-exp-meta">${heading} · 发现 <b>${exp.candidates.length}</b> 名市场外候选 · ${windowInfo}${deleteButton}</div>
    <div class="scout-exp-list">${exp.candidates.map((c) => renderExpeditionCandidate(exp.id, c, expired, pool, refs, exp.readyAt)).join('')}</div>
  </article>`
}

const SCOUT_PAGE_SIZE = 5

function scoutPage<T extends { startedAt: number }>(records: readonly T[], kind: 'report' | 'expedition') {
  const key = kind === 'report' ? 'scoutReportPage' : 'scoutExpeditionPage'
  const pages = Math.max(1, Math.ceil(records.length / SCOUT_PAGE_SIZE))
  const page = Math.max(0, Math.min(ui[key], pages - 1))
  ui[key] = page
  const start = page * SCOUT_PAGE_SIZE
  const items = [...records].sort((a, b) => b.startedAt - a.startedAt).slice(start, start + SCOUT_PAGE_SIZE)
  const pager = pages <= 1 ? '' : `<nav class="pager" aria-label="${kind === 'report' ? '定点球探报告' : '球探外派记录'}翻页">
    <button class="btn small" data-action="scout-${kind}-page" data-page="${page - 1}" ${page === 0 ? 'disabled' : ''}>${icon('left', 13)}上一页</button>
    <span class="muted small">${page + 1} / ${pages}</span>
    <button class="btn small" data-action="scout-${kind}-page" data-page="${page + 1}" ${page === pages - 1 ? 'disabled' : ''}>下一页${icon('right', 13)}</button>
  </nav>`
  return { items, pager }
}

export function renderScoutPanel(): string {
  const now = serverNow()
  const { items: reports, pager: reportPager } = scoutPage(game.scoutReports ?? [], 'report')
  const { items: expeditions, pager: expeditionPager } = scoutPage(game.scoutExpeditions ?? [], 'expedition')
  const quota = scoutExpeditionQuota(game, now)
  const hasPendingExp = game.scoutExpeditions?.some((exp) => exp.readyAt > now)
  const eco = economyOf(game)
  const balance = eco.balance
  const labStage = activeFacilityStage(game, 'analytics')
  const labDiscount = analyticsScoutFeeScale(labStage) < 1
  const labBonusExp = analyticsBonusExpeditions(labStage) > 0
  const defaultExpLevel = balance >= 150_000 ? 5 : balance >= 80_000 ? 4 : 3
  const pool = leaguePositionSubjects(game)
  const references = reports.some(r => r.source === 'club' && r.readyAt <= now && 'estimatedAttrs' in r && !!r.estimatedAttrs)
    ? positionReferences(pool, 'current')
    : undefined
  const baseReferences = (reports.some(r => r.source !== 'club' && r.readyAt <= now && 'estimatedAttrs' in r && !!r.estimatedAttrs) ||
      expeditions.some(exp => exp.readyAt <= now && 'candidates' in exp && exp.candidates.length > 0))
    ? positionReferences(pool, 'base')
    : undefined
  const online = isOnlineMode()
  return `<section class="panel scout-panel">
    <div class="staff-lead">
      ${staffAvatar('scout', 42, '首席球探')}
      <div class="staff-lead-body">
        <h2>球探中心 <button class="btn small" data-action="scout-refresh">刷新报告</button></h2>
        <p class="hint">既可快速考察市场或别队球员的主属性上限（4–5 级 30/15 分钟），也可主动外派球探发掘<b>当前不在市场</b>的球星与后备池球员。</p>
      </div>
    </div>
    <div class="scout-expedition-box">
      <div class="scout-expedition-head">
        <h3>球探外派寻人（市场外发掘）</h3>
        ${tag(`今日剩余 ${quota.remaining} / ${quota.limit} 次`, quota.remaining > 0 ? 'gold' : '')}
        ${labDiscount ? tag(labBonusExp ? '实验室满级 · 8折 +1次/日' : '实验室 LV5 · 费用 8 折', 'info') : ''}
        <span class="muted small">00:00 刷新</span>
      </div>
      <p class="hint">${
        online
          ? '外派返回后 12 小时内仅你可见候选人的主属性上限报告；看中后点击「发起公开首拍」将他引入全服自由市场并占免手续费第一口出价（1 小时公开竞拍）。'
          : '外派返回后 12 小时内可查看市场外候选人的主属性上限报告；看中后可直接引入市场并按底价签下。'
      }</p>
      <div class="scout-controls scout-expedition-controls">
        <label>目标位置 <select data-scout-exp-pos data-keep-value>${EXPEDITION_POS_OPTIONS.map((opt) => `<option value="${opt.id}">${opt.label}</option>`).join('')}</select></label>
        <label>外派等级 <select data-scout-exp-level data-keep-value>${SCOUT_EXPEDITION_LEVELS.map((cfg) => {
          const scoutCfg = SCOUT_LEVELS.find((s) => s.level === cfg.level)!
          const fee = effectiveScoutFee(game, cfg.fee)
          const disc = fee < cfg.fee ? '（8折）' : ''
          return `<option value="${cfg.level}" ${cfg.level === defaultExpLevel ? 'selected' : ''}>${cfg.level}级 · ${fee.toLocaleString()}${disc} · ${formatScoutDuration(cfg.minutes)} · ${cfg.count}人 · ${scoutCeilingTierLabel(scoutCfg)}</option>`
        }).join('')}</select></label>
        <button class="btn small primary" data-action="scout-expedition-start" ${hasPendingExp || quota.remaining <= 0 ? 'disabled' : ''}>${
          hasPendingExp ? '外派进行中…' : quota.remaining <= 0 ? '今日次数已用完' : '派球探外派寻人'
        }</button>
      </div>
      ${expeditionPager}
      ${expeditions.length ? expeditions.map((exp) => renderScoutExpeditionCard(exp, pool, now, baseReferences)).join('') : '<p class="muted small" style="margin-top:8px">暂无外派记录。选好位置和球探等级即可出发寻找不在市场的潜力目标。</p>'}
      ${expeditionPager}
    </div>
    <div class="scout-reports-section">
      <h3>定点球探报告 <small class="muted">${game.scoutReports?.length ?? 0}/${MAX_SCOUT_REPORTS}</small></h3>
      <p class="hint">满额后请删除已完成报告再委托；删除不返费，可能结束该报告的市场暂留。</p>
      ${reportPager}
      ${reports.length ? reports.map(r => renderScoutReport(r, pool, now, references, baseReferences)).join('') : '<p class="muted">暂无球探报告。</p>'}
      ${reportPager}
    </div>
  </section>`
}
