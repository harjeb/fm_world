/**
 * S7 新赛季玩法的统一 UI（赞助商短期悬赏 / 宿敌与德比档案 / 教练组 / 全球地区青训球探网）。
 * 视觉沿用 S6 绿茵专项训练综合体的图文卡片体系：.facility-card 图文头 + .facility-metrics 指标方块
 * + 分段进度条 + FM 风格正文着色（标题 / 正文 / 专有名词 / 数字分层）。
 */
import type { GameState } from '../game/types.ts'
import type { YouthState } from '../game/youth.ts'
import { isOnlineMode } from '../online.ts'
import { availableClubOperatingFunds } from '../game/board.ts'
import { isRivalryUnlocked, rivalryHeatLabel, rivalryReasonLabel, type ClubRivalry, type DerbyMatchInfo, type RivalryHeat } from '../game/rivalry.ts'
import { ensureSponsorBountyOffers, isSponsorBountyUnlocked, SPONSOR_BOUNTY_TRIGGER_ROUNDS, type SponsorBountyContract, type SponsorBountyOffer } from '../game/sponsor-bounty.ts'
import { ensureStaffMarket, isClubStaffUnlocked, STAFF_ROLE_META, STAFF_ROLE_ORDER, type StaffCandidate, type StaffRoleId } from '../game/club-staff.ts'
import { currentYouthScoutRegion, isYouthRegionUnlocked, YOUTH_SCOUT_REGION_ORDER, YOUTH_SCOUT_REGIONS, youthRegionSwitchCost, type YouthScoutRegionId } from '../game/youth-regions.ts'
import { assetUrl, clubLook, crest, panel, tag } from './components.ts'
import { icon, type IconName } from './icons.ts'
import { esc } from './format.ts'
import { fmRich, kw } from './fm-text.ts'
import './s7-features.css'

const STAFF_ICONS: Readonly<Record<StaffRoleId, IconName>> = {
  assistant_coach: 'coach',
  chief_scout: 'search',
  physio_director: 'training',
  negotiation_director: 'coin',
}

const REGION_BADGES: Readonly<Record<YouthScoutRegionId, string>> = {
  balanced: '本土 · 全位置',
  south_america: '南美 · 技术流',
  west_europe: '西欧 · 传控',
  north_east_europe: '北欧东欧 · 硬朗',
  africa: '非洲 · 速度',
  gk_cradle: '意德 · 门将',
}

function seasonOf(game: GameState): number {
  return game.world?.seasonIndex ?? game.season.index
}

function money(value: number): string {
  return Math.round(value).toLocaleString()
}

/** 万为单位的紧凑金额（按钮里使用，避免按钮过宽）。 */
function moneyShort(value: number): string {
  if (Math.abs(value) >= 10_000) {
    const wan = value / 10_000
    return `${Number.isInteger(wan) ? wan.toFixed(0) : wan.toFixed(1)}万`
  }
  return money(value)
}

function stars(n: number, max = 5): string {
  const on = Math.max(0, Math.min(max, Math.round(n)))
  return `<span class="s7-stars" aria-label="${on} 星">${'★'.repeat(on)}<i>${'★'.repeat(max - on)}</i></span>`
}

/** 分段进度条：目标较小时逐格显示，较大时退化为连续条。 */
function segBar(progress: number, target: number, tone: 'accent' | 'gold' | 'bad' = 'accent'): string {
  const safeTarget = Math.max(1, Math.round(target))
  const done = Math.max(0, Math.min(safeTarget, Math.round(progress)))
  if (safeTarget <= 12) {
    return `<div class="s7-seg is-${tone}" aria-hidden="true">${Array.from({ length: safeTarget }, (_, i) => `<i${i < done ? ' class="on"' : ''}></i>`).join('')}</div>`
  }
  return `<div class="s7-bar is-${tone}" aria-hidden="true"><i style="width:${Math.round((done / safeTarget) * 100)}%"></i></div>`
}

function summaryStrip(content: string, actions = '', tone: 'accent' | 'gold' | 'info' | 'derby' = 'accent'): string {
  return `<div class="s7-summary is-${tone}"><div class="s7-summary-main">${content}</div>${actions ? `<div class="s7-summary-actions">${actions}</div>` : ''}</div>`
}

