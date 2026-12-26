import { economyOf } from '../../game/economy.ts'
import { isSeasonEventsOpen } from '../../game/events/season-events.ts'
import { transferWindowOpen } from '../../game/market.ts'
import { PLAYER_TEAM_ID, inPostseason, matchdayCountdown, nextMatchCountdown, nextSeasonCountdown, playerFixture, seasonRoundLabel } from '../../game/season.ts'
import { APP_VERSION } from '../../game/changelog.ts'
import { seasonIntroForGame } from '../../game/season-intro.ts'
import { claimableAchievementCount } from '../../game/achievements.ts'
import { worldDivisionLabel } from '../../game/world.ts'
import { chatState, isOnlineMode, marketState, onlineKickoffPending, onlineState, serverNow } from '../../online.ts'
import { clubLook, crest, ownName } from '../components.ts'
import { countdownText, esc } from '../format.ts'
import { leadingBid } from '../../game/auction.ts'
import { icon, type IconName } from '../icons.ts'
import { game, ui, type Screen } from '../state.ts'
import { isLightTheme } from '../theme.ts'

/** badge：普通提醒（黄色）；alert：要尽快处理的（红色圆点，优先于 badge 显示）。 */
type NavItem = { id: Screen; label: string; icon: IconName; badge?: () => number; alert?: () => number }

function pendingOffers(): number {
  return (game.transferOffers ?? []).filter((offer) => offer.status === 'pending').length
}

function trainingAttention(): number {
  const pending = Object.values(game.training).filter((session) => session.pendingEventId || session.completed).length
  const candidatesOnly = Object.keys(game.candidates).filter((id) => !game.training[id]).length
  return pending + candidatesOnly
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: '', items: [{ id: 'home', label: '总览', icon: 'home' }, { id: 'guide', label: '游戏指南', icon: 'guide' }] },
  {
    label: '球队',
    items: [
      { id: 'lineup', label: '战术', icon: 'lineup' },
      { id: 'academy', label: '球员', icon: 'academy' },
      { id: 'youth', label: '青训', icon: 'training', badge: () => {
        const report = game.youth?.scoutReport
        return (report?.briefs ?? report?.candidates)?.length || game.youth?.scoutInvestigation?.completed ? 1 : 0
      } },
      { id: 'inventory', label: '库存', icon: 'cards' },
      { id: 'training', label: '培养', icon: 'training', badge: trainingAttention },
    ],
  },
  {
    label: '赛事',
    items: [
      { id: 'season', label: '赛季', icon: 'season' },
      { id: 'cups', label: '杯赛', icon: 'badge' },
      { id: 'events', label: '活动', icon: 'star' },
      { id: 'challenge', label: '挑战', icon: 'challenge' },
      { id: 'review', label: '复盘', icon: 'review' },
      { id: 'world', label: '世界', icon: 'world' },
    ],
  },
  { label: '经营', items: [
    { id: 'club', label: '俱乐部', icon: 'club' },
    { id: 'achievements', label: '成就', icon: 'star', badge: () => claimableAchievementCount(game) },
    { id: 'shop', label: '商店', icon: 'bag' },
    { id: 'transfer', label: '转会', icon: 'swap', alert: pendingOffers, badge: () => (isOnlineMode() ? marketState.auctions.length : 0) },
  ] },
]

function divisionText(): string {
  if (!game.world) return '联赛'
  return worldDivisionLabel(game.world, game.season.divisionId ?? game.world.playerDivisionId)
}

function visibleNavGroups(): { label: string; items: NavItem[] }[] {
  return NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.filter(
      (item) =>
        (item.id !== 'cups' || game.world?.seasonCupMode === 1) &&
        (item.id !== 'events' || isSeasonEventsOpen(game)),
    ),
  })).filter((group) => group.items.length > 0)
}

