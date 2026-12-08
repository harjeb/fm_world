import { KIT_TEMPLATES } from '../../game/club-cosmetics.ts'
import { jerseyPreview } from '../club-kit.ts'
import { SHOP_GROUP_LABELS } from '../../game/data/shop-skills.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { hasBookAtOrAbove, hasLegendBook } from '../../game/legend-books.ts'
import { bookRequirementText } from '../../game/legend-learning.ts'
import {
  MAX_PEAK_SHOP_POINTS,
  PEAK_SHOP_POINTS_BANDS,
  SEASON_SHOP_POINTS_TABLE,
  SHOP_BOOK_PRICE,
  SHOP_BREAKTHROUGH_BOOK_LIST,
  SHOP_BREAKTHROUGH_BOOK_PRICE,
  SHOP_TICKET_OFFERS,
  attrBreakthroughBookCount,
  seasonItemPurchaseCount,
  type ShopTicketId,
  peakStageShopPoints,
  seasonShopPoints,
  shopCatalog,
  shopPointsOf,
  shopSeasonIndex,
  type ShopOffer,
} from '../../game/shop.ts'
import { MAX_ATTR_BREAKTHROUGHS_PER_ATTR, MAX_TOTAL_CEILING_BONUS, playerAttrBreakthroughCount, remainingCeilingBonusRoom } from '../../game/peak-milestones.ts'
import { attrHardLimit, mainAttrsFor } from '../../game/rating.ts'
import type { TierId } from '../../game/types.ts'
import { worldTierLabel } from '../../game/world.ts'
import { YOUTH_GUIDANCE_OFFERS, youthGuidanceIssue, type YouthGuidanceId } from '../../game/youth-guidance.ts'
import { isOnlineMode, serverNow } from '../../online.ts'
import { assetUrl, bookArt, bookTitle, breakthroughCardArt, clubLook, minorInjuryHealButton, pageHead, panel, proMedicalTeamButton, tag, tile } from '../components.ts'
import { esc } from '../format.ts'
import { icon } from '../icons.ts'
import { game, ui } from '../state.ts'
import { injuryUntil } from '../../game/injury.ts'

function currentRank(): number | null {
  const finish = game.season.playerFinish
  if (typeof finish === 'number' && finish > 0) return finish
  const idx = game.season.table.findIndex((row) => row.teamId === 'player')
  return idx >= 0 ? idx + 1 : null
}

function renderOfferCard(offer: ShopOffer, points: number): string {
  const def = SKILLS[offer.id]
  const owned = hasBookAtOrAbove(game, offer.id, 'gold')
  const tier = hasLegendBook(game, offer.id, 'rainbow') ? 'rainbow' : offer.tier
  const affordable = points >= offer.price
  const action = hasLegendBook(game, offer.id, 'silver') ? '升级' : '兑换'
  const button = owned
    ? `<button class="btn small" disabled>已拥有</button>`
    : `<button class="btn small ${affordable ? 'primary' : ''}" data-action="buy-shop-book" data-skill="${esc(offer.id)}" ${affordable ? '' : 'disabled'}>${affordable ? `${action}（${offer.price} 点）` : `需 ${offer.price} 点`}</button>`
  const badgeTone = offer.category === 'auxiliary' ? 'good' : offer.scope === 'gk' ? 'info' : ''
  const originTag = offer.isDebut ? tag('首发', 'gold') : tag('返场', '')
  return `<article class="shop-card ${owned ? 'owned' : ''}" data-shop-book="${esc(offer.id)}">
    <div class="shop-card-head">
      <div class="shop-card-lead">
        ${bookArt(tier, 44, def.name)}
        <div class="shop-card-title">
          ${bookTitle(def.name, tier)}
          ${originTag}
          ${tag(SHOP_GROUP_LABELS[offer.group], badgeTone)}
          ${offer.category === 'auxiliary' ? tag('辅助槽', '') : ''}
          ${offer.category === 'auxiliary' && offer.scope === 'field' ? tag('仅外场', '') : ''}
        </div>
      </div>
      <span class="shop-price">${owned ? tag('已入库', 'good') : `<b>${offer.price}</b> 点`}</span>
    </div>
    <p class="shop-effect">${esc(skillEffectText(offer.id, tier))}</p>
    <p class="muted small shop-meta">条件：${esc(def.condition)} · 门槛：${esc(bookRequirementText({ id: offer.id, tier }))}</p>
    <div class="shop-card-foot">
      <span class="muted small">${esc(def.desc)}</span>
      ${button}
    </div>
  </article>`
}