function richBody(text: string): string {
  return fmRich(text, { dict: false })
}

/* ───────────── 赞助商短期悬赏 ───────────── */

function bountyActiveCard(c: SponsorBountyContract): string {
  const pct = Math.min(100, Math.round((c.progress / Math.max(1, c.target)) * 100))
  return `<article class="facility-card is-featured s7-bounty-card is-active">
    <div class="facility-media">
      <img src="${esc(assetUrl('assets/facilities/facility-sponsor.webp'))}" alt="${esc(c.sponsorName)}" loading="lazy" decoding="async">
      <span class="s7-live-badge"><i aria-hidden="true"></i>合约执行中</span>
      <span class="facility-badge">第 ${c.startRound}–${c.endRound} 轮</span>
      <div class="facility-media-title">
        <span class="facility-name">${icon('coin', 15)}<b>${esc(c.sponsorName)}</b><span class="lv">${c.difficulty === 'hard' ? '高难' : '标准'}</span></span>
      </div>
    </div>
    <div class="facility-body">
      <div class="s7-card-title"><b>${esc(c.title)}</b><small class="muted num-text">${pct}%</small></div>
      <div class="facility-progress">${segBar(c.progress, c.target, 'gold')}<small class="muted stage-count num-text">${c.progress} / ${c.target}</small></div>
      <div class="facility-metrics">
        <div><span class="muted small">达标奖金</span><b class="num-text s7-gold">+${money(c.rewardGold)}</b></div>
        <div><span class="muted small">球迷增长</span><b class="num-text up">+${money(c.rewardFans)}</b></div>
      </div>
      <p class="facility-effect s7-body">${richBody(c.description)}</p>
      <p class="s7-foot-note">达标即时发放奖励 · 未达标不扣现金</p>
    </div>
  </article>`
}

function bountyOfferCard(offer: SponsorBountyOffer): string {
  const hard = offer.difficulty === 'hard'
  return `<article class="s7-offer${hard ? ' is-hard' : ''}">
    <header class="s7-offer-head">
      <span class="s7-offer-sponsor">${icon('coin', 14)}${kw(offer.sponsorName, 'club')}</span>
      ${tag(hard ? '高难' : '标准', hard ? 'gold' : 'info')}
    </header>
    <b class="s7-offer-title">${esc(offer.title)}</b>
    <p class="s7-body">${richBody(offer.description)}</p>
    <div class="facility-metrics s7-metrics-3">
      <div><span class="muted small">达标奖金</span><b class="num-text s7-gold">+${moneyShort(offer.rewardGold)}</b></div>
      <div><span class="muted small">球迷</span><b class="num-text up">+${money(offer.rewardFans)}</b></div>
      <div><span class="muted small">窗口</span><b class="num-text">${offer.windowRounds} 轮</b></div>
    </div>
    <div class="facility-foot"><button type="button" class="btn small primary" data-action="sponsor-bounty-accept" data-offer-id="${esc(offer.id)}">签下此悬赏</button></div>
  </article>`
}

function bountyHistoryTable(history: readonly SponsorBountyContract[]): string {
  if (!history.length) return ''
  const rows = history.map((h) => {
    const ok = h.status === 'completed'
    return `<tr>
      <td class="num-text dim">S${h.seasonIndex}</td>
      <td>${kw(h.sponsorName, 'club')}</td>
      <td>${esc(h.title)}</td>
      <td class="num num-text">${h.progress} / ${h.target}</td>
      <td class="num">${ok ? `<span class="s7-result is-good">达标 <b class="num-text">+${money(h.rewardGold)}</b></span>` : '<span class="s7-result">未达标</span>'}</td>
    </tr>`
  }).join('')
  return `<h4 class="fm-h s7-sub-h">往期悬赏</h4>
    <div class="table-scroll"><table class="dt s7-table"><thead><tr><th>赛季</th><th>赞助商</th><th>合约</th><th class="num">进度</th><th class="num">结果</th></tr></thead><tbody>${rows}</tbody></table></div>`
}

