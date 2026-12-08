import type { DetailedPosition, Player, Position, TransferOffer } from '../../game/types.ts'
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
  SQUAD_STATUS_LABELS,
  STARTER_HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  type SquadStatus,
} from '../../game/transfer-rules.ts'
import { isHighOffer, isPlayerNotForSale } from '../../game/transfers.ts'
import { AI_MIN_SQUAD, MIN_SQUAD } from '../../game/squad.ts'
import { economyOf } from '../../game/economy.ts'
import { AUCTION_DURATION_MS, AUCTION_EXTEND_MS, auctionRaiseFee, committedFunds, leadingBid, minimumBid } from '../../game/auction.ts'
import { traitEffectText } from '../../game/data/skill-effects.ts'
import { traitNameOf } from '../../game/data/star-traits.ts'
import { SQUAD_LIMIT, aiTransferOffers, bestMarketValue, freeAgentAsking, saleChance, suggestedPrice, transferWindowOpen } from '../../game/market.ts'
import { worldTransferTeams, worldWageBill } from '../../game/world.ts'
import { boardEffectiveWageCap, isBoardBudgetActive } from '../../game/board.ts'
import { isLocalFreeAgentAvailable } from '../../game/free-market.ts'
import { FREE_MARKET_REFRESH_LABEL } from '../../game/calendar.ts'
import { initialDisplayCA } from '../../game/rating.ts'
import { assetUrl, caHeat, clubName, countryLabel, emptyState, icon, marketValueLabel, matchesPositionFilter, ownName, pageHead, panel, mainDetailedPosition, pesPositionFilterBar, playerPositionBadge, primaryPosition, tag, traitLabel } from '../components.ts'
import { countdownText, esc, positionLabel } from '../format.ts'
import { aiTransferMarket, isOnlineMode, marketState, onlineState, serverNow } from '../../online.ts'
import { game, ui, type AiTransferSortKey, type FreeTransferSortKey, type SellTransferSortKey, type TransferTab } from '../state.ts'
import { renderScoutPanel } from './scouting.ts'
import { youthBadge } from '../components.ts'
import { youthTransferBlocked } from '../../game/youth.ts'
import { isTsubasaPlayer } from '../../game/data/tsubasa-specials.ts'

