import { careerPanel } from '../season-features.ts'
import type { AttrKey, Player } from '../../game/types.ts'
import { clubLook, loanBadge, youthBadge } from '../components.ts'
import { DISPLAY_POSITION_MIN } from '../../game/display-positions.ts'
import { isPromotedYouthGrowing, isYouthTrainee, youthCA, youthScoutBriefFor } from '../../game/youth.ts'
import { renderScoutDetail } from '../youth-scout.ts'
import { youthRatingSummary } from '../stars.ts'
import { ATTR_GROUPS } from '../../game/data/attributes.ts'
import { aiTransferOffers } from '../../game/market.ts'
import { equippedCard, playerCards, untrainedPlayer } from '../../game/cards.ts'
import { initialDisplayCA, mainAttrsFor } from '../../game/rating.ts'
import { MAIN_FIELD_ATTRS, MAIN_GK_ATTRS } from '../../game/scale.ts'
import { worldTransferTeams, type ClubPreview } from '../../game/world.ts'
import { conferenceLabel } from '../../game/data/world-clubs.ts'
import { aiTransferMarket, cachedPlayerCareer, isOnlineMode, marketState, onlineState, publicConfig, registrationClubs, serverNow } from '../../online.ts'
import { currentEnergy } from '../../game/energy.ts'
import { AUCTION_EXTEND_MS, auctionRaiseFee, bidFunding } from '../../game/auction.ts'
import { checkWageCapForAmount, checkWageCapForSigning, transferBudgetAvailable } from '../../game/board.ts'
import { previewClubSigning } from '../../game/market.ts'
import { computeBuyerTransferTax, releaseChance, seasonTransferSpendOf, sellerSquadError, SQUAD_STATUS_LABELS } from '../../game/transfer-rules.ts'
import { isPlayerNotForSale } from '../../game/transfers.ts'
import { isTsubasaPlayer } from '../../game/data/tsubasa-specials.ts'
import { isRetiringThisSeason } from '../../game/retirement.ts'
import { economyOf } from '../../game/economy.ts'
import { ownPlayerAnalyticsReport, type HiddenCeilingGrade } from '../../game/analytics-lab.ts'
import { SEASON_GOAL_LABELS, SQUAD_ROLE_LABELS, TIER_LABELS, negotiationDemands, negotiationTerms, type SeasonGoal, type SquadRole } from '../../game/negotiation.ts'
import { goalCriterionFor, goalCriterionText, goalSeasonFor } from '../../game/satisfaction-goals.ts'
import { CA_STOPS, attrBarHtml, attrBreakthroughBadge, attrHeadCell, attributeRadar, attrHeat, caHeat, cardName, cardRoute, cardRouteEffect, countryLabel, crest, eraLabel, findAnyPlayer, heatLegend, icon, injuryLabel, minorInjuryHealButton, mainAttrs, marketValueLabel, meter, playerPortrait, playerDisplayPositionSelect, playerPositionBadge, positionMap, primaryPosition, routeLabel, skillGroups, skillTag, tag, traitLabel } from '../components.ts'
import { attrLabel, esc, playerCA, trainingLogText } from '../format.ts'
import { game, ui } from '../state.ts'
import { fixtureTotals, isOwnPlayer } from '../../game/player-stats.ts'
import { aggregatePerformance } from '../../game/player-performance.ts'
import { APP_VERSION, CHANGELOG_RELEASES } from '../../game/changelog.ts'
import { chemistryPartners } from '../chemistry.ts'
import { caOf } from '../../game/ca.ts'
import { isPlayerAutoRenew } from '../../game/wages.ts'
import { caPayroll, ffpCardLockError, isFfpActive } from '../../game/ffp.ts'
import { evaluateStructuredOffer } from '../../game/transfer-negotiation.ts'
import { basePlayerMarketValue, valuationSeasonOf } from '../../game/pricing.ts'
import { comparisonCandidates, renderPlayerComparison } from './player-comparison.ts'
import { publicPlayerPanel } from '../club-view.ts'
import { renderPlayerPerformance } from './player-performance.ts'
import { renderRelativePositionRatings, renderScoutControls } from './scouting.ts'
import { leaguePositionSubjects } from '../../game/scout-rating.ts'
import { ageProfileOf } from '../../game/age-profile.ts'
import { appearanceSummaryText } from '../../game/appearance.ts'
import { STYLE_IMPRINT_SEASON } from '../../game/style-imprint.ts'
import { PLAYER_TEAM_ID, lineupLockState } from '../../game/season.ts'
import { renderStyleImprintPicker, styleImprintSummary } from '../style-imprint-view.ts'
import { playerBackJersey } from '../kit-showcase.ts'
import { hasPendingSatisfactionAttention, renderSatisfactionPanel } from '../satisfaction-view.ts'
import { fmRich } from '../fm-text.ts'
import { latestTalentHiddenDeltas, renderChiefScoutBriefing, renderDirectorMarketWatchLine, renderTalentGrantHistory, renderTalentWatchLine } from '../talent-view.ts'
import { resolveChiefScoutIntel } from '../../game/chief-scout-intel.ts'

const HIDDEN_GRADE_TONE: Record<HiddenCeilingGrade, string> = {
  ordinary: 'dim',
  solid: 'info',
  high: 'good',
  elite: 'gold',
}

const signedDelta = (value: number): string => `${value > 0 ? '+' : ''}${Number.isInteger(value) ? value : value.toFixed(1)}`

function renderOwnAnalyticsPanel(player: Player): string {
  const report = ownPlayerAnalyticsReport(game, player)
  if (!report) return ''
  const mainChips = report.mainAttrs.map((entry) => {
    const title = `当前 ${entry.current} · 基础上限 ${entry.baseCeiling} · 当前有效上限 ${entry.effectiveCeiling} · 已用上限加成 +${entry.usedBonus}/${report.maxTotalBonus} · 剩余可加成空间 +${entry.remainingBonusRoom}`
    const roomBadge = entry.remainingBonusRoom > 0
      ? `<small class="lab-room">+${entry.remainingBonusRoom}</small>`
      : `<small class="lab-room is-full">已满</small>`
    return `<span class="lab-chip" title="${esc(title)}"><span class="lab-attr-name">${esc(attrLabel(entry.key))}</span><b class="lab-cur">${entry.current}</b><span class="lab-sep">/</span>${attrHeat(entry.effectiveCeiling)}${roomBadge}</span>`
  }).join('')

  const hiddenDeltaByKey = new Map(latestTalentHiddenDeltas(player).map((entry) => [entry.key, entry.delta]))
  const deltaBadge = (key: AttrKey): string => {
    const delta = hiddenDeltaByKey.get(key)
    return delta === undefined ? '' : `<small class="lab-talent-delta">本次上限 ${signedDelta(delta)}</small>`
  }
  let hiddenHtml = ''
  if (report.hiddenMode === 'locked') {
    const changed = latestTalentHiddenDeltas(player)
    const changedHtml = changed.length
      ? `<div class="lab-subhead">本次觉醒（隐藏属性当前 / 本次个人上限增量）</div><div class="lab-chip-grid">${changed.map(({ key, delta }) => {
          const current = Math.round(player.attrs[key] ?? 0)
          return `<span class="lab-chip lab-hidden-chip tone-dim has-talent-delta" title="${esc(`当前 ${current} · 本次个人上限 ${signedDelta(delta)}`)}"><span class="lab-attr-name">${esc(attrLabel(key))}</span><b class="lab-cur">${current}</b><span class="lab-sep">/</span><small class="lab-talent-delta">本次上限 ${signedDelta(delta)}</small></span>`
        }).join('')}</div>`
      : ''
    hiddenHtml = `${changedHtml}<p class="hint lab-hidden-hint">运动科学实验室当前为 <b>LV${report.labLevel}</b>：升至 <b>LV2</b> 解锁 11 项隐藏属性个人上限分档，<b>LV3</b> 解锁 ±2 估值，<b>LV4</b> 解锁精确个人上限（26–40）。</p>`
  } else {
    const hiddenLabel =
      report.hiddenMode === 'exact'
        ? '隐藏属性（<b class="lab-legend-cur">当前</b> / 基础上限 → 有效上限 · LV4+ 精确值）'
        : report.hiddenMode === 'approx'
          ? '隐藏属性（<b class="lab-legend-cur">当前</b> / 个人上限估值 ±2 · 升级 LV4 解锁精确值）'
          : '隐藏属性（<b class="lab-legend-cur">当前</b> / 个人上限分档 · 升级 LV3 解锁 ±2 估值）'
    const hiddenChips = report.hiddenAttrs.map((entry) => {
      const tone = entry.grade ? HIDDEN_GRADE_TONE[entry.grade] : 'dim'
      const hasDelta = hiddenDeltaByKey.has(entry.key)
      const deltaHtml = deltaBadge(entry.key)
      const deltaTitle = hasDelta ? ` · 本次觉醒个人上限 ${signedDelta(hiddenDeltaByKey.get(entry.key)!)}` : ''
      if (report.hiddenMode === 'exact') {
        const hasBonus = !!(entry.effectiveCeiling && entry.baseCeiling && entry.effectiveCeiling > entry.baseCeiling)
        const capHtml = hasBonus
          ? `<span class="lab-cap"><span class="lab-cap-base">${entry.baseCeiling}</span><span class="lab-cap-arrow">→</span><b class="lab-cap-val">${entry.effectiveCeiling}</b></span>`
          : `<span class="lab-cap"><b class="lab-cap-val">${entry.baseCeiling}</b></span>`
        const title = `当前 ${entry.current} · 基础上限 ${entry.baseCeiling}${hasBonus ? ` · 含荣誉/教练联动有效上限 ${entry.effectiveCeiling}` : ''}${entry.gradeLabel ? ` · ${entry.gradeLabel}` : ''}${deltaTitle}`
        return `<span class="lab-chip lab-hidden-chip tone-${tone} ${hasDelta ? 'has-talent-delta' : ''}" title="${esc(title)}"><span class="lab-attr-name">${esc(attrLabel(entry.key))}</span><b class="lab-cur">${entry.current}</b><span class="lab-sep">/</span>${capHtml}${deltaHtml}</span>`
      }
      if (report.hiddenMode === 'approx') {
        const title = `当前 ${entry.current} · 个人上限估值 ≈${entry.est}（区间 ${entry.min}–${entry.max}）${entry.gradeLabel ? ` · ${entry.gradeLabel}` : ''}${deltaTitle}`
        return `<span class="lab-chip lab-hidden-chip tone-${tone} ${hasDelta ? 'has-talent-delta' : ''}" title="${esc(title)}"><span class="lab-attr-name">${esc(attrLabel(entry.key))}</span><b class="lab-cur">${entry.current}</b><span class="lab-sep">/</span><span class="lab-cap"><b class="lab-cap-val">≈${entry.est}</b><span class="lab-cap-range">(${entry.min}–${entry.max})</span></span>${deltaHtml}</span>`
      }
      const title = `当前 ${entry.current} · 个人上限分档 ${entry.gradeLabel ?? '—'}${deltaTitle}`
      return `<span class="lab-chip lab-hidden-chip tone-${tone} ${hasDelta ? 'has-talent-delta' : ''}" title="${esc(title)}"><span class="lab-attr-name">${esc(attrLabel(entry.key))}</span><b class="lab-cur">${entry.current}</b><span class="lab-sep">/</span><span class="lab-cap"><b class="lab-cap-val">${esc(entry.gradeLabel ?? '—')}</b></span>${deltaHtml}</span>`
    }).join('')
    hiddenHtml = `<div class="lab-subhead">${hiddenLabel}</div><div class="lab-chip-grid">${hiddenChips}</div>`
  }

  return `<section class="lab-ceilings" data-analytics-lab-level="${report.labLevel}">
    <div class="lab-ceilings-head">
      <div class="lab-ceilings-title">
        ${icon('analytics', 15)}
        <h3>运动科学实验室 · 球员上限评估</h3>
        ${tag(`LV${report.labLevel}`, report.labLevel >= 4 ? 'gold' : 'info')}
      </div>
      <div class="lab-peak-summary">
        <span>基础峰值 CA <b>${report.basePeakCa}</b></span>
        <span>当前有效峰值 CA <b>${report.effectivePeakCa}</b></span>
        <small class="muted">单项加成封顶 +${report.maxTotalBonus}</small>
      </div>
    </div>
    <div class="lab-subhead">主属性（<b class="lab-legend-cur">当前</b> / 当前有效上限 · 右标为剩余可突破/荣誉加成空间）</div>
    <div class="lab-chip-grid">${mainChips}</div>
    ${hiddenHtml}
  </section>`
}

