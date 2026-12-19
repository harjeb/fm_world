import { economyOf } from '../../game/economy.ts'
import { isSeasonEventsOpen } from '../../game/events/season-events.ts'
import { transferWindowOpen } from '../../game/market.ts'
import { PLAYER_TEAM_ID, inPostseason, matchdayCountdown, nextSeasonCountdown, playerFixture, seasonRoundLabel } from '../../game/season.ts'
import { APP_VERSION } from '../../game/changelog.ts'
import { seasonIntroForGame } from '../../game/season-intro.ts'
import { claimableAchievementCount } from '../../game/achievements.ts'
import { worldDivisionLabel } from '../../game/world.ts'
import { clubLook, crest, ownName } from '../components.ts'
import { esc } from '../format.ts'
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
      { id: 'youth', label: '青训', icon: 'training' },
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
    { id: 'transfer', label: '转会', icon: 'swap', alert: pendingOffers },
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
  if (inPostseason(game)) {
    return `<button class="btn primary continue" data-action="skip-postseason" title="跳过赛后休整，直接开新赛季">${icon('skip', 14)}跳至新赛季</button>`
  }
  if (game.season.finished) return `<button class="btn primary continue" data-action="next-season">${icon('play', 14)}开始下一赛季</button>`
  const fixture = playerFixture(game)
  if (fixture && !fixture.played) {
    return `<button class="btn primary continue" data-action="start-league" title="快进到本轮开赛时刻，全队体能与精力按时间恢复">${icon('play', 14)}跳至下一轮</button>`
  }
  return `<span class="continue-wait">${icon('clock', 14)}等待下一轮</span>`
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

const compactBalanceFormatter = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export function renderTopbar(): string {
  const { balance } = economyOf(game)
  return `<header class="topbar">
    <div class="top-stats">
      <div class="top-stat optional"><span>当前进度</span><b>${esc(seasonRoundLabel(game))}</b></div>
      <div class="top-stat"><span>第 ${game.season.index} 赛季</span><b>${esc(divisionText())}</b></div>
      ${game.season.finished
        ? (inPostseason(game) ? `<div class="top-stat"><span>赛后休整</span><b>${esc(nextSeasonCountdown(game))}</b></div>` : '')
        : `<div class="top-stat optional"><span>距下一轮</span><b>${esc(matchdayCountdown(game))}</b></div>`}
      <div class="top-stat top-stat-balance"><span>余额</span><b><span class="top-balance-full">${balance.toLocaleString()}</span><span class="top-balance-compact" aria-hidden="true">${compactBalanceFormatter.format(balance)}</span></b></div>
      <div class="top-stat optional"><span>转会窗</span><b class="${transferWindowOpen(game) ? 'ok' : 'muted'}">${transferWindowOpen(game) ? '开放' : '关闭'}</b></div>
    </div>
    <div class="top-actions">
      <div class="top-controls">
        ${themeChip()}
        ${seasonIntroChip()}
        <button class="btn ghost top-version" data-action="changelog-open" title="查看版本更新说明">${icon('info', 15)}<span>${esc(APP_VERSION)}</span><span class="optional">更新说明</span></button>
        <button class="btn ghost" data-action="new-game" title="开始新游戏">${icon('newgame', 15)}<span class="optional">新游戏</span></button>
      </div>
      ${continueAction()}
    </div>
  </header>`
}