export function renderSidebar(): string {
  const look = clubLook(PLAYER_TEAM_ID)
  const groups = visibleNavGroups()
  let totalAlerts = 0
  let totalBadges = 0
  const renderedGroups = groups.map((group) => {
    const items = group.items.map((item) => {
      const alert = item.alert?.() ?? 0
      const badgeVal = item.badge?.() ?? 0
      totalAlerts += alert
      totalBadges += badgeVal
      const count = alert || badgeVal
      const badge = alert
        ? `<span class="nav-badge alert" title="${alert} 份待回复的转会报价">${alert}</span>`
        : count ? `<span class="nav-badge">${count}</span>` : ''
      return `<button class="nav-item ${ui.screen === item.id ? 'active' : ''}" data-nav="${item.id}" ${ui.screen === item.id ? 'aria-current="page"' : ''}>${icon(item.icon, 18)}<span class="nav-label">${item.label}</span>${badge}</button>`
    }).join('')
    return `${group.label ? `<div class="nav-group">${group.label}</div>` : ''}${items}`
  }).join('')
  const moreBadge = totalAlerts > 0
    ? `<span class="mobile-more-badge is-alert">${totalAlerts}</span>`
    : totalBadges > 0
      ? `<span class="mobile-more-badge">${totalBadges}</span>`
      : ''
  return `<aside class="sidebar" style="--club:${esc(look.color)}">
    <button class="side-club" data-action="go-home" title="回到总览">
      ${crest(look, 38)}
      <span class="side-club-text"><b>${ownName(game.clubName)}</b><small>${esc(divisionText())}</small></span>
    </button>
    <nav class="side-nav" aria-label="主导航">
      ${game.activeMatch ? `<button class="nav-item live ${ui.screen === 'match' ? 'active' : ''}" data-nav="match">${icon('live', 18)}<span class="nav-label">比赛<span class="nav-extra">进行中</span></span></button>` : ''}
      ${renderedGroups}
    </nav>
    <button type="button" class="mobile-nav-more ${ui.mobileNavOpen ? 'active' : ''}" data-action="mobile-nav-toggle" aria-expanded="${ui.mobileNavOpen}" aria-label="打开全部页面菜单">
      ${icon('menu', 18)}
      <span class="nav-label">全部</span>
      ${moreBadge}
    </button>
    <div class="side-foot">
      <span class="brand-mark">FM</span>
      <span class="brand-text"><b>FM 世界</b><small>${esc(APP_VERSION)} · 种子 ${game.seed}</small></span>
    </div>
  </aside>`
}

/** 手机端“全部页面”底部抽屉：所有 14 个页面分组直达，并补回桌面侧栏的俱乐部与余额信息。 */
export function renderMobileNavSheet(): string {
  if (!ui.mobileNavOpen) return ''
  const look = clubLook(PLAYER_TEAM_ID)
  const economy = economyOf(game)
  const groups = visibleNavGroups()
  return `<div class="mobile-nav-backdrop" data-action="mobile-nav-close">
    <nav class="mobile-nav-sheet" data-stop="true" role="dialog" aria-modal="true" aria-label="全部导航">
      <header class="mobile-nav-head" style="--club:${esc(look.color)}">
        <div class="mobile-nav-club">
          ${crest(look, 34)}
          <div class="mobile-nav-club-text">
            <b>${ownName(game.clubName)}</b>
            <small>第 ${game.season.index} 赛季 · ${esc(divisionText())} · 余额 ${economy.balance.toLocaleString()}</small>
          </div>
        </div>
        <div class="mobile-nav-head-actions">
          <button type="button" class="btn ghost small mobile-nav-theme" data-action="theme-toggle" aria-label="${isLightTheme() ? '切换到深色模式' : '切换到浅色模式'}">${icon(isLightTheme() ? 'moon' : 'sun', 15)}<span>${isLightTheme() ? '深色' : '浅色'}</span></button>
          <button type="button" class="modal-close mobile-nav-close" data-action="mobile-nav-close" aria-label="关闭导航">${icon('close', 16)}</button>
        </div>
      </header>
      <div class="mobile-nav-body">
        ${game.activeMatch ? `<button type="button" class="mobile-nav-live ${ui.screen === 'match' ? 'active' : ''}" data-action="mobile-nav-go" data-screen="match">${icon('live', 18)}<span>比赛进行中 · 点击返回球场</span></button>` : ''}
        ${groups.map((group) => `<section class="mobile-nav-group">
          ${group.label ? `<h3>${group.label}</h3>` : ''}
          <div class="mobile-nav-grid">${group.items.map((item) => {
            const alert = item.alert?.() ?? 0
            const count = alert || (item.badge?.() ?? 0)
            const badge = alert
              ? `<span class="nav-badge alert">${alert}</span>`
              : count ? `<span class="nav-badge">${count}</span>` : ''
            return `<button type="button" class="mobile-nav-tile ${ui.screen === item.id ? 'active' : ''}" data-action="mobile-nav-go" data-screen="${item.id}">${icon(item.icon, 20)}<span>${item.label}</span>${badge}</button>`
          }).join('')}</div>
        </section>`).join('')}
      </div>
    </nav>
  </div>`
}