function cardRows(player: Player): string {
  const cards = playerCards(game, player.id)
  const locked = game.activeMatch ? 'disabled title="比赛进行中不能换卡"' : ''
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const ffpActive = isFfpActive(seasonIdx, game.season.tier)
  const isGk = player.positions.GK > 0
  const curCa = caOf(player.attrs, isGk)
  const row = (id: string, name: string, sub: string, ca: number, active: boolean, lockMsg: string | null = null, rawCa?: number) => {
    const delta = ffpActive && !active && rawCa !== undefined ? caPayroll(rawCa, isGk) - caPayroll(curCa, isGk) : 0
    const hint = lockMsg
      ? ` <small class="down">${esc(lockMsg)}</small>`
      : ffpActive && !active && delta !== 0
        ? ` <small class="${delta > 0 ? 'down' : 'up'}">(FFP ${delta > 0 ? '+' : ''}${delta.toLocaleString()}/轮)</small>`
        : ''
    return `<div class="card-row ${active ? 'active' : ''}" data-key="${esc(id || 'base')}">
      <span class="card-row-name"><b>${esc(name)}${hint}</b><small>${esc(sub)}</small></span>
      <span class="card-row-ca">${caHeat(ca)}</span>
      ${active ? tag('已装备', 'solid') : `<button class="btn small" data-action="card-equip" data-player="${esc(player.id)}" data-card="${esc(id)}" ${lockMsg ? `disabled title="${esc(lockMsg)}"` : locked}>装备</button>`}
    </div>`
  }
  const baseCa = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
  return `<div class="card-rows">
    ${row('', '原始属性', '没有培养过的样子', initialDisplayCA(player), !player.equippedCardId, null, baseCa)}
    ${cards.map((card) => row(
      card.id,
      cardName(card),
      card.routeId ? `${cardRoute(card)} · ${cardRouteEffect(card)}` : cardRoute(card),
      playerCA(card),
      card.id === player.equippedCardId,
      ffpActive ? ffpCardLockError(game, player.id, card) : null,
      caOf(card.attrs, card.positions.GK > 0),
    )).join('')}
  </div>
  <p class="hint">换卡不影响体能和精力。${cards.length ? `<button class="link" data-nav="inventory">去库存比较 ${icon('right', 12)}</button>` : '培养一轮后这里会多一张卡。'}</p>`
}

/** 本赛季 / 生涯数据；门将展示扑救、失球、零封等门将统计；联机模式自动汇总球员在全服各效力球队的正式赛记录。 */
function statsBlock(player: Player): string {
  const gk = (player.positions?.GK ?? 0) > 0
  const own = isOwnPlayer(game, player.id)
  const online = isOnlineMode()
  const remoteCareer = online ? cachedPlayerCareer(player.id) : null
  const localTotals = own ? aggregatePerformance(game, player.id, ui.playerStatsTab, 'all') : null
  const remoteTotals = remoteCareer ? remoteCareer[ui.playerStatsTab].all : null
  const totals = own
    ? (remoteTotals && remoteTotals.appearances >= (localTotals?.appearances ?? 0) ? remoteTotals : localTotals)
    : remoteTotals
  const other = totals || gk ? null : fixtureTotals(game, player.id)
  const pct = (success: number | null, attempts: number | null) => success !== null && attempts !== null && attempts > 0 && success <= attempts ? `${Math.round(success / attempts * 100)}%` : '—'
  const perMatch = (value: number | null, matches: number) => value !== null && matches > 0 ? (value / matches).toFixed(2) : '—'
  const passPct = totals ? pct(totals.passesCompleted, totals.passes) : '—'
  const rows: [string, number | string][] = totals
    ? gk
      ? [
          ['出场', totals.appearances],
          ['零封', totals.coverage.goalsConceded ? totals.cleanSheets : '—'],
          ['扑救', totals.saves ?? '—'],
          ['失球', totals.goalsConceded ?? '—'],
          ['扑救成功率', pct(totals.saveRate.success, totals.saveRate.attempts)],
          ['场均扑救', perMatch(totals.saves, totals.coverage.saves)],
          ['场均失球', perMatch(totals.goalsConceded, totals.coverage.goalsConceded)],
          ['传球成功', passPct],
          ['出场分钟', Math.round(totals.minutes)],
        ]
      : [
          ['出场', totals.appearances], ['进球', totals.goals ?? '—'], ['助攻', totals.assists ?? '—'], ['每场进球', perMatch(totals.goals, totals.appearances)],
          ['射门', totals.shots ?? '—'], ['传球成功', passPct],
          ['抢断', totals.tackles ?? '—'], ['拦截', totals.interceptions ?? '—'], ['出场分钟', Math.round(totals.minutes)],
        ]
    : gk
      ? [
          ['出场', '—'], ['扑救', '—'], ['失球', '—'], ['零封', '—'],
        ]
      : [
          ['出场', '—'], ['进球', other!.goals], ['助攻', other!.assists],
        ]
  return `<section class="player-stats">
    <div class="stat-tabs">
      <button class="tab ${ui.playerStatsTab === 'season' ? 'active' : ''}" data-player-stats-tab="season">本赛季</button>
      ${own || online ? `<button class="tab ${ui.playerStatsTab === 'career' ? 'active' : ''}" data-player-stats-tab="career">${own && game.season.index >= 6 ? '职业生涯' : '生涯'}</button>` : ''}
    </div>
    ${own && game.season.index >= 6 && ui.playerStatsTab === 'career' ? careerPanel(game, player) + '<p class="hint">下方为保留战报的详细统计。</p>' : ''}
    <dl class="facts">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${own ? `<button type="button" class="btn small" data-action="chat-share-performance" data-player="${esc(player.id)}" data-period="${ui.playerStatsTab}" data-competition="all">发送${ui.playerStatsTab === 'career' ? '生涯' : '赛季'}数据到聊天</button>` : ''}
    ${totals ? (online ? '<p class="hint">已汇总该球员在全服各效力球队的正式赛（联赛 + 赛季杯赛）记录。</p>' : '') : gk ? '<p class="hint">别队门将未在赛程中记录完整扑救与失球数据；可在「球员表现」查看交手战报。</p>' : '<p class="hint">进球与助攻来自赛程记录；未记录完整出场次数。</p>'}
  </section>`
}

