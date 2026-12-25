import { clubNameStyle, clubTitle, publicClubCosmetics, type PublicClubCosmetics } from '../game/club-cosmetics.ts'
import { kitSvgLayers } from './club-kit.ts'
import type { AttrKey, Attributes, Fixture, Player, Position, RouteId, SeasonTableRow, SkillId, SkillTier, TraitId } from '../game/types.ts'
import { POSITIONS, type PlayerCard } from '../game/types.ts'
import { cardDisplayName, playerCards } from '../game/cards.ts'
import { positionMultiplier } from '../game/ca.ts'
import { DETAILED_POSITIONS, DETAILED_POSITION_LABELS, DETAILED_TO_POSITION, POSITION_LINES, POSITION_LINE_LABELS, POSITION_LINE_OF, POSITIONS_BY_LINE, detailedPositionValue, isDetailedPosition, mainDetailedPosition, type MainDetailedPositionSource } from '../game/detailed-positions.ts'
import { PITCH_ZONE_RECTS } from '../game/pitch-zones.ts'
import type { DetailedPosition } from '../game/types.ts'
import { isClubControlledPlayer, marketValuation } from '../game/market-valuation.ts'
import { ageValueStageLabel } from '../game/pricing.ts'
import { isYouthTrainee } from '../game/youth.ts'
import { customDisplayPosition, displayPositionOptions } from '../game/display-positions.ts'
import { ATTR_META } from '../game/data/attributes.ts'
import { ROUTE_EFFECT_DESC, ROUTE_LABELS } from '../game/data/events.ts'
import { skillEffectText, skillTierNote, traitEffectText } from '../game/data/skill-effects.ts'
import type { PlayerForm } from '../game/form.ts'
import { skillCapacity, skillCategory } from '../game/data/skills.ts'
import { getSkillTier } from '../game/inheritance.ts'
import { injuryUntil, minorInjuryHealIssue, proMedicalTeamUseIssue } from '../game/injury.ts'
import { MAX_ATTR_RATING, attrRating, initialDisplayCA, mainAttrsFor } from '../game/rating.ts'
import { MAX_ATTR_BREAKTHROUGHS_PER_ATTR, playerAttrBreakthroughCount } from '../game/peak-milestones.ts'
import { isMainAttr } from '../game/scale.ts'
import { PLAYER_TEAM_ID, teamName } from '../game/season.ts'
import { isLegendCupTeamId, legendCupMetaById } from '../game/data/legend-cup-teams.ts'
import { LEGEND_TEAMS, isHighLegendTier, legendTierOf } from '../game/data/legend-teams.ts'
import { clubCupHonorsFor } from '../game/season-cups.ts'
import { worldTransferTeams } from '../game/world.ts'
import { latestRoundRankChanges } from '../game/standings-history.ts'
import { isOnlineMode, marketState, onlineState, publicWorld, publicCosmeticsFor, serverNow } from '../online.ts'
import { formatTemperatureText, hasTemperatureEffect, temperatureBandOf, type MatchEnvironment } from '../game/match/environment.ts'
import { officialEnvironmentHint, officialWindFromText, officialWindTowardText } from '../game/match/official-environment.ts'
import { WIND_DIRECTIONS } from '../game/penalty/environment.ts'
import { environmentTooltip, esc, pitchPositionClass, playerCA, positionClass, positionLabel, positionLineClass, skillName, traitName } from './format.ts'
import { tipAttrs } from './tooltip.ts'
import { directPromotionRanks, promotionCupRankLimit, promotionCupZoneLabel, type LeagueZoneOptions } from './league-zones.ts'
import { icon } from './icons.ts'
import { SUPER_AI_MARK, SUPER_AI_NAME } from '../game/super-ai.ts'
import { superAiPersonality } from '../game/super-ai-personality.ts'
import './fm-text.css'
import './super-ai.css'
import { game, ui } from './state.ts'

/* ---------- 俱乐部外观 ---------- */

const FALLBACK_COLOR = '#34d399'

export type ClubLook = PublicClubCosmetics & { id: string; name: string; enName?: string; color: string }

export function clubLook(id: string): ClubLook {
  const legend = legendCupMetaById(id)
  if (legend) return { id, name: legend.name, enName: `${legend.clubEn} (${legend.season})`, color: legend.color }
  if (id.startsWith('legend-')) {
    const challenge = LEGEND_TEAMS.find((def) => def.id === id.slice('legend-'.length))
    if (challenge) return { id, name: `${challenge.club} ${challenge.season}`, enName: challenge.clubEn, color: challenge.color }
  }
  const own = id === PLAYER_TEAM_ID || (isOnlineMode() && id === publicWorld?.ownClubId)
  const onlineClub = id !== PLAYER_TEAM_ID && isOnlineMode() ? publicWorld?.clubs.find((item) => item.id === id) : undefined
  const club = game.world?.clubs.find((item) => item.id === id) ?? game.aiTeams.find((item) => item.id === id)
  return {
    id,
    name: id === PLAYER_TEAM_ID ? game.clubName : onlineClub?.name ?? club?.name ?? teamName(game, id),
    enName: club?.enName,
    color: onlineClub?.color ?? club?.color ?? FALLBACK_COLOR,
    ...(own ? publicClubCosmetics(game.cosmetics) : publicCosmeticsFor(id) ?? publicClubCosmetics(onlineClub ?? club)),
  }
}