function renderYouthGuidance(points: number): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const cards = (Object.keys(YOUTH_GUIDANCE_OFFERS) as YouthGuidanceId[]).map(id => {
    const offer = YOUTH_GUIDANCE_OFFERS[id]
    const eligible = (game.youth?.members ?? []).filter(member => !youthGuidanceIssue(game, member, id, now))
    const savedId = ui.shopYouthPlayerIds[id]
    const selectedId = eligible.some(member => member.player.id === savedId)
      ? savedId!
      : (eligible[0]?.player.id ?? '')
    const selectId = `shop-youth-${id}`
    const options = eligible
      .map(member => `<option value="${esc(member.player.id)}" data-key="${esc(member.player.id)}"${member.player.id === selectedId ? ' selected' : ''}>${esc(member.player.name)} · ${member.player.age} 岁</option>`)
      .join('')
    const tickets = id === 'elite' ? game.youthEliteGuidanceTickets ?? 0 : 0
    const canBuy = eligible.length > 0 && (tickets > 0 || points >= offer.price)
    return `<article class="shop-card" data-shop-guidance="${id}" data-key="shop-guidance-${id}">
      <div class="shop-card-head"><b>${offer.name}</b><span class="shop-price">${tickets ? tag(`持有 ${tickets} 张券`, 'gold') : `<b>${offer.price}</b> 碎片`}</span></div>
      <p class="shop-effect">${offer.description}</p>
      <div class="shop-card-foot">
        <label class="shop-guidance-target">指导球员 <select id="${selectId}" data-shop-youth-player="${id}" data-keep-value aria-label="${offer.name}的指导球员" ${eligible.length ? '' : 'disabled'}>${options || '<option value="">暂无符合条件的在营球员</option>'}</select></label>
        <button type="button" class="btn small ${canBuy ? 'primary' : ''}" data-action="buy-youth-guidance" data-guidance="${id}" ${canBuy ? '' : 'disabled'}>${tickets ? `免费使用特级指导券（余 ${tickets} 张）` : !eligible.length ? '不可兑换' : canBuy ? '兑换并使用' : '碎片不足'}</button>
      </div>
    </article>`
  }).join('')
  return panel('青训指导', `<p class="hint pad">碎片与商店点券共用余额。兑换后立即用于所选球员，每种指导每人限用一次；提前提拔或解约不退碎片。</p><div class="shop-grid">${cards}</div>`, { flush: true, aside: '<button class="btn small ghost" data-nav="youth">前往青训营</button>' })
}

