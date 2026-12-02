import { PLAYER_TEAM_ID } from '../game/season.ts'
import { WORLD_TIERS, dailyBestXIForTier } from '../game/daily-best-xi.ts'
import type { DailyBestXIEntry, TierDailyBestXI, TierId, WorldState } from '../game/types.ts'
import { worldTierLabel } from '../game/world.ts'
import { onlineState, publicWorld, type WorldPublicSnapshot } from '../online.ts'
import { boardMarkings, boardSpot, clubLook, crest, emptyState, humanMark, icon, inkOn, panel, posBadge, styledClubName, tag } from './components.ts'
import { esc, shortName } from './format.ts'
import { game, ui } from './state.ts'

function roundsLabel(rounds: readonly number[]): string {
  if (!rounds.length) return ''
  const min = rounds[0]
  const max = rounds[rounds.length - 1]
  return min === max ? `第 ${min} 轮` : `第 ${min}–${max} 轮`
}

function statSummary(entry: DailyBestXIEntry): string {
  const parts: string[] = []
  if (entry.goals > 0) parts.push(`${entry.goals}球`)
  if (entry.assists > 0) parts.push(`${entry.assists}助`)
  if (entry.position === 'GK') {
    if ((entry.saves ?? 0) > 0) parts.push(`${entry.saves}扑`)
    if ((entry.goalsConceded ?? 0) === 0 && entry.minutes >= 60) parts.push('零封')
  }
  if (!parts.length) parts.push(`${entry.appearances}场 ${entry.minutes}'`)
  else parts.push(`${entry.appearances}场`)
  return parts.join(' · ')
}

function resolveEntryClub(
  entry: DailyBestXIEntry,
  world: WorldState,
  snapshot: WorldPublicSnapshot | null,
): { displayClubId: string; clubName: string; clubColor: string; isOwn: boolean } {
  const ownId = snapshot?.ownClubId ?? null
  const ownClub = world.clubs.find((club) => club.id === PLAYER_TEAM_ID)
  const isOwn =
    entry.clubId === PLAYER_TEAM_ID ||
    (!!ownId && entry.clubId === ownId) ||
    (!!ownClub?.squadKey && entry.clubId === ownClub.squadKey)

  const displayClubId = isOwn ? PLAYER_TEAM_ID : entry.clubId
  const snapshotClub = !isOwn ? snapshot?.clubs.find((club) => club.id === entry.clubId) : undefined
  const worldClub = !isOwn ? world.clubs.find((club) => club.id === entry.clubId) : undefined
  const look = clubLook(displayClubId)

  return {
    displayClubId,
    clubName: isOwn ? game.clubName : snapshotClub?.name ?? worldClub?.name ?? (look.name !== displayClubId ? look.name : entry.clubName),
    clubColor: isOwn ? look.color : snapshotClub?.color ?? worldClub?.color ?? entry.clubColor ?? look.color,
    isOwn,
  }
}

function renderBestXIPitch(
  best: TierDailyBestXI,
  world: WorldState,
  snapshot: WorldPublicSnapshot | null,
): string {
  const topRating = best.players.reduce((max, item) => Math.max(max, item.rating), 0)
  const nodes = best.players
    .map((entry) => {
      const spot = boardSpot(entry.x, entry.y)
      const { displayClubId, clubName, clubColor, isOwn } = resolveEntryClub(entry, world, snapshot)
      const isMvp = entry.rating >= topRating && topRating > 0
      const statTip = `${entry.playerName}（${clubName}）· ${entry.slotLabel} · 评分 ${entry.rating.toFixed(1)} · ${statSummary(entry)}`
      const badgeInk = inkOn(clubColor)
      return `<button type="button" class="bxi-node${isOwn ? ' me' : ''}${isMvp ? ' mvp' : ''}" style="left:${spot.left.toFixed(2)}%;top:${spot.top.toFixed(2)}%;--bxi-club:${esc(clubColor)};--bxi-ink:${esc(badgeInk)}" data-club-open="${esc(displayClubId)}" data-focus-player="${esc(entry.playerId)}" title="${esc(statTip)}" aria-label="${esc(statTip)}">
        <span class="bxi-badge num-text">${isMvp ? `<i class="bxi-mvp-star" aria-hidden="true">${icon('star', 9)}</i>` : ''}${entry.rating.toFixed(1)}</span>
        <span class="bxi-label">
          <b class="bxi-pname">${esc(shortName(entry.playerName))}</b>
          <small class="bxi-cname"><i class="bxi-cdot" style="background:${esc(clubColor)}"></i><span>${esc(clubName)}</span></small>
        </span>
      </button>`
    })
    .join('')

  return `<div class="bxi-pitch-wrap">
    <div class="board bxi-pitch" role="img" aria-label="${esc(worldTierLabel(best.tier))}每日最佳阵容阵型图（${esc(best.formationId)}）">
      ${boardMarkings()}
      ${nodes}
    </div>
  </div>`
}

function renderBestXIList(
  best: TierDailyBestXI,
  world: WorldState,
  snapshot: WorldPublicSnapshot | null,
): string {
  const topRating = best.players.reduce((max, item) => Math.max(max, item.rating), 0)
  const rows = best.players
    .map((entry) => {
      const { displayClubId, clubName, clubColor, isOwn } = resolveEntryClub(entry, world, snapshot)
      const isMvp = entry.rating >= topRating && topRating > 0
      const statsText = statSummary(entry)
      return `<div class="bxi-row${isOwn ? ' me' : ''}${isMvp ? ' mvp' : ''}">
        <span class="bxi-row-pos">${posBadge(entry.position)}<small class="muted">${esc(entry.slotLabel)}</small></span>
        <div class="bxi-row-main">
          <div class="bxi-row-top">
            <button type="button" class="name-btn bxi-row-player" data-club-open="${esc(displayClubId)}" data-focus-player="${esc(entry.playerId)}">${esc(entry.playerName)}</button>
            ${isMvp ? '<span class="tag gold bxi-mvp-tag">MVP</span>' : ''}
            <span class="muted small bxi-row-stats num-text">${esc(statsText)}</span>
          </div>
          <div class="bxi-row-club">
            ${crest({ name: clubName, color: clubColor }, 14)}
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
    : `<span class="muted small">每日 22:00 赛后更新</span>`

  if (!best || best.players.length === 0) {
    return panel(
      `${esc(tierName)} · 每日最佳阵容`,
      emptyState('暂未生成每日最佳阵容，每日北京时间 22:00 比赛结束后自动评选 11 人最佳阵容。'),
      { aside: tierTabs },
    )
  }

  const rLabel = roundsLabel(best.rounds)
  const metaHtml = `<div class="bxi-meta">
    <div class="tag-row">
      ${tag(`阵型 ${best.formationId}`, 'info')}
      ${tag(`均分 ${best.avgRating.toFixed(1)}`, 'gold')}
      ${tag(`${best.dateLabel} · 22:00 赛后更新`)}
      ${rLabel ? tag(`第 ${best.seasonIndex} 赛季 · ${rLabel}`) : ''}
    </div>
  </div>`

  const body = `<div class="bxi-body">
    ${metaHtml}
    <div class="bxi-grid">
      ${renderBestXIPitch(best, world, snapshot)}
      ${renderBestXIList(best, world, snapshot)}
    </div>
  </div>`

  return panel(`${esc(tierName)} · 每日最佳阵容`, body, { aside: tierTabs })
}