function detailNavigation(owned: boolean): string {
  const tabs = ([['profile', '球员档案'], ['performance', '球员表现'], ['chemistry', '队友默契'], ['compare', '球员对比']] as const).filter(([view]) => owned || view === 'profile' || view === 'performance')
  const active = tabs.find(([view]) => view === ui.playerDetailView)?.[0] ?? 'profile'
  return `<nav class="player-detail-nav" aria-label="球员详情页面">${tabs.map(([view, label]) => `<button type="button" data-player-detail-view="${view}" class="${active === view ? 'active' : ''}" aria-pressed="${active === view}">${label}</button>`).join('')}</nav>`
}

function displayPositionPicker(player: Player): string {
  return `<label class="field-inline profile-display-position"><span>显示位置</span>${playerDisplayPositionSelect(player)}</label><p class="hint">可选当前熟练度 ${DISPLAY_POSITION_MIN} 及以上的位置；仅改变显示，不调整阵容或实际熟练度。</p>`
}

/** 球员当前效力的俱乐部（用于详情页背面球衣）；自由球员、选秀包等找不到俱乐部时返回 undefined，不显示球衣。 */
function detailClubId(playerId: string, ownClub: boolean, transferClub?: string): string | undefined {
  if (ownClub) return PLAYER_TEAM_ID
  if (transferClub) return transferClub
  return game.aiTeams.find((team) => team.players.some((item) => item.id === playerId))?.id
}

export function renderDetailOverlay(): string {
  if (!ui.detailPlayerId) return ''
  const prospect = youthScoutBriefFor(game.youth, ui.detailPlayerId)
  if (prospect) return renderScoutDetail(prospect)
  // 联机转会名单以服务器报价为准；即使本赛区缓存里也有同一名球员，也不能显示过期的装备卡属性。
  const isBuyTab = ui.transferTab === 'ai' || ui.transferTab === 'radar'
  const offer = isOnlineMode() && ui.screen === 'transfer' && isBuyTab && !game.roster.some((item) => item.id === ui.detailPlayerId)
    ? aiTransferMarket.offers.find((item) => item.player.id === ui.detailPlayerId) : undefined
  const offered = offer?.player
  if (offered) return `<div class="overlay" data-action="close-detail"><div class="modal profile" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(offered.name)} 球员详情"><button class="modal-close" data-action="close-detail" aria-label="关闭">${icon('close', 16)}</button><div class="profile-id kit-show-offer-id">${playerPortrait(offered, 52)}<div><h1>${esc(offered.name)} <small>${esc(offered.enName)}</small></h1><p class="hint">转会预览：展示球员的原始属性，不含球员卡。</p>${renderTalentWatchLine(offered)}</div>${offer?.teamId ? playerBackJersey(offered, clubLook(offer.teamId)) : ''}</div>${publicPlayerPanel(offered)}${renderScoutControls(offered.id, 'transfer', offer!.teamId)}</div></div>`
  const source = findAnyPlayer(ui.detailPlayerId)
  if (!source) return ''
  const owned = game.roster.some((item) => item.id === source.id)
  // 在转会市场预览别人球队的球员时，展示实际能买到的原始球员，而不是不随转会转移的卡。
  const transferPreview = !owned && ui.screen === 'transfer'
  const player = transferPreview ? untrainedPlayer(source) : source
  const transferClub = transferPreview && isBuyTab ? aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) }).find(item => item.player.id === player.id)?.team.id : undefined
  const showsScoutControls = !owned && ui.screen === 'transfer' && (ui.transferTab === 'free' || Boolean(transferClub))
  const scoutIntel = resolveChiefScoutIntel(game)
  const watchHtml = showsScoutControls ? '' : renderTalentWatchLine(player)
  const directorWatchHtml = !owned && scoutIntel?.marketWatchIds.includes(player.id)
    ? renderDirectorMarketWatchLine(true, scoutIntel.stars)
    : ''
  const gk = player.positions.GK > 0
  const youthMember = ui.screen === 'youth' ? [...(game.youth?.members ?? []), ...(game.youth?.intake.candidates ?? [])].find(m => m.player.id === player.id) : undefined
  const detailOwned = owned && !youthMember
  const retiringThisSeason = isRetiringThisSeason(game, source) || isRetiringThisSeason(game, player)
  const playerNotForSale = detailOwned && isPlayerNotForSale(game, player.id)
  const inCampYouth = game.youth?.members.some((m) => m.player.id === player.id) && isYouthTrainee(player)
  const caBlock = youthMember ? youthRatingSummary(youthCA(player), youthMember.ceiling) : `<div class="big-ca"><span>${transferPreview ? '原始 CA' : 'CA'}</span><b>${caHeat(playerCA(player), 1)}</b><small>${transferPreview ? '转会不包含球员卡' : `原始 CA ${initialDisplayCA(player).toFixed(1)}`}</small></div>`
  const headHtml = (jersey = '') => `<header class="profile-head">
    <div class="profile-id">${playerPortrait(player, 56, { youth: !!youthMember })}${playerPositionBadge(player)}<div>
      <h1 class="profile-name-row">${esc(player.name)}${loanBadge(player)}${inCampYouth ? `<button type="button" class="youth-rename-btn" data-action="youth-rename" data-player="${esc(player.id)}" title="修改球员名字" aria-label="修改${esc(player.name)}的名字">${icon('edit', 14)}</button>` : ''}${youthBadge(player)}${playerNotForSale ? ` ${tag('非卖品', 'gold')}` : ''}${retiringThisSeason ? ` ${tag('本季末退役', 'bad')}` : ''} <small>${esc(player.enName)}</small></h1>
      <p class="muted">球员详情 · ${[countryLabel(player), player.era === 'random' ? '' : player.era, gk ? '门将' : '外场'].filter(Boolean).map(esc).join(' · ')}</p>
      ${watchHtml}
      ${directorWatchHtml}
    </div></div>
    ${jersey ? `<div class="kit-show-profile-side">${jersey}${caBlock}</div>` : caBlock}
  </header>`
  if (ui.playerDetailView === 'performance' || (detailOwned && ui.playerDetailView !== 'profile')) {
    let content: string
    if (ui.playerDetailView === 'chemistry') {
      content = chemistryPartners(player)
    } else if (ui.playerDetailView === 'performance') {
      content = renderPlayerPerformance(player, ui.playerPerformancePeriod, ui.playerPerformanceCompetition)
    } else {
      const candidates = comparisonCandidates()
      const opponent = candidates.find((candidate) => candidate.id === ui.playerCompareId)
      content = renderPlayerComparison(player, opponent, candidates, ui.playerCompareTab)
    }
    return `<div class="overlay" data-action="close-detail">
      <div class="modal profile player-analysis-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(player.name)} 球员详情">
        <button class="modal-close" data-action="close-detail" aria-label="关闭">${icon('close', 16)}</button>
        ${headHtml()}${detailNavigation(detailOwned)}${content}
      </div>
    </div>`
  }
  const clubId = detailClubId(player.id, owned || !!game.youth?.members.some((m) => m.player.id === player.id), transferClub)
  const head = headHtml(clubId ? playerBackJersey(player, clubLook(clubId)) : '')
  const session = owned ? game.training[player.id] : undefined
  const candidate = owned ? game.candidates[player.id] : undefined
  const injury = owned ? injuryLabel(player) : ''
  const worn = owned ? equippedCard(game, player) : undefined
  const attrGroups = ATTR_GROUPS.filter((group) => gk || group.name !== '门将').map((group) => {
    const keys = group.attrs.filter((key) => mainAttrsFor(gk).includes(key))
    if (keys.length === 0) return ''
    return `<div class="attr-group">
      <div class="attr-group-title">${group.name}</div>
      ${keys.map((key) => {
        return `<div class="attr-row with-bt"><span>${attrLabel(key)}</span>${attrBarHtml('attr-bar', key, player.attrs[key], gk)}${attrHeat(player.attrs[key])}${attrBreakthroughBadge(player, key)}</div>`
      }).join('')}
    </div>`
  }).join('')
  const ageInfo = ageProfileOf(player.age ?? 24, gk)
  const facts: [string, string][] = [
    ['年龄', `${player.age ?? 24} 岁 · ${esc(ageInfo.stageLabel)}`],
    ['年龄影响', fmRich(ageInfo.summary)],
    ['国籍', esc(countryLabel(player))],
    ['年代', esc(eraLabel(player.era))],
    ['惯用脚', esc(player.foot)],
    ['身高', `${player.height} cm`],
    ['3D 外观', esc(appearanceSummaryText(player))],
    ['特性', traitLabel(player.traitId)],
    ['当前属性', worn ? cardName(worn) : player.version === 0 ? '原始属性' : '培养过'],
    [owned && !isYouthTrainee(player) ? '动态身价' : '估值', marketValueLabel(player, true)],
  ]
  if (owned && isPromotedYouthGrowing(player, isOnlineMode() ? serverNow() : Date.now())) {
    facts.push(['青训成长', '仍按原定潜力每日成长中'])
  }
  if (player.contract) {
    facts.push(['合同至', `第 ${player.contract.expiresSeason} 赛季`], ['工资 / 轮', player.contract.wage.toLocaleString()])
    if (owned && !isYouthTrainee(player)) {
      facts.push(['到期自动续约', isPlayerAutoRenew(player) ? '已开启' : '已关闭'])
    }
  }
  const personality: [string, number][] = [
    ['职业素养', player.personality.professionalism],
    ['进取心', player.personality.ambition],
    ['适应力', player.personality.adaptability],
  ]
  const showSatisfaction = owned && !youthMember && !isYouthTrainee(player)
  const urgentSatisfaction = showSatisfaction && hasPendingSatisfactionAttention(player)
  return `
    <div class="overlay" data-action="close-detail">
      <div class="modal profile" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(player.name)} 球员详情">
        <button class="modal-close" data-action="close-detail" aria-label="关闭">${icon('close', 16)}</button>
        ${head}${detailNavigation(detailOwned)}
        ${!owned && ui.screen === 'transfer' && (ui.transferTab === 'free' || transferClub) ? renderScoutControls(player.id, ui.transferTab === 'free' ? 'market' : 'transfer', transferClub) : ''}
        ${urgentSatisfaction ? renderSatisfactionPanel(player, { urgent: true }) : ''}
        ${retiringThisSeason ? `<div class="banner bad">${icon('clock', 16)}<b>告别赛季 · 本赛季末退役</b><span>该球员已宣布将于第 ${game.season.index} 赛季结束后退役，本赛季内不可交易、外租、解约或续约。</span></div>` : ''}
        ${injury ? `<div class="banner bad">${icon('cross', 16)}<span>${injury}；带伤比赛能力下降 30%，不影响精力或培养。</span>${minorInjuryHealButton(player)}</div>` : ''}
        <div class="profile-grid">
          <section class="profile-col">
            <h3>主属性${owned ? `<small>${worn ? esc(cardName(worn)) : '原始属性'}</small>` : ''}</h3>
            ${attributeRadar(player)}
            ${attrGroups}
          </section>
          <section class="profile-col">
            <h3>位置熟练度</h3>
            ${owned ? displayPositionPicker(player) : ''}
            ${positionMap(player)}
            ${owned ? `<h3>位置星级</h3>${renderRelativePositionRatings(player, leaguePositionSubjects(game))}` : ''}
            <h3>特性与技能</h3>
            <div class="tag-row">${traitLabel(player.traitId, true)}${!player.styleImprint && (!detailOwned || game.season.index < STYLE_IMPRINT_SEASON) ? routeLabel(player.routeId ?? worn?.routeId) : ''}</div>
            ${skillGroups(player)}
            ${detailOwned && !isYouthTrainee(player) && game.season.index >= STYLE_IMPRINT_SEASON
              ? renderStyleImprintPicker(player, !!game.activeMatch || (isOnlineMode() && lineupLockState(game, serverNow()).locked)) : styleImprintSummary(player)}
          </section>
          <section class="profile-col">
            ${owned && !isYouthTrainee(player) ? `<h3>球员卡</h3>${cardRows(player)}` : ''}
            <h3>档案</h3>
            <dl class="facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
            ${statsBlock(player)}
            ${owned ? `<h3>状态</h3>
            <div class="profile-meters">
              <div><span>比赛体能</span>${meter(player.condition ?? 100)}</div>
              <div><span>训练精力</span>${meter(currentEnergy(player, serverNow()))}</div>
            </div>` : ''}
            ${showSatisfaction && !urgentSatisfaction ? renderSatisfactionPanel(player) : ''}
            <h3>性格</h3>
            <div class="profile-meters">${personality.map(([label, value]) => `<div><span>${label}</span><span class="meter-wrap"><span class="meter neutral"><i style="width:${Math.max(0, Math.min(100, value))}%"></i></span><span class="meter-value">${Math.round(value)}</span></span></div>`).join('')}</div>
            ${isYouthTrainee(player) ? `<p class="hint">在营青年通过青训页面培养基础能力；正式提拔后才能培养角色卡。</p><button class="btn wide" data-nav="youth">前往青训</button>` : owned ? (session || candidate
              ? `<div class="banner good compact split"><b>${candidate || session?.completed ? '培养出了新球员卡' : '正在培养'}</b><button class="btn primary small" data-action="open-training" data-player="${esc(player.id)}">查看培养</button></div>`
              : `<button class="btn primary wide" data-action="open-training" data-player="${esc(player.id)}">${icon('play', 14)}培养角色卡</button>`) : '<p class="hint">这名球员不在你的阵容中。</p>'}
            ${detailOwned && !isYouthTrainee(player) && !isTsubasaPlayer(player) ? `<button type="button" class="btn wide ${playerNotForSale ? '' : 'ghost'}" style="margin-top:8px" data-action="toggle-not-for-sale" data-player="${esc(player.id)}" title="${playerNotForSale ? '已设为非卖品，AI 不会对该球员报价；点击恢复接收报价' : '标记为非卖品后，AI 不会对该球员发起转会报价'}">${icon(playerNotForSale ? 'lock' : 'unlock', 14)}${playerNotForSale ? '已设为非卖品（点击取消）' : '设为非卖品（屏蔽 AI 报价）'}</button>` : ''}
            ${detailOwned && !isYouthTrainee(player) && player.contract?.clubId === 'player' && !retiringThisSeason ? (() => {
              const autoRenewOn = isPlayerAutoRenew(player)
              return `<button type="button" class="btn wide ${autoRenewOn ? '' : 'ghost'}" style="margin-top:8px" data-action="toggle-auto-renew" data-player="${esc(player.id)}" aria-pressed="${autoRenewOn}" title="${autoRenewOn ? '已开启：合同到期将按常规条件自动续约，且避免被 AI 博斯曼免签挖角；点击关闭' : '已关闭：合同到期后将进入自由市场；点击开启自动续约'}">${icon(autoRenewOn ? 'check' : 'clock', 14)}${autoRenewOn ? '到期自动续约：已开启（点击关闭）' : '到期自动续约：已关闭（点击开启）'}</button>`
            })() : ''}
          </section>
        </div>
        ${detailOwned && !isYouthTrainee(player) ? renderOwnAnalyticsPanel(player) : ''}
        ${detailOwned && !isYouthTrainee(player) ? renderChiefScoutBriefing(scoutIntel?.briefings[player.id]) : ''}
        ${renderTalentGrantHistory(player, { canSeeExactHiddenDelta: owned })}
        ${owned && player.history?.length ? `<section class="profile-history"><h3>${worn ? `${esc(cardName(worn))}的培养记录` : '培养记录'}</h3><div class="log compact">${player.history.slice(-8).reverse().map((entry) => `<div class="log-row"><div class="log-head"><b>${esc(entry.title)}</b></div><p>${esc(trainingLogText(entry, gk))}</p></div>`).join('')}</div></section>` : ''}
      </div>
    </div>
  `
}