function parseHex(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color)
  if (!match) return null
  const value = parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`
}

function darken(color: string, amount: number): string {
  const rgb = parseHex(color)
  return rgb ? toHex(rgb.map((part) => part * (1 - amount)) as [number, number, number]) : color
}

function luminance(color: string): number {
  const rgb = parseHex(color)
  if (!rgb) return 0.5
  const [r, g, b] = rgb.map((part) => {
    const c = part / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 落在这个颜色上的文字用白还是近黑。 */
export function inkOn(color: string): string {
  return luminance(color) > 0.3 ? '#10141a' : '#ffffff'
}

const ALTERNATE_KITS = ['#f4f6f8', '#f2b84b', '#5aa9f0', '#e05d9b']

function kitDistance(a: string, b: string): number {
  const x = parseHex(a)
  const y = parseHex(b)
  if (!x || !y) return 999
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

/** 两队撞色时给对手换备用队服色，保证场上和统计条分得清。 */
export function distinctKit(color: string, against: string): string {
  if (kitDistance(color, against) >= 110) return color
  return ALTERNATE_KITS.find((alt) => kitDistance(alt, against) >= 110) ?? color
}

type CrestVariant = {
  id: 'classic' | 'modern' | 'crown' | 'laurel'
  cy: number
  letterScale: number
}

const CREST_VARIANTS: readonly CrestVariant[] = [
  { id: 'classic', cy: 47.5, letterScale: 0.36 },
  { id: 'modern', cy: 45, letterScale: 0.36 },
  { id: 'crown', cy: 53.5, letterScale: 0.32 },
  { id: 'laurel', cy: 45, letterScale: 0.29 },
]

function crestPatternBg(color: string, dark: string, pattern: number): string {
  switch (pattern) {
    case 1: return `linear-gradient(90deg, ${color} 0 50%, ${dark} 50% 100%)`
    case 2: return `linear-gradient(180deg, ${dark} 0 38%, ${color} 38% 100%)`
    case 3: return `linear-gradient(135deg, ${color} 0 40%, ${dark} 40% 60%, ${color} 60% 100%)`
    default: return `linear-gradient(160deg, ${color} 0%, ${dark} 100%)`
  }
}

function hashOf(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return hash
}

/** 由俱乐部名和主色生成的立体金属盾牌队徽（4 套盾形 × 4 种纹样 + 动态主色珐琅层）。 */
export function crest(look: Pick<ClubLook, 'name' | 'color'> & PublicClubCosmetics, size = 18): string {
  const color = parseHex(look.color) ? look.color : FALLBACK_COLOR
  const dark = darken(color, 0.22)
  const hash = hashOf(look.name)
  const variant = CREST_VARIANTS[hash % CREST_VARIANTS.length]
  const pattern = (hash >>> 2) % 4
  const letter = esc([...look.name][0] ?? '?')
  const ink = inkOn(color)
  const renderSize = size <= 20 ? Math.round(size * 1.2) : size
  const metalUrl = assetUrl(`assets/crests/crest-${variant.id}.webp`)
  const maskUrl = assetUrl(`assets/crests/crest-${variant.id}-mask.webp`)
  const fillBg = crestPatternBg(color, dark, pattern)
  const kit = look.equippedKitPattern || look.equippedKitTemplate
    ? `<svg class="crest-kit" viewBox="0 0 100 100" preserveAspectRatio="none">${kitSvgLayers(look, color)}</svg>`
    : ''
  const inkTone = ink === '#10141a' ? 'dark' : 'light'
  return `<span class="crest" data-crest-variant="${variant.id}" data-crest-ink="${inkTone}" style="--crest-size:${renderSize}px;--crest-cy:${variant.cy}%;--crest-fs:${variant.letterScale};--crest-ink:${ink}" aria-hidden="true"><img class="crest-metal" src="${esc(metalUrl)}" alt="" decoding="async"><span class="crest-fill" style="background:${fillBg};-webkit-mask-image:url('${esc(maskUrl)}');mask-image:url('${esc(maskUrl)}')">${kit}</span><span class="crest-letter">${letter}</span></span>`
}

/** 这支球队由真实玩家执教：自己的球队，或联机时有教练接管的球队（超级AI 是电脑球队，不算真人）。 */
export function isHumanClub(id: string): boolean {
  if (id === PLAYER_TEAM_ID) return true
  if (!isOnlineMode() || !onlineState.clubCoaches || !Object.hasOwn(onlineState.clubCoaches, id)) return false
  return onlineState.clubCoaches[id] !== 'superAi'
}

/** 联机时这支电脑球队由大模型执教（超级AI）。自己的球队永远不是。 */
export function isSuperAiClub(id: string | undefined): boolean {
  if (!id || id === PLAYER_TEAM_ID) return false
  return isOnlineMode() && onlineState.clubCoaches?.[id] === 'superAi'
}

const SUPER_AI_TIP = { tone: 'rainbow', badge: SUPER_AI_MARK } as const

function superAiTip(clubId?: string): string {
  if (!clubId) return tipAttrs(`${SUPER_AI_NAME} 执教`, '根据球队阵容和比赛环境制定战术。', SUPER_AI_TIP)
  const manager = superAiPersonality(clubId)
  const title = `超级AI · ${manager.legend ? manager.legend + ' · ' : ''}${manager.label}`
  return tipAttrs(title, `战术：${manager.tactics}\n引援：${manager.recruitment}\n发言：${manager.voice}`, SUPER_AI_TIP)
}

/** 超级AI 文字小标签（聊天发言人旁、球队详情标题）。 */
export function superAiTag(label = SUPER_AI_NAME, clubId?: string): string {
  return `<span class="super-ai-tag" ${superAiTip(clubId)}><span aria-hidden="true">${SUPER_AI_MARK}</span>${esc(label)}</span>`
}

/**
 * 超级AI 徽记：🤖 外圈是旋转的霓虹锥形渐变光环，内部带扫光。
 * size: 'sm' 用在队名后（表格/赛程/榜单），'lg' 用在比赛记分牌。
 */
export function superAiMark(size: 'sm' | 'lg' = 'sm', clubId?: string): string {
  return `<span class="super-ai-mark${size === 'lg' ? ' super-ai-mark--lg' : ''}" ${superAiTip(clubId)} role="img"><span class="super-ai-mark-face" aria-hidden="true">${SUPER_AI_MARK}</span></span>`
}

/** 联机时这支玩家球队是否因超过 3 天未上线正由 AI 临时接管（自己的球队当前在线查看，不显示接管）。 */
export function isAITakeoverClub(id: string): boolean {
  if (id === PLAYER_TEAM_ID) return false
  return isOnlineMode() && onlineState.clubCoaches?.[id] === 'takeover'
}

/** 真实玩家执教的球队名右边的人物图标：正常在线绿色，超过 3 天未上线（AI 接管）黄色；超级AI 球队显示发光 🤖；普通电脑球队返回空。 */
export function humanMark(id: string, managed = false, aiTakeover = false): string {
  // 超级AI 球队：即使调用方传了旧数据里的 managed 标记，也显示 🤖 而不是真人图标。
  if (isSuperAiClub(id)) return superAiMark('sm', id)
  if (!managed && !isHumanClub(id)) return ''
  const takeover = id !== PLAYER_TEAM_ID && (aiTakeover || isAITakeoverClub(id))
  const label = takeover ? '超过 3 天未上线 · AI 接管中' : '真实玩家执教'
  return `<span class="human-mark${takeover ? ' ai-takeover' : ''}" title="${label}" aria-label="${label}">${icon('user', 12)}</span>`
}

function formatCupSeasons(seasons: number[]): string {
  return seasons.map((season) => `S${season}`).join('、')
}

function miniTrophySvg(): string {
  return '<svg class="cross-trophy-ico" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M4.2 2h7.6v2.1h2.1v2.2c0 1.6-1.2 2.9-2.8 3.2A3.9 3.9 0 0 1 8.9 11v1.8h2.4v1.4H4.7v-1.4h2.4V11A3.9 3.9 0 0 1 4.9 9.5C3.3 9.2 2.1 7.9 2.1 6.3V4.1h2.1V2Zm-1 3.3v1c0 .9.6 1.7 1.5 1.9V5.3H3.2Zm8.6 2.9c.9-.2 1.5-1 1.5-1.9v-1h-1.5v2.9Z"/></svg>'
}

function clubLegendTipAttrs(id: string | undefined): string {
  if (!id || isLegendCupTeamId(id)) return ''
  const ownClubId = isOnlineMode() ? publicWorld?.ownClubId ?? undefined : undefined
  const honors = clubCupHonorsFor(game, id, ownClubId)
  if (!honors.legendSeasons.length) return ''
  const seasonsText = formatCupSeasons(honors.legendSeasons)
  const tip = tipAttrs('传奇杯冠军', `夺冠赛季：${seasonsText}（共 ${honors.legendSeasons.length} 冠）`)
  return ` ${tip} title="传奇杯冠军：${esc(seasonsText)}"`
}

/** 星联杯夺冠小奖杯图标（放在俱乐部名后，鼠标悬停显示夺冠赛季，追认 S2 及后续赛季）。 */
export function clubCrossTrophy(id: string | undefined): string {
  if (!id || isLegendCupTeamId(id)) return ''
  const ownClubId = isOnlineMode() ? publicWorld?.ownClubId ?? undefined : undefined
  const honors = clubCupHonorsFor(game, id, ownClubId)
  if (!honors.crossSeasons.length) return ''
  const seasonsText = formatCupSeasons(honors.crossSeasons)
  const label = `星联杯冠军：${seasonsText}`
  const tip = tipAttrs('星联杯冠军', `夺冠赛季：${seasonsText}（共 ${honors.crossSeasons.length} 冠）`)
  return `<span class="club-cross-trophy" ${tip} title="${esc(label)}" aria-label="${esc(label)}">${miniTrophySvg()}</span>`
}

/** 自己的球队名：所有界面统一用总览「下一轮预告」里主队名的强调色。 */
export function ownName(name: string, own = true): string {
  if (!own) return esc(name)
  const style = clubNameStyle(game.cosmetics?.equippedNameStyle)
  return `<span class="${style?.className ?? 'own-name'}"${clubTitleTip(game.cosmetics, undefined, false)}>${esc(name)}</span>`
}

export function clubTitleBadge(cosmetics: PublicClubCosmetics): string {
  const title = clubTitle(cosmetics.equippedTitle)
  return title ? `<span class="club-title-badge">${esc(title.name)}</span>` : ''
}

function clubTitleTip(cosmetics?: PublicClubCosmetics, enName?: string, focusable = true): string {
  const title = clubTitle(cosmetics?.equippedTitle)
  if (!title) return ''
  return ` ${tipAttrs('俱乐部头衔', title.name + (enName ? ` · ${enName}` : ''), { focusable })} title="${esc(title.name)}"`
}

/** 带俱乐部队名流光、传奇杯信息和星联杯小奖杯的队名。 */
export function styledClubName(id: string | undefined, name: string, own = false, appearance?: PublicClubCosmetics): string {
  if (id && isLegendCupTeamId(id)) return ownName(name, own)
  const tier = id ? legendTierOf(id) : undefined
  if (isHighLegendTier(tier)) {
    return `<span class="${legendNameStyle(tier)}">${esc(name)} ${tier}</span>`
  }
  const look = appearance ?? (id ? clubLook(id) : undefined)
  const legendAttrs = clubLegendTipAttrs(id)
  const style = clubNameStyle(look?.equippedNameStyle)
  const attrs = clubTitleTip(look) || legendAttrs
  const className = style?.className ?? (legendAttrs ? 'club-name-rainbow' : own ? 'own-name' : '')
  const nameHtml = className || attrs ? `<span class="${className}"${attrs}>${esc(name)}</span>` : esc(name)
  return `${nameHtml}${tycoonMark(id)}${clubCrossTrophy(id)}`
}

export function tycoonMark(id: string | undefined): string {
  if (!id || id === PLAYER_TEAM_ID || isHumanClub(id)) return ''
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const tycoon = game.world?.tycoons?.[id] ?? game.aiClubs?.[id]?.tycoon
  if (!tycoon || seasonIndex < tycoon.startedSeason || seasonIndex > tycoon.expiresSeason) return ''
  const grantWan = Math.round(tycoon.grantAmount / 10_000).toLocaleString()
  return `<span class="tycoon-badge" title="${esc(`${tycoon.sponsorName}入驻注资 ${grantWan} 万，蜜月期至 S${tycoon.expiresSeason} 末`)}">财团</span>`
}

function legendNameStyle(tier: 'SS' | 'SSS'): string {
  return tier === 'SSS' ? 'club-name-rainbow' : 'club-name-gold'
}

/** 球队名：任何界面都能点开这支球队的球员名单。 */
export function clubName(id: string, size = 18, recordedName?: string, recordedColor?: string): string {
  const look = clubLook(id)
  const own = id === PLAYER_TEAM_ID ? ' own' : ''
  const name = recordedName || look.name
  const tier = legendTierOf(id)
  const legendAttrs = clubLegendTipAttrs(id)
  const style = isHighLegendTier(tier) ? legendNameStyle(tier) : clubNameStyle(look.equippedNameStyle)?.className ?? (legendAttrs ? 'club-name-rainbow' : '')
  const titleTip = clubTitleTip(look, look.enName, false)
  const tooltip = titleTip || (look.enName ? ` title="${esc(look.enName)}"` : '')
  return `<button type="button" class="club club-btn${own}" data-club-open="${esc(id)}"${tooltip}>${crest(recordedColor ? { ...look, name, color: recordedColor } : look, size)}<span class="club-name${style ? ` ${style}` : ''}"${titleTip ? '' : legendAttrs}>${esc(name)}${isHighLegendTier(tier) ? ` ${tier}` : ''}</span>${tycoonMark(id)}${clubCrossTrophy(id)}${humanMark(id)}</button>`
}

export function cupFixturePair(homeHtml: string, score: string, awayHtml: string, shootout?: string): string {
  return `<div class="cup-fixture-pair">
    <span class="cup-fixture-team">${homeHtml}</span>
    <div class="cup-fixture-score num-text"><b>${esc(score)}</b>${shootout ? `<small>点球 ${esc(shootout)}</small>` : ''}</div>
    <span class="cup-fixture-team">${awayHtml}</span>
  </div>`
}

/* ---------- 数值着色 ---------- */

/** 主属性 0-1500：开局 500-800，培养上限约 950-1480，色阶要能区分开局差异。 */
export const ATTR_STOPS = [525, 650, 800, 1000, 1250]
/** CA 由全部属性平方均值算出：开局 210-300，满培养约 1000。 */
export const CA_STOPS = [225, 260, 320, 450, 650]
const PROFICIENCY_STOPS = [30, 60, 80, 90]
/** 有效评分（0–100 的职责适配 × 位置折损）：开局约 40–55。 */
export const FIT_STOPS = [42, 48, 55, 65, 80]
/** 单场表现分 3–10，无贡献的满场约 6.2。 */
export const RATING_STOPS = [5.8, 6.4, 7, 7.6, 8.4]

function band(value: number, stops: number[]): number {
  let index = 0
  while (index < stops.length && value >= stops[index]) index++
  return index + 1
}

export function attrHeat(value: number): string {
  return `<span class="heat h${band(value, ATTR_STOPS)}">${Math.round(value)}</span>`
}

/** 球员单项主属性突破次数徽章（如 破 0/2、破 1/2、破 2/2），与巅峰突破卡共享上限。 */
export function attrBreakthroughBadge(player: Pick<Player, 'attrBreakthroughCounts'> | undefined, key: AttrKey): string {
  const used = player ? playerAttrBreakthroughCount(player, key) : 0
  const cls = used >= MAX_ATTR_BREAKTHROUGHS_PER_ATTR ? ' maxed' : used > 0 ? ' active' : ''
  const title = `${ATTR_META[key].label}突破次数：已使用 ${used}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR} 次（商店属性突破书与巅峰属性突破卡共享上限）`
  return `<span class="attr-bt${cls}" title="${esc(title)}">破 ${used}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR}</span>`
}

/** 名单表格单元格内的紧凑突破角标（仅已突破 ≥1 次时显示，不撑宽列）。 */
export function attrBreakthroughMini(player: Pick<Player, 'attrBreakthroughCounts'> | undefined, key: AttrKey): string {
  const used = player ? playerAttrBreakthroughCount(player, key) : 0
  if (used <= 0) return ''
  const cls = used >= MAX_ATTR_BREAKTHROUGHS_PER_ATTR ? ' maxed' : ' active'
  return `<sub class="attr-bt-mini${cls}">${used}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR}</sub>`
}

/** 主属性进度条 HTML：0–1500 正常填满底条（100%），超出 1500 的部分以第二色叠加展示突破幅 度（1500–2000 映射 0–100%）。 */
export function attrBarHtml(barClass: 'attr-bar' | 'share-attr-bar', key: AttrKey, value: number, gk: boolean, minPct = 0): string {
  const rating = attrRating(key, value, gk)
  const basePct = Math.max(minPct, Math.min(100, rating))
  const rawOver = rating > 100.001 ? ((rating - 100) / (MAX_ATTR_RATING - 100)) * 100 : 0
  const overPct = rawOver > 0 ? Math.max(1.5, Math.min(100, rawOver)) : 0
  return `<span class="${barClass}"><i style="width:${basePct.toFixed(1)}%"></i>${overPct > 0 ? `<i class="attr-over" style="width:${overPct.toFixed(1)}%"></i>` : ''}</span>`
}

export function caHeat(value: number, digits = 0): string {
  return `<span class="heat h${band(value, CA_STOPS)}">${value.toFixed(digits)}</span>`
}

export function fitHeat(value: number): string {
  return `<span class="heat h${band(value, FIT_STOPS)}">${value.toFixed(1)}</span>`
}

/** 本场球员评分胶囊（1.0–10.0），沿用全站 RATING_STOPS 色阶并兼容旧战报缺省评分。 */
export function matchRatingBadge(
  rating: number | undefined,
  options: { mvp?: boolean; title?: string; compact?: boolean } = {},
): string {
  const compact = options.compact ? ' is-compact' : ''
  if (typeof rating !== 'number' || !Number.isFinite(rating)) {
    const title = options.title ?? '旧战报未完整记录高级数据，暂无法计算评分'
    return `<span class="rating-pill r0${compact}" title="${esc(title)}">—</span>`
  }
  const b = band(rating, RATING_STOPS)
  const mvpClass = options.mvp ? ' is-mvp' : ''
  const titleAttr = options.title ? ` title="${esc(options.title)}"` : ''
  return `<span class="rating-pill r${b}${mvpClass}${compact}"${titleAttr}>${rating.toFixed(1)}</span>`
}

/** 最近几场表现分的迷你柱，旁边写平均分，颜色不单独传达信息。 */
export function formBars(form: Pick<PlayerForm, 'ratings' | 'average'>): string {
  if (form.ratings.length === 0 || form.average === null) return '<span class="muted small">暂无</span>'
  const bars = form.ratings.map((rating) => `<i class="hb${band(rating, RATING_STOPS)}" style="height:${(((rating - 3) / 7) * 100).toFixed(0)}%"></i>`).join('')
  return `<span class="form-cell" title="最近 ${form.ratings.length} 场表现分（从旧到新）：${form.ratings.map((rating) => rating.toFixed(1)).join(' · ')}"><span class="form-bars">${bars}</span><span class="heat h${band(form.average, RATING_STOPS)}">${form.average.toFixed(2)}</span></span>`
}

export function heatLegend(label: string, stops: number[]): string {
  const cells = [...stops.map((_, index) => index), stops.length].map((index) => {
    const text = index === 0 ? `<${stops[0]}` : `${stops[index - 1]}+`
    return `<span class="legend-item"><i class="swatch hb${index + 1}"></i>${text}</span>`
  })
  return `<div class="legend"><span class="legend-title">${esc(label)}</span>${cells.join('')}</div>`
}

/** 细条 meter：值越低越危险。标签与数值放在旁边，颜色不单独传达信息。 */
export function meter(value: number, max = 100, options: { good?: number; warn?: number; label?: boolean } = {}): string {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const percent = ratio * 100
  const tone = percent >= (options.good ?? 60) ? 'good' : percent >= (options.warn ?? 35) ? 'warn' : 'bad'
  return `<span class="meter-wrap"><span class="meter ${tone}"><i style="width:${percent.toFixed(1)}%"></i></span>${options.label === false ? '' : `<span class="meter-value">${Math.round(value)}</span>`}</span>`
}

/* ---------- 球员小件 ---------- */

export function primaryPosition(player: Pick<Player, 'positions'>): Position {
  return POSITIONS.filter((pos) => player.positions[pos] > 0).sort((a, b) => player.positions[b] - player.positions[a])[0] ?? 'CM'
}

export function posBadge(pos: Position): string {
  return `<span class="pos ${positionClass(pos)}">${positionLabel(pos)}</span>`
}

type PositionBadgePlayer = MainDetailedPositionSource & { id?: string }

export { mainDetailedPosition }

export function displayDetailedPosition(player: PositionBadgePlayer): DetailedPosition | undefined {
  return customDisplayPosition(game, player) ?? mainDetailedPosition(player)
}

export function playerPositionLabel(player: PositionBadgePlayer): string {
  const pos = displayDetailedPosition(player)
  return pos ? DETAILED_POSITION_LABELS[pos] : positionLabel(primaryPosition(player))
}

export function detailedPositionBadge(pos: DetailedPosition, compact = false): string {
  const text = compact ? pos : `${DETAILED_POSITION_LABELS[pos]}`
  return `<span class="pos pos-detailed ${pitchPositionClass(pos)}" title="${DETAILED_POSITION_LABELS[pos]}（${pos}）">${text}</span>`
}

export function pitchCodeBadge(pos: DetailedPosition): string {
  return `<span class="pos pos-code ${pitchPositionClass(pos)}" title="${DETAILED_POSITION_LABELS[pos]}（${pos}）">${pos}</span>`
}

export function matchPositionBadge(pos: string | undefined): string {
  if (!pos) return ''
  if (isDetailedPosition(pos)) return pitchCodeBadge(pos)
  if (pos === 'GK' || pos === 'CB' || pos === 'W' || pos === 'CM' || pos === 'ST') return posBadge(pos)
  return ''
}

export function playerPositionBadge(player: PositionBadgePlayer): string {
  const pos = displayDetailedPosition(player)
  return pos ? detailedPositionBadge(pos) : posBadge(primaryPosition(player))
}

/** 实况 4 条线 + 13 位置统一筛选匹配：每位球员仅允许按其唯一最佳（或自定义主）位置被找到。 */
export function matchesPositionFilter(
  player: MainDetailedPositionSource & { id?: string },
  filter: string,
  customPos?: DetailedPosition,
): boolean {
  if (!filter || filter === 'ALL') return true
  const isGk = player.positions.GK > 0
  if (filter === 'GK') return isGk
  if (isGk) return false
  const main = customPos ?? mainDetailedPosition(player)
  if (filter === 'DF' || filter === 'MF' || filter === 'FW') {
    if (main !== undefined) return POSITIONS_BY_LINE[filter].includes(main)
    const coarse = primaryPosition(player)
    return (filter === 'DF' && coarse === 'CB')
      || (filter === 'FW' && coarse === 'ST')
      || (filter === 'MF' && (coarse === 'CM' || coarse === 'W'))
  }
  if (isDetailedPosition(filter)) {
    return main === filter
  }
  // 兼容旧粗位置筛选键（如测试或旧状态中的 CB/W/CM/ST）
  if (filter === 'CB' || filter === 'W' || filter === 'CM' || filter === 'ST') {
    return main !== undefined ? DETAILED_TO_POSITION[main] === filter : primaryPosition(player) === filter
  }
  return true
}

/** 实况 4 线两级筛选条：第一排 全部/门将/后卫/中场/前锋，选中外场大线后展开细分实况位置。 */
export function pesPositionFilterBar(active: string, attr: string): string {
  const activeLine = active === 'GK' || active === 'DF' || active === 'MF' || active === 'FW'
    ? active
    : isDetailedPosition(active)
      ? POSITION_LINE_OF[active]
      : null
  const mainRow = `<div class="seg" role="group" aria-label="球场线位筛选">
    <button class="${active === 'ALL' ? 'active' : ''}" ${attr}="ALL">全部</button>
    ${POSITION_LINES.map((line) => `<button class="${activeLine === line ? 'active' : ''} ${positionLineClass(line)}-btn" ${attr}="${line}">${POSITION_LINE_LABELS[line]}</button>`).join('')}
  </div>`
  if (!activeLine || activeLine === 'GK') return `<div class="pos-filter-stack">${mainRow}</div>`
  const subPositions = POSITIONS_BY_LINE[activeLine]
  const subRow = `<div class="seg seg-sub" role="group" aria-label="${POSITION_LINE_LABELS[activeLine]}细分位置">
    <button class="${active === activeLine ? 'active' : ''}" ${attr}="${activeLine}">全部${POSITION_LINE_LABELS[activeLine]}</button>
    ${subPositions.map((pos) => `<button class="${active === pos ? 'active' : ''}" ${attr}="${pos}" title="${DETAILED_POSITION_LABELS[pos]}">${pos} ${DETAILED_POSITION_LABELS[pos]}</button>`).join('')}
  </div>`
  return `<div class="pos-filter-stack">${mainRow}${subRow}</div>`
}

/** Shared between the squad's position cell and the profile. Only render for owned players. */
export function playerDisplayPositionSelect(player: Player): string {
  const natural = mainDetailedPosition(player)
  const automatic = natural ? DETAILED_POSITION_LABELS[natural] : positionLabel(primaryPosition(player))
  const selected = customDisplayPosition(game, player)
  const saved = game.playerDisplayPositions?.[player.id]
  const unavailable = !selected && isDetailedPosition(saved) ? saved : undefined
  const choices = displayPositionOptions(player)
  return `<select data-player-display-position="${esc(player.id)}" aria-label="${esc(player.name)}的显示位置" ${ui.displayPositionSaving || (!choices.length && !unavailable) ? 'disabled' : ''}>
    <option value="" ${!selected && !unavailable ? 'selected' : ''}>自动（${automatic}）</option>
    ${unavailable ? `<option value="${unavailable}" selected disabled>${DETAILED_POSITION_LABELS[unavailable]}（当前卡不满足，使用自动位置）</option>` : ''}
    ${choices.map(pos => `<option value="${pos}" ${selected === pos ? 'selected' : ''}>${DETAILED_POSITION_LABELS[pos]} · 熟练 ${Math.round(detailedPositionValue(player, pos))}</option>`).join('')}
  </select>`
}

export function marketValueLabel(player: Player, showBreakdown = false): string {
  const info = marketValuation(game, player)
  const label = info.value ? info.value.toLocaleString() : '—'
  const isGk = Boolean((player.basePositions ?? player.positions)?.GK > 0)
  const agePct = Math.round(info.ageDelta * 100)
  const agePctText = agePct === 0 ? '0%' : `${agePct > 0 ? '+' : ''}${agePct}%`
  const stageLabel = ageValueStageLabel(info.ageStage)
  const ageToneClass = info.ageDelta > 0 ? 'up' : info.ageDelta < 0 ? 'down' : 'muted'
  const ageLine = info.ageWeighted && info.rawBaseValue
    ? `年龄加权（${Math.round(player.age!)} 岁${isGk ? '门将' : ''} · ${stageLabel}）：${agePctText}（纯 CA 基准 ${info.rawBaseValue.toLocaleString()} → 年龄底价 ${info.baseValue.toLocaleString()}）`
    : ''
  if (isYouthTrainee(player) || !isClubControlledPlayer(game, player.id) || !info.baseValue) {
    if (!info.ageWeighted || !info.baseValue) return label
    const externalDetails = [
      ageLine,
      'S7 起启用年龄动态加权：年轻球员随年龄成长，黄金巅峰期享有市场溢价，高龄老将逐年折旧（门将巅峰与折旧周期较非门将更晚）。',
    ]
    if (showBreakdown) {
      return `<b>${label}</b> <small class="${ageToneClass}">${stageLabel} ${agePctText}</small><details><summary>估价依据</summary>${externalDetails.map(line => `<small class="muted block-sub">${esc(line)}</small>`).join('')}</details>`
    }
    return typeof tipAttrs === 'function' ? `<span ${tipAttrs('年龄动态估值', externalDetails.join('\n'))}>${label}</span>` : `<span>${label}</span>`
  }
  const percent = Math.abs(info.changePercent) < 0.05 ? '0%' : `${info.changePercent > 0 ? '+' : ''}${info.changePercent.toFixed(1)}%`
  const details = [
    ...(ageLine ? [ageLine] : []),
    info.ageWeighted
      ? `年龄加权底价：${info.baseValue.toLocaleString()} · 表现/烙印/合同调整 ${percent}`
      : `原始 CA 底价：${info.baseValue.toLocaleString()} · 表现调整 ${percent}`,
    `近 10 场正式赛：${info.recentAverage?.toFixed(2) ?? '—'}（有评分 ${info.recentRatedMatches} 场）`,
    `赛季表现${info.usesPreviousSeason ? '（参考上季）' : ''}：${info.seasonAverage?.toFixed(2) ?? '—'}（有评分 ${info.seasonRatedMatches} 场）`,
    player.valuationSince !== undefined
      ? '仅计算本段效力期本队已记录的正式赛出场（重新签回后重新累计）；少量出场的波动较小。'
      : '仅计算本队已记录的正式赛出场；少量出场的波动较小。',
  ]
  const ageChip = info.ageWeighted && agePct !== 0
    ? ` <small class="${ageToneClass}">(${stageLabel} ${agePctText})</small>`
    : ''
  if (showBreakdown) return `<b>${label}</b> <small class="${info.changePercent > 0 ? 'up' : info.changePercent < 0 ? 'down' : 'muted'}">${percent}</small>${ageChip}<details><summary>估价依据</summary>${details.map(line => `<small class="muted block-sub">${esc(line)}</small>`).join('')}</details>`
  return typeof tipAttrs === 'function' ? `<span ${tipAttrs('动态身价', details.join('\n'))}>${label}</span>` : `<span>${label}</span>`
}

export function youthBadge(player: Pick<Player, 'youthOrigin'>): string {
  const origin = player.youthOrigin
  if (!origin) return ''
  const stars = origin.aiIntake?.stars
  return `<span class="youth-badge" title="${esc(origin.club)}青训出身${stars ? ` · 入队时 ${stars} 星` : ''}">青训${stars ? ` ${stars}★` : ''}</span>`
}

export function loanBadge(player: Pick<Player, 'loan'>): string {
  const loan = player.loan
  if (loan?.toClubId !== PLAYER_TEAM_ID) return ''
  return `<span class="tag bad loan-badge" title="租入球员 · 来自 ${esc(loan.fromClubName)}">租</span>`
}

export function countryLabel(player: Pick<Player, 'country'>): string {
  return player.country === '随机青训' ? '青训' : player.country
}

/** 随机青训球员没有所属年代。 */
export function eraLabel(era: string): string {
  return era === 'random' ? '—' : era
}

export function injuryLabel(player: Player): string {
  const until = injuryUntil(game, player)
  if (until === null) return ''
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000))
  return `受伤 · 约 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分后恢复`
}

export function minorInjuryHealButton(player: Player, now = isOnlineMode() ? serverNow() : Date.now()): string {
  if (minorInjuryHealIssue(game, player, now)) return ''
  return `<button type="button" class="btn small" data-action="heal-minor-injury" data-player="${esc(player.id)}">使用理疗券</button>`
}

export function proMedicalTeamButton(player: Player, now = isOnlineMode() ? serverNow() : Date.now()): string {
  const issue = proMedicalTeamUseIssue(game, player, now)
  if (issue) return `<span class="muted small">${esc(issue)}</span>`
  return `<button type="button" class="btn small" data-action="use-pro-medical-team" data-player="${esc(player.id)}">使用（缩短至 24 小时）</button>`
}

export function skillTierLabel(player: Pick<Player, 'skillTiers'>, skill: SkillId): string {
  return { silver: '银', gold: '金', rainbow: '彩' }[getSkillTier(player, skill)]
}

export function skillTag(player: Pick<Player, 'skillTiers'>, skill: SkillId): string {
  const tier = getSkillTier(player, skill)
  const tip = tipAttrs(`${skillName(skill)} · ${skillTierLabel(player, skill)}`, `${skillEffectText(skill, tier)}\n${skillTierNote(skill)}`)
  return `<span class="tag skill-${tier}" ${tip}><span class="skill-label">${esc(skillName(skill))}</span></span>`
}

/** 特性名字带上效果提示；tag 为 true 时显示成标签。 */
export function traitLabel(id: TraitId, asTag = false): string {
  const tip = tipAttrs(`${traitName(id)} · ${id.startsWith('star_') || id.startsWith('ct_trait_') ? '专属特性' : '特性'}`, traitEffectText(id))
  return asTag ? `<span class="tag gold" ${tip}>${esc(traitName(id))}</span>` : `<span class="has-tip" ${tip}>${esc(traitName(id))}</span>`
}

export function skillGroups(player: Pick<Player, 'skills' | 'skillTiers'>): string {
  return (['main', 'auxiliary'] as const).map((category) => {
    const skills = player.skills.filter((skill) => skillCategory(skill) === category)
    const overflow = skills.length > skillCapacity(category)
    return `<div class="skill-group"><span class="skill-title">${category === 'main' ? '主技能' : '辅助技能'} ${skills.length}/${skillCapacity(category)}</span><div class="tag-row">${skills.map((skill) => skillTag(player, skill)).join('') || '<span class="muted small">无</span>'}</div>${overflow ? '<p class="hint">原有技能全部保留；槽位已满，新技能需替换同类技能。</p>' : ''}</div>`
  }).join('')
}

/* ---------- 属性配色 ---------- */

/** 7 项外场主属性各一种颜色；隐藏属性、门将专属属性和没有主属性成长的项目一律银色。 */
export const ATTR_COLORS: Partial<Record<AttrKey, string>> = {
  passing: 'var(--attr-passing)',
  shooting: 'var(--attr-shooting)',
  dribbling: 'var(--attr-dribbling)',
  tackling: 'var(--attr-tackling)',
  strength: 'var(--attr-strength)',
  speed: 'var(--attr-speed)',
  acceleration: 'var(--attr-acceleration)',
}
export const ATTR_SILVER = 'var(--attr-silver)'

/** 单个属性的颜色：7 项外场主属性各有一种，其余（隐藏属性、门将专属属性）是银色。 */
export function attrColor(key: AttrKey): string {
  return ATTR_COLORS[key] ?? ATTR_SILVER
}

/** 训练项目的颜色：取它成长最多的那项主属性（并列取先列出的）对应的颜色，没有就是银色。 */
export function activityColor(gains: Partial<Record<AttrKey, number>> | undefined, gk: boolean): string {
  let best: AttrKey | undefined
  let bestGain = 0
  for (const [key, value] of Object.entries(gains ?? {}) as [AttrKey, number][]) {
    if (!isMainAttr(key, gk) || !(value > bestGain)) continue
    best = key
    bestGain = value
  }
  return (best && ATTR_COLORS[best]) || ATTR_SILVER
}

/* ---------- 球员卡 ---------- */

export function cardName(card: Pick<PlayerCard, 'serial' | 'customName'>): string {
  return cardDisplayName(card)
}

export function cardRoute(card: Pick<PlayerCard, 'routeId'>): string {
  return card.routeId ? ROUTE_LABELS[card.routeId] : '未选路线'
}

export function cardRouteEffect(card: Pick<PlayerCard, 'routeId'>): string {
  return card.routeId ? ROUTE_EFFECT_DESC[card.routeId] : ''
}

export function routeLabel(routeId: RouteId | null | undefined): string {
  if (!routeId || !ROUTE_LABELS[routeId]) return ''
  const label = ROUTE_LABELS[routeId]
  const effect = ROUTE_EFFECT_DESC[routeId]
  return `<span class="tag info tip" ${tipAttrs(`球风烙印 · ${label}`, `专属效果：${effect}\n机制说明：随角色卡装备同步生效，不占 4+2 技能槽；选定 S5 新风格烙印后改用新烙印效果。`, { tone: 'info' })}>烙印 · ${esc(label)}</span>`
}

/**
 * 紧凑的下拉框：平时只显示简短文字，点开才是完整选项。
 * 真正的 select 透明地盖在文字上，键盘和手机上的原生选择都还能用。
 */
export function pick(text: string, select: string, className = ''): string {
  return `<label class="pick ${className}"><span class="pick-text">${text}</span>${icon('chevron', 11)}${select}</label>`
}

/** 给球员换卡的下拉框：选项是原始属性和他自己的每一张卡。 */
export function cardSelect(player: Player, className = ''): string {
  if (player.youthOrigin && player.youthOrigin.promotedAt === undefined) return `<span class="muted small">青训基础属性</span>`
  const cards = playerCards(game, player.id)
  const current = cards.find((card) => card.id === player.equippedCardId)
  const options = [
    `<option value="" ${current ? '' : 'selected'}>原始属性 · CA ${initialDisplayCA(player).toFixed(0)}</option>`,
    ...cards.map((card) => `<option value="${esc(card.id)}" ${card === current ? 'selected' : ''}>${esc(cardName(card))} · ${esc(cardRoute(card))} · CA ${playerCA(card).toFixed(0)}</option>`),
  ].join('')
  return pick(current ? esc(cardName(current)) : '原始', `<select data-card-player="${esc(player.id)}" aria-label="${esc(player.name)}的球员卡" ${game.activeMatch ? 'disabled' : ''}>${options}</select>`, `card-pick ${className}`)
}

/** 全游戏范围查球员：阵容、挂牌、自由球员和其他俱乐部。 */
export function findAnyPlayer(id: string): Player | undefined {
  return game.roster.find((player) => player.id === id)
    ?? game.youth?.members.find(member => member.player.id === id)?.player
    ?? game.youth?.intake.candidates.find(member => member.player.id === id)?.player
    ?? game.seasonEvents?.draft?.seats.flatMap((seat) => seat.players).find((player) => player.id === id)
    ?? game.seasonEvents?.draft?.seatPacks.flat().find((player) => player.id === id)
    ?? game.market?.listings.find((listing) => listing.player.id === id)?.player
    ?? game.freeStars.find((player) => player.id === id)
    ?? marketState.pool.find((player) => player.id === id)
    ?? game.aiTeams.flatMap((team) => team.players).find((player) => player.id === id)
    ?? (!isOnlineMode() && ui.screen === 'transfer' && (ui.transferTab === 'ai' || ui.transferTab === 'radar')
      ? worldTransferTeams(game).flatMap((team) => team.players).find((player) => player.id === id)
      : undefined)
}

/* ---------- 布局件 ---------- */

/** 兼容 Vite dev 与 GitHub Pages 相对路径（base: './'）的静态资源地址。 */
export function assetUrl(path: string): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './'
  const clean = path.replace(/^\/+/, '')
  return `${base.endsWith('/') ? base : `${base}/`}${clean}`
}

/* ---------- 美术资源组件（球员肖像 / 奖杯 / 技能书 / 勋章 / 职员） ---------- */

type PortraitRegion = 'ea' | 'eu' | 'lat' | 'af' | 'mena'

const EA_COUNTRIES = new Set(['中国', '日本', '韩国', '中华台北', '中国香港', '朝鲜', '泰国', '越南', '印尼', '马来西亚', '新加坡'])
const LAT_COUNTRIES = new Set(['西班牙', '意大利', '葡萄牙', '巴西', '阿根廷', '乌拉圭', '哥伦比亚', '智利', '墨西哥', '秘鲁', '巴拉圭', '厄瓜多尔', '委内瑞拉', '哥斯达黎加', '希腊'])
const AF_COUNTRIES = new Set(['尼日利亚', '塞内加尔', '加纳', '喀麦隆', '科特迪瓦', '马里', '南非', '刚果', '几内亚', '布基纳法索', '赞比亚', '安哥拉', '马达加斯加'])
const MENA_COUNTRIES = new Set(['土耳其', '摩洛哥', '印度', '埃及', '阿尔及利亚', '突尼斯', '伊朗', '沙特', '伊拉克', '卡塔尔', '阿联酋', '叙利亚', '约旦', '以色列', '巴基斯坦'])

const PORTRAIT_POOLS: Record<PortraitRegion, { field: readonly string[]; gk: readonly string[]; youth: readonly string[] }> = {
  ea: {
    field: ['assets/portraits/portrait-ea-field-1.webp', 'assets/portraits/portrait-ea-field-2.webp'],
    gk: ['assets/portraits/portrait-ea-gk-1.webp'],
    youth: ['assets/portraits/portrait-ea-youth-1.webp'],
  },
  eu: {
    field: ['assets/portraits/portrait-eu-field-1.webp', 'assets/portraits/portrait-eu-field-2.webp'],
    gk: ['assets/portraits/portrait-eu-gk-1.webp'],
    youth: ['assets/portraits/portrait-eu-youth-1.webp'],
  },
  lat: {
    field: ['assets/portraits/portrait-lat-field-1.webp', 'assets/portraits/portrait-lat-field-2.webp'],
    gk: ['assets/portraits/portrait-lat-gk-1.webp'],
    youth: ['assets/portraits/portrait-lat-youth-1.webp'],
  },
  af: {
    field: ['assets/portraits/portrait-af-field-1.webp', 'assets/portraits/portrait-af-youth-1.webp'],
    gk: ['assets/portraits/portrait-af-youth-1.webp', 'assets/portraits/portrait-af-field-1.webp'],
    youth: ['assets/portraits/portrait-af-youth-1.webp'],
  },
  mena: {
    field: ['assets/portraits/portrait-mena-field-1.webp', 'assets/portraits/portrait-mena-youth-1.webp'],
    gk: ['assets/portraits/portrait-mena-field-1.webp'],
    youth: ['assets/portraits/portrait-mena-youth-1.webp'],
  },
}

const ALL_REGIONS: readonly PortraitRegion[] = ['ea', 'eu', 'lat', 'af', 'mena']

function portraitRegionOf(country: string | undefined, seedHash: number): PortraitRegion {
  if (!country || country === '随机青训') return ALL_REGIONS[seedHash % ALL_REGIONS.length]
  if (EA_COUNTRIES.has(country)) return 'ea'
  if (LAT_COUNTRIES.has(country)) return 'lat'
  if (AF_COUNTRIES.has(country)) return 'af'
  if (MENA_COUNTRIES.has(country)) return 'mena'
  return 'eu'
}

export function playerPortraitUrl(
  player: Pick<Player, 'id' | 'name' | 'country' | 'age'> & { positions?: Partial<Record<Position, number>>; basePositions?: Partial<Record<Position, number>> },
  options: { youth?: boolean } = {},
): string {
  const h = hashOf(player.id || player.name)
  const region = portraitRegionOf(player.country, h)
  const pool = PORTRAIT_POOLS[region]
  const gk = ((player.positions?.GK ?? player.basePositions?.GK ?? 0) > 0)
  const isYouth = options.youth === true || (typeof player.age === 'number' && player.age <= 18)
  const list = isYouth ? pool.youth : gk ? pool.gk : pool.field
  const pick = list[(h >>> 3) % list.length]
  return assetUrl(pick)
}

/** 虚构球员半身定妆头像（按国籍地区、位置与年龄自动稳定匹配，无真实球星肖像权风险）。 */
export function playerPortrait(
  player: Pick<Player, 'id' | 'name' | 'country' | 'age'> & { positions?: Partial<Record<Position, number>>; basePositions?: Partial<Record<Position, number>> },
  size = 44,
  options: { youth?: boolean; className?: string } = {},
): string {
  const url = playerPortraitUrl(player, options)
  const cls = options.className ? ` ${options.className}` : ''
  return `<span class="player-portrait${cls}" style="--portrait-size:${size}px"><img src="${esc(url)}" alt="${esc(player.name)}" loading="lazy" decoding="async"></span>`
}

const TROPHY_FILES: Record<string, string> = {
  community: 'assets/trophies/trophy-community.webp',
  league: 'assets/trophies/trophy-league.webp',
  champions: 'assets/trophies/trophy-champions.webp',
  cross: 'assets/trophies/trophy-cross.webp',
  legend: 'assets/trophies/trophy-legend.webp',
  promotion: 'assets/trophies/trophy-promotion.webp',
  'd1-promotion': 'assets/trophies/trophy-promotion.webp',
}

export function trophyImage(cupId: string, size = 44, alt = ''): string {
  const path = TROPHY_FILES[cupId] ?? TROPHY_FILES.champions
  return `<img class="trophy-art" src="${esc(assetUrl(path))}" alt="${esc(alt)}" width="${size}" height="${size}" loading="lazy" decoding="async">`
}

export function bookArt(tier: SkillTier, size = 40, alt = ''): string {
  const safeTier = tier === 'rainbow' || tier === 'gold' ? tier : 'silver'
  return `<img class="book-art tier-${safeTier}" src="${esc(assetUrl(`assets/items/book-${safeTier}.webp`))}" alt="${esc(alt)}" width="${size}" height="${size}" loading="lazy" decoding="async">`
}

export function breakthroughCardArt(size = 72): string {
  return `<img class="item-art" src="${esc(assetUrl('assets/items/item-breakthrough-card.webp'))}" alt="属性突破卡" width="${size}" height="${size}" loading="lazy" decoding="async">`
}

export type AchievementBadgeKind = 'standard' | 'welfare' | 'hidden-locked' | 'hidden-unlocked'

export function achievementBadgeArt(kind: AchievementBadgeKind, size = 38, locked = false): string {
  const cls = `ach-badge-art${locked ? ' is-locked' : ''}`
  return `<img class="${cls}" src="${esc(assetUrl(`assets/badges/badge-ach-${kind}.webp`))}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" aria-hidden="true">`
}

export type StaffRole = 'chairman' | 'scout' | 'youth-director'

export function staffAvatar(role: StaffRole, size = 44, alt = ''): string {
  return `<span class="staff-avatar" style="--staff-size:${size}px"><img src="${esc(assetUrl(`assets/staff/staff-${role}.webp`))}" alt="${esc(alt)}" loading="lazy" decoding="async"></span>`
}

export function pageHead(options: {
  kicker?: string
  title: string
  sub?: string
  lead?: string
  actions?: string
  banner?: string
  bannerPosition?: string
  accent?: string
}): string {
  const hasBanner = !!options.banner
  const styleParts: string[] = []
  if (options.accent) styleParts.push(`--banner-accent:${esc(options.accent)}`)
  if (options.bannerPosition) styleParts.push(`--banner-pos:${esc(options.bannerPosition)}`)
  const styleAttr = styleParts.length ? ` style="${styleParts.join(';')}"` : ''
  const bannerHtml = options.banner
    ? `<div class="page-banner" aria-hidden="true"><img src="${esc(options.banner)}" alt="" loading="eager" decoding="async"></div>`
    : ''
  return `<div class="page-head${hasBanner ? ' has-banner' : ''}"${styleAttr}>
    ${bannerHtml}
    ${options.lead ? `<div class="page-lead">${options.lead}</div>` : ''}
    <div class="page-title">
      ${options.kicker ? `<div class="kicker">${options.kicker}</div>` : ''}
      <h1>${options.title}</h1>
      ${options.sub ? `<p class="page-sub">${options.sub}</p>` : ''}
    </div>
    ${options.actions ? `<div class="page-actions">${options.actions}</div>` : ''}
  </div>`
}

export function panel(title: string, body: string, options: { aside?: string; flush?: boolean; className?: string } = {}): string {
  return `<section class="panel ${options.className ?? ''}"><header class="panel-head"><h2>${title}</h2>${options.aside ? `<div class="panel-aside">${options.aside}</div>` : ''}</header><div class="panel-body${options.flush ? ' flush' : ''}">${body}</div></section>`
}

export function tile(label: string, value: string, sub = ''): string {
  return `<div class="tile"><span class="tile-label">${label}</span><b class="tile-value">${value}</b>${sub ? `<span class="tile-sub">${sub}</span>` : ''}</div>`
}

export function emptyState(text: string): string {
  return `<div class="empty">${text}</div>`
}

export function tag(text: string, tone = ''): string {
  if (tone.includes('skill-rainbow')) return `<span class="tag ${tone}"><span class="skill-label">${text}</span></span>`
  return `<span class="tag ${tone}">${text}</span>`
}

/** 技能书名直接按稀有度着色（银/金/彩），不再额外显示“银书/金书/彩书”前缀。 */
export function bookTitle(name: string, tier: SkillTier): string {
  return `<b class="book-name skill-${tier}">${esc(name)}</b>`
}

/* ---------- 联赛件 ---------- */

export type FormResult = 'W' | 'D' | 'L'

export function teamForm(teamId: string, fixtures: Fixture[], limit = 5): FormResult[] {
  return fixtures
    .filter((fixture) => fixture.played && fixture.score && (fixture.homeId === teamId || fixture.awayId === teamId))
    .sort((a, b) => a.round - b.round)
    .slice(-limit)
    .map((fixture) => {
      const home = fixture.homeId === teamId
      const mine = home ? fixture.score!.home : fixture.score!.away
      const theirs = home ? fixture.score!.away : fixture.score!.home
      return mine > theirs ? 'W' : mine < theirs ? 'L' : 'D'
    })
}

const RESULT_TEXT: Record<FormResult, string> = { W: '胜', D: '平', L: '负' }

export function resultPill(result: FormResult): string {
  return `<span class="form f-${result}">${RESULT_TEXT[result]}</span>`
}

export function formPills(results: FormResult[]): string {
  return `<span class="form-pills">${results.map(resultPill).join('') || '<span class="muted small">暂无</span>'}</span>`
}

export function recordResult(result: 'win' | 'draw' | 'loss'): FormResult {
  return result === 'win' ? 'W' : result === 'loss' ? 'L' : 'D'
}

type Zone = 'champion' | 'legend' | 'promote' | 'playoff' | 'cup' | 'relegate' | ''

function tableZone({ tier, dualD1, division2Zones = 2 }: LeagueZoneOptions, index: number, total: number): Zone {
  if (tier === 'champions') return index === 0 ? 'champion' : index < 4 ? 'legend' : index >= total - 3 ? 'relegate' : ''
  if (tier === 'division1') {
    if (index < directPromotionRanks(dualD1)) return 'promote'
    if (dualD1 && index === 1) return 'playoff'
    return index < (dualD1 ? 4 : 8) ? 'cup' : index >= total - 3 ? 'relegate' : ''
  }
  if (tier === 'division2') return index < promotionCupRankLimit(division2Zones) ? 'playoff' : division2Zones <= 4 && index < 8 ? 'cup' : ''
  return ''
}

function zoneLegend({ tier, dualD1, division2Zones = 2 }: LeagueZoneOptions): string {
  const items: [Zone, string][] = tier === 'champions'
    ? [['champion', '冠军 · 传奇杯'], ['legend', '传奇杯资格（前 4）'], ['relegate', '降入精英联赛']]
    : tier === 'division1'
      ? dualD1
        ? [['promote', '直升冠军联赛（第 1）'], ['playoff', '两区第 2 名主客场附加赛（胜者升级）'], ['cup', '星联杯区（第 6 轮各区前 4）'], ['relegate', '降入先锋联赛']]
        : [['promote', '直升冠军联赛（单区前 3）'], ['cup', '星联杯区（第 6 轮前 8）'], ['relegate', '降入先锋联赛']]
      : tier === 'division2'
        ? [['playoff', promotionCupZoneLabel(division2Zones)], ['cup', division2Zones > 4 ? '社区杯资格按第 6 轮全先锋总榜取前 32' : '社区杯区（第 6 轮前 8）']]
        : []
  if (items.length === 0) return ''
  return `<div class="legend table-legend">${items.map(([zone, label]) => `<span class="legend-item"><i class="swatch zone-${zone}"></i>${label}</span>`).join('')}</div>`
}

export function leagueTable(rows: SeasonTableRow[], options: LeagueZoneOptions & { fixtures?: Fixture[]; compact?: boolean; window?: { from: number; to: number }; browseClubs?: boolean; clubLabels?: Record<string, { name: string; color: string }>; ratings?: Map<string, number> } = {}): string {
  const from = options.window?.from ?? 0
  const to = options.window?.to ?? rows.length
  const shown = rows.slice(from, to)
  const names = new Map(rows.map((row) => [row.teamId, options.clubLabels?.[row.teamId]?.name ?? clubLook(row.teamId).name]))
  const rankChanges = latestRoundRankChanges(rows, options.fixtures ?? [], names)
  const head = options.compact
    ? '<th class="num">#</th><th>球队</th><th class="num">场</th><th class="num">净胜</th><th class="num">分</th>'
    : '<th class="num">#</th><th>球队</th><th class="num">场</th><th class="num">胜</th><th class="num">平</th><th class="num">负</th><th class="num">进</th><th class="num">失</th><th class="num">净</th><th class="num">分</th><th>近况</th>'
  const ratingHead = options.ratings ? '<th class="num" title="首发 CA 之和">RANK</th>' : ''
  const body = shown.map((row, offset) => {
    const index = from + offset
    const diff = row.gf - row.ga
    const zone = tableZone(options, index, rows.length)
    const cells = options.compact
      ? `<td class="num">${row.played}</td><td class="num">${diff > 0 ? '+' : ''}${diff}</td>`
      : `<td class="num">${row.played}</td><td class="num">${row.won}</td><td class="num">${row.drawn}</td><td class="num">${row.lost}</td><td class="num">${row.gf}</td><td class="num">${row.ga}</td><td class="num">${diff > 0 ? '+' : ''}${diff}</td>`
    const form = options.compact ? '' : `<td>${options.fixtures ? formPills(teamForm(row.teamId, options.fixtures)) : ''}</td>`
    const look = options.clubLabels?.[row.teamId]
    const change = rankChanges.get(row.teamId)
    const direction = change === undefined || change === 0 ? 'flat' : change > 0 ? 'up' : 'down'
    const changeText = change === undefined ? '暂无上一轮排名' : change === 0 ? '较上一轮排名不变' : `较上一轮${change > 0 ? '上升' : '下降'} ${Math.abs(change)} 名`
    const rankChange = `<span class="table-rank-change ${direction}" role="img" aria-label="${changeText}" title="${changeText}">${direction === 'up' ? '↑' : direction === 'down' ? '↓' : '—'}</span>`
    // 积分榜里的球队名一律可点开名单（赛季页、世界页都一样）。
    const browse = clubName(row.teamId, 18, look?.name, look?.color)
    const deducted = (row.pointsDeducted ?? 0) > 0
      ? `<small class="down" title="因违反 FFP 财政公平法案被扣除联赛积分"> (-${row.pointsDeducted})</small>`
      : ''
    return `<tr class="${row.teamId === PLAYER_TEAM_ID ? 'me' : ''}"><td class="num rank ${zone ? `zone-${zone}` : ''}">${index + 1}</td><td>${rankChange}${browse}</td>${cells}${options.ratings ? `<td class="num dim">${Math.round(options.ratings.get(row.teamId) ?? 0) || ''}</td>` : ''}<td class="num strong">${row.points}${deducted}</td>${form}</tr>`
  }).join('')
  return `<div class="table-scroll"><table class="dt league"><thead><tr>${head.replace('<th class="num">分</th>', `${ratingHead}<th class="num">分</th>`)}</tr></thead><tbody>${body}</tbody></table></div>${options.compact ? '' : zoneLegend(options)}`
}

export function fixtureRow(fixture: Fixture, options: { pending?: string; highlightTeamId?: string | null; showRound?: boolean; environment?: import('../game/match/environment.ts').MatchEnvironment | null } = {}): string {
  const score = fixture.played && fixture.score
    ? `${fixture.score.home} : ${fixture.score.away}`
    : options.pending ?? 'vs'
  const shootout = fixture.shootout ? `<small>点球 ${fixture.shootout.home}:${fixture.shootout.away}</small>` : ''
  const highlighted = options.highlightTeamId
    ? (fixture.homeId === options.highlightTeamId || fixture.awayId === options.highlightTeamId)
    : fixture.isPlayer
  let scoreTip = ''
  if (fixture.played && (fixture.scorers?.length || fixture.assisters?.length)) {
    const lines: string[] = []
    if (fixture.scorers?.length) {
      lines.push(`进球：${fixture.scorers.map((s) => `${s.name}${s.goals > 1 ? ` ×${s.goals}` : ''}`).join('、')}`)
    }
    if (fixture.assisters?.length) {
      lines.push(`助攻：${fixture.assisters.map((a) => `${a.name}${a.assists > 1 ? ` ×${a.assists}` : ''}`).join('、')}`)
    }
    scoreTip = ` ${tipAttrs(`第 ${fixture.round} 轮 · ${clubLook(fixture.homeId).name} ${score} ${clubLook(fixture.awayId).name}`, lines.join('\n'))}`
  }
  const roundPrefix = options.showRound ? `<span class="fx-round dim">R${fixture.round}</span>` : ''
  return `<div class="fx${options.showRound ? ' with-round' : ''} ${highlighted ? 'me' : ''}">
    ${roundPrefix}
    <span class="fx-team home">${clubName(fixture.homeId)}</span>
    <span class="fx-score ${fixture.played ? 'played' : ''}"><span${scoreTip ? ` class="has-tip"${scoreTip}` : ''}>${score}${shootout}</span>${fixtureEnvironmentIcons(options.environment)}</span>
    <span class="fx-team away">${clubName(fixture.awayId)}</span>
  </div>`
}

/* ---------- 图形：雷达、位置图、战术板、对比条 ---------- */

const RADAR_FIELD: AttrKey[] = ['shooting', 'dribbling', 'speed', 'acceleration', 'strength', 'tackling', 'passing']
const RADAR_GK: AttrKey[] = ['reflexes', 'handling', 'composure', 'passing', 'rushing', 'oneOnOne']

/** 主属性雷达图：默认以 1500 为外圈，附 500/1000/1500 刻度；存在超过 1500 的突破属性时向外延展至 2000 环并以双色突出突破层。 */
export function attributeRadar(player: { attrs: Partial<Attributes>; positions: Player['positions'] }, compare?: { attrs: Partial<Attributes>; positions: Player['positions'] }, size = 208, colored = false): string {
  const gk = player.positions.GK > 0
  const keys = gk ? RADAR_GK : RADAR_FIELD
  const center = size / 2
  const OVER_SCALE = 1.2
  const isOverflowRating = (r: number) => r > 100.001
  const ratingOf = (target: { attrs: Partial<Attributes> }, index: number) => attrRating(keys[index], target.attrs[keys[index]] ?? 0, gk)
  const targetHasOverflow = (target: { attrs: Partial<Attributes> }) => keys.some((_, i) => isOverflowRating(ratingOf(target, i)))
  const hasOverflow = targetHasOverflow(player) || Boolean(compare && targetHasOverflow(compare))
  const radius = size / 2 - (hasOverflow ? 47 : 34)
  const maxRingScale = hasOverflow ? OVER_SCALE : 1
  const labelScale = hasOverflow ? 1.5 : 1.2
  const point = (index: number, scale: number): [number, number] => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / keys.length
    return [center + Math.cos(angle) * radius * scale, center + Math.sin(angle) * radius * scale]
  }
  const coords = (index: number, scale: number) => point(index, scale).map((value) => value.toFixed(1)).join(',')
  const path = (scale: (index: number) => number) => keys.map((_, index) => coords(index, scale(index))).join(' ')
  const gridScales: { scale: number; value: number; cls: string; over?: boolean }[] = [
    { scale: 1 / 3, value: 500, cls: 'radar-grid' },
    { scale: 2 / 3, value: 1000, cls: 'radar-grid' },
    { scale: 1, value: 1500, cls: hasOverflow ? 'radar-grid radar-grid-cap' : 'radar-grid' },
    ...(hasOverflow ? [{ scale: OVER_SCALE, value: 2000, cls: 'radar-grid radar-grid-over', over: true }] : []),
  ]
  const ring = gridScales.map(({ scale, cls }) => `<polygon points="${path(() => scale)}" class="${cls}"/>`).join('')
  const axes = keys.map((_, index) => {
    const [x, y] = point(index, maxRingScale)
    return `<line x1="${center}" y1="${center}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="radar-grid"/>`
  }).join('')
  const ticks = gridScales.map(({ scale, value, over }) => {
    const ringY = center - radius * scale
    const markCls = over ? 'radar-tick-mark radar-tick-mark-over' : 'radar-tick-mark'
    const textCls = over ? 'radar-tick radar-tick-over' : 'radar-tick'
    return `<line x1="${(center - 2.5).toFixed(1)}" y1="${ringY.toFixed(1)}" x2="${(center + 2.5).toFixed(1)}" y2="${ringY.toFixed(1)}" class="${markCls}"/><text x="${(center + 5.5).toFixed(1)}" y="${(ringY + 3).toFixed(1)}" text-anchor="start" class="${textCls}">${value}</text>`
  }).join('')
  const baseScaleOf = (target: { attrs: Partial<Attributes> }) => (index: number) => Math.max(0.03, Math.min(1, ratingOf(target, index) / 100))
  const fullScaleOf = (target: { attrs: Partial<Attributes> }) => (index: number) => {
    const r = ratingOf(target, index)
    if (isOverflowRating(r)) {
      return 1 + (OVER_SCALE - 1) * Math.min(1, (r - 100) / (MAX_ATTR_RATING - 100))
    }
    return Math.max(0.03, r / 100)
  }
  const renderOverflowLayer = (target: { attrs: Partial<Attributes> }, muted: boolean) => {
    if (!targetHasOverflow(target)) return ''
    const baseScale = baseScaleOf(target)
    const fullScale = fullScaleOf(target)
    const outerPts = keys.map((_, i) => coords(i, fullScale(i)))
    const innerPtsRev = keys.map((_, i) => {
      const idx = keys.length - 1 - i
      return coords(idx, baseScale(idx))
    })
    const d = `M ${outerPts.join(' L ')} Z M ${innerPtsRev.join(' L ')} Z`
    const edges = muted
      ? ''
      : keys.map((_, i) => {
        const next = (i + 1) % keys.length
        if (!isOverflowRating(ratingOf(target, i)) && !isOverflowRating(ratingOf(target, next))) return ''
        const [x1, y1] = point(i, fullScale(i))
        const [x2, y2] = point(next, fullScale(next))
        return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="radar-over-edge"/>`
      }).join('')
    return `<path d="${d}" fill-rule="evenodd" class="${muted ? 'radar-over-fill radar-over-base' : 'radar-over-fill'}"/>${edges}`
  }
  const labels = keys.map((key, index) => {
    const [x, y] = point(index, labelScale)
    const anchor = Math.abs(x - center) < 4 ? 'middle' : x > center ? 'start' : 'end'
    return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}" class="radar-label"${colored ? ` style="fill:${attrColor(key)}"` : ''}>${esc(ATTR_META[key].label)}</text>`
  }).join('')
  const dots = (target: { attrs: Partial<Attributes> }) => keys.map((key, index) => {
    const over = isOverflowRating(ratingOf(target, index))
    const [x, y] = point(index, fullScaleOf(target)(index))
    const dotCls = over ? 'radar-dot radar-dot-over' : 'radar-dot'
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" class="${dotCls}"${colored && !over ? ` style="fill:${attrColor(key)}"` : ''}/>`
  }).join('')
  const base = compare ?? player
  const top = compare ? player : null
  return `<svg class="radar" viewBox="0 0 ${size} ${size}" role="img" aria-label="${keys.length}项主属性雷达图">
    ${ring}${axes}
    <polygon points="${path(baseScaleOf(base))}" class="${top ? 'radar-base' : 'radar-shape'}"/>
    ${top ? renderOverflowLayer(base, true) : ''}
    ${top ? `<polygon points="${path(baseScaleOf(top))}" class="radar-shape"/>${renderOverflowLayer(top, false)}${dots(top)}` : `${renderOverflowLayer(base, false)}${dots(base)}`}
    ${ticks}${labels}
  </svg>`
}

