import type { DetailedPosition, Player, Position, TransferOffer } from '../../game/types.ts'
import { resolveChiefScoutIntel } from '../../game/chief-scout-intel.ts'
import { DETAILED_POSITIONS, DETAILED_POSITION_LABELS, POSITION_LINES, POSITION_LINE_LABELS, POSITIONS_BY_LINE } from '../../game/detailed-positions.ts'
import { PLAYABLE_PROFICIENCY } from '../../game/ca.ts'
import {
  AI_BUY_LIMIT_EXPAND_SEASON,
  AI_DAILY_BUY_LIMIT,
  AI_HALF_SEASON_BUY_LIMIT,
  AI_HALF_SEASON_BUY_LIMIT_SEASON,
  AI_HALF_SEASON_TOTAL_LIMIT,
  AI_PROSPECT_MAX_AGE_EXCLUSIVE,
  AI_SEASON_BUY_LIMIT,
  AI_SEASON_BUY_LIMIT_EXPANDED,
  AI_SECOND_HALF_START_ROUND,
  AI_UNTOUCHABLE_LIMIT,
  HIGH_OFFER_RATIO,
  MAX_OFFERS_PER_ROUND,
  MAX_PENDING_OFFERS,
  OFFER_PLAYER_COOLDOWN_HOURS,
  SEASONAL_TRANSFER_SURTAX_RATE,
  SQUAD_STATUS_LABELS,
  STARTER_HIGH_OFFER_RATIO,
  TIER_SEASON_TRANSFER_ALLOWANCE,
  TRANSFER_SOLIDARITY_TAX_RATE,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  antiFlipCapForPlayer,
  computeBuyerTransferTax,
  seasonTransferSpendOf,
  type ReleaseAssessment,
  type SquadStatus,
} from '../../game/transfer-rules.ts'
import { isHighOffer, isPlayerNotForSale } from '../../game/transfers.ts'
import { loanInRejectionReason, loanWindowError } from '../../game/transfer-contracts-loans.ts'
import { offerOutCooldownRemaining, playerTransferStatusOf } from '../../game/transfer-selling.ts'
import { BOSMAN_MIN_AGE, BOSMAN_OPEN_ROUND, currentInstallmentDebt, ensureTransferLedger, maxInstallmentDebt } from '../../game/transfer-negotiation.ts'
import { aiAcquisitionCapValue, marketValuation } from '../../game/market-valuation.ts'
import { basePlayerMarketValue, valuationSeasonOf } from '../../game/pricing.ts'
import { AI_MIN_SQUAD, MIN_SQUAD } from '../../game/squad.ts'
import { economyOf } from '../../game/economy.ts'
import { AUCTION_DURATION_MS, AUCTION_EXTEND_MS, PLAYER_LISTING_BID_COUNTDOWN_MS, PLAYER_LISTING_DURATION_MS, auctionReservation, committedFunds, leadingBid, marketListingLockRemaining, minimumBid, playerListingPriceRange } from '../../game/auction.ts'
import { traitEffectText } from '../../game/data/skill-effects.ts'
import { traitNameOf } from '../../game/data/star-traits.ts'
import { SQUAD_LIMIT, aiTransferOffers, bestMarketValue, freeAgentAsking, saleChance, suggestedPrice, transferWindowOpen } from '../../game/market.ts'
import { worldTransferTeams, worldWageBill } from '../../game/world.ts'
import { previewContractRenewal } from '../../game/wages.ts'
import { availableClubOperatingFunds, boardEffectiveWageCap, isBoardBudgetActive, isBoardWageCapReplacedByFfp, transferBudgetAvailable } from '../../game/board.ts'
import { previewGameFfp } from '../../game/ffp.ts'
import { isLocalFreeAgentAvailable } from '../../game/free-market.ts'
import { FREE_MARKET_REFRESH_LABEL } from '../../game/calendar.ts'
import { initialDisplayCA } from '../../game/rating.ts'
import { assetUrl, caHeat, clubName, countryLabel, emptyState, icon, marketValueLabel, matchesPositionFilter, ownName, pageHead, panel, mainDetailedPosition, pesPositionFilterBar, playerPositionBadge, primaryPosition, tag, tile, traitLabel } from '../components.ts'
import { countdownText, esc, positionLabel } from '../format.ts'
import { kw } from '../fm-text.ts'
import { aiTransferMarket, isOnlineMode, marketState, onlineState, serverNow } from '../../online.ts'
import { game, ui, type AiTransferSortKey, type FreeTransferSortKey, type RadarQuickFilter, type SellTransferSortKey, type TransferTab } from '../state.ts'
import { renderScoutPanel } from './scouting.ts'
import { loanBadge, youthBadge } from '../components.ts'
import { styleImprintTableTag } from '../style-imprint-view.ts'
import { youthTransferBlocked } from '../../game/youth.ts'
import { isRetiringThisSeason, retiringLockReason } from '../../game/retirement.ts'
import { lineupLockState } from '../../game/season.ts'
import { isTsubasaPlayer } from '../../game/data/tsubasa-specials.ts'

const TABS: { id: TransferTab; label: string }[] = [
  { id: 'radar', label: '买人' },
  { id: 'free', label: '自由球员' },
  { id: 'sell', label: '卖人与外租' },
  { id: 'offers', label: '收到的报价' },
  { id: 'ledger', label: '账本' },
]

const STATUS_TONE: Record<SquadStatus, string> = { key: 'good', rotation: 'info', fringe: '' }
const pctText = (share: number) => `${Math.round(share * 100)}%`

const AI_POS_OPTIONS_HTML = [
  '<option value="ALL">全部位置</option>',
  ...POSITION_LINES.map((line) => {
    const subs = POSITIONS_BY_LINE[line]
    if (subs.length === 1) return `<option value="${line}">${POSITION_LINE_LABELS[line]}（${subs[0]}）</option>`
    return `<optgroup label="${POSITION_LINE_LABELS[line]}">
      <option value="${line}">全部${POSITION_LINE_LABELS[line]}</option>
      ${subs.map((pos) => `<option value="${pos}">${pos} · ${DETAILED_POSITION_LABELS[pos]}</option>`).join('')}
    </optgroup>`
  }),
]

function matchesPos(player: Parameters<typeof mainDetailedPosition>[0], pos: string): boolean {
  return matchesPositionFilter(player, pos)
}

function comparePlayerPosition(a: Parameters<typeof mainDetailedPosition>[0], b: Parameters<typeof mainDetailedPosition>[0]): number {
  const da = mainDetailedPosition(a)
  const db = mainDetailedPosition(b)
  const ia = da ? DETAILED_POSITIONS.indexOf(da) : DETAILED_POSITIONS.length
  const ib = db ? DETAILED_POSITIONS.indexOf(db) : DETAILED_POSITIONS.length
  return ia - ib
}

function posSeg(active: string, attr: string): string {
  return pesPositionFilterBar(active, attr)
}

function sortHead(attr: string, key: string, activeKey: string, dir: 1 | -1, label: string, className = ''): string {
  const active = activeKey === key
  return `<th class="sortable ${className} ${active ? 'sorted' : ''}" ${attr}="${key}" ${active ? `aria-sort="${dir === 1 ? 'ascending' : 'descending'}"` : ''}>${label}${active ? `<span class="sort-mark">${dir === 1 ? '▲' : '▼'}</span>` : ''}</th>`
}

function sortSelect(id: string, currentKey: string, currentDir: 1 | -1, options: readonly [string, string][]): string {
  const current = `${currentKey}:${currentDir === 1 ? 'asc' : 'desc'}`
  const matched = options.some(([value]) => value === current)
  return `<select id="${id}" class="compact" aria-label="排序方式">
    ${options.map(([value, label]) => `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`).join('')}
    ${matched ? '' : `<option value="${esc(current)}" selected>当前排序</option>`}
  </select>`
}

const FREE_SORT_OPTIONS_ONLINE: readonly [string, string][] = [
  ['ca:desc', '原始 CA 高→低'],
  ['ca:asc', '原始 CA 低→高'],
  ['age:asc', '年龄 幼→长'],
  ['age:desc', '年龄 长→幼'],
  ['price:asc', '起拍价 低→高'],
  ['price:desc', '起拍价 高→低'],
  ['pos:asc', '位置'],
]

const FREE_SORT_OPTIONS_OFFLINE: readonly [string, string][] = [
  ['ca:desc', '原始 CA 高→低'],
  ['ca:asc', '原始 CA 低→高'],
  ['age:asc', '年龄 幼→长'],
  ['age:desc', '年龄 长→幼'],
  ['price:asc', '底价 低→高'],
  ['price:desc', '底价 高→低'],
  ['pos:asc', '位置'],
]

const AI_SORT_OPTIONS: readonly [string, string][] = [
  ['ca:desc', '原始 CA 高→低'],
  ['ca:asc', '原始 CA 低→高'],
  ['asking:asc', '要价 低→高'],
  ['asking:desc', '要价 高→低'],
  ['value:desc', '身价 高→低'],
  ['value:asc', '身价 低→高'],
  ['age:asc', '年龄 幼→长'],
  ['age:desc', '年龄 长→幼'],
  ['minutes:desc', '出场 高→低'],
  ['minutes:asc', '出场 低→高'],
  ['pos:asc', '位置'],
]

const SELL_SORT_OPTIONS: readonly [string, string][] = [
  ['ca:desc', '原始 CA 高→低'],
  ['ca:asc', '原始 CA 低→高'],
  ['value:desc', '身价 高→低'],
  ['value:asc', '身价 低→高'],
  ['suggested:desc', '建议价 高→低'],
  ['suggested:asc', '建议价 低→高'],
  ['pos:asc', '位置'],
]

function sortFreeAgents<T extends { player: Player; ca: number; price: number }>(items: T[], key: FreeTransferSortKey, dir: 1 | -1): T[] {
  return [...items].sort((a, b) => {
    let diff = 0
    switch (key) {
      case 'pos': diff = comparePlayerPosition(a.player, b.player); break
      case 'name': diff = a.player.name.localeCompare(b.player.name, 'zh-CN'); break
      case 'age': diff = (a.player.age ?? 24) - (b.player.age ?? 24); break
      case 'price': diff = a.price - b.price; break
      case 'ca':
      default: diff = a.ca - b.ca; break
    }
    if (diff !== 0) return diff * dir
    return b.ca - a.ca || a.player.name.localeCompare(b.player.name, 'zh-CN')
  })
}