const TABS: { id: TransferTab; label: string }[] = [
  { id: 'market', label: '挂牌出售' },
  { id: 'ai', label: '从 AI 球队买人' },
  { id: 'free', label: '自由球员' },
  { id: 'offers', label: '收到的报价' },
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

function nameCell(player: Pick<Player, 'id' | 'name' | 'enName' | 'youthOrigin'>): string {
  return `<td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${youthBadge(player)}<small>${esc(player.enName)}</small></td>`
}

function marketTab(): string {
  const economy = economyOf(game)
  const market = game.market
  const open = transferWindowOpen(game)
  const listings = market?.listings.length
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th>球员</th><th class="num">要价</th><th class="num">挂牌上限</th><th class="num">成交概率</th><th></th></tr></thead><tbody>${market.listings.map(({ player, price }) => {
        const marketValue = bestMarketValue(game, player)
        return `<tr data-key="${esc(player.id)}">
        ${nameCell(player)}
        <td class="num">${price.toLocaleString()}</td>
        <td class="num dim">${marketValue.toLocaleString()}</td>
        <td class="num">${Math.round(saleChance(price, marketValue) * 100)}%</td>
        <td class="num"><button class="btn small" data-action="club-cancel" data-player="${esc(player.id)}">取消挂牌</button></td>
      </tr>`
      }).join('')}</tbody></table></div>`
    : '<p class="muted pad">暂无挂牌。</p>'
  const sellCandidates = sortSellRoster(
    game.roster.filter((player) => matchesPos(player, ui.sellPos)),
    ui.sellSort,
    ui.sellSortDir,
  )
  const sellRows = sellCandidates.map((player) => {
    const tsubasaBlocked = isTsubasaPlayer(player)
    const youthBlocked = youthTransferBlocked(player, isOnlineMode() ? serverNow() : Date.now())
    const notForSale = isPlayerNotForSale(game, player.id)
    const listTitle = tsubasaBlocked
      ? '足球小将联动球员不允许出售'
      : youthBlocked
        ? '青训期间及提拔后一周内不可挂牌'
        : ''
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num strong">${caHeat(initialDisplayCA(player))}</td>
      <td class="num dim">${marketValueLabel(player)}</td>
      <td class="num">${suggestedPrice(game, player).toLocaleString()}</td>
      <td>${tsubasaBlocked
        ? '<span class="muted small">联动锁定</span>'
        : `<button type="button" class="btn small ${notForSale ? '' : 'ghost'}" data-action="toggle-not-for-sale" data-player="${esc(player.id)}" title="${notForSale ? '已设为非卖品，AI 不会对该球员报价；点击取消' : '设为非卖品后 AI 不再对该球员发起报价'}">${icon(notForSale ? 'lock' : 'unlock', 12)}${notForSale ? '非卖品' : '接受报价'}</button>`}</td>
      <td class="price-cell"><input type="number" class="compact" min="1" max="9007199254740991" step="1" value="${suggestedPrice(game, player)}" aria-label="${esc(player.name)} 的要价" data-club-price="${esc(player.id)}" ${tsubasaBlocked ? `disabled title="${listTitle}"` : ''}><button class="btn small" data-action="club-list" data-player="${esc(player.id)}" ${tsubasaBlocked || youthBlocked ? `disabled title="${listTitle}"` : ''}>${tsubasaBlocked ? '不可出售' : '挂牌'}</button></td>
    </tr>`
  }).join('')
  const notForSaleCount = (game.notForSalePlayerIds ?? []).filter((id) => game.roster.some((p) => p.id === id)).length
  const sell = `<div class="toolbar in-panel">
      ${posSeg(ui.sellPos, 'data-sell-pos')}
      ${sortSelect('sell-sort', ui.sellSort, ui.sellSortDir, SELL_SORT_OPTIONS)}
      <span class="muted small">${sellCandidates.length} / ${game.roster.length} 人${notForSaleCount > 0 ? ` · 非卖品 ${notForSaleCount} 人` : ''}</span>
    </div>
    ${sellRows ? `<div class="table-scroll"><table class="dt"><thead><tr>
      ${sortHead('data-sell-sort', 'pos', ui.sellSort, ui.sellSortDir, '位置')}
      ${sortHead('data-sell-sort', 'name', ui.sellSort, ui.sellSortDir, '球员')}
      ${sortHead('data-sell-sort', 'ca', ui.sellSort, ui.sellSortDir, '原始 CA', 'num')}
      ${sortHead('data-sell-sort', 'value', ui.sellSort, ui.sellSortDir, '身价', 'num')}
      ${sortHead('data-sell-sort', 'suggested', ui.sellSort, ui.sellSortDir, '建议价', 'num')}
      <th>AI 报价</th>
      <th>要价</th>
    </tr></thead><tbody>${sellRows}</tbody></table></div>` : '<p class="muted pad">该位置没有可展示的球员。</p>'}`
  return `<div class="banner ${open ? 'good' : 'muted'}">${icon('swap', 16)}<b>${game.world ? '转会窗口常开' : '市场开放'}</b><span>仅与本地 NPC 交易，并非玩家之间的市场。</span></div>
    <p class="hint">挂牌建议价、挂牌上限与新 AI 报价均参考动态身价；按建议价（身价九折）挂牌必成交。挂牌成交后该球员的全部卡会销毁（锁定的卡也不例外），重新签回后将从新一段效力期重新累计表现。</p>
    <div class="grid two">
      <div class="dash-col">
        ${panel(`已挂牌 <small>${market?.listings.length ?? 0}</small>`, listings, { flush: true })}
        ${panel('出售球员', sell, { flush: true })}
      </div>
      <div class="dash-col">
        ${panel('怎么买 AI 球队的人', `<ul class="rule-list">
          <li>${icon('swap', 13)}到「从 AI 球队买人」里找人谈判：先过俱乐部这关，再过球员本人这关。</li>
          <li>${icon('star', 13)}每支 AI 球队最多保护 ${AI_UNTOUCHABLE_LIMIT} 名未满 ${AI_PROSPECT_MAX_AGE_EXCLUSIVE} 岁的真实球星，青训球员不占名额。其他球员按现有要价谈判，阵容人数或门将不足时只会暂缓出售。</li>
          <li>${icon('clock', 13)}轮换球员按最近 20 场的出场时间要价（多给 10%–40%），冷板凳多给 5% 就能谈；若对方两套阵容缺少该位置替代者但仍保有一套合法首发，仍可谈判，但需额外支付 80% 高溢价。达到要价后溢价越多越容易成交。</li>
          <li>${icon('info', 13)}所有 AI 可同时参与：未补齐 ${AI_MIN_SQUAD} 人阵容深度前先按剩余缺口均摊预算、在预算内优先买原始 CA 最强的补位球员，补齐后再逐步考虑补强。每队至少保留 ${AI_MIN_SQUAD} 人阵容；每赛季最多买进 ${AI_SEASON_BUY_LIMIT} 人，第 ${AI_BUY_LIMIT_EXPAND_SEASON} 个赛季起放宽到 ${AI_SEASON_BUY_LIMIT_EXPANDED} 人${game.season.index >= AI_HALF_SEASON_BUY_LIMIT_SEASON ? `，第 ${AI_HALF_SEASON_BUY_LIMIT_SEASON} 个赛季起调整为上半赛季（1–${AI_SECOND_HALF_START_ROUND - 1} 轮）与下半赛季（第 ${AI_SECOND_HALF_START_ROUND} 轮起）各最多 ${AI_HALF_SEASON_BUY_LIMIT} 人、全季最多 ${AI_HALF_SEASON_TOTAL_LIMIT} 人` : ''}，且每天最多买进 ${AI_DAILY_BUY_LIMIT} 人（竞拍、挖人、给你报价都算）；你从它们手里买人不占这个名额。</li>
        </ul>`)}
      </div>
    </div>`
}