/** 实况风 13 格球场区域热区布局（viewBox 0 0 120 156，进攻方向朝上）。 */
const HEATMAP_ZONES: Record<DetailedPosition, { x: number; y: number; w: number; h: number }> = {
  LWF: { x: 4,  y: 4,   w: 30, h: 46 },
  CF:  { x: 34, y: 4,   w: 52, h: 24 },
  SS:  { x: 34, y: 28,  w: 52, h: 22 },
  RWF: { x: 86, y: 4,   w: 30, h: 46 },
  LMF: { x: 4,  y: 50,  w: 30, h: 60 },
  AMF: { x: 34, y: 50,  w: 52, h: 20 },
  CMF: { x: 34, y: 70,  w: 52, h: 20 },
  DMF: { x: 34, y: 90,  w: 52, h: 20 },
  RMF: { x: 86, y: 50,  w: 30, h: 60 },
  LB:  { x: 4,  y: 110, w: 30, h: 26 },
  CB:  { x: 34, y: 110, w: 52, h: 26 },
  RB:  { x: 86, y: 110, w: 30, h: 26 },
  GK:  { x: 34, y: 136, w: 52, h: 16 },
}

export function proficiencyHeatTier(value: number): number {
  return band(value, PROFICIENCY_STOPS)
}

/** 实况 13 格球场位置热区图：精通 90+ / 擅长 80+ / 客串 60+ / 生疏 30+ / 不适应 <30。 */
export function positionMap(
  player: (Pick<Player, 'positions' | 'detailedPositions'> & Partial<Pick<Player, 'positionProfile'>>) | null,
  options?: { compact?: boolean; showLegend?: boolean },
): string {
  const primary = player ? mainDetailedPosition(player) : undefined
  const zones = DETAILED_POSITIONS.map((pos) => {
    const rect = HEATMAP_ZONES[pos]
    const value = player ? Math.round(detailedPositionValue(player, pos)) : 0
    const tier = player ? proficiencyHeatTier(value) : 1
    const isPrimary = primary === pos
    const mult = positionMultiplier(value).toFixed(2)
    const cx = rect.x + rect.w / 2
    const cy = rect.y + rect.h / 2
    const compact = pos === 'GK' || rect.h <= 20
    const codeY = compact ? cy - 1.2 : cy - 2.2
    const valY = compact ? cy + 5.8 : cy + 6.4
    const tip = player
      ? `${DETAILED_POSITION_LABELS[pos]}（${pos}）· 熟练度 ${value} · 属性发挥 ×${mult}${isPrimary ? ' · 天然主位置' : ''}`
      : `${DETAILED_POSITION_LABELS[pos]}（${pos}）`
    return `<g class="pm-cell">
      <title>${esc(tip)}</title>
      <rect x="${rect.x + 0.7}" y="${rect.y + 0.7}" width="${rect.w - 1.4}" height="${rect.h - 1.4}" rx="2" class="pm-zone pm-z${tier}${isPrimary ? ' is-primary' : ''}"/>
      <text x="${cx}" y="${codeY}" text-anchor="middle" class="pm-code pm-code-z${tier}">${pos}</text>
      <text x="${cx}" y="${valY}" text-anchor="middle" class="pm-num pm-num-z${tier}">${player ? value : '—'}</text>
    </g>`
  }).join('')
  const tiers: [number, string][] = [[5, '精通 90+'], [4, '擅长 80+'], [3, '客串 60+'], [2, '生疏 30+'], [1, '不适']]
  const legend = options?.showLegend === false
    ? ''
    : `<div class="legend pm-legend">${tiers.map(([tier, label]) => `<span class="legend-item"><i class="swatch pm-z${tier}"></i>${label}</span>`).join('')}</div>`
  return `<div class="pos-map${options?.compact ? ' is-compact' : ''}">
    <svg viewBox="0 0 120 156" role="img" aria-label="球场 13 分区位置热区图">
      <rect x="2" y="2" width="116" height="152" rx="3" class="pm-pitch"/>
      <rect x="4" y="4" width="112" height="148" rx="1.5" class="pm-line"/>
      <line x1="4" y1="78" x2="116" y2="78" class="pm-line"/>
      <circle cx="60" cy="78" r="13" class="pm-line"/>
      <rect x="28" y="4" width="64" height="22" class="pm-line"/>
      <rect x="44" y="4" width="32" height="8" class="pm-line"/>
      <rect x="28" y="130" width="64" height="22" class="pm-line"/>
      <rect x="44" y="144" width="32" height="8" class="pm-line"/>
      ${zones}
    </svg>
    ${legend}
  </div>`
}