function continueAction(): string {
  if (game.activeMatch && ui.screen === 'match') return `<span class="continue-wait live">${icon('live', 14)}比赛进行中</span>`
  if (game.activeMatch) return `<button class="btn primary continue" data-nav="match">${icon('play', 14)}继续比赛</button>`
  // 离线存档可以手动把日历推向下一个比赛日；联机时时间由服务器统一掌控。
  if (inPostseason(game)) {
    return isOnlineMode()
      ? `<span class="continue-wait">${icon('clock', 14)}<span>赛后休整 · ${esc(nextSeasonCountdown(game))}</span></span>`
      : `<button class="btn primary continue" data-action="skip-postseason" title="跳过赛后休整，直接开新赛季">${icon('skip', 14)}跳至新赛季</button>`
  }
  if (game.season.finished) return `<button class="btn primary continue" data-action="next-season">${icon('play', 14)}开始下一赛季</button>`
  // 本轮已结算后仍显示下一场的固定开球倒计时，不退回“等待下一轮”。
  if (isOnlineMode()) {
    return `<span class="continue-wait">${icon('clock', 14)}<span>下场比赛<span class="optional">倒计时</span> · ${esc(nextMatchCountdown(game, serverNow()))}</span></span>`
  }
  const fixture = playerFixture(game)
  if (fixture && !fixture.played) {
    return `<button class="btn primary continue" data-action="start-league" title="快进到本轮开赛时刻，全队体能与精力按时间恢复">${icon('play', 14)}跳至下一轮</button>`
  }
  return `<span class="continue-wait">${icon('clock', 14)}等待下一轮</span>`
}

/** 全服竞拍在任何页面都看得到。 */
function auctionChip(): string {
  if (!isOnlineMode() || !marketState.auctions.length) return ''
  const soonest = Math.min(...marketState.auctions.map((auction) => auction.endsAt))
  return `<button class="btn ghost auction-chip" data-action="open-auctions" title="全服自由球员竞拍">${icon('coin', 15)}<span>竞拍 ${marketState.auctions.length}</span><span class="countdown" data-countdown-end="${soonest}">${countdownText(soonest - serverNow())}</span></button>`
}

/** 全服聊天入口：未读消息数在顶栏提示。 */
function chatChip(): string {
  const unread = isOnlineMode() && !ui.chatOpen ? chatState.unread : 0
  const mentions = isOnlineMode() && !ui.chatOpen ? chatState.mentionUnread : 0
  const badge = mentions > 0
    ? `<span class="chat-unread is-mention" title="${mentions} 条消息提到你">@${mentions}</span>`
    : unread > 0 ? `<span class="chat-unread">${unread > 99 ? '99+' : unread}</span>` : ''
  return `<button class="btn ghost top-chat ${ui.chatOpen ? 'active' : ''}" data-action="chat-toggle" title="全服聊天（保留最新 50 条）">${icon('chat', 15)}<span class="optional">聊天</span>${badge}</button>`
}

/** 直播/观战且聊天抽屉关闭时仅原地更新顶栏未读角标，避免每条全服聊天触发整站重绘卡顿球场动画。 */
export function syncChatUnreadBadge(root: ParentNode): boolean {
  const btn = root.querySelector<HTMLElement>('button[data-action="chat-toggle"]')
  if (!btn) return false
  const unread = isOnlineMode() && !ui.chatOpen ? chatState.unread : 0
  const mentions = isOnlineMode() && !ui.chatOpen ? chatState.mentionUnread : 0
  let badge = btn.querySelector<HTMLElement>('.chat-unread')
  if (mentions <= 0 && unread <= 0) {
    badge?.remove()
    return true
  }
  if (!badge) {
    badge = btn.ownerDocument.createElement('span')
    btn.append(badge)
  }
  if (mentions > 0) {
    badge.className = 'chat-unread is-mention'
    badge.title = `${mentions} 条消息提到你`
    badge.textContent = `@${mentions}`
  } else {
    badge.className = 'chat-unread'
    badge.removeAttribute('title')
    badge.textContent = unread > 99 ? '99+' : String(unread)
  }
  return true
}