export function renderSponsorBountyPanel(game: GameState): string {
  const seasonIndex = seasonOf(game)
  if (!isSponsorBountyUnlocked(seasonIndex)) return ''
  if (!isOnlineMode() && !game.season.finished) ensureSponsorBountyOffers(game)
  const sb = game.sponsorBounty
  const active = sb?.seasonIndex === seasonIndex ? sb.active : undefined
  const offers = sb?.seasonIndex === seasonIndex ? (sb.offers ?? []) : []
  const history = (sb?.history ?? []).slice().reverse().slice(0, 6)
  const curRound = Math.max(1, game.season.round ?? 1)
  const nextTrigger = SPONSOR_BOUNTY_TRIGGER_ROUNDS.find((r) => r > curRound)

  let body: string
  if (active) {
    body = `${summaryStrip(`${tag('执行中', 'good')}<span>${kw(active.sponsorName, 'club')} 的《${esc(active.title)}》正在进行 · 当前进度 ${kw(`${active.progress} / ${active.target}`, 'num')}</span>`, '', 'gold')}
      <div class="facility-cards">${bountyActiveCard(active)}</div>`
  } else if (offers.length) {
    body = `${summaryStrip(`${tag('待签约', 'gold')}<span>本窗口收到 ${kw(String(offers.length), 'num')} 份短期悬赏邀约，可 ${kw('2 选 1', 'num')} 接单，达标立即发奖、未达标不扣现金。</span>`,
      '<button type="button" class="btn small ghost" data-action="sponsor-bounty-decline">暂不接单</button>', 'gold')}
      <div class="s7-offers">${offers.map(bountyOfferCard).join('')}</div>`
  } else {
    body = summaryStrip(`${tag('等待邀约', 'info')}<span>${nextTrigger ? `当前没有待签约的悬赏，下一批赞助商邀约将在 ${kw(`第 ${nextTrigger} 轮`, 'num')} 送达。` : '本赛季的短期悬赏窗口已全部结束。'}</span>`, '', 'info')
  }
  return panel('赞助商短期悬赏', `${body}${bountyHistoryTable(history)}`, {
    aside: active ? tag('合约执行中', 'good') : offers.length ? tag('待签约', 'gold') : tag('每 6 轮一批', 'info'),
    className: 's7-panel',
  })
}

export function renderSponsorBountyStrip(game: GameState): string {
  const seasonIndex = seasonOf(game)
  if (!isSponsorBountyUnlocked(seasonIndex) || game.season.finished) return ''
  if (!isOnlineMode()) ensureSponsorBountyOffers(game)
  const sb = game.sponsorBounty
  if (!sb || sb.seasonIndex !== seasonIndex) return ''
  const thumb = `<span class="s7-strip-thumb"><img src="${esc(assetUrl('assets/facilities/facility-sponsor.webp'))}" alt="" loading="lazy" decoding="async"></span>`
  if (sb.active) {
    const c = sb.active
    return `<section class="s7-strip" role="region" aria-label="赞助商短期悬赏">
      ${thumb}
      <div class="s7-strip-main">
        <div class="s7-strip-title"><span class="s7-strip-kicker">赞助商悬赏</span>${kw(c.sponsorName, 'club')}<b>《${esc(c.title)}》</b><small class="muted num-text">第 ${c.startRound}–${c.endRound} 轮</small></div>
        <div class="s7-strip-meta"><span class="s7-body">${richBody(c.description)}</span></div>
      </div>
      <div class="s7-strip-progress">${segBar(c.progress, c.target, 'gold')}<small class="num-text">${c.progress} / ${c.target}</small></div>
      <div class="s7-strip-reward"><span class="muted small">达标奖金</span><b class="num-text s7-gold">+${moneyShort(c.rewardGold)}</b></div>
      <button type="button" class="btn small" data-action="go-club" data-tab="board">查看详情</button>
    </section>`
  }
  if (sb.offers.length > 0) {
    return `<section class="s7-strip is-offer" role="region" aria-label="赞助商悬赏邀约">
      ${thumb}
      <div class="s7-strip-main">
        <div class="s7-strip-title"><span class="s7-strip-kicker">新悬赏邀约</span><b>收到 ${kw(String(sb.offers.length), 'num')} 份赞助商短期合约</b></div>
        <div class="s7-strip-meta">${sb.offers.map((o) => `${kw(o.sponsorName, 'club')}《${esc(o.title)}》<b class="num-text s7-gold">+${moneyShort(o.rewardGold)}</b>`).join('<span class="s7-dot">·</span>')}</div>
      </div>
      <button type="button" class="btn small primary" data-action="go-club" data-tab="board">前往接单 ${icon('right', 12)}</button>
    </section>`
  }
  return ''
}