/** 战术板（viewBox -2 -3 68 106）上的 13 分区热区叠层。 */
export function boardZoneHeatmapSvg(
  zones: Partial<Record<DetailedPosition, { intensity: number; tone: 'player' | 'team'; label?: string; active?: boolean; candidate?: boolean }>>,
  options?: { showGrid?: boolean },
): string {
  const showGrid = options?.showGrid === true
  const hasColor = Object.values(zones).some((entry) => entry !== undefined)
  const cells = DETAILED_POSITIONS.map((pos) => {
    const rect = PITCH_ZONE_RECTS[pos]
    const entry = zones[pos]
    const x = rect.yMin * 64
    const w = (rect.yMax - rect.yMin) * 64
    const yTop = 100 - (rect.xMax / 0.8) * 92
    const yBot = 100 - (rect.xMin / 0.8) * 92
    const h = Math.max(2, yBot - yTop)
    const cx = x + w / 2
    const cy = yTop + h / 2
    if (!entry && !showGrid) return ''
    const tier = entry ? entry.intensity : 0
    const cls = [
      'bz-cell',
      entry ? `bz-${entry.tone}-${tier}` : 'bz-grid-only',
      entry?.active ? 'is-active' : '',
      entry?.candidate ? 'is-candidate' : '',
    ].filter(Boolean).join(' ')
    const text = entry?.label ?? pos
    return `<g class="bz-group" data-zone="${pos}">
      <rect x="${(x + 0.35).toFixed(2)}" y="${(yTop + 0.35).toFixed(2)}" width="${Math.max(1, w - 0.7).toFixed(2)}" height="${Math.max(1, h - 0.7).toFixed(2)}" rx="1" class="${cls}"/>
      <text x="${cx.toFixed(1)}" y="${(cy + 1.1).toFixed(1)}" text-anchor="middle" class="bz-label${entry?.active ? ' is-active' : ''}">${esc(text)}</text>
    </g>`
  }).join('')
  return `<svg class="board-heat-svg${hasColor ? ' has-color' : ''}" viewBox="-2 -3 68 106" aria-hidden="true" preserveAspectRatio="none">${cells}</svg>`
}