/** 浅色 / 深色主题切换入口。 */
function themeChip(): string {
  const light = isLightTheme()
  const label = light ? '切换到深色模式' : '切换到浅色模式'
  return `<button type="button" class="btn ghost top-theme" data-action="theme-toggle" title="${label}" aria-label="${label}" aria-pressed="${light}">${icon(light ? 'moon' : 'sun', 15)}<span class="optional">${light ? '深色' : '浅色'}</span></button>`
}

function seasonIntroChip(): string {
  const intro = seasonIntroForGame(game)
  if (!intro) return ''
  return `<button type="button" class="btn ghost top-season-intro" data-action="season-intro-open" title="查看第 ${intro.seasonIndex} 赛季新玩法图文介绍">${icon('star', 14)}<span>${esc(intro.topbarLabel)}</span></button>`
}

/** 爱发电金色鸡腿赞赏入口（纯一次性自愿赞赏，无任何游戏性功能）。 */
function supportChip(): string {
  return `<button type="button" class="btn ghost top-support" data-action="support-open" title="请作者加个鸡腿（爱发电 · 纯一次性赞赏，无任何游戏性功能）" aria-label="爱发电赞赏作者">${icon('drumstick', 16)}</button>`
}

const compactBalanceFormatter = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export function renderTopbar(): string {
  const { balance } = economyOf(game)
  const online = onlineState.status === 'online'
  const account = onlineState.user ? esc(onlineState.user.username) : '登录 / 注册'
  const sync = !online ? '' : onlineState.error ? '同步失败' : onlineState.connected ? '已同步' : '连接中'
  return `<header class="topbar">
    <div class="top-stats">
      <div class="top-stat optional"><span>当前进度</span><b>${esc(seasonRoundLabel(game))}</b></div>
      <div class="top-stat"><span>第 ${game.season.index} 赛季</span><b>${esc(divisionText())}</b></div>
      ${game.season.finished
        ? (inPostseason(game) ? `<div class="top-stat"><span>赛后休整</span><b>${esc(nextSeasonCountdown(game))}</b></div>` : '')
        : isOnlineMode()
          ? `<div class="top-stat optional"><span>下场比赛</span><b>${esc(nextMatchCountdown(game, serverNow()))}</b></div>`
          : `<div class="top-stat optional"><span>距下一轮</span><b>${esc(matchdayCountdown(game))}</b></div>`}
      <div class="top-stat top-stat-balance"><span>余额</span><b><span class="top-balance-full">${balance.toLocaleString()}</span><span class="top-balance-compact" aria-hidden="true">${compactBalanceFormatter.format(balance)}</span></b></div>
      <div class="top-stat optional"><span>转会窗</span><b class="${transferWindowOpen(game) ? 'ok' : 'muted'}">${transferWindowOpen(game) ? '开放' : '关闭'}</b></div>
    </div>
    <div class="top-actions">
      <div class="top-controls">
        ${auctionChip()}
        ${chatChip()}
        ${themeChip()}
        ${seasonIntroChip()}
        <button class="btn ghost top-version" data-action="changelog-open" title="查看版本更新说明">${icon('info', 15)}<span>${esc(APP_VERSION)}</span><span class="optional">更新说明</span></button>
        <button class="btn ghost top-account" data-action="account-open">${icon('user', 15)}<span class="account-name">${account}</span>${sync ? `<span class="sync-state ${onlineState.connected && !onlineState.error ? 'ok' : 'muted'}">${sync}</span>` : ''}</button>
        ${supportChip()}
        ${online ? '' : `<button class="btn ghost" data-action="new-game" title="开始新游戏">${icon('newgame', 15)}<span class="optional">新游戏</span></button>`}
      </div>
      ${continueAction()}
    </div>
  </header>`
}