/* ───────────── 宿敌与德比档案 ───────────── */

function heatPips(heat: RivalryHeat): string {
  return `<span class="s7-heat h${heat}" aria-label="热度 ${heat} / 3">${[1, 2, 3].map((n) => `<i${n <= heat ? ' class="on"' : ''}></i>`).join('')}</span>`
}

function rivalryGrudgeLine(r: ClubRivalry): string {
  const title = [...(r.titleRaceSeasons ?? [])].sort((a, b) => b.seasonIndex - a.seasonIndex)[0]
  const cup = [...(r.cupEliminations ?? [])].sort((a, b) => b.seasonIndex - a.seasonIndex)[0]
  const poach = [...(r.poachEvents ?? [])].sort((a, b) => b.seasonIndex - a.seasonIndex)[0]
  const latest = [
    title && { s: title.seasonIndex, html: `S${title.seasonIndex} 争冠：我方第 ${kw(String(title.playerRank), 'num')} 名，对手第 ${kw(String(title.opponentRank), 'num')} 名，分差 ${kw(`${title.pointGap} 分`, 'num')}` },
    cup && { s: cup.seasonIndex, html: `S${cup.seasonIndex} 杯赛被对手${kw('淘汰', 'bad')}` },
    poach && { s: poach.seasonIndex, html: `S${poach.seasonIndex} ${poach.playerName ? `${kw(poach.playerName, 'person')} ` : ''}${poach.kind === 'bosman' ? '自由身' : '解约金'}转投对手` },
  ].filter((x): x is { s: number; html: string } => !!x).sort((a, b) => b.s - a.s)[0]
  return latest ? latest.html : `结仇于 ${kw(`S${r.createdSeason}`, 'num')}`
}

function rivalryCard(r: ClubRivalry): string {
  const look = clubLook(r.opponentId)
  const name = r.opponentName && r.opponentName !== r.opponentId ? r.opponentName : look.name
  const total = r.wins + r.draws + r.losses
  const w = total ? (r.wins / total) * 100 : 0
  const d = total ? (r.draws / total) * 100 : 0
  const l = total ? (r.losses / total) * 100 : 0
  return `<article class="s7-rival h${r.heat}">
    <header class="s7-rival-head">
      ${crest({ ...look, name }, 34)}
      <div class="s7-rival-name">
        <button type="button" class="s7-rival-club" data-club-open="${esc(r.opponentId)}">${esc(name)}</button>
        <span class="s7-rival-sub"><span class="derby-badge is-sm">🔥 ${esc(r.label)}</span>${tag(rivalryReasonLabel(r.reason), 'info')}</span>
      </div>
      <div class="s7-rival-heat">${heatPips(r.heat)}<small>${esc(rivalryHeatLabel(r.heat))}</small></div>
    </header>
    <div class="s7-h2h">
      <div class="s7-h2h-bar" aria-hidden="true">${total ? `<i class="w" style="width:${w}%"></i><i class="d" style="width:${d}%"></i><i class="l" style="width:${l}%"></i>` : '<i class="n" style="width:100%"></i>'}</div>
      <div class="s7-h2h-nums num-text"><span class="w"><b>${r.wins}</b> 胜</span><span class="d"><b>${r.draws}</b> 平</span><span class="l"><b>${r.losses}</b> 负</span></div>
    </div>
    <p class="s7-rival-note s7-body">${rivalryGrudgeLine(r)}</p>
  </article>`
}