function renderBreakthroughBooks(points: number): string {
  const totalOwned = SHOP_BREAKTHROUGH_BOOK_LIST.reduce((sum, offer) => sum + attrBreakthroughBookCount(game, offer.attr), 0)
  const cards = SHOP_BREAKTHROUGH_BOOK_LIST.map((offer) => {
    const owned = attrBreakthroughBookCount(game, offer.attr)
    const remaining = Math.max(0, offer.cap - seasonItemPurchaseCount(game, offer.id))
    const canBuy = points >= offer.price && remaining > 0
    const scopeTag = offer.scope === 'any' ? tag('通用', 'good') : offer.scope === 'gk' ? tag('门将', 'info') : tag('外场', '')
    const eligible = owned > 0
      ? game.roster.filter((player) => {
          const gk = player.positions.GK > 0
          if (!mainAttrsFor(gk).includes(offer.attr)) return false
          if (playerAttrBreakthroughCount(player, offer.attr) >= MAX_ATTR_BREAKTHROUGHS_PER_ATTR) return false
          if (remainingCeilingBonusRoom(game, player, offer.attr) <= 0) return false
          const hard = attrHardLimit(offer.attr, gk)
          const cur = Number.isFinite(player.ceilings?.[offer.attr]) && player.ceilings[offer.attr] > 0 ? player.ceilings[offer.attr] : hard
          return cur < hard
        })
      : []
    let useRow = ''
    if (owned > 0) {
      const savedId = ui.shopBreakthroughPlayerIds[offer.attr]
      const selectedId = eligible.some((player) => player.id === savedId) ? savedId! : (eligible[0]?.id ?? '')
      const selectId = `shop-breakthrough-${offer.attr}`
      const options = eligible
        .map((player) => {
          const gk = player.positions.GK > 0
          const hard = attrHardLimit(offer.attr, gk)
          const cap = Number.isFinite(player.ceilings?.[offer.attr]) && player.ceilings[offer.attr] > 0 ? player.ceilings[offer.attr] : hard
          const used = playerAttrBreakthroughCount(player, offer.attr)
          return `<option value="${esc(player.id)}" data-key="${esc(player.id)}"${player.id === selectedId ? ' selected' : ''}>${esc(player.name)} · 上限 ${Math.round(cap)} · ${used}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR}</option>`
        })
        .join('')
      const canUse = eligible.length > 0 && !game.activeMatch
      useRow = `<div class="shop-breakthrough-use">
        <label class="shop-guidance-target">目标球员 <select id="${selectId}" data-shop-breakthrough-player="${offer.attr}" data-keep-value aria-label="${esc(offer.name)}的目标球员" ${eligible.length ? '' : 'disabled'}>${options || `<option value="">暂无可突破球员（已满 2 次、已达 2000 或已达 +${MAX_TOTAL_CEILING_BONUS} 总封顶）</option>`}</select></label>
        <button type="button" class="btn small ${canUse ? 'primary' : ''}" data-action="use-attr-breakthrough-book" data-attr="${offer.attr}" ${canUse ? '' : 'disabled'}>使用（+100）</button>
      </div>`
    }
    return `<article class="shop-card${owned > 0 ? ' owned' : ''}" data-shop-breakthrough="${offer.attr}" data-key="shop-breakthrough-${offer.attr}">
      <div class="shop-card-head">
        <div class="shop-card-lead">
          ${breakthroughCardArt(36)}
          <div class="shop-card-title">
            <b>${esc(offer.name)}</b>
            ${scopeTag}
          </div>
        </div>
        ${tag(`持有 ${owned} 本`, owned > 0 ? 'gold' : 'info')}
      </div>
      <p class="shop-effect">${esc(offer.description)}</p>
      <div class="shop-card-foot">
        <span class="muted small">本赛季可兑换 ${remaining} / ${offer.cap} 本</span>
        <button type="button" class="btn small ${canBuy ? 'primary' : ''}" data-action="buy-shop-item" data-item="${offer.id}" ${canBuy ? '' : 'disabled'}>${remaining ? `兑换（${offer.price} 点）` : '本季已兑完'}</button>
      </div>
      ${useRow}
    </article>`
  }).join('')
  return panel(
    `属性突破书 <small>持有 ${totalOwned} 本 · 每本 ${SHOP_BREAKTHROUGH_BOOK_PRICE} 点</small>`,
    `<p class="hint pad">每项主属性每赛季各上架 1 本（500 点），库存跨赛季永久保留。每本永久提高指定球员对应主属性上限 +100（硬顶 2000）；每名球员每项主属性最多突破 ${MAX_ATTR_BREAKTHROUGHS_PER_ATTR} 次（与巅峰属性突破卡共享），且全部上限奖励（杯赛 + 成就 + 传奇教练 + 技能书 + 突破卡/突破书）单项合计封顶 +${MAX_TOTAL_CEILING_BONUS}。</p><div class="shop-grid">${cards}</div>`,
    { flush: true, aside: tag('每赛季各 1 本', 'gold') },
  )
}

function renderTicketOffers(points: number): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const cards = (Object.keys(SHOP_TICKET_OFFERS) as ShopTicketId[]).map(id => {
    const offer = SHOP_TICKET_OFFERS[id]
    const remaining = Math.max(0, offer.cap - seasonItemPurchaseCount(game, id))
    const canBuy = points >= offer.price && remaining > 0
    const actions = id === 'youth_refresh_ticket'
      ? '<button class="btn small ghost" data-nav="youth">前往青训营</button>'
      : id === 'pro_medical_team'
        ? game.roster.filter(player => injuryUntil(game, player, now) !== null).map(player =>
            `<li><span>${esc(player.name)}</span>${proMedicalTeamButton(player, now)}</li>`).join('')
        : game.roster.map(player => {
            const button = minorInjuryHealButton(player, now)
            return button ? `<li><span>${esc(player.name)}</span>${button}</li>` : ''
          }).join('')
    return `<article class="shop-card" data-shop-item="${id}">
      <div class="shop-card-head"><b>${offer.name}</b>${tag(`持有 ${game[offer.field] ?? 0} 张`, 'info')}</div>
      <p class="shop-effect">${offer.description}</p>
      <div class="shop-card-foot"><span class="muted small">本赛季可兑换 ${remaining} / ${offer.cap} 张</span><button type="button" class="btn small primary" data-action="buy-shop-item" data-item="${id}" ${canBuy ? '' : 'disabled'}>${remaining ? `兑换（${offer.price} 点）` : '本季已兑完'}</button></div>
      ${id === 'youth_refresh_ticket' ? actions : actions ? `<ul class="shop-heal-list">${actions}</ul>` : id === 'pro_medical_team' ? '<p class="hint">当前没有受伤的一线队球员。</p>' : ''}
    </article>`
  }).join('')
  return panel('招募与理疗券', `<div class="shop-grid">${cards}</div>`, { flush: true })
}