/** 最近多久的成交还上滚动条。 */
const TICKER_DEAL_WINDOW_MS = 24 * 3_600_000

/**
 * 全服转会播报：顶栏下面的滚动条，所有联机玩家都能看到。
 * 正在竞拍的球员（领先俱乐部、当前价、剩余时间）和最近的成交 / 流拍。
 * 内容复制一份接在后面，平移一半宽度就能无缝循环；倒计时由每秒的 data-countdown-end 定时器更新。
 */
export function renderMarketTicker(): string {
  if (!isOnlineMode()) return ''
  const now = serverNow()
  const auctions = [...marketState.auctions].filter((auction) => auction.bids.length > 0).sort((a, b) => a.endsAt - b.endsAt)
  const deals = marketState.log.filter((item) => now - item.at < TICKER_DEAL_WINDOW_MS).slice(0, 6)
  const items = [
    ...auctions.map((auction) => {
      const lead = leadingBid(auction)
      const raises = auction.bids.length - 1
      return `<span class="ticker-item live">${icon('coin', 13)}<b>${ownName(lead.club, lead.club === game.clubName)}</b> 出价 <b class="num">${lead.amount.toLocaleString()}</b> 竞拍 <b>${esc(auction.playerName)}</b>${raises > 0 ? ` · 已跟价 ${raises} 次` : ''} · 剩余 <span class="countdown" data-countdown-end="${auction.endsAt}">${countdownText(auction.endsAt - now)}</span></span>`
    }),
    ...deals.map((item) => item.club
      ? `<span class="ticker-item deal">${icon('check', 13)}<b>${ownName(item.club, item.club === game.clubName)}</b> 以 <b class="num">${item.amount.toLocaleString()}</b> 签下了 <b>${esc(item.playerName)}</b></span>`
      : `<span class="ticker-item muted">${esc(item.playerName)} 流拍，回到自由市场</span>`),
  ]
  if (!items.length) return ''
  // 每条大约停留 7 秒，条数越多一圈越长。
  const duration = Math.max(18, items.length * 7)
  const strip = items.join('<span class="ticker-sep" aria-hidden="true">◆</span>')
  return `<div class="market-ticker" data-action="open-auctions" role="status" aria-label="全服转会播报" title="点击查看全服竞拍">
    <span class="ticker-label">${icon('live', 13)}全服转会</span>
    <div class="ticker-viewport"><div class="ticker-track" style="animation-duration:${duration}s">
      <span class="ticker-strip">${strip}<span class="ticker-sep" aria-hidden="true">◆</span></span><span class="ticker-strip" aria-hidden="true">${strip}<span class="ticker-sep">◆</span></span>
    </div></div>
  </div>`
}

/** 客户端版本落后于服务端时在顶栏显示提醒：避免旧标签页跑旧比赛引擎导致直播与赛果不一致。 */
export function renderUpdateBanner(): string {
  if (!onlineState.updateAvailable) return ''
  return `<div class="update-banner" role="alert" aria-live="polite">
    ${icon('alert', 16)}
    <span><b>版本已更新：</b>服务器已部署新版本，请立即刷新页面加载最新比赛引擎，避免直播比分与最终赛果不一致。</span>
    <button type="button" class="btn small primary" data-action="reload-page">立即刷新</button>
  </div>`
}

/** 全服维护重启倒计时横幅：服务端广播后在所有联机玩家顶栏实时显示。 */
export function renderRestartBanner(): string {
  if (!isOnlineMode()) return ''
  const notice = onlineState.restartNotice
  if (!notice) return ''
  const now = serverNow()
  if (now > notice.restartAt + 60_000) return ''
  const left = notice.restartAt - now
  const text = left <= 0 ? '0 秒（正在重启…）' : `${Math.ceil(left / 1000)} 秒`
  return `<div class="restart-banner" role="alert" aria-live="assertive">
    ${icon('alert', 16)}
    <span><b>维护提醒：</b>${esc(notice.reason)}，预计 <b class="restart-countdown" data-restart-countdown="${notice.restartAt}">${text}</b> 后重启，请及时保存当前操作。</span>
  </div>`
}