export function renderAccountOverlay(): string {
  if (!ui.accountOpen) return ''
  const online = onlineState.status === 'online'
  const mode = publicConfig.registration
  const canRegister = mode === 'open' || mode === 'invite'
  const registering = ui.authMode === 'register' && canRegister
  const clubs = [...(registrationClubs ?? [])].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.name.localeCompare(b.name, 'zh-CN'))
  const selectedClub = clubs.find((club) => club.id === ui.registrationClubId)
  const registrationHint = mode === 'closed'
    ? '<p class="hint">本服务器已关闭注册，仅限已有账号登录。</p>'
    : mode === 'unknown'
      ? '<p class="hint">当前离线或服务器不可达，无法注册新账号；本地存档仍可正常游玩。</p>'
      : ''
  return `
    <div class="overlay" data-action="account-close">
      <div class="modal account-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="联机账号">
        <button class="modal-close" data-action="account-close" aria-label="关闭">${icon('close', 16)}</button>
        <div class="kicker">联机账号</div>
        <h1>${online ? '联机账号' : registering ? '注册账号' : '登录账号'}</h1>
        ${online ? `
          <div class="account-body" data-key="account-online">
            <p>当前账号：<b>${esc(onlineState.user?.username ?? '')}</b> · ${onlineState.error ? '存档同步失败' : onlineState.connected ? '实时同步中' : '正在重连服务器'}</p>
            ${onlineState.error ? `<p class="warn-text small">${esc(onlineState.error)}<br>刷新页面可重新读取服务器已保存的进度，未同步的修改可能丢失。</p>` : ''}
            <p class="hint">另一台设备保存后会自动同步到这里。超过 3 天未上线将由 AI 临时接管，连续 7 天未上线将自动清除教练账号并释放球队（保留球队进度供新教练接管）。</p>
            <div class="divider"></div>
            <section class="account-section" data-key="account-edit-form-${ui.accountEditNonce}">
              <h2>修改账号与密码</h2>
              <div class="form-row"><label for="account-current-password">当前密码</label><input id="account-current-password" type="password" autocomplete="current-password" placeholder="必填，用于验证身份" /></div>
              <div class="form-row"><label for="account-new-username">新用户名</label><input id="account-new-username" autocomplete="off" placeholder="留空不修改（2-24 位）" /></div>
              <div class="form-row"><label for="account-new-password">新密码</label><input id="account-new-password" type="password" autocomplete="new-password" placeholder="留空不修改（至少 6 位）" /></div>
              <div class="form-row"><label for="account-confirm-password">确认新密码</label><input id="account-confirm-password" type="password" autocomplete="new-password" placeholder="再次输入新密码" /></div>
              <p class="hint">无需退出登录，可只改用户名、只改密码或同时修改。改密码后其他设备的登录将自动失效；AI 令牌不受影响。</p>
              ${ui.accountEditError ? `<p class="warn-text small" role="alert">${esc(ui.accountEditError)}</p>` : ''}
              <div class="btn-row">
                <button class="btn primary" data-action="account-credentials-submit" ${ui.accountEditBusy ? 'disabled' : ''}>${ui.accountEditBusy ? '保存中…' : '保存修改'}</button>
              </div>
            </section>
            <div class="divider"></div>
            <div class="btn-row"><button class="btn" data-action="agent-token">复制给 AI（令牌 + 文档 + 简介）</button><button class="btn ghost" data-action="agent-revoke">重置令牌</button></div>
            <p class="hint">复制的内容包含 fm_... 令牌、API 文档链接和游戏简介，直接粘贴给能发 HTTP 请求的 AI（Claude / ChatGPT / Cursor），或把令牌填进 MCP 配置；不需要给账号密码。令牌可随时重置。</p>
            <div class="btn-row"><button class="btn ghost" data-action="account-logout">退出登录</button><button class="btn" data-action="account-close">关闭</button></div>
          </div>
        ` : `
          <p class="hint">登录后存档保存到服务器，并用 SSE 在多个页面/设备间同步。离线时仍可玩本地存档。</p>
          <div class="form-row"><label for="account-username">用户名</label><input id="account-username" autocomplete="username" placeholder="2-24 位" /></div>
          <div class="form-row"><label for="account-password">密码</label><input id="account-password" type="password" autocomplete="${registering ? 'new-password' : 'current-password'}" placeholder="至少 6 位" /></div>
          ${registering && mode === 'invite' ? '<div class="form-row"><label for="account-invite">邀请码</label><input id="account-invite" autocomplete="off" placeholder="向管理员索取" /></div>' : ''}
          ${registering ? `
            <div class="form-row"><label for="account-club">执教球队</label><select id="account-club">
              <option value="">${registrationClubs === null ? '正在加载球队…' : clubs.length ? '请选择一支可接管的先锋联赛球队' : '暂无空缺球队'}</option>
              ${clubs.map((club) => `<option value="${esc(club.id)}" ${selectedClub?.id === club.id ? 'selected' : ''}>${esc(club.name)} · ${esc(club.tier === 'champions' ? '冠军联赛' : club.tier === 'division1' ? (club.conference ? `精英联赛 · ${conferenceLabel(club.conference, 'division1')}` : '精英联赛') : conferenceLabel(club.conference))} · RANK ${club.rating ?? '—'}</option>`).join('')}
            </select></div>
            ${selectedClub ? `<p class="hint">${[...selectedClub.players].sort((a, b) => b.ca - a.ca).slice(0, 3).map((player) => `${playerPositionBadge(player)} ${esc(player.name)} · CA ${player.ca.toFixed(0)}`).join(' / ')}</p>` : ''}
            <div class="banner warn compact"><b>活跃度与接管提示：</b>连续超过 <b>3 天</b>未上线，球队将由 AI 临时接管（最多接管至满 1 周）；连续 <b>7 天</b>未上线将<b>自动清理教练账号并释放球队席位</b>（恢复原队名，保留球队阵容与进度供新教练接手）。</div>
            <p class="hint">球队在注册时确定，注册后不允许换队。联赛每天固定 6 轮（北京时间 02/06/10/14/18/22 点）。</p>
            <button class="btn ghost small" data-action="registration-clubs-refresh">刷新球队列表</button>
          ` : ''}
          ${registering && publicConfig.turnstileSiteKey ? '<div class="turnstile-slot" id="turnstile-slot" data-morph-skip></div>' : ''}
          ${registrationHint}
          ${ui.accountAuthError || onlineState.error ? `<p class="warn-text small" role="alert">${esc(ui.accountAuthError || onlineState.error)}</p>` : ''}
          <div class="btn-row">
            <button class="btn primary" data-action="account-submit" ${ui.accountBusy ? 'disabled' : ''}>${ui.accountBusy ? (registering ? '注册中…' : '登录中…') : registering ? '确认球队并注册' : '登录'}</button>
            ${canRegister ? `<button class="btn" data-action="account-mode" ${ui.accountBusy ? 'disabled' : ''}>${registering ? '已有账号，去登录' : '没有账号，去注册'}</button>` : ''}
          </div>
        `}
      </div>
    </div>
  `
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