function sortSellRoster(roster: readonly Player[], key: SellTransferSortKey, dir: 1 | -1): Player[] {
  return [...roster].sort((a, b) => {
    const caA = initialDisplayCA(a)
    const caB = initialDisplayCA(b)
    let diff = 0
    switch (key) {
      case 'pos': diff = comparePlayerPosition(a, b); break
      case 'name': diff = a.name.localeCompare(b.name, 'zh-CN'); break
      case 'value': diff = bestMarketValue(game, a) - bestMarketValue(game, b); break
      case 'suggested': diff = suggestedPrice(game, a) - suggestedPrice(game, b); break
      case 'ca':
      default: diff = caA - caB; break
    }
    if (diff !== 0) return diff * dir
    return caB - caA || a.name.localeCompare(b.name, 'zh-CN')
  })
}

function isTalentWatchVisible(player: Pick<Player, 'talentWatch' | 'age'>): boolean {
  return player.talentWatch === true && (player.age ?? 99) <= 19
}

function nameCell(
  player: Pick<Player, 'talentWatch' | 'age' | 'id' | 'name' | 'enName' | 'youthOrigin' | 'loan'> & Partial<Pick<Player, 'styleImprint' | 'routeId' | 'retiringSeason'>>,
  directorWatch = false,
): string {
  const retiringTag = isRetiringThisSeason(game, player) ? tag('本季末退役', 'bad') : ''
  const watchBadge = isTalentWatchVisible(player)
    ? '<span class="talent-watch-badge" title="球探重点观察：建议结合年龄与位置多加关注">★ 值得跟踪</span>'
    : ''
  const directorBadge = directorWatch
    ? '<span class="director-watch-badge" title="球探总监私推（3★+ 专属个人情报，高星提高命中率但非必中）">◆ 总监私推</span>'
    : ''
  return `<td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${loanBadge(player)}${youthBadge(player)}${retiringTag}${watchBadge}${directorBadge}<small>${esc(player.enName)}</small>${player.styleImprint || player.routeId ? `<small class="imprint-line">${styleImprintTableTag(player)}</small>` : ''}</td>`
}