function renderKitOffers(points: number): string {
  const look = clubLook('player')
  const cards = Object.entries(KIT_TEMPLATES).map(([id, offer]) => {
    const owned = game.cosmetics?.unlockedKitTemplates?.includes(id)
    return `<article class="shop-card shop-kit${owned ? ' owned' : ''}" data-shop-item="${id}">
      ${jerseyPreview(look.color, { equippedKitTemplate: id }, `shop-${id}`, offer.name)}
      <div class="shop-kit-copy"><div class="shop-card-head"><b>${offer.name}</b><span class="shop-price">${offer.price.toLocaleString()} 点</span></div>
        <p class="shop-effect">${offer.description}</p>
        <div class="shop-card-foot">${owned ? tag('永久拥有', 'good') : `<button type="button" class="btn small primary" data-action="buy-shop-item" data-item="${id}" ${points >= offer.price ? '' : 'disabled'}>兑换</button>`}</div>
      </div>
    </article>`
  }).join('')
  return panel('限定球衣模板', `<div class="shop-grid">${cards}</div>`, { flush: true,
    aside: '<button class="btn small ghost" data-action="go-club" data-tab="appearance">前往外观与头衔</button>' })
}

function renderPointsGuide(tier: TierId, rank: number | null): string {
  const ranks = Array.from({ length: 20 }, (_, i) => i + 1)
  const rankRows = ranks.map((r) => {
    const active = rank === r
    return `<tr class="${active ? 'me' : ''}">
      <td class="num">第 ${r} 名</td>
      <td class="num ${tier === 'division2' && active ? 'strong' : ''}">${SEASON_SHOP_POINTS_TABLE.division2[r - 1]}</td>
      <td class="num ${tier === 'division1' && active ? 'strong' : ''}">${SEASON_SHOP_POINTS_TABLE.division1[r - 1]}</td>
      <td class="num ${tier === 'champions' && active ? 'strong' : ''}">${SEASON_SHOP_POINTS_TABLE.champions[r - 1]}</td>
    </tr>`
  }).join('')
  const peakRows = PEAK_SHOP_POINTS_BANDS.map((band) => {
    const count = band.to - band.from + 1
    return `<tr><td>第 ${band.from}–${band.to} 关</td><td class="num">+${band.points} 点 / 关</td><td class="num">${count * band.points} 点</td></tr>`
  }).join('')
  const projected = rank ? seasonShopPoints(tier, rank) : null
  const summary = projected !== null
    ? `当前位于 <b>${esc(worldTierLabel(tier))}</b> 第 <b>${rank}</b> 名，若以此排名完赛预计获得 <b>${projected}</b> 点（约 ${Math.floor(projected / SHOP_BOOK_PRICE)} 本）。`
    : `当前位于 <b>${esc(worldTierLabel(tier))}</b>，赛季常规赛结束时按最终排名发放商店点数。`
  return panel('点数获取说明', `
    <p class="hint pad">${summary} 商店点数跨赛季永久保留，不会清零；达成「俱乐部成就」与巅峰之路每关首通也可获得额外商店点数，旧档已通关关卡会自动补发。</p>
    <div class="grid two pad-grid">
      <div>
        <h4 class="sub-head">巅峰之路每关首通（额外 · 共 ${MAX_PEAK_SHOP_POINTS} 点）</h4>
        <div class="table-scroll"><table class="dt"><thead><tr><th>关卡段</th><th class="num">每关点数</th><th class="num">小计</th></tr></thead><tbody>${peakRows}</tbody></table></div>
      </div>
      <div>
        <h4 class="sub-head">赛季排名结算（级别越高越多）</h4>
        <details>
          <summary>查看 1–20 名完整点数表（当前：${esc(worldTierLabel(tier))}）</summary>
          <div class="table-scroll"><table class="dt"><thead><tr><th class="num">排名</th><th class="num">先锋联赛</th><th class="num">精英联赛</th><th class="num">冠军联赛</th></tr></thead><tbody>${rankRows}</tbody></table></div>
        </details>
      </div>
    </div>
  `, { flush: true })
}