function startersOf(club: ClubPreview): Player[] {
  return club.lineup.starters.flatMap((starter) => club.roster.filter((player) => player.id === starter.playerId))
}

const startersCA = (club: ClubPreview) => average(startersOf(club).map(playerCA))

function pickTable(club: ClubPreview, players: Player[], gk: boolean): string {
  if (players.length === 0) return ''
  const starters = new Set(club.lineup.starters.map((starter) => starter.playerId))
  const bench = new Set(club.lineup.bench)
  const rank = (player: Player) => (starters.has(player.id) ? 0 : bench.has(player.id) ? 1 : 2)
  const sorted = [...players].sort((a, b) => rank(a) - rank(b) || playerCA(b) - playerCA(a))
  const rows = sorted.map((player) => {
    const skills = player.skills.map((skill) => skillTag(player, skill)).join('')
    const status = starters.has(player.id) ? tag('首发', 'good') : bench.has(player.id) ? tag('替补') : '<span class="muted small">预备</span>'
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      <td class="name-cell"><b class="pick-player">${esc(player.name)}</b>${player.era === 'random' ? '' : tag('招牌', 'gold')}<small>${esc(player.enName)}</small></td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(playerCA(player))}</td>
      ${mainAttrs(player).map((key) => `<td class="num">${attrHeat(player.attrs[key])}</td>`).join('')}
      <td>${status}</td>
      <td><span class="tag-row">${traitLabel(player.traitId, true)}${skills}</span></td>
    </tr>`
  }).join('')
  return `<div class="table-scroll"><table class="dt pick-table">
    <thead><tr><th>${gk ? '门将' : '位置'}</th><th>球员</th><th class="num">龄</th><th class="num">CA</th>${(gk ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS).map((key) => `<th class="num">${attrHeadCell(key)}</th>`).join('')}<th></th><th>特性与技能</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`
}

function pickDetail(club: ClubPreview): string {
  const keepers = club.roster.filter((player) => primaryPosition(player) === 'GK')
  const outfield = club.roster.filter((player) => primaryPosition(player) !== 'GK')
  return `<div class="pick-detail">
    <div class="pick-head">
      ${crest({ name: club.name, color: club.color }, 34)}
      <div class="pick-title"><b>${esc(club.name)}</b>${club.enName ? `<small>${esc(club.enName)}</small>` : ''}</div>
    </div>
    <dl class="pick-facts">
      <div><dt>首发平均 CA</dt><dd>${caHeat(startersCA(club))}</dd></div>
      <div><dt>全队平均 CA</dt><dd>${caHeat(average(club.roster.map(playerCA)))}</dd></div>
      <div><dt>平均年龄</dt><dd>${average(club.roster.map((player) => player.age ?? 24)).toFixed(1)}</dd></div>
      <div><dt>阵型</dt><dd>${esc(club.formationId)}</dd></div>
      <div><dt>人数</dt><dd>${club.roster.length}</dd></div>
    </dl>
    ${heatLegend('CA', CA_STOPS)}
    ${pickTable(club, outfield, false)}
    ${pickTable(club, keepers, true)}
  </div>`
}

/** 新游戏选队：替代原先的 confirm + prompt，只有确认时才覆盖存档。看到的就是开局的真实名单。 */
export function renderNewGameOverlay(): string {
  if (!ui.newGameOpen) return ''
  const picks = ui.newGamePreview?.clubs ?? []
  const selected = picks.find((club) => club.id === ui.newGameClubId) ?? picks[0] ?? null
  const column = (conference: 'north' | 'south', label: string) => `<div class="pick-column">
    <h3>${label}</h3>
    <div class="pick-grid">${picks.filter((club) => club.conference === conference).sort((a, b) => startersCA(b) - startersCA(a)).map((club) => `<button class="pick-club ${club.id === selected?.id ? 'active' : ''}" data-action="newgame-pick" data-club="${esc(club.id)}" data-key="${esc(club.id)}">${crest({ name: club.name, color: club.color }, 22)}<span class="pick-club-name"><b>${esc(club.name)}</b>${club.enName ? `<small>${esc(club.enName)}</small>` : ''}</span><span class="pick-club-ca">${caHeat(startersCA(club))}</span></button>`).join('')}</div>
  </div>`
  const required = ui.newGameRequired
  return `
    <div class="overlay" ${required ? '' : 'data-action="newgame-close"'}>
      <div class="modal newgame-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="开始新游戏">
        ${required ? '' : `<button class="modal-close" data-action="newgame-close" aria-label="关闭">${icon('close', 16)}</button>`}
        <div class="kicker">${required ? '离线模式' : '开始新游戏'}</div>
        <h1>选择要接管的先锋联赛球队</h1>
        ${required ? '' : `<div class="banner bad compact">${icon('alert', 15)}<span>开始新游戏会覆盖当前存档，无法撤销。</span></div>`}
        <div class="pick-layout">
          <div class="pick-list">${column('north', '北区')}${column('south', '南区')}</div>
          ${selected ? pickDetail(selected) : ''}
        </div>
        <div class="btn-row modal-actions">
          ${required ? '' : '<button class="btn" data-action="newgame-close">取消</button>'}
          <button class="btn primary" data-action="newgame-confirm" ${selected ? '' : 'disabled'}>${selected ? `接管${esc(selected.name)}${required ? '并开始' : '，覆盖存档并开始'}` : required ? '开始' : '覆盖存档并开始'}</button>
        </div>
      </div>
    </div>
  `
}

/**
 * 球员谈判：他会问你赛季目标和队内位置，也可能直说要去的球队或要求的联赛级别。
 * 报价越高成功率越高，但级别/下家这种硬条件光靠钱很难抹平。
 */
export function renderNegotiationOverlay(): string {
  const draft = ui.negotiation
  if (!draft) return ''
  const quote = draft.kind === 'club' && isOnlineMode() ? aiTransferMarket.offers.find((item) => item.teamId === draft.clubId && item.player.id === draft.playerId) : undefined
  if (draft.kind === 'club' && isOnlineMode() && !quote && !draft.session) {
    return `<div class="overlay" data-action="nego-cancel"><div class="modal nego-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="球员谈判"><p>球员已不在转会名单，请刷新后重试。</p><button class="btn" data-action="nego-cancel">关闭</button></div></div>`
  }
  const sourcePlayer = findAnyPlayer(draft.playerId)
    ?? (draft.kind === 'bid' ? marketState.auctions.find((item) => item.playerId === draft.playerId)?.listing?.player : undefined)
    ?? ((draft.kind === 'club' || draft.kind === 'pre-contract') && !quote && draft.clubId
      ? worldTransferTeams(game).find((team) => team.id === draft.clubId)?.players.find((item) => item.id === draft.playerId)
      : undefined)
  const fullPlayer = sourcePlayer ? untrainedPlayer(sourcePlayer) : undefined
  const player = quote?.player ?? fullPlayer
  if (!player) return ''
  const demands = draft.agentIntel?.demands ?? quote?.demands ?? negotiationDemands(game, fullPlayer!)
  const tier = game.season.tier ?? 'division2'
  const session = draft.session
  const stage: 'club' | 'player' = draft.kind === 'club'
    ? (session?.stage === 'player' || session?.stage === 'agreed' ? 'player' : 'club')
    : 'player'

  const seller = (draft.kind === 'club' || draft.kind === 'pre-contract') && draft.clubId
    ? worldTransferTeams(game).find((team) => team.id === draft.clubId)
    : undefined

  const upfront = draft.upfront ?? draft.offer
  const instTotal = draft.installmentsTotal ?? 0
  const sellOnPct = draft.sellOnPct ?? 0
  const swapIds = draft.swapIds ?? []
  const evaluated = draft.kind === 'club' && stage === 'club'
    ? evaluateStructuredOffer({
        game,
        targetTeam: seller,
        targetPlayer: fullPlayer,
        offer: {
          upfront,
          ...(instTotal > 0 ? { installments: { seasons: 2, total: instTotal } } : {}),
          ...(sellOnPct > 0 ? { sellOnProfitPct: sellOnPct } : {}),
          ...(swapIds.length ? { swapPlayerIds: swapIds } : {}),
        },
        wantedPositions: draft.clubIntel?.wantedPositions ?? session?.wantedPositions,
        baseTargetValue: draft.value,
        targetAge: player.age,
        targetPrimaryPos: primaryPosition(player),
        weakestBaseCaByPos: draft.clubIntel?.weakestBaseCaByPos,
      })
    : null

  const offeredWage = draft.wage ?? demands.expectedWage
  const offeredSigningFee = draft.signingFee ?? demands.expectedSigningFee
  const offeredClause = draft.releaseClause
  const offeredYears = draft.years ?? 3
  const effectiveClubOffer = evaluated?.valid ? evaluated.effectiveValue : upfront
  const baseClubAsking = session?.reservationPrice ?? draft.clubIntel?.terms.asking ?? quote?.asking ?? draft.asking
  const effectiveAsking = stage === 'club' && evaluated?.valid && evaluated.swapWaivesDepthShortage && draft.clubIntel?.askingWithSwapWaiver != null
    ? draft.clubIntel.askingWithSwapWaiver
    : baseClubAsking
  const termsAsking = draft.kind === 'pre-contract' ? draft.value : Math.max(1, effectiveAsking || draft.value)
  const terms = negotiationTerms({
    demands,
    value: draft.value,
    asking: termsAsking,
    // 个人条款达标预览以俱乐部阶段达成底价为前提；俱乐部出价是否达标由下方 clubAccepted 独立校验。
    offer: draft.kind === 'club' ? termsAsking : Math.max(1, effectiveClubOffer || draft.offer),
    answers: { goal: draft.goal, role: draft.role, wage: offeredWage, signingFee: offeredSigningFee, releaseClause: offeredClause, years: offeredYears },
    clubTier: tier,
    clubId: 'player',
  })

  const swapOnly = Boolean(quote?.swapOnly || draft.clubIntel?.swapOnly)
  const clubTermsForChance = quote ? { ...quote.terms, asking: effectiveAsking } : draft.clubIntel ? { ...draft.clubIntel.terms, asking: effectiveAsking } : undefined
  let clubBlocked: string | null = quote?.blocked ?? (draft.clubIntel?.stance === 'not-for-sale' ? draft.clubIntel.stanceLabel : null)
  if (swapOnly && stage === 'club') {
    if (evaluated?.valid && evaluated.acceptedSwaps.length > 0) {
      if (seller && fullPlayer) {
        clubBlocked = sellerSquadError(seller, fullPlayer, undefined, game, evaluated.acceptedSwaps)
      } else if (player.positions.GK > 0 && !evaluated.acceptedSwaps.some((p) => p.positions.GK > 0)) {
        clubBlocked = '互换门将后对方门将仍不足 2 人，请选择一名门将互换'
      } else {
        clubBlocked = null
      }
    } else if (!clubBlocked) {
      clubBlocked = '对方阵容已触底，必须附带同位/升级互换球员才可谈判'
    }
  }
  const clubChance = clubTermsForChance && !clubBlocked ? releaseChance(clubTermsForChance, effectiveClubOffer) : 0
  const clubPreview = clubTermsForChance
    ? { value: clubTermsForChance.value, club: { ...clubTermsForChance, blocked: clubBlocked, chance: clubChance }, player: { chance: terms.chance }, chance: clubChance * terms.chance }
    : seller && fullPlayer ? previewClubSigning(game, seller, fullPlayer, effectiveClubOffer, { goal: draft.goal, role: draft.role }) : undefined
  const chance = Math.round((stage === 'club' ? (clubPreview?.club.chance ?? 0) : terms.chance) * 1000) / 10

  const clubNameOf = (id: string) => game.world?.clubs.find((club) => club.id === id)?.name ?? game.aiTeams.find((team) => team.id === id)?.name ?? id
  const source = draft.kind === 'free'
    ? '自由球员'
    : draft.kind === 'bid'
      ? '全服竞拍（0手续费 · 支持代理封顶）'
      : draft.kind === 'pre-contract'
        ? 'R20+ 博斯曼免签预签（0 转会费）'
        : `两阶段谈判 · ${quote?.teamName ?? clubNameOf(draft.clubId ?? '')}`

  const goalButtons = (Object.keys(SEASON_GOAL_LABELS) as SeasonGoal[]).map((goal) => {
    const survivalDisabled = tier === 'division2' && goal === 'survival'
    const tip = survivalDisabled
      ? '先锋联赛无降级，请选择明确名次目标'
      : goalCriterionText(goalCriterionFor(goal, game.season.tier ?? null, game.season.table.length || 20))
    return `<button class="btn small ${draft.goal === goal ? 'primary' : 'ghost'}" data-action="nego-goal" data-goal="${goal}"${survivalDisabled ? ' disabled' : ''} title="${esc(tip)}">${SEASON_GOAL_LABELS[goal]}</button>`
  }).join('')
  const remainingLeagueMatches = game.season.fixtures?.filter(fixture => fixture.isPlayer && !fixture.played).length ?? 38
  const goalSeason = goalSeasonFor(remainingLeagueMatches, game.season.index)
  const activeGoal = tier === 'division2' && draft.goal === 'survival' ? 'top-half' : draft.goal
  const goalCondition = goalCriterionText(goalCriterionFor(activeGoal, game.season.tier ?? null, game.season.table.length || 20))
  const goalSeasonNote = goalSeason === game.season.index ? '本季结算' : `第 ${goalSeason} 赛季结算`
  const roleButtons = (Object.keys(SQUAD_ROLE_LABELS) as SquadRole[]).map((role) =>
    `<button class="btn small ${draft.role === role ? 'primary' : 'ghost'}" data-action="nego-role" data-role="${role}">${SQUAD_ROLE_LABELS[role]}</button>`).join('')

  const balance = economyOf(game).balance
  const boardTransfer = transferBudgetAvailable(game)
  const bid = draft.kind === 'bid' ? bidFunding(game, marketState.auctions, onlineState.user?.id ?? '', draft.playerId, draft.offer) : undefined
  const committed = bid?.committed ?? 0
  const buyerTax = (draft.kind === 'club' || draft.kind === 'free') && upfront > 0
    ? computeBuyerTransferTax({ amount: upfront, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
    : null
  const taxAmount = buyerTax?.totalTax ?? 0
  const cashCost = bid
    ? bid.cost
    : stage === 'club'
      ? upfront + taxAmount
      : (draft.kind === 'pre-contract' ? offeredSigningFee : upfront + offeredSigningFee + taxAmount)
  const quickCashTotal = upfront + offeredSigningFee + taxAmount
  const availableFunds = boardTransfer + balance - committed
  const canPay = availableFunds >= cashCost
  const canPayQuick = availableFunds >= quickCashTotal
  const wageCheck = quote?.wage !== undefined
    ? checkWageCapForAmount(game, quote.wage, !!quote.player.youthOrigin)
    : fullPlayer
      ? checkWageCapForSigning(game, fullPlayer)
      : { ok: true as const }
  const fundingLabel = boardTransfer > 0
    ? `转会预算 ${boardTransfer.toLocaleString()} + 余额 ${balance.toLocaleString()}`
    : `余额 ${balance.toLocaleString()}`

  const intelParts: string[] = []
  if (draft.clubIntel) {
    intelParts.push(`俱乐部：${esc(draft.clubIntel.stanceLabel)}${draft.clubIntel.wantedPositions.length ? ` · 紧缺 <b>${draft.clubIntel.wantedPositions.join('/')}</b>（互换免溢价）` : ''}`)
  }
  if (draft.agentIntel) {
    intelParts.push(`经纪人：${esc(draft.agentIntel.interestLabel)} · 期望周薪 ${draft.agentIntel.wageRange[0].toLocaleString()}–${draft.agentIntel.wageRange[1].toLocaleString()}${draft.agentIntel.knownReleaseClause ? ` · 违约金 ${draft.agentIntel.knownReleaseClause.toLocaleString()}` : ''}`)
  }
  const intelBox = intelParts.length
    ? `<div class="banner info compact nego-intel-line"><span>${intelParts.join(' ｜ ')}</span></div>`
    : ''

  const hasAdvancedClub = swapOnly || instTotal > 0 || sellOnPct > 0 || swapIds.length > 0
    || Boolean(session?.counterOffer && ((session.counterOffer.installments?.total ?? 0) > 0 || (session.counterOffer.sellOnProfitPct ?? 0) > 0))
  const hasAdvancedPlayer = terms.requiredSigningFee > 0 || offeredSigningFee > 0 || Boolean(offeredClause) || offeredYears !== 3 || demands.asksReleaseClause
  const clubAccepted = clubPreview ? (!clubPreview.club.blocked && clubPreview.club.chance >= 0.99) : false
  const canQuickSign = stage === 'club' && draft.kind === 'club' && canPayQuick && wageCheck.ok && (evaluated ? evaluated.valid : true) && clubAccepted && terms.chance >= 0.99
  const quickDisabledReason = !canPayQuick
    ? `可用资金不足（含税与签字费需 ${quickCashTotal.toLocaleString()}，当前可用 ${availableFunds.toLocaleString()}）`
    : !wageCheck.ok
      ? (wageCheck.error ?? '工资超帽')
      : evaluated && !evaluated.valid
        ? (evaluated.error ?? '报价结构无效')
        : clubPreview?.club.blocked
          ? clubPreview.club.blocked
          : !clubAccepted
            ? '当前出价低于俱乐部底价，可提高现金或点「分步谈判」砍价'
            : '默认个人条款未完全满足，请点「分步谈判 / 自定义条款」微调'

  const counterSummary = session?.counterOffer
    ? [
        `首付 ${session.counterOffer.upfront.toLocaleString()}`,
        ...(session.counterOffer.installments?.total ? [`分期 ${session.counterOffer.installments.total.toLocaleString()}`] : []),
        ...(session.counterOffer.sellOnProfitPct ? [`二次分成 ${Math.round(session.counterOffer.sellOnProfitPct * 100)}%`] : []),
        ...(session.counterOffer.swapPlayerIds?.length
          ? [`互换 ${session.counterOffer.swapPlayerIds.map((id) => game.roster.find((p) => p.id === id)?.name ?? id).join('、')}`]
          : []),
      ].join(' + ')
    : ''

  const clubStageBody = draft.kind === 'bid'
    ? `<div class="form-row">
        <label for="nego-offer">${draft.isProxyBid ? '代理心理上限（系统自动按最小增幅领跑至此封顶）' : '出价'}（最低 ${draft.asking.toLocaleString()}，${fundingLabel}）</label>
        <input id="nego-offer" type="number" min="${draft.asking}" step="1000" value="${draft.offer}" data-nego-offer>
      </div>
      <p class="hint">含税预留 ${cashCost.toLocaleString()} · 其他竞拍已占 ${committed.toLocaleString()}，成交时按实际价格计税。</p>
      <label class="check-field"><input type="checkbox" data-nego-proxy ${draft.isProxyBid ? 'checked' : ''}>启用「代理最高封顶自动跟价」模式</label>`
    : stage === 'club'
      ? `${clubPreview ? `<div class="nego-club">
          <p><b>阶段 1 / 2 · 俱乐部转会费</b>${session ? ` · 耐心 ${session.patience}/${session.maxPatience}` : ''} · ${tag(SQUAD_STATUS_LABELS[clubPreview.club.status], clubPreview.club.status === 'key' ? 'good' : clubPreview.club.status === 'rotation' ? 'info' : '')} · 底价 <b>${('asking' in clubPreview.club ? clubPreview.club.asking : quote?.asking)?.toLocaleString() ?? '非卖品'}</b>${evaluated?.valid && evaluated.swapWaivesDepthShortage && baseClubAsking && effectiveAsking < baseClubAsking ? ` <small class="up">（互换已免 +45% 溢价，原 ${baseClubAsking.toLocaleString()}）</small>` : ''}</p>
          ${session?.aiFeedback || clubPreview.club.blocked ? `<p class="hint">${esc(session?.aiFeedback || clubPreview.club.blocked || '')}</p>` : ''}
        </div>` : ''}
        <div class="form-row">
          <label for="nego-upfront">全现金出价（${fundingLabel}）</label>
          <input id="nego-upfront" type="number" min="0" step="1000" value="${upfront}" data-nego-field="upfront">
        </div>
        ${buyerTax && buyerTax.totalTax > 0 ? `<p class="hint">预计买方转会税 <b>${buyerTax.totalTax.toLocaleString()}</b>（印花税 ${buyerTax.stampTax.toLocaleString()}${buyerTax.seasonalSurtax > 0 ? ` + 赛季超额奢侈税 ${buyerTax.seasonalSurtax.toLocaleString()}` : ''}）· 含税首付 <b>${(upfront + buyerTax.totalTax).toLocaleString()}</b>${offeredSigningFee > 0 ? ` · 含签字费总现金 <b>${quickCashTotal.toLocaleString()}</b>` : ''}</p>` : ''}
        <div class="nego-preset-summary">
          <span>默认个人条款${terms.chance >= 0.99 ? tag('已自动达标', 'good') : tag(`满足度 ${Math.round(terms.chance * 100)}%`, 'warn')}：<b>${SQUAD_ROLE_LABELS[draft.role]}</b> · <b>${SEASON_GOAL_LABELS[draft.goal]}</b> · 周薪 <b>${offeredWage.toLocaleString()}/轮</b>${offeredSigningFee > 0 ? ` + 签字费 <b>${offeredSigningFee.toLocaleString()}</b>` : ''}${offeredClause ? ` · 解约金 <b>${offeredClause.toLocaleString()}</b>` : ''}</span>
        </div>
        <details class="nego-advanced"${hasAdvancedClub ? ' open' : ''}>
          <summary>高级砍价（2 季分期 / 二次利润分成 / 球员互换省钱）</summary>
          <div class="grid two" style="gap:8px;margin-top:8px">
            <div class="form-row"><label for="nego-inst">2 季分期总额 (×0.88 折算)</label><input id="nego-inst" type="number" min="0" step="1000" value="${instTotal}" data-nego-field="installmentsTotal"></div>
            <div class="form-row"><label for="nego-sellon">二次利润分成 (%)</label><input id="nego-sellon" type="number" min="0" max="25" step="5" value="${Math.round(sellOnPct * 100)}" data-nego-field="sellOnPct"></div>
            <div class="form-row" style="grid-column:1 / -1"><label for="nego-swap">${swapOnly ? '必选球员互换（对方阵容触底，附带同位/升级球员即可谈判；命中紧缺位置还可免 +45% 溢价）' : '可选球员互换（命中紧缺位置可免 +45% 溢价）'}</label>
              <select id="nego-swap" data-nego-swap>
                <option value="">不附带互换球员</option>
                ${game.roster.filter(p => !isTsubasaPlayer(p) && !p.loan && !isRetiringThisSeason(game, p)).map(p => `<option value="${esc(p.id)}" ${swapIds.includes(p.id) ? 'selected' : ''}>${esc(p.name)} (${primaryPosition(p)} · 身价 ${basePlayerMarketValue(p, valuationSeasonOf(game)).toLocaleString()})</option>`).join('')}
              </select>
            </div>
          </div>
          ${evaluated ? `<p class="hint">${evaluated.valid ? `当前方案等效估值：<b>${evaluated.effectiveValue.toLocaleString()}</b>${evaluated.swapWaivesDepthShortage ? '（互换命中紧缺位置，免除 +45% 溢价）' : ''}` : `<span class="warn-text">${esc(evaluated.error ?? '')}</span>`}</p>` : ''}
        </details>
        ${session?.counterOffer ? `<p class="banner gold compact"><span>对方还价方案：${esc(counterSummary)}</span><button class="btn small primary" data-action="nego-accept-counter">采纳对方还价</button></p>` : ''}`
      : `<p class="hint">${tag('阶段 2 / 2 · 个人条款', 'good')} · 期望：<b>${SEASON_GOAL_LABELS[demands.goal]}</b> · <b>${SQUAD_ROLE_LABELS[demands.role]}</b>${demands.minTier ? ` · <b>${TIER_LABELS[demands.minTier]}</b>` : ''}</p>
        <div class="nego-answers">
          <div class="form-row"><label>你的赛季目标</label><div class="seg wrap">${goalButtons}</div><p class="hint">验收：<b>${esc(goalCondition)}</b>（${esc(goalSeasonNote)}）</p></div>
          <div class="form-row"><label>你给他的位置</label><div class="seg wrap">${roleButtons}</div></div>
        </div>
        <div class="form-row">
          <label>周薪 / 轮（要求 ≥ ${terms.requiredWage.toLocaleString()}）</label>
          <div class="toolbar" style="gap:8px">
            <input type="number" min="500" step="100" value="${offeredWage}" data-nego-field="wage" style="flex:1">
            <button class="btn small ${terms.chance < 0.99 ? 'primary' : 'ghost'}" data-action="nego-fill-demands">一键填满达标条款</button>
          </div>
        </div>
        <details class="nego-advanced"${hasAdvancedPlayer ? ' open' : ''}>
          <summary>更多合同细节（${offeredYears} 年 · 签字费 ${offeredSigningFee.toLocaleString()}${offeredClause ? ` · 解约金 ${offeredClause.toLocaleString()}` : ''}）</summary>
          <div class="grid two" style="gap:8px;margin-top:8px">
            <div class="form-row"><label>合同年限 (2–5 年)</label><input type="number" min="2" max="5" value="${offeredYears}" data-nego-field="years"></div>
            <div class="form-row"><label>签字费 (要求 ≥ ${terms.requiredSigningFee.toLocaleString()})</label><input type="number" min="0" step="1000" value="${offeredSigningFee}" data-nego-field="signingFee"></div>
            <div class="form-row" style="grid-column:1 / -1"><label>解约金条款（可选 · 设 ≤ ${Math.round(draft.value * 1.8).toLocaleString()} 可减薪 10–15%）</label><input type="number" min="0" step="1000" value="${offeredClause ?? 0}" data-nego-field="releaseClause"></div>
          </div>
        </details>`

  const reasons = terms.reasons.map((line) => `<li>${esc(line)}</li>`).join('')
  const confirmDisabled = !canPay || !wageCheck.ok || (stage === 'club' && evaluated ? !evaluated.valid : false) || (stage === 'club' && Boolean(clubPreview?.club.blocked))
  const confirmLabel = draft.kind === 'bid'
    ? (draft.isProxyBid ? '设置代理封顶出价' : '确认出价')
    : stage === 'club'
      ? (canQuickSign ? '分步谈判 / 自定义条款' : '提交阶段 1 报价')
      : '正式签字确认条款'

  return `
    <div class="overlay" data-action="nego-cancel">
      <div class="modal nego-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="球员谈判">
        <button class="modal-close" data-action="nego-cancel" aria-label="关闭">${icon('close', 16)}</button>
        <div class="kicker">转会谈判桌 · ${esc(source)}</div>
        <h1>${esc(player.name)} <small>${playerPositionBadge(player)} 身价 ${draft.value.toLocaleString()} · 原始 CA ${(quote?.player.ca ?? initialDisplayCA(fullPlayer!)).toFixed(0)}</small></h1>
        ${intelBox}
        ${clubStageBody}
        ${draft.kind !== 'bid' ? `<div class="nego-chance ${chance >= 99 ? 'good' : chance >= 50 ? 'warn' : 'bad'}"><span>${stage === 'club' ? '俱乐部接受度' : '球员条款满足度'}</span><b>${chance.toFixed(0)}%</b><span class="nego-bar"><i style="width:${Math.min(100, chance)}%"></i></span></div>` : ''}
        ${stage === 'player' && draft.kind !== 'bid' && terms.chance < 0.99 ? `<ul class="nego-reasons">${reasons}</ul>` : ''}
        ${draft.message ? `<p class="warn-text">${esc(draft.message)}</p>` : ''}
        ${!canPay ? `<p class="warn-text small">${boardTransfer > 0 ? '转会预算与余额合计' : '余额'}${bid ? `不足以覆盖含税出价（需 ${cashCost.toLocaleString()}）。` : `不足以覆盖本次含税现金支出（需 ${cashCost.toLocaleString()}，当前可用 ${availableFunds.toLocaleString()}）。`}</p>` : ''}
        ${!wageCheck.ok ? `<p class="warn-text small">${esc(wageCheck.error)}</p>` : ''}
        <div class="btn-row">
          ${stage === 'club' && draft.kind === 'club'
            ? `<button class="btn primary" data-action="nego-quick-sign" ${!canQuickSign || draft.pending ? 'disabled' : ''}${!canQuickSign ? ` title="${esc(quickDisabledReason)}"` : ''}>${draft.pending ? '签约中…' : `一键签约（${quickCashTotal.toLocaleString()}）`}</button>
               <button class="btn ${canQuickSign ? 'ghost' : 'primary'}" data-action="nego-confirm" ${confirmDisabled || draft.pending ? 'disabled' : ''}>${draft.pending ? '提交中…' : confirmLabel}</button>`
            : `<button class="btn primary" data-action="nego-confirm" ${confirmDisabled || draft.pending ? 'disabled' : ''}>${draft.pending ? '提交中…' : confirmLabel}</button>`}
          <button class="btn ghost" data-action="nego-cancel">取消</button>
        </div>
        <p class="hint">价格与条款达标即 100% 成交；培养出的球员卡不随人转移，转会保留原始属性。</p>
      </div>
    </div>`
}

export function renderChangelogOverlay(): string {
  if (!ui.changelogOpen) return ''
  const [latest, ...older] = CHANGELOG_RELEASES
  if (!latest) return ''
  const recentOlder = older.slice(0, 3)
  const archivedOlder = older.slice(3)
  const renderOldBlock = (rel: (typeof CHANGELOG_RELEASES)[number]) => `<div class="changelog-old-block">
    <div class="changelog-old-head"><b>${esc(rel.version)} · ${esc(rel.headline)}</b><span class="muted small">${esc(rel.date)}</span></div>
    <ul>${rel.items.map((it) => `<li><b>${esc(it.title)}：</b>${esc(it.desc)}</li>`).join('')}</ul>
  </div>`
  return `
    <div class="overlay" data-action="changelog-close">
      <div class="modal changelog-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="版本更新说明">
        <button class="modal-close" data-action="changelog-close" aria-label="关闭">${icon('close', 16)}</button>
        <div class="changelog-head">
          <div class="kicker">版本更新说明 · ${esc(APP_VERSION)}</div>
          <span class="tag good">${esc(latest.version)} · ${esc(latest.date)}</span>
        </div>
        <h1>${esc(latest.headline)}</h1>
        <p class="hint changelog-summary">${esc(latest.summary)}</p>
        <div class="changelog-list">
          ${latest.items
            .map(
              (item) => `<div class="changelog-card">
                <div class="changelog-card-head">${tag(item.badge, item.tone ?? '')}<b>${esc(item.title)}</b></div>
                <p>${esc(item.desc)}</p>
              </div>`,
            )
            .join('')}
        </div>
        ${older.length
          ? `<details class="changelog-history">
              <summary>往期版本记录（${recentOlder.map((r) => esc(r.version)).join(' / ')}${archivedOlder.length ? ` 等共 ${older.length} 个` : ''}）</summary>
              ${recentOlder.map(renderOldBlock).join('')}
              ${archivedOlder.length
                ? `<details class="changelog-history changelog-archive">
                    <summary>更早的历史版本（共 ${archivedOlder.length} 个：${esc(archivedOlder[0].version)} ～ ${esc(archivedOlder[archivedOlder.length - 1].version)}）</summary>
                    ${archivedOlder.map(renderOldBlock).join('')}
                  </details>`
                : ''}
            </details>`
          : ''}
        <div class="btn-row modal-actions">
          <span class="muted small">随时可点击右上角「${esc(APP_VERSION)} 更新说明」再次查看</span>
          <button class="btn primary" data-action="changelog-close">${icon('check', 14)}我知道了</button>
        </div>
      </div>
    </div>`
}

export const AFDIAN_URL = 'https://afdian.com/a/yyapq'

export function renderSupportOverlay(): string {
  if (!ui.supportOpen) return ''
  return `
    <div class="overlay" data-action="support-close">
      <div class="modal support-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="赞赏支持作者">
        <button class="modal-close" data-action="support-close" aria-label="关闭">${icon('close', 16)}</button>
        <div class="support-head">
          <span class="support-badge">${icon('drumstick', 22)}</span>
          <div>
            <div class="kicker">爱发电 · 支持作者</div>
            <h1>请作者加个鸡腿</h1>
          </div>
        </div>
        <div class="banner warn">
          <b>纯一次性自愿赞赏 · 无任何游戏性功能 · 本游戏永不会增加收费项目</b>
          <span>本项目免费开源，<b>本游戏永不会增加收费项目</b>，所有玩法、属性、概率与更新内容对全部玩家完全一致。爱发电赞赏仅作为纯粹的一次性自愿打赏，用于分摊服务器与日常维护成本，<b>不会提供任何游戏内特权、数值加成、道具、功能解锁或定制承诺</b>，请量力自愿支持。</span>
        </div>
        <p class="hint">如果你喜欢 FM 世界，愿意随缘请作者加个鸡腿，可点击下方按钮前往爱发电主页（将在新标签页打开）：</p>
        <div class="btn-row modal-actions">
          <a class="btn primary support-cta" href="${AFDIAN_URL}" target="_blank" rel="noopener noreferrer">${icon('drumstick', 16)}前往爱发电赞赏（afdian.com/a/yyapq）</a>
          <button type="button" class="btn ghost" data-action="support-close">关闭</button>
        </div>
        <p class="support-thanks">特别感谢玩家 <b>拼多多给的太多了</b> 赞助一年的服务器运营费用！</p>
      </div>
    </div>`
}