function marketTab(): string {
  const market = game.market
  const open = transferWindowOpen(game)
  const now = isOnlineMode() ? serverNow() : Date.now()
  const sellCandidates = sortSellRoster(
    game.roster.filter((player) => matchesPos(player, ui.sellPos)),
    ui.sellSort,
    ui.sellSortDir,
  )
  const taxPct = Math.round(TRANSFER_SOLIDARITY_TAX_RATE * 100)
  const listedIds = new Set((market?.listings ?? []).map(item => item.player.id))
  const lineupLocked = isOnlineMode() && lineupLockState(game, now).locked
  const sellRows = sellCandidates.map((player) => {
    const tsubasaBlocked = isTsubasaPlayer(player)
    const retiringBlocked = isRetiringThisSeason(game, player)
    const youthBlocked = youthTransferBlocked(player, now)
    const isLoanedIn = Boolean(player.loan)
    const isNotForSale = playerTransferStatusOf(game, player) === 'not-for-sale'
    const valuation = marketValuation(game, player)
    const flipAudit = antiFlipCapForPlayer(game, player, valuation.value)
    const capAllowed = Math.min(aiAcquisitionCapValue(player, valuation.value), flipAudit.maxAllowed)
    const draftAsk = player.transferSettings?.askingPrice ?? Math.min(capAllowed, valuation.value)
    const floorAsk = suggestedPrice(game, player)
    const coolLeft = offerOutCooldownRemaining(game, player, now)
    const isFloorListed = listedIds.has(player.id)
    const listTitle = tsubasaBlocked
      ? '足球小将联动球员不允许出售'
      : retiringBlocked
        ? retiringLockReason(player)
        : isLoanedIn
          ? '租入球员仅可通过账本买断，不可转售'
          : youthBlocked
            ? '青训期间及提拔后一周内不可出售'
            : flipAudit.blockedReason ?? ''
    const statusCell = tsubasaBlocked
      ? '<span class="muted small">联动锁定</span>'
      : retiringBlocked
        ? tag('本季末退役 · 禁交易', 'bad')
        : isLoanedIn
          ? tag('租入', 'info')
          : `<button class="btn small ${isNotForSale ? 'warn' : 'ghost'}" data-action="toggle-not-for-sale" data-player="${esc(player.id)}" title="${isNotForSale ? '当前为非卖品，AI 不会报价；点击恢复可谈' : '点击设为非卖品，屏蔽 AI 报价'}">${isNotForSale ? `${icon('lock', 11)}非卖` : '可谈'}</button>`
    const online = isOnlineMode()
    const activeListing = online ? marketState.auctions.find((a) => a.playerId === player.id && a.listing) : undefined
    const lockLeft = marketListingLockRemaining(player, now)
    const listingRange = playerListingPriceRange(game, player)
    const actionDisabled = tsubasaBlocked || retiringBlocked || youthBlocked || isLoanedIn || Boolean(flipAudit.blockedReason) || !open || Boolean(game.activeMatch) || isFloorListed || Boolean(activeListing) || lockLeft > 0
    const quickSellDisabled = tsubasaBlocked || retiringBlocked || youthBlocked || isLoanedIn || !open || Boolean(game.activeMatch) || isFloorListed || Boolean(activeListing)
    const loanOutErr = loanWindowError(game)
    const loanOutLockedReason = game.activeMatch
      ? '比赛进行中不能外租'
      : lineupLocked
        ? '阵容已锁定，开赛前 30 分钟内不能外租'
        : ''
    const loanOutDisabled = tsubasaBlocked || retiringBlocked || youthBlocked || isLoanedIn || Boolean(loanOutErr) || Boolean(loanOutLockedReason) || Boolean(activeListing)
    const loanOutTitle = tsubasaBlocked
      ? '足球小将联动球员不允许外租'
      : retiringBlocked
        ? retiringLockReason(player)
        : isLoanedIn
          ? '租入球员不可转租'
          : youthBlocked
            ? '在营青年或提拔未满一周的青训球员不能外租'
            : activeListing
              ? '该球员已在市场挂牌，请先撤回或等待成交'
              : loanOutLockedReason || loanOutErr || '将球员外租至有需求的 AI 俱乐部（需二次确认）'
    const marketBtnHtml = online
      ? activeListing
        ? activeListing.bids.length === 0
          ? `<button class="btn small warn" data-action="cancel-market-listing" data-player="${esc(player.id)}" title="尚未有人出价，点击可撤回挂牌">撤回挂牌</button>`
          : `<button class="btn small" disabled title="已有买家出价（当前 ${leadingBid(activeListing).amount.toLocaleString()}），2 小时倒计时成交中">竞拍中 ${leadingBid(activeListing).amount.toLocaleString()}</button>`
        : `<button class="btn small primary" data-action="list-player-market" data-player="${esc(player.id)}" ${actionDisabled ? `disabled title="${esc(lockLeft > 0 ? `市场买入未满 48 小时（余约 ${Math.ceil(lockLeft / 3_600_000)} 小时）` : listTitle)}"` : `title="挂牌 24 小时，全服玩家与 AI 均可竞拍；首次出价后 2 小时成交（起拍价限 ${listingRange.min.toLocaleString()}–${listingRange.max.toLocaleString()}，卖方扣 ${taxPct}% 团结税）"`}>市场挂牌</button>`
      : `<button class="btn small primary" data-action="offer-player-out" data-player="${esc(player.id)}" ${actionDisabled || coolLeft > 0 ? `disabled title="${esc(coolLeft > 0 ? `推荐冷却中（余 ${countdownText(coolLeft)}）` : listTitle)}"` : 'title="向全服 AI 推销，报价将出现在「收到的报价」"'}>推给 AI</button>`
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num strong">${caHeat(initialDisplayCA(player))}</td>
      <td class="num">${marketValueLabel(player)}<small class="dim block-sub">${online ? `起拍 ${listingRange.min.toLocaleString()}–${listingRange.max.toLocaleString()}` : `封顶 ${capAllowed.toLocaleString()}`}</small></td>
      <td>${activeListing ? tag(activeListing.bids.length ? `竞拍中 · 余 ${countdownText(activeListing.endsAt - now)}` : `挂牌中 · 余 ${countdownText(activeListing.endsAt - now)}`, activeListing.bids.length ? 'gold' : 'info') : statusCell}</td>
      <td class="price-cell"><input type="number" class="compact" min="${online ? listingRange.min : 1000}" ${online ? `max="${listingRange.max}"` : ''} step="1000" value="${online ? listingRange.value : draftAsk}" aria-label="${esc(player.name)} ${online ? '挂牌起拍价' : '推荐要价'}" data-sell-asking="${esc(player.id)}" ${actionDisabled ? 'disabled' : ''}></td>
      <td class="num actions-cell">
        ${marketBtnHtml}
        <button class="btn small" data-action="quick-sell-player" data-player="${esc(player.id)}" ${quickSellDisabled ? `disabled title="${esc(isFloorListed ? '已挂 9 折保底，等待下一轮成交' : activeListing ? '市场挂牌中不可速卖' : listTitle || '当前暂不可速卖')}"` : `title="按 9 折系统保底价 ${floorAsk.toLocaleString()} 快速挂牌，下一轮成交"`}>${isFloorListed ? '已挂9折' : '9折速卖'}</button>
        <button class="btn small ghost" data-action="loan-out-player" data-player="${esc(player.id)}" ${loanOutDisabled ? `disabled title="${esc(loanOutTitle)}"` : `title="${esc(loanOutTitle)}"`}>外租</button>
      </td>
    </tr>`
  }).join('')

  const quickClearRows = sellCandidates.map((player) => {
    const tsubasaBlocked = isTsubasaPlayer(player)
    const retiringBlocked = isRetiringThisSeason(game, player)
    const youthBlocked = youthTransferBlocked(player, now)
    const isLoanedIn = Boolean(player.loan)
    const disabledReason = tsubasaBlocked ? '联动球员禁止出售' : retiringBlocked ? retiringLockReason(player) : isLoanedIn ? '租入球员不可挂牌' : youthBlocked ? '青训保护期' : ''
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num dim">${basePlayerMarketValue(player, valuationSeasonOf(game)).toLocaleString()}</td>
      <td class="num">${suggestedPrice(game, player).toLocaleString()}</td>
      <td class="price-cell"><input type="number" class="compact" min="1" max="9007199254740991" step="1" value="${suggestedPrice(game, player)}" data-club-price="${esc(player.id)}" ${disabledReason ? 'disabled' : ''}><button class="btn small" data-action="club-list" data-player="${esc(player.id)}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : ''}>系统兜底</button></td>
    </tr>`
  }).join('')

  const listings = market?.listings.length
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th>球员</th><th class="num">要价</th><th class="num">系统上限</th><th class="num">概率</th><th></th></tr></thead><tbody>${market.listings.map(({ player, price }) => {
        const marketValue = bestMarketValue(game, player)
        return `<tr data-key="${esc(player.id)}">
        ${nameCell(player)}
        <td class="num">${price.toLocaleString()}</td>
        <td class="num dim">${marketValue.toLocaleString()}</td>
        <td class="num">${Math.round(saleChance(price, marketValue) * 100)}%</td>
        <td class="num"><button class="btn small" data-action="club-cancel" data-player="${esc(player.id)}">取消挂牌</button></td>
      </tr>`
      }).join('')}</tbody></table></div>`
    : '<p class="muted pad">暂无系统兜底挂牌。</p>'

  const notForSaleCount = game.roster.filter(p => playerTransferStatusOf(game, p) === 'not-for-sale').length
  const sell = `<div class="toolbar in-panel">
      ${posSeg(ui.sellPos, 'data-sell-pos')}
      ${sortSelect('sell-sort', ui.sellSort, ui.sellSortDir, SELL_SORT_OPTIONS)}
      <span class="muted small">${sellCandidates.length} / ${game.roster.length} 人 · 非卖品 ${notForSaleCount} 人 · 向 AI 出售扣 ${taxPct}% 团结税</span>
    </div>
    ${sellRows ? `<div class="table-scroll"><table class="dt transfer-table"><thead><tr>
      ${sortHead('data-sell-sort', 'pos', ui.sellSort, ui.sellSortDir, '位置')}
      ${sortHead('data-sell-sort', 'name', ui.sellSort, ui.sellSortDir, '球员')}
      ${sortHead('data-sell-sort', 'ca', ui.sellSort, ui.sellSortDir, '原始 CA', 'num')}
      ${sortHead('data-sell-sort', 'value', ui.sellSort, ui.sellSortDir, '动态身价 / 封顶', 'num')}
      <th>状态</th>
      <th>要价</th>
      <th></th>
    </tr></thead><tbody>${sellRows}</tbody></table></div>` : '<p class="muted pad">该位置没有可展示的球员。</p>'}`
  return `<div class="banner ${open ? 'good' : 'muted'}">${icon('swap', 16)}<b>卖人与外租</b><span>${isOnlineMode() ? `想卖高价点「市场挂牌」（24 小时公开竞拍，全服玩家与 AI 均可出价，首次出价后 2 小时成交，卖方扣 ${taxPct}% 团结税）` : `想卖高价点「推给 AI」（扣 ${taxPct}% 团结税，报价在「收到的报价」确认）`}，急清空间直接点「9折速卖」；外租保留青训减免资格。成交后该球员个人卡会销毁。</span></div>
    ${panel('一线队出售 / 外租', sell, { flush: true })}
    ${panel(`9 折保底挂牌队列 <small>${market?.listings.length ?? 0} 挂牌中</small>`, `
      <div class="toolbar">
        <button class="btn small ghost" data-action="toggle-quick-clear">${ui.quickClearOpen ? '收起自定义挂牌价' : '自定义保底挂牌价'}</button>
        <span class="muted small">系统按 ≤ 90% 估值保底收购，下一轮结算成交</span>
      </div>
      ${listings}
      ${ui.quickClearOpen ? `<div class="table-scroll" style="margin-top:8px"><table class="dt transfer-table"><thead><tr><th>位置</th><th>球员</th><th class="num">原始身价</th><th class="num">9折兜底价</th><th>自定义挂牌</th></tr></thead><tbody>${quickClearRows}</tbody></table></div>` : ''}
    `, { flush: true })}`
}

function auctionTab(): string {
  const economy = economyOf(game)
  const seasonIdx = valuationSeasonOf(game)
  const me = onlineState.user?.id ?? ''
  const { totalCost: committed, spentAfter } = auctionReservation(game, marketState.auctions, me)
  const boardTransfer = isBoardBudgetActive(game) ? Math.max(0, game.board!.current!.transferBudget) : 0
  const totalAvailable = boardTransfer + economy.balance - committed
  const canTrade = transferWindowOpen(game) && (!game.activeMatch || !!game.activeMatch.context.isLeague)
  const clubListings = marketState.auctions
    .filter((auction) => Boolean(auction.listing))
    .slice()
    .sort((a, b) => a.endsAt - b.endsAt)
  const clubListingRows = clubListings.map((auction) => {
    const listing = auction.listing!
    const player = listing.player
    const isSeller = listing.sellerAccountId === me
    const hasBids = auction.bids.length > 0
    const lead = hasBids ? leadingBid(auction) : null
    const mine = lead?.accountId === me
    const next = minimumBid(player, auction, seasonIdx)
    const left = auction.endsAt - serverNow()
    const myCeiling = mine && lead?.maxBid ? `（代理封顶 ${lead.maxBid.toLocaleString()}）` : ''
    const retiring = isRetiringThisSeason(game, player)
    const actionHtml = isSeller
      ? hasBids
        ? `<span class="muted small">已锁定 · 等成交</span>`
        : `<button class="btn small warn" data-action="cancel-market-listing" data-player="${esc(player.id)}">撤回挂牌</button>`
      : mine
        ? `<button class="btn small ghost" data-action="proxy-bid-open" data-player="${esc(player.id)}" ${retiring ? `disabled title="${esc(retiringLockReason(player))}"` : 'title="提高代理封顶上限"'}>调高代理上限</button>`
        : `<input class="bid-input" type="number" min="${next}" step="1000" value="${next}" data-bid-amount aria-label="出价金额" ${retiring ? 'disabled' : ''}><button class="btn small primary" data-action="auction-bid" data-player="${esc(player.id)}" ${canTrade && next > 0 && !retiring ? '' : `disabled${retiring ? ` title="${esc(retiringLockReason(player))}"` : ''}`}>${hasBids ? '加价' : '出价'}</button><button class="btn small ghost" data-action="proxy-bid-open" data-player="${esc(player.id)}" ${canTrade && next > 0 && !retiring ? '' : `disabled${retiring ? ` title="${esc(retiringLockReason(player))}"` : ''}`}>代理封顶</button>`
    return `<tr data-key="listing-${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="dim">${esc(listing.sellerClubName)}${isSeller ? ' <small class="up">(本队)</small>' : ''}</td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(initialDisplayCA(player))}</td>
      <td class="num strong">${(lead ? lead.amount : listing.askingPrice).toLocaleString()}</td>
      <td>${hasBids ? (mine ? `${tag('你领先', 'good')}${myCeiling ? `<small class="dim block-sub">${myCeiling}</small>` : ''}` : esc(lead!.club)) : tag('待出价', 'dim')}</td>
      <td class="num"><span class="countdown ${left < AUCTION_EXTEND_MS ? 'urgent' : ''}" data-countdown-end="${auction.endsAt}">${countdownText(left)}</span></td>
      <td class="num actions-cell">${actionHtml}</td>
    </tr>`
  }).join('')
  const running = marketState.auctions
    .filter((auction) => !auction.listing && marketState.pool.some((player) => player.id === auction.playerId))
    .slice()
    .sort((a, b) => a.endsAt - b.endsAt)
  const auctionRows = running.map((auction) => {
    const player = marketState.pool.find((item) => item.id === auction.playerId)!
    const lead = leadingBid(auction)
    const mine = lead.accountId === me
    const next = minimumBid(player, auction, seasonIdx)
    const left = auction.endsAt - serverNow()
    const myCeiling = mine && lead.maxBid ? `（代理封顶 ${lead.maxBid.toLocaleString()}）` : ''
    const retiring = isRetiringThisSeason(game, player)
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(initialDisplayCA(player))}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num strong">${lead.amount.toLocaleString()}</td>
      <td>${mine ? `${tag('你领先', 'good')}${myCeiling ? `<small class="dim block-sub">${myCeiling}</small>` : ''}` : esc(lead.club)}</td>
      <td class="num"><span class="countdown ${left < AUCTION_EXTEND_MS ? 'urgent' : ''}" data-countdown-end="${auction.endsAt}">${countdownText(left)}</span></td>
      <td class="num actions-cell">${mine ? `<button class="btn small ghost" data-action="proxy-bid-open" data-player="${esc(player.id)}" ${retiring ? `disabled title="${esc(retiringLockReason(player))}"` : 'title="提高代理封顶上限"'}>调高代理上限</button>` : `<input class="bid-input" type="number" min="${next}" step="1000" value="${next}" data-bid-amount aria-label="出价金额" ${retiring ? 'disabled' : ''}><button class="btn small primary" data-action="auction-bid" data-player="${esc(player.id)}" ${canTrade && next > 0 && !retiring ? '' : `disabled${retiring ? ` title="${esc(retiringLockReason(player))}"` : ''}`}>加价</button><button class="btn small ghost" data-action="proxy-bid-open" data-player="${esc(player.id)}" ${canTrade && next > 0 && !retiring ? '' : `disabled${retiring ? ` title="${esc(retiringLockReason(player))}"` : ''}`}>代理封顶</button>`}</td>
    </tr>`
  }).join('')
  const query = ui.clubSearch.trim().toLowerCase()
  const onAuction = new Set(running.map((auction) => auction.playerId))
  const availablePool = marketState.pool.filter((player) => !onAuction.has(player.id))
  const directorWatchIds = new Set(resolveChiefScoutIntel(game)?.marketWatchIds ?? [])
  const isAnyWatch = (player: Pick<Player, 'id' | 'talentWatch' | 'age'>) => isTalentWatchVisible(player) || directorWatchIds.has(player.id)
  const watchCount = availablePool.filter((player) => isAnyWatch(player)).length
  const hasDirectorPicks = availablePool.some((player) => directorWatchIds.has(player.id))
  const showWatchFilter = seasonIdx >= 7 || watchCount > 0 || ui.clubTalentWatchOnly
  const agents = sortFreeAgents(
    availablePool
      .filter((player) => (!ui.clubTalentWatchOnly || isAnyWatch(player)) && matchesPos(player, ui.clubPos) && `${player.name} ${player.enName} ${player.country} ${traitNameOf(player.traitId)} ${traitEffectText(player.traitId)} ${isTalentWatchVisible(player) ? '值得跟踪' : ''} ${directorWatchIds.has(player.id) ? '总监私推' : ''}`.toLowerCase().includes(query))
      .map((player) => ({ player, ca: initialDisplayCA(player), price: minimumBid(player, undefined, seasonIdx) })),
    ui.clubSort,
    ui.clubSortDir,
  )
  const pageSize = 20
  const pages = Math.max(1, Math.ceil(agents.length / pageSize))
  ui.clubPage = Math.min(ui.clubPage, pages - 1)
  const rows = agents.slice(ui.clubPage * pageSize, ui.clubPage * pageSize + pageSize).map(({ player, ca, price: opening }) => {
    const isRegular = !player.starKey && !isTsubasaPlayer(player)
    const retiring = isRetiringThisSeason(game, player)
    const openingTax = computeBuyerTransferTax({ amount: opening, tier: game.season?.tier, spentBefore: spentAfter })
    const disabledReason = retiring
      ? retiringLockReason(player)
      : opening <= 0
        ? '球员估值无效'
        : !canTrade
          ? '比赛进行中不能出价'
          : totalAvailable < openingTax.totalCost
            ? (committed > 0 ? `可用转会预算与余额合计不足（含税需 ${openingTax.totalCost.toLocaleString()}，其他竞拍已占 ${committed.toLocaleString()}）` : boardTransfer > 0 ? `转会预算与余额合计不足（含税需 ${openingTax.totalCost.toLocaleString()}）` : `余额不足（含税需 ${openingTax.totalCost.toLocaleString()}）`)
            : ''
    const isDirWatch = directorWatchIds.has(player.id)
    return `<tr class="clickable${isTalentWatchVisible(player) ? ' is-talent-watch' : ''}${isDirWatch ? ' is-director-watch' : ''}" data-action="detail" data-player="${esc(player.id)}" data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player, isDirWatch)}
      <td class="dim">${esc(countryLabel(player))}</td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num">${marketValueLabel(player)}</td>
      <td class="num actions-cell">
        ${isRegular ? `<button class="btn small primary" data-action="direct-sign-free" data-player="${esc(player.id)}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : 'title="普通自由球员免竞拍等待，按底价即时入队"'}>底价直签</button>` : ''}
        <button class="btn small" data-action="auction-bid" data-player="${esc(player.id)}" data-amount="${opening}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : ''}>${isRegular ? '竞拍' : '出价竞拍'}</button>
        <button class="btn small ghost" data-action="proxy-bid-open" data-player="${esc(player.id)}" data-amount="${opening}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : ''}>代理</button>
      </td>
    </tr>`
  }).join('')
  const logRows = marketState.log.slice(0, 8).map((item) => `<li>${item.club ? `<b>${ownName(item.club, item.club === game.clubName)}</b> 以 ${item.amount.toLocaleString()} 签下 ${esc(item.playerName)}` : `${esc(item.playerName)} 流拍，回到市场`}</li>`).join('')
  return `
    <p class="hint">${icon('clock', 13)} 自由球星第一口出价开启 <b>${AUCTION_DURATION_MS / 60_000} 分钟</b> 竞拍；俱乐部挂牌默认展示 <b>${PLAYER_LISTING_DURATION_MS / 3_600_000} 小时</b>，首次出价后收窄至 <b>${PLAYER_LISTING_BID_COUNTDOWN_MS / 3_600_000} 小时</b> 成交（最后 ${AUCTION_EXTEND_MS / 60_000} 分钟内跟价顺延 ${AUCTION_EXTEND_MS / 60_000} 分钟），<b>全免跟价手续费</b> 并支持代理封顶；买入球员后 48 小时内不可再次挂牌。</p>
    ${clubListings.length ? panel(`俱乐部市场挂牌 <small>${clubListings.length}</small>`, `<div class="table-scroll"><table class="dt auction-table transfer-table"><thead><tr><th>位置</th><th>球员</th><th>挂牌俱乐部</th><th class="num">龄</th><th class="num">原始 CA</th><th class="num">当前 / 起拍价</th><th>领先</th><th class="num">倒计时</th><th class="num">出价</th></tr></thead><tbody>${clubListingRows}</tbody></table></div>`, { flush: true }) : ''}
    ${running.length ? panel(`自由球星竞拍中 <small>${running.length}</small>`, `<div class="table-scroll"><table class="dt auction-table transfer-table"><thead><tr><th>位置</th><th>球员</th><th class="num">龄</th><th class="num">原始 CA</th><th>特性</th><th class="num">当前价</th><th>领先</th><th class="num">倒计时</th><th class="num">出价</th></tr></thead><tbody>${auctionRows}</tbody></table></div>`, { flush: true }) : ''}
    ${panel(`自由球员 <small>${agents.length}</small>`, `
      <p class="hint">自由市场每日北京时间 ${FREE_MARKET_REFRESH_LABEL} 刷新名单；市场球探目标在考察期间及报告完成后额外保留 12 小时。</p>
      <div class="toolbar in-panel">
        <div class="input-icon">${icon('search', 14)}<input id="club-search" placeholder="搜索姓名 / 国家 / 英文名 / 特性" value="${esc(ui.clubSearch)}"></div>
        <button class="btn small" data-action="club-search">搜索</button>
        ${posSeg(ui.clubPos, 'data-club-pos')}
        ${sortSelect('club-sort', ui.clubSort, ui.clubSortDir, FREE_SORT_OPTIONS_ONLINE)}
        ${showWatchFilter ? `<button type="button" class="btn small talent-watch-filter${ui.clubTalentWatchOnly ? ' is-active' : ''}${watchCount > 0 ? ' has-hits' : ''}" data-action="toggle-club-talent-watch" aria-pressed="${ui.clubTalentWatchOnly ? 'true' : 'false'}">${hasDirectorPicks ? '★ 值得跟踪 / 私推' : '★ 值得跟踪'}${watchCount > 0 ? ` <span class="tw-count">${watchCount}</span>` : ' (0)'}</button>` : ''}
        <span class="muted small">阵容 ${game.roster.length} / ${SQUAD_LIMIT} · 余额 ${economy.balance.toLocaleString()}</span>
      </div>
      ${game.roster.length > SQUAD_LIMIT ? `<p class="warn-text">阵容 ${game.roster.length} / ${SQUAD_LIMIT}，已超编：必须裁掉 ${game.roster.length - SQUAD_LIMIT} 人才能进入比赛。</p>` : ''}
      ${rows ? `<div class="table-scroll"><table class="dt transfer-table"><thead><tr>
        ${sortHead('data-club-sort', 'pos', ui.clubSort, ui.clubSortDir, '位置')}
        ${sortHead('data-club-sort', 'name', ui.clubSort, ui.clubSortDir, '球员')}
        <th>国籍</th>
        ${sortHead('data-club-sort', 'age', ui.clubSort, ui.clubSortDir, '龄', 'num')}
        ${sortHead('data-club-sort', 'ca', ui.clubSort, ui.clubSortDir, '原始 CA', 'num')}
        <th>特性</th>
        ${sortHead('data-club-sort', 'price', ui.clubSort, ui.clubSortDir, '起拍价', 'num')}
        <th></th>
      </tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted pad">${marketState.pool.length ? '没有符合条件的球员。' : '正在加载自由市场…'}</p>`}
      <div class="pager"><button class="btn small" data-action="club-prev" ${ui.clubPage === 0 ? 'disabled' : ''}>${icon('left', 13)}上一页</button><span class="muted small">${ui.clubPage + 1} / ${pages}</span><button class="btn small" data-action="club-next" data-pages="${pages}" ${ui.clubPage >= pages - 1 ? 'disabled' : ''}>下一页${icon('right', 13)}</button></div>
    `, { flush: true })}
    ${logRows ? panel('最近成交', `<ul class="auction-log">${logRows}</ul>`) : ''}
  `
}

function freeTab(): string {
  if (isOnlineMode()) return auctionTab()
  const economy = economyOf(game)
  const query = ui.clubSearch.trim().toLowerCase()
  const now = Date.now()
  const seasonIdx = valuationSeasonOf(game)
  const availablePool = game.freeStars.filter((player) => isLocalFreeAgentAvailable(game, player, now))
  const directorWatchIds = new Set(resolveChiefScoutIntel(game)?.marketWatchIds ?? [])
  const isAnyWatch = (player: Pick<Player, 'id' | 'talentWatch' | 'age'>) => isTalentWatchVisible(player) || directorWatchIds.has(player.id)
  const watchCount = availablePool.filter((player) => isAnyWatch(player)).length
  const hasDirectorPicks = availablePool.some((player) => directorWatchIds.has(player.id))
  const showWatchFilter = seasonIdx >= 7 || watchCount > 0 || ui.clubTalentWatchOnly
  // 特性也能搜：想找“单刀”“点球”的球星时不用一个个点开看。
  // 球星只在挂牌日出现在市场；不在窗口里的直接不列出来（这是隐藏日程）。
  const agents = sortFreeAgents(
    availablePool
      .filter((player) => !ui.clubTalentWatchOnly || isAnyWatch(player))
      .filter((player) => matchesPos(player, ui.clubPos))
      .filter((player) => `${player.name} ${player.enName} ${player.country} ${traitNameOf(player.traitId)} ${traitEffectText(player.traitId)} ${isTalentWatchVisible(player) ? '值得跟踪' : ''} ${directorWatchIds.has(player.id) ? '总监私推' : ''}`.toLowerCase().includes(query))
      .map((player) => ({ player, ca: initialDisplayCA(player), price: freeAgentAsking(game, player) })),
    ui.clubSort,
    ui.clubSortDir,
  )
  const pageSize = 20
  const pages = Math.max(1, Math.ceil(agents.length / pageSize))
  ui.clubPage = Math.min(ui.clubPage, pages - 1)
  const rows = agents.slice(ui.clubPage * pageSize, ui.clubPage * pageSize + pageSize).map(({ player, ca, price }) => {
    const available = isLocalFreeAgentAvailable(game, player, now)
    const retiring = isRetiringThisSeason(game, player)
    const isDirWatch = directorWatchIds.has(player.id)
    return `<tr class="clickable ${available ? '' : 'dim-row'}${isTalentWatchVisible(player) ? ' is-talent-watch' : ''}${isDirWatch ? ' is-director-watch' : ''}" data-action="detail" data-player="${esc(player.id)}" data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player, isDirWatch)}
      <td class="dim">${esc(countryLabel(player))}</td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num">${marketValueLabel(player)}</td>
      <td class="num">${!available
        ? '<span class="muted small">未挂牌</span>'
        : retiring
          ? `<button class="btn small" data-action="club-buy" data-player="${esc(player.id)}" disabled title="${esc(retiringLockReason(player))}">本季末退役</button>`
          : `<button class="btn small" data-action="club-buy" data-player="${esc(player.id)}" ${game.activeMatch || price <= 0 || !transferWindowOpen(game) ? 'disabled' : ''}>谈判</button>`}</td>
    </tr>`
  }).join('')
  return panel(`自由球员 <small>${agents.length}</small>`, `
    <div class="toolbar in-panel">
      <div class="input-icon">${icon('search', 14)}<input id="club-search" placeholder="搜索姓名 / 国家 / 英文名 / 特性" value="${esc(ui.clubSearch)}"></div>
      <button class="btn small" data-action="club-search">搜索</button>
      ${posSeg(ui.clubPos, 'data-club-pos')}
      ${sortSelect('club-sort', ui.clubSort, ui.clubSortDir, FREE_SORT_OPTIONS_OFFLINE)}
      ${showWatchFilter ? `<button type="button" class="btn small talent-watch-filter${ui.clubTalentWatchOnly ? ' is-active' : ''}${watchCount > 0 ? ' has-hits' : ''}" data-action="toggle-club-talent-watch" aria-pressed="${ui.clubTalentWatchOnly ? 'true' : 'false'}">${hasDirectorPicks ? '★ 值得跟踪 / 私推' : '★ 值得跟踪'}${watchCount > 0 ? ` <span class="tw-count">${watchCount}</span>` : ' (0)'}</button>` : ''}
      <span class="muted small">阵容 ${game.roster.length} / ${SQUAD_LIMIT} · 余额 ${economy.balance.toLocaleString()}</span>
    </div>
    <p class="hint">自由市场每日北京时间 ${FREE_MARKET_REFRESH_LABEL} 刷新名单；市场球探目标在考察期间及报告完成后额外保留 12 小时，并非独占，仍可能被他人签走。签人要谈判：他会问你的赛季目标和给他的位置，报价越高成功率越高。不是所有球员随时都能碰到。</p>
    ${game.roster.length > SQUAD_LIMIT ? `<p class="warn-text">阵容 ${game.roster.length} / ${SQUAD_LIMIT}，已超编：必须裁掉 ${game.roster.length - SQUAD_LIMIT} 人才能进入比赛。</p>` : ''}
    ${rows ? `<div class="table-scroll"><table class="dt"><thead><tr>
      ${sortHead('data-club-sort', 'pos', ui.clubSort, ui.clubSortDir, '位置')}
      ${sortHead('data-club-sort', 'name', ui.clubSort, ui.clubSortDir, '球员')}
      <th>国籍</th>
      ${sortHead('data-club-sort', 'age', ui.clubSort, ui.clubSortDir, '龄', 'num')}
      ${sortHead('data-club-sort', 'ca', ui.clubSort, ui.clubSortDir, '原始 CA', 'num')}
      <th>特性</th>
      ${sortHead('data-club-sort', 'price', ui.clubSort, ui.clubSortDir, '底价', 'num')}
      <th></th>
    </tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('没有匹配的自由球员。')}
    <div class="pager"><button class="btn small" data-action="club-prev" ${ui.clubPage === 0 ? 'disabled' : ''}>${icon('left', 13)}上一页</button><span class="muted small">${ui.clubPage + 1} / ${pages}</span><button class="btn small" data-action="club-next" ${ui.clubPage >= pages - 1 ? 'disabled' : ''}>下一页${icon('right', 13)}</button></div>
  `, { flush: true })
}

/** S5 FM 引援雷达：整合 FFP 清洗特惠、合同年、R20+ 博斯曼免签、解约金与年轻租借筛选。 */
function aiTab(): string {
  const open = transferWindowOpen(game)
  const online = isOnlineMode()
  const now = online ? serverNow() : Date.now()
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const round = game.season.round ?? 1
  const filter: RadarQuickFilter = ui.radarFilter ?? 'all'
  const all = online
    ? aiTransferMarket.offers.map((item) => ({ team: { id: item.teamId, name: item.teamName }, player: item.player, asking: item.asking, terms: item.terms, blocked: item.blocked, swapOnly: item.swapOnly, ca: item.player.ca }))
    : aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) }).map((item) => ({ ...item, ca: initialDisplayCA(item.player) }))
  const teams = [...new Map(all.map((item) => [item.team.id, item.team.name])).entries()]
  const search = ui.aiBuySearch.trim().toLowerCase()
  const sortKey: AiTransferSortKey = ui.aiBuySort
  const sortDir: 1 | -1 = ui.aiBuySortDir

  const isBosmanOk = (p: Pick<Player, 'age' | 'loan'> & { contract?: { expiresSeason?: number } }) => !p.loan && round >= BOSMAN_OPEN_ROUND && (p.age ?? 24) >= BOSMAN_MIN_AGE && p.contract?.expiresSeason !== undefined && p.contract.expiresSeason <= seasonIdx
  const isExpiring = (p: Pick<Player, 'loan'> & { contract?: { expiresSeason?: number } }) => !p.loan && p.contract?.expiresSeason !== undefined && p.contract.expiresSeason <= seasonIdx + 1
  const hasClause = (p: Pick<Player, 'loan'> & { contract?: { releaseClause?: number; relegationReleaseClause?: number } }, tId: string, tClause?: number) => !p.loan && Boolean(tClause || p.contract?.releaseClause || (p.contract?.relegationReleaseClause && round <= 10 && game.world?.relegatedClubIds?.includes(tId)))
  const loanWindowErr = loanWindowError(game)
  const isLoanable = (p: Pick<Player, 'name' | 'age' | 'loan'>, terms: ReleaseAssessment) => loanInRejectionReason({ player: p, terms }) === null
  const radarWatchCount = all.filter((item) => isTalentWatchVisible(item.player)).length

  const rows = all
    .filter((item) => (ui.aiBuyTeam === 'ALL' || item.team.id === ui.aiBuyTeam)
      && matchesPos(item.player, ui.aiBuyPos)
      && (!ui.aiBuyOnlyAvailable || (item.asking !== null && (!item.blocked || item.swapOnly)))
      && (filter === 'all'
        || (filter === 'ffp' && Boolean(item.terms.fireSale || (item.terms.requiredPremium ?? 1) < 0))
        || (filter === 'expiring' && isExpiring(item.player))
        || (filter === 'free-eligible' && isBosmanOk(item.player))
        || (filter === 'clause' && hasClause(item.player, item.team.id, item.terms.releaseClause))
        || (filter === 'loanable' && !loanWindowErr && !item.blocked && isLoanable(item.player, item.terms))
        || (filter === 'talent-watch' && isTalentWatchVisible(item.player)))
      && (!search || [item.player.name, item.player.enName, item.player.country, item.team.name, isTalentWatchVisible(item.player) ? '值得跟踪' : ''].some((value) => value?.toLowerCase().includes(search))))
    .sort((a, b) => {
      if (sortKey === 'asking') {
        const availA = a.asking !== null && (!a.blocked || Boolean(a.swapOnly))
        const availB = b.asking !== null && (!b.blocked || Boolean(b.swapOnly))
        if (availA !== availB) return availA ? -1 : 1
        if (availA && availB && a.asking !== b.asking) return (a.asking! - b.asking!) * sortDir
        return b.ca - a.ca || a.player.name.localeCompare(b.player.name, 'zh-CN')
      }
      let diff = 0
      switch (sortKey) {
        case 'pos': diff = comparePlayerPosition(a.player, b.player); break
        case 'name': diff = a.player.name.localeCompare(b.player.name, 'zh-CN'); break
        case 'age': diff = (a.player.age ?? 24) - (b.player.age ?? 24); break
        case 'value': diff = a.terms.value - b.terms.value; break
        case 'minutes': diff = a.terms.minutesShare - b.terms.minutesShare; break
        case 'ca':
        default: diff = a.ca - b.ca; break
      }
      if (diff !== 0) return diff * sortDir
      return b.ca - a.ca || a.player.name.localeCompare(b.player.name, 'zh-CN')
    })
  const pageSize = 20
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  ui.aiBuyPage = Math.min(ui.aiBuyPage, pages - 1)
  const body = rows.slice(ui.aiBuyPage * pageSize, ui.aiBuyPage * pageSize + pageSize).map(({ team, player, asking, terms, blocked, swapOnly, ca }) => {
    const retiring = isRetiringThisSeason(game, player) || Boolean(terms.retiring)
    const isLoanedPlayer = Boolean(player.loan)
    const bosmanReady = !retiring && !isLoanedPlayer && isBosmanOk(player)
    const relClause = retiring || isLoanedPlayer
      ? undefined
      : (terms.releaseClause
        ?? (player.contract?.relegationReleaseClause && round <= 10 && game.world?.relegatedClubIds?.includes(team.id)
          ? player.contract.relegationReleaseClause
          : player.contract?.releaseClause))
    const loanReady = !loanWindowErr && !retiring && !isLoanedPlayer && !blocked && isLoanable(player, terms)
    const fireTag = terms.fireSale ? ` ${tag('FFP特惠', 'warn')}` : ''
    const expiryText = player.contract?.expiresSeason ? `S${player.contract.expiresSeason}到期` : ''
    const contractSub = [expiryText, relClause ? `解约金 ${relClause.toLocaleString()}` : ''].filter(Boolean).join(' · ')
    const untouchable = terms.requiredPremium === null
    const dailyStarterCapped = untouchable && Boolean(terms.reasons[0]?.includes('单日主力限售'))
    const canNegotiateSwapOnly = Boolean(swapOnly && !isLoanedPlayer && !retiring && !untouchable && asking !== null)
    const unavailableReason = isLoanedPlayer
      ? `${player.name} 当前为租借加盟球员，不可谈判转会或转租`
      : retiring
        ? (terms.reasons[0] ?? retiringLockReason(player))
        : untouchable
          ? terms.reasons[0] ?? '球队核心非卖品'
          : canNegotiateSwapOnly
            ? null
            : (blocked ?? (asking === null ? '球员数据无效' : null))
    const label = isLoanedPlayer
      ? '租借中'
      : retiring
        ? '本季末退役'
        : dailyStarterCapped
          ? '今日限售主力'
          : untouchable
            ? '非卖品'
            : isTsubasaPlayer(player)
              ? '不可出售'
              : '暂不可谈'
    const swapTip = canNegotiateSwapOnly ? (blocked ?? '对方阵容触底，附带同位/升级球员互换即可谈判') : null
    const cooldowns = game.transferLedger?.negotiationCooldowns
    const coolUntil = Math.max(cooldowns?.[`club:${team.id}:${player.id}`] ?? 0, cooldowns?.[`player:${player.id}`] ?? 0)
    return `<tr${isTalentWatchVisible(player) ? ' class="is-talent-watch"' : ''} data-key="${esc(player.id)}">
      <td>${clubName(team.id, 14)}</td>
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${tag(SQUAD_STATUS_LABELS[terms.status], STATUS_TONE[terms.status])}${fireTag}${contractSub ? `<small class="${relClause ? 'gold' : 'dim'} block-sub">${contractSub}</small>` : ''}</td>
      <td class="num">${coolUntil > now ? `<span class="radar-cooldown" data-radar-cooldown="${coolUntil}" title="谈判冷却剩余时间" aria-label="谈判冷却剩余时间">${icon('clock', 14)}<span data-countdown-end="${coolUntil}">${countdownText(coolUntil - now)}</span></span>` : '—'}</td>
      <td class="num dim">${terms.value.toLocaleString()}</td>
      <td class="num"${unavailableReason ? ` title="${esc(unavailableReason)}"` : swapTip ? ` title="${esc(swapTip)}"` : ''}>${unavailableReason || asking === null ? tag(label, retiring || (untouchable && !dailyStarterCapped) ? 'bad' : 'warn') : canNegotiateSwapOnly ? `${asking.toLocaleString()}<small class="block-sub">${tag('仅限互换', 'warn')}</small>` : asking.toLocaleString()}</td>
      <td class="num actions-cell">
        <button class="btn small primary" data-action="club-buy-ai" data-team="${esc(team.id)}" data-player="${esc(player.id)}" ${unavailableReason ? `title="${esc(unavailableReason)}"` : swapTip ? `title="${esc(swapTip)}"` : game.activeMatch ? 'title="比赛进行中暂不可谈判"' : ''} ${!open || unavailableReason || game.activeMatch ? 'disabled' : ''}>${canNegotiateSwapOnly ? '互换谈' : '谈判'}</button>
        ${relClause ? `<button class="btn small" data-action="trigger-clause" data-team="${esc(team.id)}" data-player="${esc(player.id)}" ${game.activeMatch ? 'disabled' : ''}>解约金</button>` : ''}
        ${bosmanReady ? `<button class="btn small" data-action="sign-bosman" data-team="${esc(team.id)}" data-player="${esc(player.id)}" ${game.activeMatch ? 'disabled' : ''}>0费预签</button>` : ''}
        ${loanReady ? `<button class="btn small ghost" data-action="loan-in-player" data-team="${esc(team.id)}" data-player="${esc(player.id)}" ${game.activeMatch ? 'disabled' : ''}>租入</button>` : ''}
      </td>
    </tr>`
  }).join('')
  const teamOptions = ['<option value="ALL">全部球队</option>', ...teams.map(([id, name]) => `<option value="${esc(id)}" ${ui.aiBuyTeam === id ? 'selected' : ''}>${esc(name)}</option>`)].join('')
  const posOptions = AI_POS_OPTIONS_HTML.join('').replace(`value="${ui.aiBuyPos}"`, `value="${ui.aiBuyPos}" selected`)
  const filterPills: { id: RadarQuickFilter; label: string }[] = [
    { id: 'all', label: '全部' },
    { id: 'ffp', label: 'FFP特惠' },
    { id: 'expiring', label: '合同将到期' },
    { id: 'free-eligible', label: `R${BOSMAN_OPEN_ROUND}+ 免签` },
    { id: 'clause', label: '含解约金' },
    { id: 'loanable', label: '可租借' },
    ...(seasonIdx >= 7 || radarWatchCount > 0 || filter === 'talent-watch'
      ? [{ id: 'talent-watch' as const, label: radarWatchCount > 0 ? `★ 值得跟踪 (${radarWatchCount})` : '★ 值得跟踪' }]
      : []),
  ]
  return `<div class="banner ${game.activeMatch ? 'warn' : open ? 'good' : 'muted'}">${icon('swap', 16)}<b>${game.activeMatch ? '比赛进行中暂不可谈判' : '从 AI 球队买人'}</b><span>${game.activeMatch ? '当前有比赛正在进行，结束后即可恢复谈判。' : `点击「谈判」即可查看情报并一键全现金签约，想省现金可在弹窗里展开分期/互换；也支持解约金、R${BOSMAN_OPEN_ROUND}+ 0费预签与租借。`}</span></div>
    ${panel(`全世界 AI 球队 <small>${rows.length} 人</small>`, `
      <div class="toolbar in-panel" style="gap:6px;flex-wrap:wrap">
        <div class="seg">${filterPills.map(f => `<button class="btn small ${filter === f.id ? 'primary' : 'ghost'}${f.id === 'talent-watch' ? ` talent-watch-filter${filter === f.id ? ' is-active' : ''}${radarWatchCount > 0 ? ' has-hits' : ''}` : ''}" data-action="radar-filter" data-filter="${f.id}">${f.label}</button>`).join('')}</div>
      </div>
      <div class="toolbar in-panel">
        <input id="ai-buy-search" class="compact" placeholder="搜索球员 / 球队 / 国家" value="${esc(ui.aiBuySearch)}">
        <select id="ai-buy-team" class="compact">${teamOptions}</select>
        <select id="ai-buy-pos" class="compact">${posOptions}</select>
        ${sortSelect('ai-buy-sort', sortKey, sortDir, AI_SORT_OPTIONS)}
        <label class="check-field"><input type="checkbox" id="ai-buy-available" ${ui.aiBuyOnlyAvailable ? 'checked' : ''}>仅看可谈</label>
        ${online ? `<button class="btn small" data-action="ai-buy-refresh" ${aiTransferMarket.loading ? 'disabled' : ''}>${aiTransferMarket.loading ? '加载中…' : '刷新名单'}</button>` : ''}
        <span class="muted small">余额 ${economyOf(game).balance.toLocaleString()}</span>
      </div>
      ${aiTransferMarket.error && online ? `<p class="warn-text pad">${esc(aiTransferMarket.error)}，请刷新重试。</p>` : ''}
      ${body ? `<div class="table-scroll"><table class="dt transfer-table"><thead><tr>
        <th>球队</th>
        ${sortHead('data-ai-sort', 'pos', sortKey, sortDir, '位置')}
        ${sortHead('data-ai-sort', 'name', sortKey, sortDir, '球员')}
        ${sortHead('data-ai-sort', 'age', sortKey, sortDir, '龄', 'num')}
        ${sortHead('data-ai-sort', 'ca', sortKey, sortDir, '原始 CA', 'num')}
        <th>地位 / 合同</th>
        <th>冷却</th>
        ${sortHead('data-ai-sort', 'value', sortKey, sortDir, '身价', 'num')}
        ${sortHead('data-ai-sort', 'asking', sortKey, sortDir, '要价', 'num')}
        <th></th>
      </tr></thead><tbody>${body}</tbody></table></div>` : emptyState(online && aiTransferMarket.loading ? '正在加载全世界 AI 球员…' : '没有符合条件的球员。')}
      <div class="pager"><button class="btn small" data-action="ai-buy-prev" ${ui.aiBuyPage === 0 ? 'disabled' : ''}>${icon('left', 13)}上一页</button><span class="muted small">${ui.aiBuyPage + 1} / ${pages}</span><button class="btn small" data-action="ai-buy-next" data-pages="${pages}" ${ui.aiBuyPage >= pages - 1 ? 'disabled' : ''}>下一页${icon('right', 13)}</button></div>
    `, { flush: true })}`
}

const OFFER_STATUS: Record<TransferOffer['status'], string> = { pending: '待回复', accepted: '已接受', rejected: '已拒绝', expired: '已过期（视为拒绝）', withdrawn: '已撤回' }

/** 报价与谈判收件箱：含 8% 团结税、2 轮结构化还价、引发竞价及高价拒绝办公室对话。 */
function offersTab(): string {
  const offers = game.transferOffers ?? []
  const pending = offers.filter((offer) => offer.status === 'pending')
  const done = offers.filter((offer) => offer.status !== 'pending').slice(0, 12)
  const taxPct = Math.round(TRANSFER_SOLIDARITY_TAX_RATE * 100)
  const acceptBlocked = !!game.activeMatch || !transferWindowOpen(game)
  const acceptReason = game.activeMatch ? '比赛进行中，暂不能接受转会报价（可先拒绝或等比赛结束）' : !transferWindowOpen(game) ? '转会窗口已关闭' : ''
  const office = game.offerOfficeDialog
  const officePlayer = office ? game.roster.find((item) => item.id === office.playerId) : undefined
  const officeRenewPreview = officePlayer ? previewContractRenewal(game, officePlayer, undefined, { allowTransferRequest: true }) : null
  const officeRenewBlocked = Boolean(officeRenewPreview && !officeRenewPreview.canRenew)
  const officePanel = office
    ? panel(`办公室留人面谈 · ${esc(office.playerName)}`, `
        <div class="banner warn">${icon('alert', 16)}<b>${esc(office.clubName)} 的高价报价（${office.amount.toLocaleString()}）已被你拒绝，${esc(office.playerName)} 来到办公室询问未来规划</b></div>
        <div class="toolbar" style="margin-top:8px;gap:8px;flex-wrap:wrap">
          <button class="btn small primary" data-action="office-dialog-choice" data-choice="renew"${officeRenewBlocked ? ` disabled title="${esc(officeRenewPreview?.reason ?? '当前合同已签满或无法续约')}"` : ''}>加薪续约留队（前往合同页签字）</button>
          <input type="number" class="compact" min="${office.amount}" step="1000" value="${ui.officeDialogAskingDraft || office.suggestedAsking}" data-office-asking aria-label="承诺放行心理标价">
          <button class="btn small" data-action="office-dialog-choice" data-choice="set-asking">承诺心理标价放行（零精力惩罚）</button>
          <button class="btn small ghost" data-action="office-dialog-choice" data-choice="hard-reject">强硬拒绝（触发 ${UNHAPPY_HOURS}h 短暂不满）</button>
        </div>
      `)
    : ''
  const rows = pending.map((offer) => {
    const player = game.roster.find((item) => item.id === offer.playerId)
    const retiring = Boolean(player && isRetiringThisSeason(game, player))
    const offerAcceptBlocked = acceptBlocked || retiring
    const offerAcceptReason = retiring ? retiringLockReason(player!) : acceptReason
    const offerActionBlocked = retiring || Boolean(game.activeMatch)
    const totalOfferVal = offer.amount + (offer.swapPlayer?.value ?? 0)
    const premium = offer.value > 0 ? totalOfferVal / offer.value - 1 : 0
    const netPreview = Math.floor(offer.amount * (1 - TRANSFER_SOLIDARITY_TAX_RATE))
    const swapLabel = offer.swapPlayer
      ? `<small class="gold block-sub">互换 ${esc(offer.swapPlayer.playerName)} (${esc(offer.swapPlayer.position)} · CA ${offer.swapPlayer.baseCa} · 估 ${offer.swapPlayer.value.toLocaleString()})</small>`
      : ''
    const high = isHighOffer(offer, game)
    const alreadyLocked = isPlayerNotForSale(game, offer.playerId)
    const countersUsed = offer.counterRounds ?? 0
    const counterDraft = ui.offerCounterDraft?.offerId === offer.id ? ui.offerCounterDraft : null
    return `<tr data-key="${esc(offer.id)}">
      <td>${clubName(offer.clubId, 14)}</td>
      <td>${player ? playerPositionBadge(player) : ''}</td>
      <td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(offer.playerId)}">${esc(offer.playerName)}</button>${retiring ? tag('本季末退役', 'bad') : ''}${player ? `<small>${player.age ?? 24} 岁 · 原始 CA ${initialDisplayCA(player).toFixed(0)}</small>` : ''}</td>
      <td class="num strong">${offer.swapPlayer ? `${offer.amount > 0 ? `现金 ${offer.amount.toLocaleString()}` : '纯球员互换'}${swapLabel}<small class="up block-sub">合估 ${totalOfferVal.toLocaleString()}${offer.amount > 0 ? ` · 现金实收 ${netPreview.toLocaleString()}` : ''}</small>` : `${offer.amount.toLocaleString()}<small class="up block-sub">税后实收 ${netPreview.toLocaleString()}</small>`}</td>
      <td class="num dim">${offer.value.toLocaleString()}</td>
      <td class="num ${premium >= 0 ? 'up' : 'down'}">${premium >= 0 ? '+' : ''}${Math.round(premium * 100)}%</td>
      <td>${high ? tag(`高价拒绝可进面谈`, 'gold') : '<span class="muted small">常规报价</span>'}${countersUsed > 0 ? `<small class="dim block-sub">还价 ${countersUsed}/2</small>` : ''}</td>
      <td class="num"><span class="countdown" data-countdown-end="${offer.expiresAt}">${countdownText(offer.expiresAt - serverNow())}</span></td>
      <td class="num actions-cell">
        <button class="btn small primary" data-action="offer-accept" data-offer="${esc(offer.id)}" ${offerAcceptBlocked ? `disabled title="${esc(offerAcceptReason)}"` : `title="接受并成交，税后实收 ${netPreview.toLocaleString()}"`}>接受</button>
        <button class="btn small" data-action="offer-counter-open" data-offer="${esc(offer.id)}" ${offer.swapPlayer ? 'disabled title="球员互换报价请直接接受或拒绝"' : retiring ? `disabled title="${esc(retiringLockReason(player!))}"` : countersUsed >= 2 || game.activeMatch ? 'disabled title="每份报价最多还价 2 轮"' : ''}>还价</button>
        <button class="btn small ghost" data-action="offer-bidwar" data-offer="${esc(offer.id)}" ${offerActionBlocked ? `disabled title="${esc(retiring ? retiringLockReason(player!) : '比赛进行中')}"` : ''} title="通知其他潜在买家加入微型竞价 (+3%–8%)">引竞价</button>
        <button class="btn small ghost" data-action="offer-reject" data-offer="${esc(offer.id)}">拒绝</button>
        ${!alreadyLocked && !retiring ? `<button class="btn small ghost" data-action="offer-reject-lock" data-offer="${esc(offer.id)}" title="拒绝这份报价并将该球员设为非卖品，之后不再收到 AI 报价">${icon('lock', 11)}非卖</button>` : ''}
      </td>
    </tr>${counterDraft ? `<tr class="sub-row"><td colspan="9">
      <div class="toolbar in-panel" style="gap:8px;flex-wrap:wrap">
        <label>还价现金 <input type="number" class="compact" step="1000" value="${counterDraft.upfront}" data-counter-field="upfront"></label>
        <button class="btn small ghost" data-action="offer-counter-preset" data-offer="${esc(offer.id)}" data-pct="8">+8%</button>
        <button class="btn small ghost" data-action="offer-counter-preset" data-offer="${esc(offer.id)}" data-pct="15">+15%</button>
        <button class="btn small primary" data-action="offer-counter-submit" data-offer="${esc(offer.id)}">提交还价 (${countersUsed + 1}/2)</button>
        <button class="btn small ghost" data-action="offer-counter-close">收起</button>
      </div>
      <details class="counter-advanced"${counterDraft.instTotal > 0 || counterDraft.sellOnPct > 0 ? ' open' : ''}>
        <summary>高级还价（附加 2 季分期 / 二次利润分成）</summary>
        <div class="toolbar in-panel" style="gap:8px;flex-wrap:wrap;margin-top:6px">
          <label>2季分期总额 <input type="number" class="compact" step="1000" min="0" value="${counterDraft.instTotal}" data-counter-field="instTotal"></label>
          <label>利润分成% <input type="number" class="compact" min="0" max="25" step="5" value="${Math.round(counterDraft.sellOnPct * 100)}" data-counter-field="sellOnPct"></label>
        </div>
      </details>
    </td></tr>` : ''}`
  }).join('')
  const history = done.map((offer) => `<li>${kw(offer.clubName, 'club')} ${offer.swapPlayer ? `以 ${kw(offer.swapPlayer.playerName, 'person')} + 现金 ${kw(offer.amount.toLocaleString(), 'num')} 互换求购` : `出价 ${kw(offer.amount.toLocaleString(), 'num')} 求购`} ${kw(offer.playerName, 'person')} · ${OFFER_STATUS[offer.status]}${offer.note ? ` · <span class="muted">${esc(offer.note)}</span>` : ''}</li>`).join('')
  return `${officePanel}${panel(`待回复的报价 <small>${pending.length}</small>`, rows
      ? `${acceptReason ? `<p class="hint">${esc(acceptReason)}</p>` : ''}<div class="table-scroll"><table class="dt transfer-table"><thead><tr><th>求购球队</th><th>位置</th><th>球员</th><th class="num">报价 / 税后</th><th class="num">身价</th><th class="num">溢价</th><th>状态</th><th class="num">剩余</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('暂时没有报价。可在「卖人与外租」点击「推给 AI」主动招揽买家。'), { flush: true })}
    <details class="nego-advanced transfer-rules-toggle">
      <summary>报价与团结税说明（扣 ${taxPct}% 团结税 · 最多 2 轮还价 · 高价拒绝进面谈）</summary>
      <ul class="rule-list" style="margin-top:8px">
        <li>${icon('coin', 13)}向 AI 出售球员扣 <b>${taxPct}% 团结税</b>（实收 92%），防止短炒套利。</li>
        <li>${icon('clock', 13)}每份报价最多还价 2 轮，也可点「引竞价」吸引其他球队 +3%–8% 加价。</li>
        <li>${icon('alert', 13)}高价拒绝先弹出留人面谈，可加薪续约或设心理放行价实现零处罚。</li>
      </ul>
    </details>
    ${history ? panel('最近处理的报价', `<ul class="auction-log">${history}</ul>`) : ''}`
}

function ledgerTab(): string {
  const ledger = ensureTransferLedger(game)
  const tier = game.season.tier ?? 'division2'
  const round = game.season.round ?? 1
  const curDebt = currentInstallmentDebt(ledger)
  const maxDebt = maxInstallmentDebt(tier)
  const loansIn = ledger.activeLoans.filter(l => l.toClubId === 'player')
  const loansOut = ledger.activeLoans.filter(l => l.fromClubId === 'player')
  const instOutRows = ledger.installmentsOut.map(item => `<li>向 <b>${esc(item.toClubName)}</b> 支付 <b>${esc(item.playerName)}</b> 分期：每季 ${item.perSeason.toLocaleString()} · 剩余 ${item.remainingSeasons} 季</li>`).join('')
  const instInRows = ledger.installmentsIn.map(item => `<li>从 <b>${esc(item.fromClubName)}</b> 收取 <b>${esc(item.playerName)}</b> 分期：每季 ${item.perSeason.toLocaleString()} · 剩余 ${item.remainingSeasons} 季</li>`).join('')
  const preRows = ledger.preContracts.map(pre => `<li>${pre.toClubId === 'player' ? tag('免签加盟', 'good') : tag('即将免签离队', 'warn')} <b>${esc(pre.playerName)}</b> (${pre.fromClubId === 'player' ? `→ ${esc(pre.toClubName)}` : `来自 ${esc(pre.fromClubName)}`}) · 第 ${pre.arrivesSeason} 赛季初生效 · 0 转会费 · 周薪 ${pre.wage.toLocaleString()}</li>`).join('')
  const loanInRows = loansIn.map(l => `<li>${tag('租入', 'info')} <b>${esc(l.playerName)}</b>（来自 ${esc(l.fromClubName)}）· 承担薪资 ${Math.round(l.wageShare * 100)}% · 承诺角色 ${esc(l.promisedRole)} ${l.futureFee ? `· ${l.mandatoryBuy ? '强制买断' : '可选买断'} ${l.futureFee.toLocaleString()} <button class="btn small primary" data-action="loan-buy-option" data-agreement="${esc(l.id)}">立即行使买断</button>` : ''}</li>`).join('')
  const loanOutRows = loansOut.map(l => `<li>${tag('外租', 'good')} <b>${esc(l.playerName)}</b>（租给 ${esc(l.toClubName)}）· 对方承担 ${Math.round(l.wageShare * 100)}% ${l.recallAllowed ? `<button class="btn small ${round >= 19 && round <= 20 ? 'primary' : 'ghost'}" data-action="loan-recall" data-agreement="${esc(l.id)}" ${round >= 19 && round <= 20 ? '' : 'disabled title="冬窗第 19–20 轮可免费召回"'}>冬窗召回 (R19-20)</button>` : '<span class="muted small">含租借费不可提前召回</span>'}</li>`).join('')
  const sellOnRows = ledger.sellOnClauses.map(s => `<li><b>${esc(s.beneficiaryClubName)}</b> 持有球员 <b>${esc(s.playerId)}</b> 超过 ${s.baseFee.toLocaleString()} 利润部分的 ${Math.round(s.profitPct * 100)}% 二次分成</li>`).join('')
  const addonRows = ledger.addOnsPending.map(a => `<li>待兑现浮动条款：<b>${esc(a.type === 'appearances' ? `出场达 ${a.targetAppearances} 场` : '夺冠/升级')}</b> 触发向 ${esc(a.toClubId)} 支付 ${a.amount.toLocaleString()}（截止 S${a.targetSeason}）</li>`).join('')

  return `<div class="kpi-row">
      ${tile('当前分期负债 / 上限', `${curDebt.toLocaleString()} / ${maxDebt.toLocaleString()}`, '上限为本级 38 轮基础收入的 40%')}
      ${tile('租借名额占用', `租入 ${loansIn.length}/2 · 外租 ${loansOut.length}/3`, '外租保留忠臣青训资格并照常涨风格烙印')}
      ${tile('免签预签 (Bosman)', `${ledger.preContracts.length} 份待换季生效`, `每季最多主动预签 2 人`)}
    </div>
    <div class="grid two">
      ${panel(`分期应付与应收 <small>${ledger.installmentsOut.length + ledger.installmentsIn.length}</small>`, instOutRows || instInRows ? `<ul class="rule-list">${instOutRows}${instInRows}</ul>` : '<p class="muted pad">暂无未结清跨季分期。</p>')}
      ${panel(`租借协议管理 <small>${ledger.activeLoans.length}</small>`, loanInRows || loanOutRows ? `<ul class="rule-list">${loanInRows}${loanOutRows}</ul>` : '<p class="muted pad">暂无进行中的租借协议。</p>')}
      ${panel(`博斯曼免签预签 <small>${ledger.preContracts.length}</small>`, preRows ? `<ul class="rule-list">${preRows}</ul>` : '<p class="muted pad">暂无已签署的下季免签预签协议。</p>')}
      ${panel(`二次分成与浮动奖金 <small>${ledger.sellOnClauses.length + ledger.addOnsPending.length}</small>`, sellOnRows || addonRows ? `<ul class="rule-list">${sellOnRows}${addonRows}</ul>` : '<p class="muted pad">暂无活跃的二次转会分成或浮动奖金条款。</p>')}
    </div>`
}

function boardBudgetStrip(): string {
  if (!isBoardBudgetActive(game)) return ''
  const mandate = game.board!.current!
  const economy = economyOf(game)
  const committed = isOnlineMode() ? committedFunds(marketState.auctions, onlineState.user?.id ?? '', undefined, game) : 0
  const transferPool = Math.max(0, mandate.transferBudget)
  const totalAvail = Math.max(0, transferPool + economy.balance - committed)
  const wages = worldWageBill(game)
  const tier = game.season?.tier ?? 'division2'
  const spentThisSeason = seasonTransferSpendOf(game)
  const seasonAllowance = TIER_SEASON_TRANSFER_ALLOWANCE[tier] ?? TIER_SEASON_TRANSFER_ALLOWANCE.division2
  const remainingAllowance = Math.max(0, seasonAllowance - spentThisSeason)
  const surtaxPct = Math.round(SEASONAL_TRANSFER_SURTAX_RATE * 100)
  const spendHtml = spentThisSeason < 0
    ? `<span><small class="muted">本季市场净花费（卖人抵扣 · 超额 +${surtaxPct}%）</small><b class="num-text up">净回款 ${(-spentThisSeason).toLocaleString()}</b><small class="muted">（剩余免税额 ${remainingAllowance.toLocaleString()} · 单笔 >300 万另收印花税）</small></span>`
    : `<span><small class="muted">本季市场净花费（卖人抵扣 · 超额 +${surtaxPct}%）</small><b class="num-text ${spentThisSeason > seasonAllowance ? 'down' : ''}">${spentThisSeason.toLocaleString()} / ${seasonAllowance.toLocaleString()}</b><small class="muted">（单笔 >300 万另收阶梯印花税）</small></span>`
  if (isBoardWageCapReplacedByFfp(game)) {
    const ffpEval = previewGameFfp(game, isOnlineMode() ? onlineState.user?.id : undefined)
    return `<div class="board-budget-strip">
      <span><small class="muted">可用转会预算（优先抵扣）</small><b class="num-text">${transferPool.toLocaleString()}</b><small class="muted">（含自有余额共可买 ${totalAvail.toLocaleString()}${committed > 0 ? ` · 竞拍占 ${committed.toLocaleString()}` : ''}）</small></span>
      ${spendHtml}
      <span><small class="muted">FFP 薪资帽（S5 统一接管）</small><b class="num-text ${ffpEval.tierLevel >= 3 ? 'down' : ''}">${ffpEval.totalCapHit.toLocaleString()} / ${ffpEval.capLimit.toLocaleString()}</b><small class="${ffpEval.tierLevel >= 2 ? 'down' : 'muted'}">（${ffpEval.tierLevel} 档 · 合同周薪 ${wages.toLocaleString()}/轮）</small></span>
      <button class="btn small ghost" data-action="go-club" data-tab="ffp">查看 FFP 面板</button>
    </div>`
  }
  const cap = boardEffectiveWageCap(game) ?? mandate.wageCap
  const headroom = cap - wages
  return `<div class="board-budget-strip">
    <span><small class="muted">可用转会预算（优先抵扣）</small><b class="num-text">${transferPool.toLocaleString()}</b><small class="muted">（含自有余额共可买 ${totalAvail.toLocaleString()}${committed > 0 ? ` · 竞拍占 ${committed.toLocaleString()}` : ''}）</small></span>
    ${spendHtml}
    <span><small class="muted">每轮工资 / 有效工资帽</small><b class="num-text ${headroom < 0 ? 'down' : ''}">${wages.toLocaleString()} / ${cap.toLocaleString()}</b><small class="${headroom < 0 ? 'down' : 'muted'}">（${headroom >= 0 ? `余 +${headroom.toLocaleString()}` : `超 ${(-headroom).toLocaleString()}`} · 超帽不可签人）</small></span>
    <button class="btn small ghost" data-action="go-club" data-tab="board">去董事会调滑块</button>
  </div>`
}

export function renderTransfer(): string {
  const rawTab: TransferTab = ui.transferTab
  const tab: TransferTab = rawTab === 'market' ? 'sell' : rawTab === 'ai' ? 'radar' : rawTab
  const body = tab === 'free'
    ? freeTab()
    : tab === 'radar'
      ? aiTab()
      : tab === 'offers'
        ? offersTab()
        : tab === 'ledger'
          ? ledgerTab()
          : marketTab()
  const eco = economyOf(game)
  const debtArrears = Math.max(0, Math.round(eco.transferDebtArrears ?? 0))
  const committedDebt = isOnlineMode() ? committedFunds(marketState.auctions, onlineState.user?.id ?? '', undefined, game) : 0
  const availDebt = availableClubOperatingFunds(game, committedDebt)
  const tbDebt = transferBudgetAvailable(game)
  const canPayDebt = availDebt >= debtArrears
  const debtFundsText = tbDebt > 0
    ? `当前可用 ${availDebt.toLocaleString()}（转会预算 ${tbDebt.toLocaleString()} + 余额 ${eco.balance.toLocaleString()}${committedDebt > 0 ? ` - 竞拍占 ${committedDebt.toLocaleString()}` : ''}）`
    : `当前余额 ${eco.balance.toLocaleString()}`
  const debtBanner = debtArrears > 0
    ? `<div class="banner warn" role="alert">${icon('alert', 16)}<b>存在转会分期欠款 ${debtArrears.toLocaleString()}</b><span>还清前无法买人、追加预算或参与金币竞猜（${debtFundsText}）。</span><button class="btn small primary" data-action="pay-transfer-debt-arrears" ${canPayDebt ? '' : `disabled title="可用资金不足，还差 ${Math.max(0, debtArrears - availDebt).toLocaleString()}"`}>一键还清欠款</button></div>`
    : ''
  const pendingCount = (game.transferOffers ?? []).filter((offer) => offer.status === 'pending').length + (game.offerOfficeDialog ? 1 : 0)
  const ledger = game.transferLedger
  const ledgerCount = (ledger
    ? ledger.installmentsOut.length + ledger.installmentsIn.length + ledger.activeLoans.length + ledger.preContracts.length + ledger.sellOnClauses.length + ledger.addOnsPending.length
    : 0) + (debtArrears > 0 ? 1 : 0)
  return `
    ${pageHead({
      kicker: '经营',
      title: '转会中心',
      sub: '买人一键全现金签约，卖人推给 AI 或 9 折速卖；高级分期/互换/租借按需展开。',
      banner: assetUrl('assets/banners/banner-transfer.webp'),
      bannerPosition: '80% 52%',
      accent: '#62aef5',
    })}
    ${debtBanner}
    <div class="tabs" role="tablist">
      ${TABS.map((item) => `<button class="tab ${tab === item.id ? 'active' : ''}" role="tab" aria-selected="${tab === item.id}" data-transfer-tab="${item.id}">${item.id === 'free' && isOnlineMode() ? '自由球员 / 竞拍' : item.label}${item.id === 'offers' && pendingCount ? ` <span class="badge">${pendingCount}</span>` : ''}${item.id === 'ledger' && ledgerCount ? ` <span class="badge">${ledgerCount}</span>` : ''}</button>`).join('')}
    </div>
    ${boardBudgetStrip()}
    ${body}
    ${renderScoutPanel()}
  `
}