function auctionTab(): string {
  const economy = economyOf(game)
  const me = onlineState.user?.id ?? ''
  const committed = committedFunds(marketState.auctions, me)
  const boardTransfer = isBoardBudgetActive(game) ? Math.max(0, game.board!.current!.transferBudget) : 0
  const totalAvailable = boardTransfer + economy.balance - committed
  const canTrade = transferWindowOpen(game) && (!game.activeMatch || !!game.activeMatch.context.isLeague)
  const running = marketState.auctions
    .filter((auction) => marketState.pool.some((player) => player.id === auction.playerId))
    .slice()
    .sort((a, b) => a.endsAt - b.endsAt)
  const auctionRows = running.map((auction) => {
    const player = marketState.pool.find((item) => item.id === auction.playerId)!
    const lead = leadingBid(auction)
    const mine = lead.accountId === me
    const next = minimumBid(player, auction)
    const left = auction.endsAt - serverNow()
    return `<tr data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      <td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${youthBadge(player)}<small>${esc(player.enName)}</small></td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(initialDisplayCA(player))}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num strong">${lead.amount.toLocaleString()}</td>
      <td>${mine ? tag('你领先', 'good') : esc(lead.club)}</td>
      <td class="num"><span class="countdown ${left < AUCTION_EXTEND_MS ? 'urgent' : ''}" data-countdown-end="${auction.endsAt}">${countdownText(left)}</span></td>
      <td class="num"><span class="bid-cell">${mine ? '<span class="muted small">等待结束</span>' : `<input class="bid-input" type="number" min="${next}" step="1" value="${next}" data-bid-amount aria-label="出价金额"><button class="btn small primary" data-action="auction-bid" data-player="${esc(player.id)}" ${canTrade && next > 0 ? '' : 'disabled'}>加价</button><small class="muted">手续费 ${auctionRaiseFee(next).toLocaleString()}</small>`}</span></td>
    </tr>`
  }).join('')
  const query = ui.clubSearch.trim().toLowerCase()
  const onAuction = new Set(running.map((auction) => auction.playerId))
  const agents = sortFreeAgents(
    marketState.pool
      .filter((player) => !onAuction.has(player.id) && matchesPos(player, ui.clubPos) && `${player.name} ${player.enName} ${player.country} ${traitNameOf(player.traitId)} ${traitEffectText(player.traitId)}`.toLowerCase().includes(query))
      .map((player) => ({ player, ca: initialDisplayCA(player), price: minimumBid(player) })),
    ui.clubSort,
    ui.clubSortDir,
  )
  const pageSize = 20
  const pages = Math.max(1, Math.ceil(agents.length / pageSize))
  ui.clubPage = Math.min(ui.clubPage, pages - 1)
  const rows = agents.slice(ui.clubPage * pageSize, ui.clubPage * pageSize + pageSize).map(({ player, ca, price: opening }) => {
    const disabledReason = opening <= 0
      ? '球员估值无效'
      : !canTrade
        ? '比赛进行中不能出价'
        : totalAvailable < opening
          ? (committed > 0 ? `可用转会预算与余额合计不足（其他竞拍已占用 ${committed.toLocaleString()}）` : boardTransfer > 0 ? '转会预算与余额合计不足' : '余额不足')
          : ''
    return `<tr class="clickable" data-action="detail" data-player="${esc(player.id)}" data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="dim">${esc(countryLabel(player))}</td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num">${opening.toLocaleString()}</td>
      <td class="num"><button class="btn small" data-action="auction-bid" data-player="${esc(player.id)}" data-amount="${opening}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : ''}>出价</button></td>
    </tr>`
  }).join('')
  const logRows = marketState.log.slice(0, 8).map((item) => `<li>${item.club ? `<b>${ownName(item.club, item.club === game.clubName)}</b> 以 ${item.amount.toLocaleString()} 签下 ${esc(item.playerName)}` : `${esc(item.playerName)} 流拍，回到市场`}</li>`).join('')
  return `
    <p class="hint">${icon('clock', 13)} 第一口出价开始 ${AUCTION_DURATION_MS / 3_600_000} 小时倒计时，全服可见；最后 ${AUCTION_EXTEND_MS / 60_000} 分钟内有人跟价，倒计时重新回到 ${AUCTION_EXTEND_MS / 60_000} 分钟。跟价每次至少加 5%，并交出价 2%（至少 1,000）的手续费，手续费不退还。</p>
    ${running.length ? panel(`竞拍中 <small>${running.length}</small>`, `<div class="table-scroll"><table class="dt auction-table"><thead><tr><th>位置</th><th>球员</th><th class="num">龄</th><th class="num">原始 CA</th><th>特性</th><th class="num">当前价</th><th>领先</th><th class="num">倒计时</th><th class="num">出价</th></tr></thead><tbody>${auctionRows}</tbody></table></div>`, { flush: true }) : ''}
    ${panel(`自由球员 <small>${agents.length}</small>`, `
      <p class="hint">自由市场每日北京时间 ${FREE_MARKET_REFRESH_LABEL} 刷新名单；市场球探目标在考察期间及报告完成后额外保留 12 小时，并非独占，其他玩家仍可竞拍或签走。</p>
      <div class="toolbar in-panel">
        <div class="input-icon">${icon('search', 14)}<input id="club-search" placeholder="搜索姓名 / 国家 / 英文名 / 特性" value="${esc(ui.clubSearch)}"></div>
        <button class="btn small" data-action="club-search">搜索</button>
        ${posSeg(ui.clubPos, 'data-club-pos')}
        ${sortSelect('club-sort', ui.clubSort, ui.clubSortDir, FREE_SORT_OPTIONS_ONLINE)}
        <span class="muted small">阵容 ${game.roster.length} / ${SQUAD_LIMIT} · 余额 ${economy.balance.toLocaleString()}</span>
      </div>
      ${game.roster.length > SQUAD_LIMIT ? `<p class="warn-text">阵容 ${game.roster.length} / ${SQUAD_LIMIT}，已超编：必须裁掉 ${game.roster.length - SQUAD_LIMIT} 人才能进入比赛。</p>` : ''}
      ${rows ? `<div class="table-scroll"><table class="dt"><thead><tr>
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
  // 特性也能搜：想找“单刀”“点球”的球星时不用一个个点开看。
  // 球星只在挂牌日出现在市场；不在窗口里的直接不列出来（这是隐藏日程）。
  const agents = sortFreeAgents(
    game.freeStars
      .filter((player) => isLocalFreeAgentAvailable(game, player, now))
      .filter((player) => matchesPos(player, ui.clubPos))
      .filter((player) => `${player.name} ${player.enName} ${player.country} ${traitNameOf(player.traitId)} ${traitEffectText(player.traitId)}`.toLowerCase().includes(query))
      .map((player) => ({ player, ca: initialDisplayCA(player), price: freeAgentAsking(game, player) })),
    ui.clubSort,
    ui.clubSortDir,
  )
  const pageSize = 20
  const pages = Math.max(1, Math.ceil(agents.length / pageSize))
  ui.clubPage = Math.min(ui.clubPage, pages - 1)
  const rows = agents.slice(ui.clubPage * pageSize, ui.clubPage * pageSize + pageSize).map(({ player, ca, price }) => {
    const available = isLocalFreeAgentAvailable(game, player, now)
    return `<tr class="clickable ${available ? '' : 'dim-row'}" data-action="detail" data-player="${esc(player.id)}" data-key="${esc(player.id)}">
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="dim">${esc(countryLabel(player))}</td>
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${traitLabel(player.traitId, true)}</td>
      <td class="num">${price.toLocaleString()}</td>
      <td class="num">${available
        ? `<button class="btn small" data-action="club-buy" data-player="${esc(player.id)}" ${game.activeMatch || price <= 0 || !transferWindowOpen(game) ? 'disabled' : ''}>谈判</button>`
        : '<span class="muted small">未挂牌</span>'}</td>
    </tr>`
  }).join('')
  return panel(`自由球员 <small>${agents.length}</small>`, `
    <div class="toolbar in-panel">
      <div class="input-icon">${icon('search', 14)}<input id="club-search" placeholder="搜索姓名 / 国家 / 英文名 / 特性" value="${esc(ui.clubSearch)}"></div>
      <button class="btn small" data-action="club-search">搜索</button>
      ${posSeg(ui.clubPos, 'data-club-pos')}
      ${sortSelect('club-sort', ui.clubSort, ui.clubSortDir, FREE_SORT_OPTIONS_OFFLINE)}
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

/** 全世界 AI 球队：联机读取服务器权威快照，单机按世界名单生成。 */
function aiTab(): string {
  const open = transferWindowOpen(game)
  const online = isOnlineMode()
  const all = online
    ? aiTransferMarket.offers.map((item) => ({ team: { id: item.teamId, name: item.teamName }, player: item.player, asking: item.asking, terms: item.terms, blocked: item.blocked, ca: item.player.ca }))
    : aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) }).map((item) => ({ ...item, ca: initialDisplayCA(item.player) }))
  const teams = [...new Map(all.map((item) => [item.team.id, item.team.name])).entries()]
  const search = ui.aiBuySearch.trim().toLowerCase()
  const sortKey: AiTransferSortKey = ui.aiBuySort
  const sortDir: 1 | -1 = ui.aiBuySortDir
  const rows = all
    .filter((item) => (ui.aiBuyTeam === 'ALL' || item.team.id === ui.aiBuyTeam)
      && matchesPos(item.player, ui.aiBuyPos)
      && (!ui.aiBuyOnlyAvailable || (item.asking !== null && !item.blocked))
      && (!search || [item.player.name, item.player.enName, item.player.country, item.team.name].some((value) => value?.toLowerCase().includes(search))))
    .sort((a, b) => {
      if (sortKey === 'asking') {
        const availA = a.asking !== null && !a.blocked
        const availB = b.asking !== null && !b.blocked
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
  const body = rows.slice(ui.aiBuyPage * pageSize, ui.aiBuyPage * pageSize + pageSize).map(({ team, player, asking, terms, blocked, ca }) => {
    const untouchable = terms.requiredPremium === null
    const unavailableReason = untouchable ? terms.reasons[0] ?? '球队保护的年轻球星' : blocked ?? (asking === null ? '球员数据无效' : null)
    const label = untouchable ? '非卖品' : isTsubasaPlayer(player) ? '不可出售' : '暂不可谈'
    return `<tr data-key="${esc(player.id)}">
      <td>${clubName(team.id, 14)}</td>
      <td>${playerPositionBadge(player)}</td>
      ${nameCell(player)}
      <td class="num">${player.age ?? 24}</td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${tag(SQUAD_STATUS_LABELS[terms.status], STATUS_TONE[terms.status])}</td>
      <td class="num" title="${terms.recorded >= 5 ? `最近 ${terms.recorded} 场的出场时间` : '记录不足 5 场，按阵容角色估算'}">${pctText(terms.minutesShare)}${terms.recorded >= 5 ? '' : '<small class="muted">*</small>'}</td>
      <td class="num dim">${terms.value.toLocaleString()}</td>
      <td class="num"${unavailableReason ? ` title="${esc(unavailableReason)}"` : ''}>${unavailableReason || asking === null ? tag(label, untouchable ? 'bad' : 'warn') : asking.toLocaleString()}</td>
      <td class="num"><button class="btn small" data-action="club-buy-ai" data-team="${esc(team.id)}" data-player="${esc(player.id)}" ${unavailableReason ? `title="${esc(unavailableReason)}"` : game.activeMatch ? 'title="比赛进行中暂不可谈判"' : ''} ${!open || unavailableReason || game.activeMatch ? 'disabled' : ''}>谈判</button></td>
    </tr>`
  }).join('')
  const teamOptions = ['<option value="ALL">全部球队</option>', ...teams.map(([id, name]) => `<option value="${esc(id)}" ${ui.aiBuyTeam === id ? 'selected' : ''}>${esc(name)}</option>`)].join('')
  const posOptions = AI_POS_OPTIONS_HTML.join('').replace(`value="${ui.aiBuyPos}"`, `value="${ui.aiBuyPos}" selected`)
  return `<div class="banner ${game.activeMatch ? 'warn' : open ? 'good' : 'muted'}">${icon('swap', 16)}<b>${game.activeMatch ? '比赛进行中暂不可谈判' : '转会窗口常开'}</b><span>${game.activeMatch ? '当前有比赛正在进行，结束后即可恢复向 AI 球队发起谈判。' : `每支 AI 球队最多保护 ${AI_UNTOUCHABLE_LIMIT} 名未满 ${AI_PROSPECT_MAX_AGE_EXCLUSIVE} 岁的真实球星，青训球员不占名额。其他球员按出场和阵容深度等因素要价。`}</span></div>
    ${panel(`全世界 AI 球队 <small>${rows.length} 人</small>`, `
      <div class="toolbar in-panel">
        <input id="ai-buy-search" class="compact" placeholder="搜索球员 / 球队 / 国家" value="${esc(ui.aiBuySearch)}">
        <select id="ai-buy-team" class="compact">${teamOptions}</select>
        <select id="ai-buy-pos" class="compact">${posOptions}</select>
        ${sortSelect('ai-buy-sort', sortKey, sortDir, AI_SORT_OPTIONS)}
        <label class="check-field"><input type="checkbox" id="ai-buy-available" ${ui.aiBuyOnlyAvailable ? 'checked' : ''}>仅看可谈</label>
        ${online ? `<button class="btn small" data-action="ai-buy-refresh" ${aiTransferMarket.loading ? 'disabled' : ''}>${aiTransferMarket.loading ? '加载中…' : '刷新名单'}</button>` : ''}
        <span class="muted small">近 20 场 = 出场时间占比（* 为按阵容角色估算） · 余额 ${economyOf(game).balance.toLocaleString()}</span>
      </div>
      ${aiTransferMarket.error && online ? `<p class="warn-text pad">${esc(aiTransferMarket.error)}，请刷新重试。</p>` : ''}
      ${!online && game.shared ? '<p class="hint pad">当前使用联机存档的离线缓存，只含本赛区球队；连接服务器后可查看全世界 AI 球员。</p>' : ''}
      ${body ? `<div class="table-scroll"><table class="dt"><thead><tr>
        <th>球队</th>
        ${sortHead('data-ai-sort', 'pos', sortKey, sortDir, '位置')}
        ${sortHead('data-ai-sort', 'name', sortKey, sortDir, '球员')}
        ${sortHead('data-ai-sort', 'age', sortKey, sortDir, '龄', 'num')}
        ${sortHead('data-ai-sort', 'ca', sortKey, sortDir, '原始 CA', 'num')}
        <th>地位</th>
        ${sortHead('data-ai-sort', 'minutes', sortKey, sortDir, '近 20 场', 'num')}
        ${sortHead('data-ai-sort', 'value', sortKey, sortDir, '身价', 'num')}
        ${sortHead('data-ai-sort', 'asking', sortKey, sortDir, '俱乐部要价', 'num')}
        <th></th>
      </tr></thead><tbody>${body}</tbody></table></div>` : emptyState(online && aiTransferMarket.loading ? '正在加载全世界 AI 球员…' : '没有符合条件的球员。')}
      <div class="pager"><button class="btn small" data-action="ai-buy-prev" ${ui.aiBuyPage === 0 ? 'disabled' : ''}>${icon('left', 13)}上一页</button><span class="muted small">${ui.aiBuyPage + 1} / ${pages}</span><button class="btn small" data-action="ai-buy-next" data-pages="${pages}" ${ui.aiBuyPage >= pages - 1 ? 'disabled' : ''}>下一页${icon('right', 13)}</button></div>
    `, { flush: true })}`
}

const OFFER_STATUS: Record<TransferOffer['status'], string> = { pending: '待回复', accepted: '已接受', rejected: '已拒绝', expired: '已过期（视为拒绝）', withdrawn: '已撤回' }

/** 收到的报价：4 个游戏日（现实 24 小时）内回复，过期算拒绝；拒绝高价报价球员会不满。 */
function offersTab(): string {
  const offers = game.transferOffers ?? []
  const pending = offers.filter((offer) => offer.status === 'pending')
  const done = offers.filter((offer) => offer.status !== 'pending').slice(0, 12)
  const acceptBlocked = !!game.activeMatch || !transferWindowOpen(game)
  const acceptReason = game.activeMatch ? '比赛进行中，暂不能接受转会报价（可先拒绝或等比赛结束）' : !transferWindowOpen(game) ? '转会窗口已关闭' : ''
  const rows = pending.map((offer) => {
    const player = game.roster.find((item) => item.id === offer.playerId)
    const premium = offer.value > 0 ? offer.amount / offer.value - 1 : 0
    const high = isHighOffer(offer, game)
    const alreadyLocked = isPlayerNotForSale(game, offer.playerId)
    return `<tr data-key="${esc(offer.id)}">
      <td>${clubName(offer.clubId, 14)}</td>
      <td>${player ? playerPositionBadge(player) : ''}</td>
      <td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(offer.playerId)}">${esc(offer.playerName)}</button>${player ? `<small>${player.age ?? 24} 岁 · 原始 CA ${initialDisplayCA(player).toFixed(0)}</small>` : ''}</td>
      <td class="num strong">${offer.amount.toLocaleString()}</td>
      <td class="num dim">${offer.value.toLocaleString()}</td>
      <td class="num ${premium >= 0 ? 'up' : 'down'}">${premium >= 0 ? '+' : ''}${Math.round(premium * 100)}%</td>
      <td>${high ? tag(`超高价：拒绝短暂不满 ${UNHAPPY_HOURS}h`, 'gold') : '<span class="muted small">拒绝无影响</span>'}</td>
      <td class="num"><span class="countdown" data-countdown-end="${offer.expiresAt}">${countdownText(offer.expiresAt - serverNow())}</span></td>
      <td class="num actions-cell"><button class="btn small primary" data-action="offer-accept" data-offer="${esc(offer.id)}" ${acceptBlocked ? `disabled title="${esc(acceptReason)}"` : ''}>接受</button><button class="btn small ghost" data-action="offer-reject" data-offer="${esc(offer.id)}">拒绝</button>${!alreadyLocked ? `<button class="btn small ghost" data-action="offer-reject-lock" data-offer="${esc(offer.id)}" title="拒绝这份报价并将该球员设为非卖品，之后不再收到 AI 报价">${icon('lock', 11)}拒绝并设非卖</button>` : ''}</td>
    </tr>`
  }).join('')
  const history = done.map((offer) => `<li><b>${esc(offer.clubName)}</b> 出价 ${offer.amount.toLocaleString()} 求购 <b>${esc(offer.playerName)}</b> · ${OFFER_STATUS[offer.status]}${offer.note ? ` · <span class="muted">${esc(offer.note)}</span>` : ''}</li>`).join('')
  const unhappyPct = Math.round(UNHAPPY_ENERGY_RATE * 100)
  return `${panel(`待回复的报价 <small>${pending.length}</small>`, rows
      ? `${acceptReason ? `<p class="hint">${esc(acceptReason)}</p>` : ''}<div class="table-scroll"><table class="dt"><thead><tr><th>求购球队</th><th>位置</th><th>球员</th><th class="num">报价</th><th class="num">身价</th><th class="num">溢价</th><th></th><th class="num">剩余</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('暂时没有报价。转会窗口里，AI 俱乐部会按两套阵容的位置缺口给你的球员报价。'), { flush: true })}
    ${panel('规则', `<ul class="rule-list">
      <li>${icon('clock', 13)}每轮最多收到 ${MAX_OFFERS_PER_ROUND} 份新报价，收件箱待处理上限 ${MAX_PENDING_OFFERS} 份，同一球员同时最多 1 份；报价 24 小时内有效，不回复算拒绝。</li>
      <li>${icon('lock', 13)}拒绝或过期后，该球员进入 ${OFFER_PLAYER_COOLDOWN_HOURS} 小时保护期（期间任何 AI 不再对其报价），且同一家 AI 本赛季不再重复询价；设为「非卖品」的球员不会收到 AI 报价。</li>
      <li>${icon('alert', 13)}仅超高价报价（轮换/替补不低于身价 ${HIGH_OFFER_RATIO} 倍，主力不低于 ${STARTER_HIGH_OFFER_RATIO} 倍）被拒或过期才会触发短暂不满：${UNHAPPY_HOURS} 小时内精力恢复降至 ${unhappyPct}%（不满期间免受新报价）。</li>
      <li>${icon('swap', 13)}接受后钱立刻到账，球员去对方队；阵容至少要留 ${MIN_SQUAD} 人，正在培养的球员要等培养结束。</li>
    </ul>`)}
    ${history ? panel('最近处理的报价', `<ul class="auction-log">${history}</ul>`) : ''}`
}

function boardBudgetStrip(): string {
  if (!isBoardBudgetActive(game)) return ''
  const mandate = game.board!.current!
  const economy = economyOf(game)
  const committed = isOnlineMode() ? committedFunds(marketState.auctions, onlineState.user?.id ?? '') : 0
  const transferPool = Math.max(0, mandate.transferBudget)
  const totalAvail = Math.max(0, transferPool + economy.balance - committed)
  const cap = boardEffectiveWageCap(game) ?? mandate.wageCap
  const wages = worldWageBill(game)
  const headroom = cap - wages
  return `<div class="board-budget-strip">
    <span><small class="muted">可用转会预算（优先抵扣）</small><b class="num-text">${transferPool.toLocaleString()}</b><small class="muted">（含自有余额共可买 ${totalAvail.toLocaleString()}${committed > 0 ? ` · 竞拍占 ${committed.toLocaleString()}` : ''}）</small></span>
    <span><small class="muted">每轮工资 / 有效工资帽</small><b class="num-text ${headroom < 0 ? 'down' : ''}">${wages.toLocaleString()} / ${cap.toLocaleString()}</b><small class="${headroom < 0 ? 'down' : 'muted'}">（${headroom >= 0 ? `余 +${headroom.toLocaleString()}` : `超 ${(-headroom).toLocaleString()}`} · 超帽不可签人）</small></span>
    <button class="btn small ghost" data-action="go-club" data-tab="board">去董事会调滑块</button>
  </div>`
}

export function renderTransfer(): string {
  const tab: TransferTab = ui.transferTab
  const body = tab === 'free' ? freeTab() : tab === 'ai' ? aiTab() : tab === 'offers' ? offersTab() : marketTab()
  const pendingCount = (game.transferOffers ?? []).filter((offer) => offer.status === 'pending').length
  return `
    ${pageHead({
      kicker: '经营',
      title: '转会市场',
      sub: '交易展示原始 CA，培养出的球员卡不随转会转移。',
      banner: assetUrl('assets/banners/banner-transfer.webp'),
      bannerPosition: '80% 52%',
      accent: '#62aef5',
    })}
    <div class="tabs" role="tablist">
      ${TABS.map((item) => `<button class="tab ${tab === item.id ? 'active' : ''}" role="tab" aria-selected="${tab === item.id}" data-transfer-tab="${item.id}">${item.id === 'free' && isOnlineMode() ? '全服竞拍' : item.label}${item.id === 'offers' && pendingCount ? ` <span class="badge">${pendingCount}</span>` : ''}</button>`).join('')}
    </div>
    ${boardBudgetStrip()}
    ${body}
    ${renderScoutPanel()}
  `
}