export function renderRivalryPanel(game: GameState): string {
  const seasonIndex = seasonOf(game)
  if (!isRivalryUnlocked(seasonIndex)) return ''
  const rivals = [...(game.rivalries ?? [])].sort((a, b) => b.heat - a.heat)
  const perks = `德比战主场门票 ${kw('+18%', 'num')}（世纪德比 ${kw('+25%', 'num')}）· 赢下德比涨粉 ${kw('+40%', 'num')} · 赛前预告与对手球探报告会突出显示`
  const body = rivals.length
    ? `${summaryStrip(`<span class="derby-badge is-sm">🔥 德比加成</span><span>${perks}</span>`, '', 'derby')}<div class="s7-rivals">${rivals.map(rivalryCard).join('')}</div>`
    : `${summaryStrip(`<span class="derby-badge is-sm">🔥 德比加成</span><span>${perks}</span>`, '', 'derby')}<p class="s7-empty">还没有宿敌档案。与传统德比对手交手、赛季末与争冠对手分差 ${kw('≤ 6 分', 'num')} 等情况会自动记入档案。</p>`
  return panel('宿敌与德比档案', body, {
    aside: tag(`${rivals.length} / 3 宿敌`, rivals.length ? 'gold' : 'info'),
    className: 's7-panel',
  })
}

/** 赛程里的德比标记：与对阵行同宽居中显示，不撑破列表。 */
export function derbyFixtureChip(derby: DerbyMatchInfo | null, record: string): string {
  if (!derby) return ''
  return `<div class="derby-fixture-meta" title="${esc(`${derby.heatLabel} · ${rivalryReasonLabel(derby.reason)}`)}">
    <span class="derby-badge is-sm">🔥 ${esc(derby.label)}</span>${heatPips(derby.heat)}<span class="derby-fixture-h2h">${esc(derby.heatLabel)} · 交锋 <b class="num-text">${esc(record)}</b></span>
  </div>`
}

/* ───────────── 教练组 / 助教团 ───────────── */

function staffRoleCard(game: GameState, role: StaffRoleId, seasonIndex: number, balance: number, market: readonly StaffCandidate[]): string {
  const meta = STAFF_ROLE_META[role]
  const hired = game.staff?.slots[role]
  const img = assetUrl(`assets/s7/staff-${role}.webp`)
  const active = !!hired && seasonIndex <= hired.expiresSeason
  if (!hired || !active) {
    const pool = market.filter((c) => c.role === role)
    const best = pool.reduce<StaffCandidate | undefined>((acc, c) => (!acc || c.stars > acc.stars ? c : acc), undefined)
    const cheapest = pool.reduce<number | undefined>((acc, c) => Math.min(acc ?? Infinity, c.signingFee + c.seasonSalary), undefined)
    return `<article class="facility-card s7-staff-card is-vacant" data-staff-role="${role}">
      <div class="facility-media">
        <img src="${esc(img)}" alt="${esc(meta.title)}" loading="lazy" decoding="async">
        <span class="facility-badge">席位空缺</span>
        <div class="facility-media-title"><span class="facility-name">${icon(STAFF_ICONS[role], 15)}<b>${esc(meta.title)}</b></span></div>
      </div>
      <div class="facility-body">
        <div class="facility-metrics">
          <div><span class="muted small">本季最佳候选</span><b class="num-text">${best ? stars(best.stars) : '<span class="muted">暂无</span>'}</b></div>
          <div><span class="muted small">最低签约成本</span><b class="num-text">${cheapest !== undefined ? moneyShort(cheapest) : '—'}</b></div>
        </div>
        <p class="facility-effect dim">${esc(meta.shortDesc)}</p>
        <p class="s7-foot-note">从下方人才市场签约后立即生效</p>
      </div>
    </article>`
  }
  const seasonsLeft = Math.max(1, hired.expiresSeason - seasonIndex + 1)
  const canRenew = hired.expiresSeason < seasonIndex + 3 && balance >= hired.seasonSalary
  const buyout = Math.round(seasonsLeft * hired.seasonSalary * 0.3)
  const unpaid = (hired.paidThroughSeason ?? seasonIndex) < seasonIndex
  return `<article class="facility-card s7-staff-card is-filled${unpaid ? ' is-unpaid' : ''}" data-staff-role="${role}">
    <div class="facility-media">
      <img src="${esc(img)}" alt="${esc(meta.title)}" loading="lazy" decoding="async">
      <span class="s7-live-badge${unpaid ? ' is-warn' : ''}"><i aria-hidden="true"></i>${unpaid ? '年薪未付 · 加成暂停' : '在职'}</span>
      <span class="facility-badge s7-badge-stars">${stars(hired.stars)}</span>
      <div class="facility-media-title"><span class="facility-name">${icon(STAFF_ICONS[role], 15)}<b>${esc(meta.title)}</b><span class="lv">至 S${hired.expiresSeason}</span></span></div>
    </div>
    <div class="facility-body">
      <div class="s7-card-title">${kw(hired.name, 'person')}<small class="muted">${esc(hired.specialty)}</small></div>
      <div class="facility-metrics">
        <div><span class="muted small">当前加成</span><b class="num-text${unpaid ? ' muted' : ' up'}">${esc(meta.effectLabel(hired.stars))}</b></div>
        <div><span class="muted small">合约剩余</span><b class="num-text">${seasonsLeft} 季 · 年薪 ${moneyShort(hired.seasonSalary)}</b></div>
      </div>
      <p class="facility-effect dim">${esc(meta.shortDesc)}${unpaid ? '。每轮联赛结算时会尝试补缴年薪。' : ''}</p>
      <div class="facility-foot s7-foot-split">
        <button type="button" class="btn small ghost" data-action="staff-dismiss" data-role="${esc(role)}" ${balance >= buyout ? '' : 'disabled'} title="提前解约需支付剩余合同 30% 违约金">解约 · ${moneyShort(buyout)}</button>
        <button type="button" class="btn small${canRenew ? ' primary' : ''}" data-action="staff-renew" data-role="${esc(role)}" ${canRenew ? '' : `disabled title="${esc(hired.expiresSeason >= seasonIndex + 3 ? '合同最长签至未来 3 个赛季' : '可用资金不足')}"`}>续约 +1 季 · ${moneyShort(hired.seasonSalary)}</button>
      </div>
    </div>
  </article>`
}