export function renderShop(): string {
  const points = shopPointsOf(game)
  const season = shopSeasonIndex(game)
  const catalog = shopCatalog(game.seed, season)
  const outfield = catalog.filter((offer) => offer.category === 'main' && offer.scope === 'field')
  const gk = catalog.filter((offer) => offer.category === 'main' && offer.scope === 'gk')
  const aux = catalog.filter((offer) => offer.category === 'auxiliary')
  const ownedTotal = catalog.filter((offer) => hasBookAtOrAbove(game, offer.id, 'gold')).length
  const outfieldOwned = outfield.filter((offer) => hasBookAtOrAbove(game, offer.id, 'gold')).length
  const gkOwned = gk.filter((offer) => hasBookAtOrAbove(game, offer.id, 'gold')).length
  const auxOwned = aux.filter((offer) => hasBookAtOrAbove(game, offer.id, 'gold')).length
  const claimedStages = game.shop?.peakClaimedStages ?? []
  const claimedPeakPts = claimedStages.reduce((sum, stage) => sum + peakStageShopPoints(stage), 0)
  const tier: TierId = game.season.tier ?? 'division2'
  const rank = currentRank()
  const projected = rank ? seasonShopPoints(tier, rank) : null
  const backfillNote = game.shop?.lastPeakBackfill
    ? `<div class="banner info">${icon('star', 16)}<b>巅峰之路历史点数已补发</b><span>已按你的历史通关进度自动补发 ${game.shop.lastPeakBackfill} 商店点数。</span></div>`
    : ''

  return `
    ${pageHead({
      kicker: '经营 · 每赛季更新',
      title: '技能书商店',
      sub: '兑换当季技能书、属性突破书、青训指导、招募与理疗券，以及永久收藏的球衣模板。',
      actions: `<button class="btn ghost" data-nav="achievements">${icon('star', 13)}前往成就领点券</button><button class="btn ghost" data-nav="training">前往培养配置技能卡 ${icon('right', 13)}</button>`,
      banner: assetUrl('assets/banners/banner-shop.webp'),
      bannerPosition: '80% 48%',
      accent: '#f2b84b',
    })}
    ${backfillNote}
    <div class="kpi-row">
      ${tile('当前商店点数', String(points), `可兑换 ${Math.floor(points / SHOP_BOOK_PRICE)} 本技能书`)}
      ${tile(`第 ${season} 赛季货架`, `${ownedTotal} / ${catalog.length}`, '下赛季开赛时刷新')}
      ${tile('本季预计结算', projected !== null ? `+${projected} 点` : '—', `${worldTierLabel(tier)}${rank ? ` · 暂列第 ${rank}` : ''}`)}
      ${tile('巅峰之路额外点数', `${claimedPeakPts} / ${MAX_PEAK_SHOP_POINTS}`, `已领 ${claimedStages.length} / 100 关`)}
    </div>
    ${renderTicketOffers(points)}
    ${renderBreakthroughBooks(points)}
    ${renderYouthGuidance(points)}
    ${renderKitOffers(points)}
    ${panel(`外场技能书 <small>${outfieldOwned} / ${outfield.length}</small>`, `<div class="shop-grid">${outfield.map((offer) => renderOfferCard(offer, points)).join('')}</div>`, { flush: true, aside: tag('每本 100 点', 'gold') })}
    ${panel(`守门员技能书 <small>${gkOwned} / ${gk.length}</small>`, `<div class="shop-grid">${gk.map((offer) => renderOfferCard(offer, points)).join('')}</div>`, { flush: true, aside: tag('每本 100 点', 'info') })}
    ${panel(`辅助技能书 <small>${auxOwned} / ${aux.length}</small>`, `<div class="shop-grid">${aux.map((offer) => renderOfferCard(offer, points)).join('')}</div>`, { flush: true, aside: tag('占辅助槽 · 通用 · 100 点', 'good') })}
    ${renderPointsGuide(tier, rank)}
  `
}
