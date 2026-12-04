import {
  DAILY_BEST_XI_PUBLISH_LABEL,
  formatBestXIEntryStats,
  formatDailyBestXIRounds,
  resolveDailyBestXIMvpId,
} from '../game/daily-best-xi.ts'
import type { DailyBestXIEntry, TierDailyBestXI } from '../game/types.ts'
import { worldTierLabel } from '../game/world.ts'
import { isOnlineMode } from '../online.ts'
import { boardSpot, inkOn } from './components.ts'
import type { ResolvedBestXIClub } from './daily-best-xi.ts'
import { esc, shortName } from './format.ts'
import { icon } from './icons.ts'
import { game, ui } from './state.ts'
import { paintJersey } from './club-kit.ts'

export type BestXIShareSource = Pick<
  TierDailyBestXI,
  'tier' | 'seasonIndex' | 'dateLabel' | 'rounds' | 'formationId' | 'avgRating' | 'mvpPlayerId' | 'minAppearances' | 'minMinutes' | 'players'
> & { tierLabel?: string }

function tierDisplayName(source: Pick<BestXIShareSource, 'tier' | 'tierLabel'>): string {
  return source.tierLabel ?? worldTierLabel(source.tier)
}

/** 生成适合复制到 QQ / 微信群或剪贴板的每日最佳阵容文字榜单。 */
export function buildDailyBestXIShareText(
  source: BestXIShareSource,
  resolveClub: (entry: DailyBestXIEntry) => ResolvedBestXIClub,
): string {
  const tierName = tierDisplayName(source)
  const rLabel = formatDailyBestXIRounds(source.rounds)
  const mvpId = resolveDailyBestXIMvpId(source)
  const mvp = mvpId ? source.players.find((p) => p.playerId === mvpId) : source.players[0]
  const mvpClub = mvp ? resolveClub(mvp) : undefined
  const lines = [
    `【FM 世界 · ${tierName} 每日最佳阵容】`,
    `日期：${source.dateLabel} · 第 ${source.seasonIndex} 赛季${rLabel ? ` ${rLabel}` : ''} · 阵型 ${source.formationId} · 均分 ${source.avgRating.toFixed(1)}`,
  ]
  if (mvp && mvpClub) {
    lines.push(`今日 MVP：${mvp.playerName}（${mvpClub.clubName}）${mvp.rating.toFixed(1)} 分 · ${formatBestXIEntryStats(mvp)}`)
  }
  lines.push('')
  for (const entry of source.players) {
    const club = resolveClub(entry)
    const star = entry.playerId === mvpId ? '★ ' : ''
    lines.push(`[${entry.slotLabel}] ${star}${entry.playerName}（${club.clubName}）${entry.rating.toFixed(1)}分｜${formatBestXIEntryStats(entry)}`)
  }
  lines.push('')
  lines.push(`每日北京时间 ${DAILY_BEST_XI_PUBLISH_LABEL} 评选公布 · fm.gworld.work`)
  return lines.join('\n')
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

function fitCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = [...text]
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxWidth) {
    chars.pop()
  }
  return chars.length > 0 ? `${chars.join('')}…` : ''
}

const POSTER_JERSEY_SIZE = 50

/** 数据里没有球衣号码，尽量从本地已知名单（自己 / AI 球队）里找；找不到就不画号码。 */
function shirtNumberOf(entry: DailyBestXIEntry): number | undefined {
  const teams = game?.aiTeams ?? []
  const local = game?.roster?.find((player) => player.id === entry.playerId)
    ?? teams.find((team) => team.id === entry.clubId)?.players.find((player) => player.id === entry.playerId)
    ?? teams.flatMap((team) => team.players).find((player) => player.id === entry.playerId)
  const number = local?.number
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : undefined
}

/** 海报上的小球衣；旧浏览器缺少 Path2D 等能力时返回 false，由调用方退回原来的色块。 */
function tryPaintJersey(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, club: ResolvedBestXIClub, number?: number): boolean {
  if (typeof Path2D === 'undefined') return false
  ctx.save()
  try {
    paintJersey(ctx, x, y, size, club.clubColor, club.kit ?? {}, number ? { number } : {})
    return true
  } catch {
    return false
  } finally {
    ctx.restore()
  }
}