function staffMarketTable(game: GameState, market: readonly StaffCandidate[], balance: number): string {
  const groups = STAFF_ROLE_ORDER.map((role) => {
    const meta = STAFF_ROLE_META[role]
    const list = market.filter((c) => c.role === role).sort((a, b) => b.stars - a.stars)
    if (!list.length) return ''
    const occupied = !!game.staff?.slots[role]
    const rows = list.map((c) => {
      const total = c.signingFee + c.seasonSalary
      const affordable = balance >= total
      const reason = occupied ? '请先解约现任' : !affordable ? '可用资金不足' : ''
      return `<tr>
        <td>${kw(c.name, 'person')}</td>
        <td>${stars(c.stars)}</td>
        <td class="s7-effect-cell">${esc(meta.effectLabel(c.stars))}</td>
        <td class="dim">${esc(c.specialty)}</td>
        <td class="num num-text">${c.contractSeasons} 季</td>
        <td class="num num-text">${money(c.signingFee)}<small class="muted"> + ${money(c.seasonSalary)}</small></td>
        <td class="num"><button type="button" class="btn small${reason ? '' : ' primary'}" data-action="staff-hire" data-candidate-id="${esc(c.id)}" ${reason ? `disabled title="${esc(reason)}"` : ''}>${occupied ? '已有在职' : `签约 · ${moneyShort(total)}`}</button></td>
      </tr>`
    }).join('')
    return `<tr class="s7-group"><td colspan="7">${icon(STAFF_ICONS[role], 13)}<span>${esc(meta.title)}</span>${occupied ? tag('席位已满', '') : ''}</td></tr>${rows}`
  }).join('')
  if (!groups) return '<p class="s7-empty">本季候选名单已全部签约，新赛季开启时会刷新人才市场。</p>'
  return `<div class="table-scroll"><table class="dt s7-table s7-market"><thead><tr><th>姓名</th><th>星级</th><th>加成</th><th>专长</th><th class="num">合同</th><th class="num">签约费 + 首季年薪</th><th class="num"></th></tr></thead><tbody>${groups}</tbody></table></div>`
}

