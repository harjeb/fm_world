import { PLAYER_TEAM_ID } from '../game/season.ts'
import {
  DAILY_BEST_XI_PUBLISH_LABEL,
  WORLD_TIERS,
  dailyBestXIForTier,
  formatBestXIEntryStats,
  formatDailyBestXIRounds,
  resolveDailyBestXIMvpId,
} from '../game/daily-best-xi.ts'
import type { DailyBestXIEntry, TierDailyBestXI, TierId, WorldState } from '../game/types.ts'
import { worldTierLabel } from '../game/world.ts'
import { onlineState, publicWorld, type WorldPublicSnapshot } from '../online.ts'
import { boardMarkings, boardSpot, clubLook, crest, emptyState, humanMark, icon, inkOn, panel, posBadge, styledClubName, tag } from './components.ts'
import { esc, shortName } from './format.ts'
import type { ClubKit } from './club-kit.ts'
import { kitOf, showcaseJersey } from './kit-showcase.ts'
import { game, ui } from './state.ts'

export type ResolvedBestXIClub = {
  displayClubId: string
  clubName: string
  clubColor: string
  isOwn: boolean
  /** 俱乐部当前球衣外观（本地或公开快照里有才带上；没有时只用俱乐部主色）。 */
  kit?: ClubKit
}

export function resolveBestXIEntryClub(
  entry: DailyBestXIEntry,
  world: WorldState | undefined,
  snapshot: WorldPublicSnapshot | null,
): ResolvedBestXIClub {
  const ownId = snapshot?.ownClubId ?? null
  const ownClub = world?.clubs.find((club) => club.id === PLAYER_TEAM_ID)
  const isOwn =
    entry.clubId === PLAYER_TEAM_ID ||
    (!!ownId && entry.clubId === ownId) ||
    (!!ownClub?.squadKey && entry.clubId === ownClub.squadKey)

  const displayClubId = isOwn ? PLAYER_TEAM_ID : entry.clubId
  const snapshotClub = !isOwn ? snapshot?.clubs.find((club) => club.id === entry.clubId) : undefined
  const worldClub = !isOwn ? world?.clubs.find((club) => club.id === entry.clubId) : undefined
  const look = clubLook(displayClubId)

  return {
    displayClubId,
    clubName: isOwn ? game.clubName : snapshotClub?.name ?? worldClub?.name ?? (look.name !== displayClubId ? look.name : entry.clubName),
    clubColor: isOwn ? look.color : snapshotClub?.color ?? worldClub?.color ?? entry.clubColor ?? look.color,
    isOwn,
    kit: kitOf(look),
  }
}

export function renderBestXIPitchView(
  best: Pick<TierDailyBestXI, 'tier' | 'formationId' | 'players' | 'mvpPlayerId'>,
  resolveClub: (entry: DailyBestXIEntry) => ResolvedBestXIClub,
  options: { compact?: boolean } = {},
): string {
  const mvpId = resolveDailyBestXIMvpId(best)
  const nodes = best.players
    .map((entry) => {
      const spot = boardSpot(entry.x, entry.y)
      const { displayClubId, clubName, clubColor, isOwn, kit } = resolveClub(entry)
      const isMvp = entry.playerId === mvpId
      const statTip = `${entry.playerName}（${clubName}）· ${entry.slotLabel} · 评分 ${entry.rating.toFixed(1)} · ${formatBestXIEntryStats(entry)}`
      const badgeInk = inkOn(clubColor)
      const jersey = showcaseJersey(clubColor, kit, `bxi-${options.compact ? 'c-' : ''}${entry.playerId}`, `${clubName} 球衣`, { compact: true })
      return `<button type="button" class="bxi-node${isOwn ? ' me' : ''}${isMvp ? ' mvp' : ''}" style="left:${spot.left.toFixed(2)}%;top:${spot.top.toFixed(2)}%;--bxi-club:${esc(clubColor)};--bxi-ink:${esc(badgeInk)}" data-club-open="${esc(displayClubId)}" data-focus-player="${esc(entry.playerId)}" title="${esc(statTip)}" aria-label="${esc(statTip)}">
        <span class="bxi-kit-head">${jersey}<span class="bxi-badge num-text">${isMvp ? `<i class="bxi-mvp-star" aria-hidden="true">${icon('star', 9)}</i>` : ''}${entry.rating.toFixed(1)}</span></span>
        <span class="bxi-label">
          <b class="bxi-pname">${esc(shortName(entry.playerName))}</b>
          <small class="bxi-cname"><i class="bxi-cdot" style="background:${esc(clubColor)}"></i><span>${esc(clubName)}</span></small>
        </span>
      </button>`
    })
    .join('')

  return `<div class="bxi-pitch-wrap${options.compact ? ' is-compact' : ''}">
    <div class="board bxi-pitch${options.compact ? ' is-compact' : ''}" role="img" aria-label="${esc(worldTierLabel(best.tier))}每日最佳阵容阵型图（${esc(best.formationId)}）">
      ${boardMarkings()}
      ${nodes}
    </div>
  </div>`
}