/** 使用 2D Canvas 绘制清晰的每日最佳阵容海报图片（PNG DataURL）。 */
export function renderDailyBestXIPosterDataUrl(
  source: BestXIShareSource,
  resolveClub: (entry: DailyBestXIEntry) => ResolvedBestXIClub,
  sharerNote?: string,
): string | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const W = 960
  const H = 1280
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const FONT = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif'
  const tierName = tierDisplayName(source)
  const rLabel = formatDailyBestXIRounds(source.rounds)
  const mvpId = resolveDailyBestXIMvpId(source)
  const mvp = mvpId ? source.players.find((p) => p.playerId === mvpId) : undefined
  const mvpClub = mvp ? resolveClub(mvp) : undefined

  // 1. 背景深色渐变
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0a1410')
  bg.addColorStop(0.55, '#0e1b16')
  bg.addColorStop(1, '#081014')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  const glow = ctx.createRadialGradient(W * 0.85, 90, 20, W * 0.85, 90, 380)
  glow.addColorStop(0, 'rgba(163, 230, 53, 0.14)')
  glow.addColorStop(1, 'rgba(163, 230, 53, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, 480)

  // 2. 顶部标题区
  const padX = 42
  ctx.fillStyle = 'rgba(242, 184, 75, 0.16)'
  ctx.strokeStyle = 'rgba(242, 184, 75, 0.45)'
  ctx.lineWidth = 1.5
  roundRectPath(ctx, padX, 32, 232, 30, 15)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#f6c957'
  ctx.font = `700 14px ${FONT}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(`FM 世界 · 每日 ${DAILY_BEST_XI_PUBLISH_LABEL} 最佳阵容`, padX + 116, 47)

  ctx.textAlign = 'left'
  ctx.fillStyle = '#f8fafc'
  ctx.font = `800 34px ${FONT}`
  ctx.fillText(`${tierName} · 每日最佳十一人`, padX, 92)

  ctx.fillStyle = '#94a3b8'
  ctx.font = `500 16px ${FONT}`
  const metaLine = `${source.dateLabel} · 第 ${source.seasonIndex} 赛季${rLabel ? ` · ${rLabel}` : ''}${source.minAppearances && source.minMinutes ? ` · 门槛 ≥${source.minAppearances}场 / ${source.minMinutes}'` : ''}`
  ctx.fillText(fitCanvasText(ctx, metaLine, 620), padX, 126)

  // 右上角阵型与均分牌
  roundRectPath(ctx, W - padX - 210, 36, 98, 72, 12)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = '#94a3b8'
  ctx.font = `600 12px ${FONT}`
  ctx.fillText('阵型', W - padX - 161, 56)
  ctx.fillStyle = '#e2e8f0'
  ctx.font = `800 22px ${FONT}`
  ctx.fillText(source.formationId, W - padX - 161, 86)

  roundRectPath(ctx, W - padX - 102, 36, 102, 72, 12)
  ctx.fillStyle = 'rgba(246, 201, 87, 0.13)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(246, 201, 87, 0.45)'
  ctx.stroke()
  ctx.fillStyle = '#f6c957'
  ctx.font = `600 12px ${FONT}`
  ctx.fillText('阵容均分', W - padX - 51, 56)
  ctx.font = `800 26px ${FONT}`
  ctx.fillText(source.avgRating.toFixed(1), W - padX - 51, 86)

  // 3. MVP 高亮条
  if (mvp && mvpClub) {
    roundRectPath(ctx, padX, 150, W - padX * 2, 46, 10)
    ctx.fillStyle = 'rgba(246, 201, 87, 0.12)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(246, 201, 87, 0.42)'
    ctx.stroke()
    ctx.textAlign = 'left'
    ctx.fillStyle = '#f6c957'
    ctx.font = `700 16px ${FONT}`
    const mvpText = `★ 今日 MVP：${mvp.playerName}（${mvpClub.clubName}）· ${mvp.rating.toFixed(1)} 分 · ${formatBestXIEntryStats(mvp)}`
    ctx.fillText(fitCanvasText(ctx, mvpText, W - padX * 2 - 28), padX + 16, 173)
  }

  // 4. 球场阵型图
  const pitchX = padX
  const pitchY = 212
  const pitchW = W - padX * 2
  const pitchH = 560
  ctx.save()
  roundRectPath(ctx, pitchX, pitchY, pitchW, pitchH, 16)
  ctx.clip()

  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#143825' : '#18412c'
    ctx.fillRect(pitchX, pitchY + (pitchH / 10) * i, pitchW, pitchH / 10 + 1)
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)'
  ctx.lineWidth = 2
  ctx.strokeRect(pitchX + 18, pitchY + 18, pitchW - 36, pitchH - 36)
  // 半场线与中圈
  ctx.beginPath()
  ctx.moveTo(pitchX + 18, pitchY + pitchH / 2)
  ctx.lineTo(pitchX + pitchW - 18, pitchY + pitchH / 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(pitchX + pitchW / 2, pitchY + pitchH / 2, 58, 0, Math.PI * 2)
  ctx.stroke()
  // 上下禁区
  const boxW = pitchW * 0.46
  const boxH = 82
  ctx.strokeRect(pitchX + (pitchW - boxW) / 2, pitchY + 18, boxW, boxH)
  ctx.strokeRect(pitchX + (pitchW - boxW) / 2, pitchY + pitchH - 18 - boxH, boxW, boxH)
  const smallW = pitchW * 0.24
  ctx.strokeRect(pitchX + (pitchW - smallW) / 2, pitchY + 18, smallW, 30)
  ctx.strokeRect(pitchX + (pitchW - smallW) / 2, pitchY + pitchH - 48, smallW, 30)

  // 11 名球员站位节点
  for (const entry of source.players) {
    const club = resolveClub(entry)
    const isMvp = entry.playerId === mvpId
    const spot = boardSpot(entry.x, entry.y)
    const cx = pitchX + (spot.left / 100) * pitchW
    const cy = pitchY + (spot.top / 100) * pitchH

    // 俱乐部球衣（正面 + 球衣号码）；绘制失败时退回原来的俱乐部色评分胶囊
    const jerseySize = POSTER_JERSEY_SIZE
    const drewJersey = tryPaintJersey(ctx, cx - jerseySize / 2, cy - jerseySize - 2, jerseySize, club, shirtNumberOf(entry))

    // 评分胶囊：有球衣时贴在球衣右下侧，否则居中压在站位点上方
    const pillW = isMvp ? 62 : 52
    const pillH = drewJersey ? 24 : 28
    const px = drewJersey ? cx + jerseySize * 0.2 : cx - pillW / 2
    const py = drewJersey ? cy - pillH - 3 : cy - pillH - 2
    roundRectPath(ctx, px, py, pillW, pillH, pillH / 2)
    ctx.fillStyle = drewJersey ? 'rgba(8, 14, 11, 0.92)' : club.clubColor
    ctx.fill()
    ctx.lineWidth = isMvp ? 2.5 : 2
    ctx.strokeStyle = isMvp ? '#f6c957' : club.isOwn ? '#a3e635' : 'rgba(255,255,255,0.9)'
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = drewJersey ? (isMvp ? '#f6c957' : '#f8fafc') : inkOn(club.clubColor)
    ctx.font = `800 ${drewJersey ? 13 : 14}px ${FONT}`
    ctx.fillText(isMvp ? `★ ${entry.rating.toFixed(1)}` : entry.rating.toFixed(1), px + pillW / 2, py + pillH / 2)

    // 姓名 + 队名底牌
    const labelW = 122
    const labelH = 38
    const lx = Math.max(pitchX + 8, Math.min(pitchX + pitchW - labelW - 8, cx - labelW / 2))
    const ly = cy + 2
    roundRectPath(ctx, lx, ly, labelW, labelH, 7)
    ctx.fillStyle = club.isOwn ? 'rgba(18, 36, 22, 0.94)' : 'rgba(8, 14, 11, 0.88)'
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = club.isOwn ? 'rgba(163, 230, 53, 0.7)' : 'rgba(255,255,255,0.18)'
    ctx.stroke()

    ctx.fillStyle = '#f8fafc'
    ctx.font = `700 13px ${FONT}`
    ctx.fillText(fitCanvasText(ctx, shortName(entry.playerName), labelW - 10), lx + labelW / 2, ly + 12)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = `500 11px ${FONT}`
    ctx.fillText(fitCanvasText(ctx, club.clubName, labelW - 12), lx + labelW / 2, ly + 28)
  }
  ctx.restore()

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.lineWidth = 1.5
  roundRectPath(ctx, pitchX, pitchY, pitchW, pitchH, 16)
  ctx.stroke()

  // 5. 底部 11 人数据明细（双列排布）
  const listY = pitchY + pitchH + 18
  const colGap = 14
  const colW = (pitchW - colGap) / 2
  const rowH = 66
  source.players.forEach((entry, idx) => {
    const club = resolveClub(entry)
    const isMvp = entry.playerId === mvpId
    const col = idx < 6 ? 0 : 1
    const row = idx < 6 ? idx : idx - 6
    const rx = padX + col * (colW + colGap)
    const ry = listY + row * (rowH + 8)

    roundRectPath(ctx, rx, ry, colW, rowH, 10)
    ctx.fillStyle = isMvp
      ? 'rgba(246, 201, 87, 0.11)'
      : club.isOwn
        ? 'rgba(163, 230, 53, 0.08)'
        : 'rgba(255, 255, 255, 0.04)'
    ctx.fill()
    ctx.strokeStyle = isMvp ? 'rgba(246, 201, 87, 0.42)' : 'rgba(255, 255, 255, 0.1)'
    ctx.lineWidth = 1
    ctx.stroke()

    // 位置标签
    roundRectPath(ctx, rx + 10, ry + 11, 56, 22, 6)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.fill()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#e2e8f0'
    ctx.font = `700 11.5px ${FONT}`
    ctx.fillText(entry.slotLabel, rx + 38, ry + 22)

    // 球员与统计
    ctx.textAlign = 'left'
    ctx.fillStyle = '#f8fafc'
    ctx.font = `700 15px ${FONT}`
    const titleStr = `${entry.playerName}${isMvp ? ' [MVP]' : ''}`
    ctx.fillText(fitCanvasText(ctx, titleStr, colW - 146), rx + 76, ry + 21)

    if (!tryPaintJersey(ctx, rx + 72, ry + 36, 18, club)) {
      ctx.fillStyle = club.clubColor
      ctx.beginPath()
      ctx.arc(rx + 81, ry + 45, 5, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.fillStyle = '#94a3b8'
    ctx.font = `500 12.5px ${FONT}`
    ctx.fillText(fitCanvasText(ctx, `${club.clubName} · ${formatBestXIEntryStats(entry)}`, colW - 156), rx + 92, ry + 45)

    // 右侧评分
    ctx.textAlign = 'center'
    roundRectPath(ctx, rx + colW - 58, ry + 16, 48, 34, 17)
    ctx.fillStyle = isMvp ? 'rgba(246, 201, 87, 0.18)' : 'rgba(255, 255, 255, 0.06)'
    ctx.fill()
    ctx.strokeStyle = isMvp ? 'rgba(246, 201, 87, 0.6)' : 'rgba(255, 255, 255, 0.16)'
    ctx.stroke()
    ctx.fillStyle = isMvp ? '#f6c957' : '#a3e635'
    ctx.font = `800 15px ${FONT}`
    ctx.fillText(entry.rating.toFixed(1), rx + colW - 34, ry + 33)
  })

  // 第 12 格位置放落款说明卡片，让双列视觉对齐饱满
  {
    const rx = padX + colW + colGap
    const ry = listY + 5 * (rowH + 8)
    roundRectPath(ctx, rx, ry, colW, rowH, 10)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.stroke()
    ctx.textAlign = 'left'
    ctx.fillStyle = '#e2e8f0'
    ctx.font = `700 13.5px ${FONT}`
    ctx.fillText(sharerNote ? fitCanvasText(ctx, sharerNote, colW - 24) : 'FM 世界 · 共享联赛每日最佳评选', rx + 14, ry + 23)
    ctx.fillStyle = '#94a3b8'
    ctx.font = `500 12px ${FONT}`
    ctx.fillText(`每日 ${DAILY_BEST_XI_PUBLISH_LABEL} 结算更新 · fm.gworld.work`, rx + 14, ry + 45)
  }

  return canvas.toDataURL('image/png')
}

export function renderBestXIPosterOverlay(): string {
  const poster = ui.bestXiPoster
  if (!poster) return ''
  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const online = isOnlineMode()
  return `<div class="overlay chat-share-overlay" data-action="best-xi-poster-close">
    <div class="modal bxi-poster-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(poster.title)}">
      <button class="modal-close" data-action="best-xi-poster-close" aria-label="关闭">${icon('close', 16)}</button>
      <div class="bxi-poster-head">
        <h2>${esc(poster.title)}</h2>
        <p class="hint">已生成高清分享长图；手机或微信端可长按下方图片保存或转发好友。</p>
      </div>
      <div class="bxi-poster-stage">
        <img class="bxi-poster-img" src="${esc(poster.dataUrl)}" alt="${esc(poster.title)}">
      </div>
      <div class="bxi-poster-actions">
        <a class="btn primary" href="${esc(poster.dataUrl)}" download="${esc(poster.fileName)}">${icon('download', 14)}下载分享图</a>
        ${canWebShare ? `<button type="button" class="btn" data-action="best-xi-poster-share">${icon('share', 14)}系统分享</button>` : ''}
        <button type="button" class="btn" data-action="best-xi-poster-copy">${icon('copy', 14)}复制文字榜单</button>
        ${online ? `<button type="button" class="btn" data-action="chat-share-best-xi" data-tier="${esc(poster.tier)}">${icon('chat', 14)}晒到全服聊天</button>` : ''}
      </div>
    </div>
  </div>`
}