export function renderStaffTab(game: GameState): string {
  const seasonIndex = seasonOf(game)
  if (!isClubStaffUnlocked(seasonIndex)) {
    return panel('教练组', '<p class="s7-empty">教练组将于第 7 赛季开放。</p>')
  }
  if (!isOnlineMode()) ensureStaffMarket(game)
  const state = game.staff ?? { slots: {}, market: [], marketSeason: seasonIndex }
  const market = state.market ?? []
  const balance = availableClubOperatingFunds(game)
  const hiredList = STAFF_ROLE_ORDER.map((role) => state.slots[role]).filter((h) => !!h && seasonIndex <= h.expiresSeason)
  const salaryTotal = hiredList.reduce((sum, h) => sum + (h?.seasonSalary ?? 0), 0)
  const summary = summaryStrip(
    `${tag(`在职 ${hiredList.length} / 4`, hiredList.length ? 'good' : 'info')}<span>教练组提供轻度的非属性策略加成，签约费与年薪优先使用董事会转会预算、不足由俱乐部余额补足，${kw('不占用 FFP 球员薪资帽', 'good')}。</span>`,
    `<span class="s7-summary-kpi num-text">年薪合计 <b>${money(salaryTotal)}</b></span>`,
  )
  const cards = STAFF_ROLE_ORDER.map((role) => staffRoleCard(game, role, seasonIndex, balance, market)).join('')
  return `${panel('在职教练组', `${summary}<div class="facility-cards s7-staff-cards">${cards}</div>`, {
    aside: tag(`${hiredList.length} / 4 在职`, hiredList.length ? 'good' : 'info'),
    className: 's7-panel',
  })}
  ${panel(`第 ${seasonIndex} 赛季教练人才市场`, staffMarketTable(game, market, balance), { aside: tag('每季刷新', 'info'), flush: true, className: 's7-panel' })}`
}

/* ───────────── 全球地区青训球探网 ───────────── */

export function renderYouthRegionsPanel(youth: YouthState, seasonIndex: number, briefing: string): string {
  if (!isYouthRegionUnlocked(seasonIndex)) return ''
  const activeRegion = currentYouthScoutRegion(youth)
  const switchCost = youthRegionSwitchCost(youth, seasonIndex)
  const current = YOUTH_SCOUT_REGIONS[activeRegion]
  const cards = YOUTH_SCOUT_REGION_ORDER.map((id) => {
    const r = YOUTH_SCOUT_REGIONS[id]
    const selected = id === activeRegion
    return `<article class="facility-card s7-region-card${selected ? ' is-active' : ''}" data-region="${id}">
      <div class="facility-media">
        <img src="${esc(assetUrl(`assets/s7/region-${id}.webp`))}" alt="${esc(r.name)}" loading="lazy" decoding="async">
        ${selected ? '<span class="s7-live-badge"><i aria-hidden="true"></i>当前派驻</span>' : ''}
        <span class="facility-badge">${esc(REGION_BADGES[id])}</span>
        <div class="facility-media-title"><span class="facility-name">${icon('world', 15)}<b>${esc(r.name)}</b></span></div>
      </div>
      <div class="facility-body">
        <p class="facility-effect dim">${esc(r.summary)}</p>
        <dl class="s7-bias">
          <div><dt>位置</dt><dd>${esc(r.positionBias)}</dd></div>
          <div><dt>球风</dt><dd>${esc(r.attributeBias)}</dd></div>
        </dl>
        <div class="facility-foot">${selected
          ? '<span class="s7-foot-note">正在考察 · 下份报告与招募生效</span>'
          : `<button type="button" class="btn small${switchCost === 0 ? ' primary' : ''}" data-action="youth-scout-region" data-region="${esc(id)}">${switchCost === 0 ? '免费派驻' : `切换 · ${moneyShort(switchCost)}`}</button>`}
        </div>
      </div>
    </article>`
  }).join('')
  return panel('全球地区青训球探网', `${briefing}
    <details class="s7-scout-regions" data-key="youth-scout-regions">
      <summary>查看与切换派驻地区 · ${switchCost === 0 ? '本季首次免费' : `切换需 ${money(switchCost)}`}</summary>
      <p class="hint">切换不重置倒计时，也不更换当前名单。各地区的潜力机会相同，位置和球风各有侧重。</p>
      <div class="facility-cards s7-region-cards">${cards}</div>
    </details>`, {
    aside: tag(`当前：${current.name}`, 'good'),
    className: 's7-panel',
  })
}