/** 竖向球场，进攻方向朝上；坐标系与阵型 slot 的 x/y 对应（见 boardSpot）。 */
export function boardMarkings(): string {
  const stripes = Array.from({ length: 10 }, (_, index) => `<rect x="0" y="${index * 10}" width="64" height="10" class="board-stripe ${index % 2 ? 'alt' : ''}"/>`).join('')
  return `<svg class="board-lines" viewBox="-2 -3 68 106" aria-hidden="true" preserveAspectRatio="none">
    ${stripes}
    <rect x="0" y="0" width="64" height="100" class="board-line"/>
    <line x1="0" y1="50" x2="64" y2="50" class="board-line"/>
    <circle cx="32" cy="50" r="8.7" class="board-line"/>
    <circle cx="32" cy="50" r=".5" class="board-spot"/>
    <rect x="13" y="0" width="38" height="15.7" class="board-line"/>
    <rect x="13" y="84.3" width="38" height="15.7" class="board-line"/>
    <rect x="23.4" y="0" width="17.2" height="5.2" class="board-line"/>
    <rect x="23.4" y="94.8" width="17.2" height="5.2" class="board-line"/>
    <circle cx="32" cy="10.5" r=".5" class="board-spot"/>
    <circle cx="32" cy="89.5" r=".5" class="board-spot"/>
    <rect x="28.55" y="-2" width="6.9" height="2" class="board-line"/>
    <rect x="28.55" y="100" width="6.9" height="2" class="board-line"/>
  </svg>`
}