export function renderBestXIListView(
  best: Pick<TierDailyBestXI, 'players' | 'mvpPlayerId'>,
  resolveClub: (entry: DailyBestXIEntry) => ResolvedBestXIClub,
): string {
  const mvpId = resolveDailyBestXIMvpId(best)
  const rows = best.players
    .map((entry) => {
      const { displayClubId, clubName, clubColor, isOwn, kit } = resolveClub(entry)
      const isMvp = entry.playerId === mvpId
      const statsText = formatBestXIEntryStats(entry)
      return `<div class="bxi-row${isOwn ? ' me' : ''}${isMvp ? ' mvp' : ''}">
        <span class="bxi-row-pos">${posBadge(entry.position)}<small class="muted">${esc(entry.slotLabel)}</small></span>
        <div class="bxi-row-main">
          <div class="bxi-row-top">
            <button type="button" class="name-btn bxi-row-player" data-club-open="${esc(displayClubId)}" data-focus-player="${esc(entry.playerId)}">${esc(entry.playerName)}</button>
            ${isMvp ? '<span class="tag gold bxi-mvp-tag">MVP</span>' : ''}
            <span class="muted small bxi-row-stats num-text">${esc(statsText)}</span>
          </div>
          <div class="bxi-row-club">
            ${crest({ name: clubName, color: clubColor, ...kit }, 14)}
            <span>${styledClubName(displayClubId, clubName, isOwn)}${humanMark(displayClubId)}</span>
          </div>
        </div>
        <span class="bxi-row-rate num-text" title="当日场均表现评分">${entry.rating.toFixed(1)}</span>
      </div>`
    })
    .join('')

  return `<div class="bxi-list">
    <div class="bxi-list-head">
      <span>入选名单（11 人）</span>
      <span class="muted small">点击球员或队名查看资料</span>
    </div>
    <div class="bxi-rows">${rows}</div>
  </div>`
}

export function dailyBestXIPanel(options: {
  world: WorldState | undefined
  snapshot?: WorldPublicSnapshot | null
  tier: TierId
  allowTierSwitch?: boolean
}): string {
  const { world } = options
  if (!world) return ''
  const snapshot = options.snapshot ?? (onlineState.status === 'online' ? publicWorld : null)
  const activeTier: TierId = options.allowTierSwitch && ui.worldBestXITier
    ? ui.worldBestXITier
    : options.tier

  const sourceSet = snapshot?.dailyBestXI ?? world.dailyBestXI
  const best = dailyBestXIForTier(sourceSet, activeTier)
  const tierName = worldTierLabel(activeTier)

  const tierTabs = options.allowTierSwitch
    ? `<div class="seg bxi-tier-tabs" aria-label="切换联赛级别最佳阵容">${WORLD_TIERS.map((tier) => `<button type="button" class="${tier === activeTier ? 'active' : ''}" data-best-xi-tier="${esc(tier)}">${esc(worldTierLabel(tier))}</button>`).join('')}</div>`
    : `<span class="muted small">每日 ${DAILY_BEST_XI_PUBLISH_LABEL} 更新</span>`

  if (!best || best.players.length === 0) {
    return panel(
      `${esc(tierName)} · 每日最佳阵容`,
      emptyState(`暂未生成每日最佳阵容，每日北京时间 ${DAILY_BEST_XI_PUBLISH_LABEL} 自动评选并公布 11 人最佳阵容。`),
      { aside: tierTabs },
    )
  }

  const resolveClub = (entry: DailyBestXIEntry) => resolveBestXIEntryClub(entry, world, snapshot)
  const rLabel = formatDailyBestXIRounds(best.rounds)
  const metaHtml = `<div class="bxi-meta">
    <div class="tag-row">
      ${tag(`阵型 ${best.formationId}`, 'info')}
      ${tag(`均分 ${best.avgRating.toFixed(1)}`, 'gold')}
      ${tag(`${best.dateLabel} · ${DAILY_BEST_XI_PUBLISH_LABEL} 更新`)}
      ${rLabel ? tag(`第 ${best.seasonIndex} 赛季 · ${rLabel}`) : ''}
      ${best.minAppearances && best.minMinutes ? tag(`门槛 ≥${best.minAppearances}场 / ${best.minMinutes}'`) : ''}
    </div>
    <div class="bxi-actions">
      <button type="button" class="btn small ghost" data-action="chat-share-best-xi" data-tier="${esc(best.tier)}" title="将这期每日最佳阵容晒到全服聊天">${icon('chat', 12)}晒到聊天</button>
      <button type="button" class="btn small ghost" data-action="best-xi-poster" data-tier="${esc(best.tier)}" title="生成每日最佳阵容海报图片（支持保存或转发）">${icon('image', 12)}生成分享图</button>
      <button type="button" class="btn small ghost" data-action="best-xi-copy-text" data-tier="${esc(best.tier)}" title="复制每日最佳阵容文字榜单到剪贴板">${icon('copy', 12)}复制榜单</button>
    </div>
  </div>`

  const body = `<div class="bxi-body">
    ${metaHtml}
    <div class="bxi-grid">
      ${renderBestXIPitchView(best, resolveClub)}
      ${renderBestXIListView(best, resolveClub)}
    </div>
  </div>`

  return panel(`${esc(tierName)} · 每日最佳阵容`, body, { aside: tierTabs })
}