/** 把阵型坐标映射成竖向球场上的百分比。x 最大约 0.73，拉伸以占满半场以上。 */
export function boardSpot(x: number, y: number): { left: number; top: number } {
  const down = 100 - (x / 0.8) * 92
  return { left: ((y * 64 + 2) / 68) * 100, top: ((down + 3) / 106) * 100 }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 自由摆位的活动范围：留一点边距，别把球员贴到边线上。 */
export const CUSTOM_SPOT_RANGE = { minX: 0.02, maxX: 0.79, minY: 0.02, maxY: 0.98 } as const

/** 把位置夹进合法区间，顺便挡掉 NaN。 */
export function clampSpot(spot: { x: number; y: number }): { x: number; y: number } {
  const x = Number.isFinite(spot.x) ? spot.x : 0.3
  const y = Number.isFinite(spot.y) ? spot.y : 0.5
  return {
    x: Math.round(clamp(x, CUSTOM_SPOT_RANGE.minX, CUSTOM_SPOT_RANGE.maxX) * 1000) / 1000,
    y: Math.round(clamp(y, CUSTOM_SPOT_RANGE.minY, CUSTOM_SPOT_RANGE.maxY) * 1000) / 1000,
  }
}

/** boardSpot 的逆运算：球场上的百分比 → 阵型归一化坐标。拖拽松手时用。 */
export function boardSpotFromPercent(leftPercent: number, topPercent: number): { x: number; y: number } {
  const left = clamp(leftPercent, 0, 100) / 100
  const top = clamp(topPercent, 0, 100) / 100
  const down = top * 106 - 3
  return clampSpot({ x: ((100 - down) / 92) * 0.8, y: (left * 68 - 2) / 64 })
}

/** 两队对比的细分段条，数值写在两端。 */
export function compareRow(label: string, home: number, away: number, homeText: string | number = home, awayText: string | number = away): string {
  const total = home + away
  const homeShare = total > 0 ? (home / total) * 100 : 50
  return `<div class="cmp"><span class="cmp-value">${homeText}</span><div class="cmp-mid"><span class="cmp-label">${label}</span><div class="cmp-bar"><i class="cmp-home" style="width:${homeShare.toFixed(1)}%"></i><i class="cmp-away" style="width:${(100 - homeShare).toFixed(1)}%"></i></div></div><span class="cmp-value">${awayText}</span></div>`
}

export function mainAttrs(player: Pick<Player, 'positions'>): readonly AttrKey[] {
  return mainAttrsFor(player.positions.GK > 0)
}

export function attrHeadCell(key: AttrKey): string {
  return `<abbr title="${esc(ATTR_META[key].label)}：${esc(ATTR_META[key].desc)}">${esc(ATTR_META[key].label.length > 3 ? ATTR_META[key].label.slice(0, 2) : ATTR_META[key].label)}</abbr>`
}

function weatherGlyphSvg(environment: MatchEnvironment): string {
  if (environment.weather === 'clear' && environment.surface === 'mud') {
    // 雨后转晴：暖阳从云后探出
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="15.5" cy="8.2" r="3.4" fill="#fbbf24"/>
      <path d="M15.5 2.6v1.6M21.1 8.2h-1.6M19.5 4.2l-1.1 1.1M11.5 4.2l1.1 1.1M19.5 12.2l-1.1-1.1" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M6.4 18.2h9.2a3.3 3.3 0 0 0 .4-6.6 4.6 4.6 0 0 0-8.8-1.1 3.1 3.1 0 0 0-.8 6.1z" fill="#cbd5e1" stroke="#94a3b8" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M6.6 15.6c1.2-.9 2.7-1.1 4.4-.7" stroke="#f8fafc" stroke-width="1.1" stroke-linecap="round" opacity="0.7"/>
    </svg>`
  }
  if (environment.weather === 'clear') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="7.8" fill="rgba(251,191,36,0.18)"/>
      <circle cx="12" cy="12" r="4.3" fill="#fbbf24" stroke="#fde68a" stroke-width="0.9"/>
      <path d="M12 2.4v2.3M12 19.3v2.3M2.4 12h2.3M19.3 12h2.3M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" stroke="#fbbf24" stroke-width="1.7" stroke-linecap="round"/>
    </svg>`
  }
  if (environment.weather === 'rain') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.5 14.4h10.2a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.6-1.2 3.3 3.3 0 0 0-1.1 6.4z" fill="#94a3b8" stroke="#cbd5e1" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M7.6 12.2c1.1-.8 2.6-1 4.1-.6" stroke="#e2e8f0" stroke-width="1.1" stroke-linecap="round" opacity="0.65"/>
      <path d="M8.4 16.4l-1.4 3.4M12.6 16.4l-1.4 3.4M16.8 16.4l-1.4 3.4" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`
  }
  if (environment.weather === 'snow') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.5 13.8h10.2a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.6-1.2 3.3 3.3 0 0 0-1.1 6.4z" fill="#b8c7d9" stroke="#64748b" stroke-width="0.95" stroke-linejoin="round"/>
      <path d="M7.6 11.4c1.2-.8 2.6-1 4.2-.6" stroke="#f8fafc" stroke-width="1.1" stroke-linecap="round" opacity="0.75"/>
      <g stroke="#38bdf8" stroke-width="1.4" stroke-linecap="round">
        <path d="M8 16.2v3.6M6.5 17.1l3 1.8M9.5 17.1l-3 1.8"/>
        <path d="M13 17.2v3.6M11.5 18.1l3 1.8M14.5 18.1l-3 1.8"/>
        <path d="M17.5 15.8v3.2M16.2 16.6l2.6 1.6M18.8 16.6l-2.6 1.6"/>
      </g>
    </svg>`
  }
  // sandstorm
  return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 8.5h11.2a2.6 2.6 0 1 0-2-4.2" fill="none" stroke="#fbbf24" stroke-width="1.75" stroke-linecap="round"/>
    <path d="M4.2 13h14.3a2.4 2.4 0 1 1-1.9 3.9" fill="none" stroke="#f59e0b" stroke-width="1.75" stroke-linecap="round"/>
    <path d="M3 17.4h8.6" fill="none" stroke="#d97706" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="18.2" cy="8.2" r="1.1" fill="#fde68a"/>
    <circle cx="15.2" cy="18.4" r="1.05" fill="#fde68a"/>
    <circle cx="20.4" cy="11.2" r="0.95" fill="#fbbf24"/>
  </svg>`
}

function surfaceGlyphSvg(surface: MatchEnvironment['surface']): string {
  if (surface === 'grass') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" fill="#1b6b3e" stroke="#4ade80" stroke-width="1"/>
      <rect x="5.5" y="5" width="3.5" height="14" fill="#23844d"/>
      <rect x="12.5" y="5" width="3.5" height="14" fill="#23844d"/>
      <line x1="12" y1="5" x2="12" y2="19" stroke="rgba(255,255,255,0.65)" stroke-width="1"/>
      <circle cx="12" cy="12" r="2.7" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="1"/>
    </svg>`
  }
  if (surface === 'mud') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" fill="#5c3a1e" stroke="#b45309" stroke-width="1"/>
      <ellipse cx="9.2" cy="13.8" rx="4.2" ry="2.2" fill="#3a210d"/>
      <ellipse cx="15.8" cy="10.2" rx="3.1" ry="1.6" fill="#3a210d"/>
      <path d="M7.5 13.3c1-.4 2.2-.4 3.2 0" stroke="#93c5fd" stroke-width="0.9" stroke-linecap="round" opacity="0.65"/>
      <path d="M6.4 9.5l-.8-2.2M7.2 9.4l.7-2M16.5 16.5l-.7-2M17.3 16.4l.7-1.9" stroke="#65a30d" stroke-width="1.2" stroke-linecap="round"/>
    </svg>`
  }
  if (surface === 'snow') {
    return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" fill="#dbeafe" stroke="#93c5fd" stroke-width="1"/>
      <path d="M3 14.2c3-1.8 6-1.8 9 0s6 1.8 9 0v4.8H3z" fill="#f8fafc"/>
      <line x1="12" y1="5.2" x2="12" y2="18.8" stroke="rgba(59,130,246,0.38)" stroke-width="0.9" stroke-dasharray="2 1.5"/>
      <circle cx="7.4" cy="9.2" r="1" fill="#ffffff"/>
      <circle cx="16.8" cy="8.6" r="1.1" fill="#ffffff"/>
    </svg>`
  }
  // sand
  return `<svg class="nm-env-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" fill="#b45309" stroke="#f59e0b" stroke-width="1"/>
    <path d="M3 13.4c3.2-2.2 6.4-2.2 9.6 0s5.4 1.6 8.4-.6v6.2H3z" fill="#d97706"/>
    <path d="M4.5 10.6c2.5-1.1 5-1.1 7.5 0s4.8 1 7.3-.2" fill="none" stroke="#fde68a" stroke-width="1.1" stroke-linecap="round" opacity="0.85"/>
    <circle cx="8" cy="15.8" r="0.8" fill="#fef3c7"/>
    <circle cx="15.5" cy="15.2" r="0.8" fill="#fef3c7"/>
  </svg>`
}

function windGlyphSvg(environment: MatchEnvironment): string {
  const speed = Math.round(environment.windSpeed)
  const calm = environment.windSpeed <= 0.1
  const gale = environment.windSpeed >= 10
  if (calm) {
    return `<svg class="nm-env-svg nm-env-compass" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.32"/>
      <path d="M12 3.4v1.8M12 18.8v1.8M3.4 12h1.8M18.8 12h1.8" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" opacity="0.38"/>
      <circle cx="12" cy="12" r="2.2" fill="currentColor" opacity="0.45"/>
    </svg>`
  }
  const deg = WIND_DIRECTIONS[environment.windDir]?.screenDeg ?? 0
  const arrowColor = gale ? '#fb923c' : '#38bdf8'
  return `<svg class="nm-env-svg nm-env-compass" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8.8" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.34"/>
    <path d="M12 3.2v1.9" stroke="#e2e8f0" stroke-width="1.4" stroke-linecap="round" opacity="0.7"/>
    <path d="M12 18.9v1.9M3.2 12h1.9M18.9 12h1.9" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="0.32"/>
    <g transform="rotate(${deg} 12 12)">
      <path d="M12 17.6V7.4" stroke="${arrowColor}" stroke-width="2" stroke-linecap="round"/>
      <path d="M8.5 10.6 12 6.6l3.5 4" fill="none" stroke="${arrowColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </svg><span class="nm-env-speed${gale ? ' is-gale' : ''}">${speed}<small>m/s</small></span>`
}

function temperatureGlyphSvg(temperature: number): string {
  const t = Math.round(temperature)
  const band = temperatureBandOf(t)
  const color = band === 'freezing' ? '#60a5fa'
    : band === 'cold' ? '#38bdf8'
      : band === 'mild' ? '#4ade80'
        : band === 'hot' ? '#fbbf24' : '#f43f5e'
  // 液柱顶端 y 坐标：严寒最低(13.8)，酷暑最高(5.6)
  const fillTop = band === 'freezing' ? 13.8
    : band === 'cold' ? 12.0
      : band === 'mild' ? 9.8
        : band === 'hot' ? 7.6 : 5.6
  return `<svg class="nm-env-svg nm-env-thermo" width="18" height="20" viewBox="0 0 20 24" aria-hidden="true">
    <path d="M10 3.2a2.6 2.6 0 0 0-2.6 2.6v7.4a4.4 4.4 0 1 0 5.2 0V5.8A2.6 2.6 0 0 0 10 3.2Z" fill="rgba(148,163,184,0.14)" stroke="currentColor" stroke-width="1.35" opacity="0.72"/>
    <line x1="10" y1="15.4" x2="10" y2="${fillTop}" stroke="${color}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="10" cy="16.6" r="2.4" fill="${color}"/>
  </svg><span class="nm-env-temp is-${band}">${t}<small>°C</small></span>`
}

/** Keep the narrow score column free of text; full conditions remain available on focus or tap. */
export function fixtureEnvironmentIcons(environment?: MatchEnvironment | null): string {
  if (!environment) return ''
  const windColor = environment.windSpeed <= 0.1 ? 'currentColor' : environment.windSpeed >= 10 ? '#fb923c' : '#38bdf8'
  const wind = `<svg class="nm-env-svg" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="${windColor}" stroke-width="2" stroke-linecap="round">
    <path d="M3 8h8a2.7 2.7 0 1 0-2.7-2.7M2 12h16a3 3 0 1 0-3-3M5 16h9a2.6 2.6 0 1 1-2.6 2.6"/>
  </svg>`
  return `<span class="fx-env" ${tipAttrs('球场环境', environmentTooltip(environment))}>${weatherGlyphSvg(environment)}${surfaceGlyphSvg(environment.surface)}${wind}</span>`
}

/** 总览「下一轮预告」专用的图案化环境预报条（天气图标 + 场地纹理图标 + 风向风速罗盘 + S6+ 温度计，悬停/点按展开完整说明）。 */
export function environmentVisualBadge(environment?: MatchEnvironment | null): string {
  if (!environment) return ''
  const isAfterRainMud = environment.weather === 'clear' && environment.surface === 'mud'
  const windy = environment.windSpeed > 0.1
  const gale = environment.windSpeed >= 10
  const hasTemp = typeof environment.temperature === 'number' && Number.isFinite(environment.temperature)
  const tempBand = hasTemp ? temperatureBandOf(environment.temperature) : 'mild'
  const tempAnomaly = hasTemperatureEffect(environment)
  const anomaly = environment.weather !== 'clear' || environment.surface !== 'grass' || windy || tempAnomaly
  const weatherText = isAfterRainMud
    ? '雨后转晴'
    : environment.weather === 'clear' ? '晴天'
      : environment.weather === 'rain' ? '降雨'
        : environment.weather === 'snow' ? '降雪' : '扬沙'
  const surfaceText = environment.surface === 'grass' ? '标准草皮'
    : environment.surface === 'mud' ? '泥泞草地'
      : environment.surface === 'snow' ? '积雪球场' : '松软沙地'
  const windText = windy
    ? `${officialWindFromText(environment)} · ${officialWindTowardText(environment)}`
    : '无风 · 球路不受风影响'
  const tempLine = hasTemp ? `\n气温：${formatTemperatureText(environment.temperature)}` : ''
  const tipBody = `天气：${weatherText}${tempLine}\n场地：${surfaceText}\n风况：${windText}\n说明：${officialEnvironmentHint(environment)}`
  const tone = environment.weather === 'sandstorm' || environment.surface === 'mud' || environment.surface === 'sand' || gale || tempBand === 'scorching' || tempBand === 'freezing'
    ? 'warn'
    : environment.weather === 'rain' || environment.weather === 'snow' || windy || tempBand === 'hot' || tempBand === 'cold'
      ? 'info'
      : 'good'
  const visualWeather = isAfterRainMud ? 'after-rain' : environment.weather
  const tempPart = hasTemp
    ? `<i class="nm-env-sep" aria-hidden="true"></i><span class="nm-env-item nm-env-temperature">${temperatureGlyphSvg(environment.temperature!)}</span>`
    : ''
  return `<div class="nm-env${anomaly ? ' is-anomaly' : ''}${gale ? ' is-gale' : ''}" data-weather="${esc(visualWeather)}" data-surface="${esc(environment.surface)}"${hasTemp ? ` data-temp="${esc(tempBand)}"` : ''} ${tipAttrs('下一轮球场环境', tipBody, { tone, badge: anomaly ? '异常环境' : '标准环境' })}>
    <span class="nm-env-item nm-env-weather">${weatherGlyphSvg(environment)}</span>
    <i class="nm-env-sep" aria-hidden="true"></i>
    <span class="nm-env-item nm-env-surface">${surfaceGlyphSvg(environment.surface)}</span>
    <i class="nm-env-sep" aria-hidden="true"></i>
    <span class="nm-env-item nm-env-wind">${windGlyphSvg(environment)}</span>${tempPart}
  </div>`
}

export { icon }
