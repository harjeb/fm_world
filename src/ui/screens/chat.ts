import { publicClubCosmetics } from '../../game/club-cosmetics.ts'
import {
  CHAT_HISTORY_LIMIT,
  CHAT_MAX_LENGTH,
  isDefaultShareText,
  sanitizeChatColor,
  type ChatAttachment,
  type ChatMessage,
  type ChatPublicEntityCard,
  type ChatShareRequest,
  type ChatSharedAchievement,
  type ChatSharedBestXI,
  type ChatSharedBook,
  type ChatSharedBooks,
  type ChatSharedCard,
  type ChatSharedFacilities,
  type ChatSharedGoalClip,
  type ChatSharedHonors,
  type ChatSharedPeak,
  type ChatSharedLineup,
  type ChatSharedMatch,
  type ChatSharedPerformance,
  type ChatSharedTactics,
  type ChatSharedYouth,
} from '../../game/chat.ts'
import { CHAT_ASSISTANT_ID, CHAT_ASSISTANT_NAME, CHAT_MENTION_SUGGESTIONS, isChatClubMentionName, matchChatMentionNames } from '../../game/chat-mentions.ts'
import { SUPER_AI_MARK, SUPER_AI_NAME, isSuperAiChatAccount } from '../../game/super-ai.ts'
import { cardsOf } from '../../game/cards.ts'
import {
  formatBestXIEntryStats,
  formatDailyBestXIRounds,
  resolveDailyBestXIMvpId,
} from '../../game/daily-best-xi.ts'
import { PLAYER_TEAM_ID } from '../../game/season.ts'
import { worldTierLabel } from '../../game/world.ts'
import { clubNameKey } from '../../game/club-name.ts'
import { ATTR_META } from '../../game/data/attributes.ts'
import { ROUTE_EFFECT_DESC, ROUTE_LABELS } from '../../game/data/events.ts'
import { DETAILED_TO_POSITION } from '../../game/detailed-positions.ts'
import { INSTRUCTION_GROUPS, getInstructionField, triOf } from '../../game/pes/tactics.ts'
import { mainAttrsFor } from '../../game/scale.ts'
import { POSITIONS, type DailyBestXIEntry, type FacilityId } from '../../game/types.ts'
import { chatState, isOnlineMode, onlineState, publicCosmeticsFor, publicWorld, serverNow } from '../../online.ts'
import { PEAK_STAGE_COUNT } from '../../game/peak.ts'
import {
  achievementBadgeArt,
  attrBarHtml,
  attrHeat,
  attributeRadar,
  boardMarkings,
  boardSpot,
  bookArt,
  bookTitle,
  caHeat,
  compareRow,
  crest, clubTitleBadge,
  distinctKit,
  matchPositionBadge,
  matchRatingBadge,
  playerPortrait,
  posBadge,
  primaryPosition,
  skillGroups,
  skillTag,
  styledClubName,
  superAiTag,
  tag,
  trophyImage,
} from '../components.ts'
import { renderBestXIListView, renderBestXIPitchView, resolveBestXIEntryClub } from '../daily-best-xi.ts'
import { miniJersey } from '../kit-showcase.ts'
import { esc, formatAchievementValue, positionLabel, shortName } from '../format.ts'
import { icon, type IconName } from '../icons.ts'
import { starRating } from '../stars.ts'
import { game, ui } from '../state.ts'

const pad2 = (n: number): string => String(n).padStart(2, '0')

const BOOK_TIER_NAME = { rainbow: '彩虹', gold: '金色', silver: '银色' } as const
const BOOK_CAT_LABEL = { passive: '培养专属', primary: '主技能', auxiliary: '辅助' } as const
const FACILITY_ICONS: Record<FacilityId, IconName> = {
  stadium: 'stadium',
  academy: 'cap',
  medical: 'cross',
  psychology: 'psychology',
  tactics: 'tactics',
  shop: 'bag',
  sponsor: 'badge',
  analytics: 'analytics',
  weather: 'weather',
}

const FACILITY_SHORT_LABEL: Record<FacilityId, string> = {
  stadium: '球场',
  academy: '青训',
  medical: '医疗',
  psychology: '心理',
  tactics: '战术',
  shop: '商店',
  sponsor: '赞助',
  analytics: '实验室',
  weather: '全天候',
}

function pendingKindLabel(kind: ChatShareRequest['kind']): string {
  switch (kind) {
    case 'card': return '角色卡'
    case 'match': return '战报'
    case 'goal': return '3D 进球'
    case 'facilities': return '俱乐部设施'
    case 'book': return '技能书'
    case 'books': return '技能书库'
    case 'tactics': return '战术方案'
    case 'lineup': return '首发阵容'
    case 'honors': return '俱乐部荣誉'
    case 'achievement': return '成就'
    case 'youth': return '青训小妖'
    case 'performance': return '球员数据'
    case 'peak': return '巅峰进度'
    case 'best-xi': return '每日最佳阵容'
  }
}

function formatChatTime(at: number, now: number): string {
  const date = new Date(at)
  const current = new Date(now)
  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate()
  ) {
    return hm
  }
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${hm}`
}

function renderCardEmbed(msgId: string, card: ChatSharedCard): string {
  const pos = primaryPosition({ positions: card.positions })
  const routeText = card.routeId && ROUTE_LABELS[card.routeId] ? ROUTE_LABELS[card.routeId] : '角色卡'
  const topSkills = card.skills.slice(0, 3).map((s) => skillTag({ skillTiers: card.skillTiers }, s)).join('')
  const extraCount = Math.max(0, card.skills.length - 3)
  return `<button type="button" class="chat-embed chat-embed-card" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看角色卡 ${esc(card.playerName)} ${esc(card.cardTitle)}">
    <div class="chat-embed-card-top">
      ${playerPortrait({ id: card.playerId, name: card.playerName, country: card.country ?? '英格兰', age: card.age ?? 22, positions: card.positions }, 38)}
      <div class="chat-embed-card-main">
        <div class="chat-embed-card-name">${posBadge(pos)}<b>${esc(card.playerName)}</b><small>${esc(card.cardTitle)}</small></div>
        <div class="chat-embed-card-sub"><span>${esc(routeText)}</span>${card.country ? `<span>· ${esc(card.country)}</span>` : ''}${card.age ? `<span>· ${card.age}岁</span>` : ''}</div>
      </div>
      <div class="chat-embed-ca"><small>CA</small>${caHeat(card.ca)}</div>
    </div>
    ${topSkills ? `<div class="chat-embed-skills">${topSkills}${extraCount > 0 ? `<span class="muted small">+${extraCount}</span>` : ''}<span class="chat-embed-cta">查看属性 ${icon('right', 11)}</span></div>` : `<div class="chat-embed-skills"><span class="muted small">无装备技能</span><span class="chat-embed-cta">查看属性 ${icon('right', 11)}</span></div>`}
  </button>`
}

function currentChatCosmetics(id: string, snapshot: Parameters<typeof publicClubCosmetics>[0]) {
  const publicClub = publicWorld?.clubs.find(club => club.id === id) ?? game.world?.clubs.find(club => club.id === id)
  return publicCosmeticsFor(id) ?? publicClubCosmetics(publicClub ?? snapshot)
}

export function renderPublicEntityCard(card: ChatPublicEntityCard): string {
  if (card.kind === 'club') {
    const cosmetics = currentChatCosmetics(card.clubId, card)
    const jersey = miniJersey({ color: sanitizeChatColor(card.color), kit: cosmetics, name: card.name }, `chat-club-${card.clubId}`, 'kit-show-chat')
    return `<button type="button" class="chat-embed chat-embed-card chat-entity-club" data-club-open="${esc(card.clubId)}" aria-label="查看球队 ${esc(card.name)} 名单">
      <div class="chat-embed-card-top">
        ${crest({ name: card.name, color: sanitizeChatColor(card.color), ...cosmetics }, 38)}
        <div class="chat-embed-card-main"><div class="chat-embed-card-name"><b>${styledClubName(card.clubId, card.name, false, cosmetics)}</b>${clubTitleBadge(cosmetics)}</div>
          <div class="chat-embed-card-sub"><span>${esc(card.tier === 'legend' ? '传奇杯特邀' : worldTierLabel(card.tier))}</span><span>· 公开球队</span></div></div>
        ${jersey}
        <span class="chat-embed-cta">查看球队 ${icon('right', 11)}</span>
      </div>
    </button>`
  }
  return `<button type="button" class="chat-embed chat-embed-card chat-entity-player" data-chat-public-player="${esc(card.playerId)}" data-club="${esc(card.clubId)}" aria-label="查看球员 ${esc(card.name)} 的公开资料">
    <div class="chat-embed-card-top">
      ${playerPortrait({ id: card.playerId, name: card.name, country: card.country ?? '', age: card.age, positions: { [card.position]: 100 } }, 38)}
      <div class="chat-embed-card-main"><div class="chat-embed-card-name">${posBadge(card.position)}<b>${esc(card.name)}</b></div>
        <div class="chat-embed-card-sub"><span>${styledClubName(card.clubId, card.clubName)}</span>${card.country ? `<span>· ${esc(card.country)}</span>` : ''}${card.age !== undefined ? `<span>· ${card.age}岁</span>` : ''}</div></div>
      <div class="chat-embed-ca"><small>CA</small>${caHeat(card.ca)}</div>
    </div>
    <div class="chat-embed-foot"><span class="muted small">公开球员 · 发送时数据</span><span class="chat-embed-cta">查看资料 ${icon('right', 11)}</span></div>
  </button>`
}

function sharedMatchTeamName(match: ChatSharedMatch | ChatSharedGoalClip, side: 'home' | 'away'): string {
  return styledClubName(match[`${side}LegendId`], match[`${side}Name`], false, publicClubCosmetics(match[`${side}Cosmetics`]))
}

function renderMatchEmbed(msgId: string, match: ChatSharedMatch): string {
  const awayKit = distinctKit(match.awayColor, match.homeColor)
  const scorerLine = match.goals.slice(0, 3).map((g) => `${g.minute} ${g.playerName}`).join(' · ')
  return `<button type="button" class="chat-embed chat-embed-match" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看战报 ${esc(match.homeName)} ${match.score.home}:${match.score.away} ${esc(match.awayName)}">
    <div class="chat-embed-match-meta">
      <span class="tag info">${esc(match.competition)}</span>
      <span class="muted small">xG ${match.stats.xg[0].toFixed(2)} - ${match.stats.xg[1].toFixed(2)} · 射门 ${match.stats.shots[0]}-${match.stats.shots[1]}</span>
    </div>
    <div class="chat-embed-scoreline">
      <span class="chat-embed-team">${crest({ ...publicClubCosmetics(match.homeCosmetics), name: match.homeName, color: match.homeColor }, 20)}<b>${sharedMatchTeamName(match, 'home')}</b></span>
      <span class="chat-embed-digits">${match.score.home} : ${match.score.away}${match.shootout ? `<small>点 ${match.shootout.home}:${match.shootout.away}</small>` : ''}</span>
      <span class="chat-embed-team away"><b>${sharedMatchTeamName(match, 'away')}</b>${crest({ ...publicClubCosmetics(match.awayCosmetics), name: match.awayName, color: awayKit }, 20)}</span>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">${scorerLine ? esc(`⚽ ${scorerLine}${match.goals.length > 3 ? ' …' : ''}`) : match.mvp ? esc(`最佳：${match.mvp.name}`) : '90 分钟激战'}</span>
      <span class="chat-embed-cta">查看战报 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderGoalEmbed(msgId: string, shared: ChatSharedGoalClip): string {
  const homeKit = sanitizeChatColor(shared.homeColor)
  const awayKit = distinctKit(sanitizeChatColor(shared.awayColor), homeKit)
  const g = shared.goal
  const scorerLine = `⚽ ${g.minute} ${g.playerName}${g.assistName ? `（${g.assistName} 助攻）` : ''}`
  return `<button type="button" class="chat-embed chat-embed-goal" data-action="chat-highlight-3d-goal" data-msg-id="${esc(msgId)}" aria-label="播放 3D 进球动画 ${esc(g.playerName)} ${esc(g.minute)}">
    <div class="chat-embed-match-meta">
      <span class="tag info">${esc(shared.competition)}</span>
      <span class="tag solid">🎬 3D 进球</span>
    </div>
    <div class="chat-embed-scoreline">
      <span class="chat-embed-team">${crest({ ...publicClubCosmetics(shared.homeCosmetics), name: shared.homeName, color: homeKit }, 20)}<b>${sharedMatchTeamName(shared, 'home')}</b></span>
      <span class="chat-embed-digits">${shared.scoreAfter.home} : ${shared.scoreAfter.away}</span>
      <span class="chat-embed-team away"><b>${sharedMatchTeamName(shared, 'away')}</b>${crest({ ...publicClubCosmetics(shared.awayCosmetics), name: shared.awayName, color: awayKit }, 20)}</span>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">${esc(scorerLine)}</span>
      <span class="chat-embed-cta">播放 3D 动画 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderFacilitiesEmbed(msgId: string, shared: ChatSharedFacilities): string {
  const chips = shared.items
    .map((item) => `<span class="chat-fac-chip${item.maxed ? ' is-max' : ''}"><span>${esc(FACILITY_SHORT_LABEL[item.id] ?? item.label)}</span><b>LV${item.level}</b></span>`)
    .join('')
  return `<button type="button" class="chat-embed chat-embed-facilities" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看俱乐部设施等级">
    <div class="chat-embed-match-meta">
      <span class="tag gold">${icon('stadium', 11)} 俱乐部设施</span>
      <span class="muted small num-text">总阶段 ${shared.totalStages}/${shared.maxTotalStages}${shared.maxedCount > 0 ? ` · ${shared.maxedCount} 座满级` : ''}</span>
    </div>
    <div class="chat-fac-chips">${chips}</div>
    <div class="chat-embed-foot">
      <span class="muted small">球迷 ${shared.fans.toLocaleString()} · 主场氛围 +${shared.homeAtmosphereAttrBonus}</span>
      <span class="chat-embed-cta">查看详情 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderBookEmbed(msgId: string, shared: ChatSharedBook): string {
  return `<button type="button" class="chat-embed chat-embed-book tier-${shared.tier}" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看技能书 ${esc(shared.label)}">
    <div class="chat-embed-card-top">
      <span class="chat-embed-book-art">${bookArt(shared.tier, 34, shared.label)}</span>
      <div class="chat-embed-card-main">
        <div class="chat-embed-card-name">${bookTitle(shared.label, shared.tier)}<span class="tag">${BOOK_CAT_LABEL[shared.category]}</span></div>
        <div class="chat-embed-book-eff">${esc(shared.effect)}</div>
      </div>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">${esc(shared.requirement || `${BOOK_TIER_NAME[shared.tier]}技能书`)}</span>
      <span class="chat-embed-cta">查看书页 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderBooksEmbed(msgId: string, shared: ChatSharedBooks): string {
  const preview = shared.featured.slice(0, 5)
    .map((b) => `<span class="tag skill-${b.tier}">${esc(b.label)}</span>`)
    .join('')
  const extra = Math.max(0, shared.total - 5)
  return `<button type="button" class="chat-embed chat-embed-books" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看技能书库">
    <div class="chat-embed-match-meta">
      <span class="tag solid">📚 技能书库 · ${shared.total} 本</span>
      <span class="chat-books-counts num-text"><b class="tier-rainbow-text">彩 ${shared.rainbow}</b> · <b class="tier-gold-text">金 ${shared.gold}</b> · <b class="tier-silver-text">银 ${shared.silver}</b></span>
    </div>
    <div class="chat-embed-skills">${preview}${extra > 0 ? `<span class="muted small">+${extra}</span>` : ''}</div>
    <div class="chat-embed-foot">
      <span class="muted small">点击浏览已收藏的稀有书目</span>
      <span class="chat-embed-cta">查看书库 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function summarizeTacticHighlights(shared: ChatSharedTactics): string {
  const picks: string[] = []
  for (const group of INSTRUCTION_GROUPS) {
    for (const field of group.fields) {
      const val = getInstructionField(shared.instructions, field.id)
      if (triOf(val) === 0) continue
      const opt = field.options.find((o) => o.value === val)
      if (opt) picks.push(`${field.label}:${opt.label}`)
    }
  }
  return picks.slice(0, 4).join(' · ') || '均衡中性部署'
}

function renderTacticsEmbed(msgId: string, shared: ChatSharedTactics): string {
  const title = shared.presetName ? `战术预设 · ${shared.presetName}` : '战术方案'
  const customSpotCount = Object.keys(shared.customPositions ?? {}).length
  return `<button type="button" class="chat-embed chat-embed-tactics" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看战术方案 ${esc(shared.formationLabel)}">
    <div class="chat-embed-match-meta">
      <span class="tag info">${icon('tactics', 11)} ${esc(title)}</span>
      <span class="chat-embed-pills">
        <span class="tag solid">${esc(shared.formationLabel)}</span>
        <span class="tag">${esc(shared.styleName)}${shared.styleAdjusted ? '·微调' : ''}</span>
      </span>
    </div>
    <div class="chat-embed-tactics-line">${esc(summarizeTacticHighlights(shared))}</div>
    <div class="chat-embed-foot">
      <span class="muted small">计划：${esc(shared.matchPlanName)}${customSpotCount > 0 ? ` · ${customSpotCount}处摆位` : ''} · 执行 ${shared.familiarityPct}%</span>
      <span class="chat-embed-cta">查看 / 导入 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderLineupEmbed(msgId: string, shared: ChatSharedLineup): string {
  const top3 = [...shared.starters]
    .sort((a, b) => b.ca - a.ca)
    .slice(0, 3)
    .map((s) => `<span class="chat-lineup-star">${posBadge(s.position)}<span>${esc(shortName(s.playerName))}</span><b class="num-text">${Math.round(s.ca)}</b></span>`)
    .join('')
  return `<button type="button" class="chat-embed chat-embed-lineup" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看首发阵容 ${esc(shared.formationLabel)}">
    <div class="chat-embed-match-meta">
      <span class="tag info">${icon('lineup', 11)} 首发十一人 · ${esc(shared.formationLabel)}</span>
      <span class="chat-embed-rank num-text">RANK <b>${shared.rating.toLocaleString()}</b></span>
    </div>
    <div class="chat-lineup-stars">${top3}</div>
    <div class="chat-embed-foot">
      <span class="muted small">${esc(shared.tierLabel)} · 均 CA ${shared.avgCa} · ${esc(shared.styleName)}</span>
      <span class="chat-embed-cta">查看阵型 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderHonorsEmbed(msgId: string, shared: ChatSharedHonors): string {
  const totalBonus = shared.cupCeilingBonus + shared.achCeilingBonus
  return `<button type="button" class="chat-embed chat-embed-honors" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看俱乐部荣誉名片">
    <div class="chat-embed-match-meta">
      <span class="tag gold">${icon('star', 11)} 俱乐部荣誉 · S${shared.seasonIndex}</span>
      <span class="muted small">${esc(shared.tierLabel)}${shared.leagueRank ? ` 第 ${shared.leagueRank} 名` : ''}</span>
    </div>
    <div class="chat-honors-strip num-text">
      <span><small>奖杯</small><b>${shared.trophyTotal}</b></span>
      <span><small>巅峰</small><b>${shared.peakCleared > shared.peakTotal ? `无尽 ${shared.peakCleared}` : `${shared.peakCleared}/${shared.peakTotal}`}</b></span>
      <span><small>传奇</small><b>${shared.legendWins}/${shared.legendTotal}</b></span>
      <span><small>成就</small><b>${shared.achUnlocked}/${shared.achTotal}</b></span>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">RANK ${shared.rating.toLocaleString()}${totalBonus > 0 ? ` · 上限加成 +${totalBonus}` : ''}</span>
      <span class="chat-embed-cta">查看荣誉 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderAchievementEmbed(msgId: string, shared: ChatSharedAchievement): string {
  return `<button type="button" class="chat-embed chat-embed-achievement" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看成就 ${esc(shared.title)}">
    <div class="chat-embed-card-top">
      ${achievementBadgeArt(shared.badge, 38)}
      <div class="chat-embed-card-main">
        <div class="chat-embed-card-name"><b>${esc(shared.title)}</b>${tag('成就', 'gold')}</div>
        <div class="chat-embed-card-sub num-text">最高纪录 ${esc(formatAchievementValue(shared.best, shared.unit, shared.recordLowerBound))}</div>
      </div>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">${esc(shared.desc)}</span>
      <span class="chat-embed-cta">查看成就 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderYouthEmbed(msgId: string, shared: ChatSharedYouth): string {
  const pos = DETAILED_TO_POSITION[shared.position] ?? 'CM'
  return `<button type="button" class="chat-embed chat-embed-youth${shared.tier === 'genius' ? ' is-genius' : ''}" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看青训小妖 ${esc(shared.playerName)}">
    <div class="chat-embed-card-top">
      ${playerPortrait({ id: shared.playerId, name: shared.playerName, country: shared.country, age: shared.age, positions: { [pos]: 100 } }, 38, { youth: true })}
      <div class="chat-embed-card-main">
        <div class="chat-embed-card-name">${posBadge(pos)}<b>${esc(shared.playerName)}</b>${tag(shared.tierLabel, shared.tier === 'genius' ? 'gold' : 'info')}</div>
        <div class="chat-embed-card-sub"><span>${shared.age}岁</span><span>· ${esc(shared.positionLabel)}</span><span>· ${esc(shared.country)}</span></div>
      </div>
      <div class="chat-embed-youth-stars">
        <div><small>当前</small>${starRating(shared.currentStars, '当前能力')}</div>
        <div><small>潜力</small>${starRating(shared.potentialStars, '潜力')}</div>
      </div>
    </div>
    <div class="chat-embed-foot">
      <span class="muted small">${shared.calledUp ? '临时征召中' : shared.completed ? '已毕业' : '在营培养中'} · ${esc(shared.focusLabel)}</span>
      <span class="chat-embed-cta">查看小妖 ${icon('right', 11)}</span>
    </div>
  </button>`
}

const performancePeriodLabel = (share: ChatSharedPerformance): string => share.period === 'season' ? `第 ${share.seasonIndex} 赛季` : '生涯'
const performanceCompetitionLabel = (share: ChatSharedPerformance): string => share.competition === 'league' ? '联赛' : share.competition === 'cup' ? '赛季杯赛' : '全部正式赛'
const performanceValue = (value: number | null, digits = 0): string => value === null || !Number.isFinite(value) ? '—' : value.toFixed(digits)

function renderPerformanceEmbed(msgId: string, shared: ChatSharedPerformance): string {
  const t = shared.totals
  const values = shared.isGk ? `扑救 ${performanceValue(t.saves)} · 失球 ${performanceValue(t.goalsConceded)}` : `进球 ${performanceValue(t.goals)} · 助攻 ${performanceValue(t.assists)}`
  return `<button type="button" class="chat-embed" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看 ${esc(shared.playerName)} 的球员数据">
    <div class="chat-embed-card-top"><div class="chat-embed-card-main"><div class="chat-embed-card-name"><b>${esc(shared.playerName)}</b>${tag('球员数据', 'info')}</div>
    <div class="chat-embed-card-sub">${esc(performancePeriodLabel(shared))} · ${esc(performanceCompetitionLabel(shared))}</div></div></div>
    <div class="chat-embed-foot"><span>出场 ${t.appearances} · ${esc(values)}</span><span class="chat-embed-cta">查看数据 ${icon('right', 11)}</span></div>
  </button>`
}

function renderPeakEmbed(msgId: string, share: ChatSharedPeak): string {
  const statusLabel = share.status === 'cleared' ? '已通关'
    : share.status === 'failed' ? '本关未通关'
      : share.status === 'playing' ? '挑战中'
        : '尚未挑战'
  const progress = share.highestCleared > PEAK_STAGE_COUNT
    ? `最高通关 ${share.highestCleared} 关（无尽之路）`
    : `最高通关 ${share.highestCleared} / ${PEAK_STAGE_COUNT}`
  return `<button type="button" class="chat-embed chat-embed-peak" data-chat-msg="${esc(msgId)}">
    <span class="chat-embed-head"><b>${share.endless ? '无尽之路' : '巅峰之路'} · 第 ${share.stage} 关</b><span class="chat-embed-tag">${esc(statusLabel)}</span></span>
    <span class="chat-embed-body">${progress} · 最高挑战 ${share.highestChallenged} 关</span>
    <span class="chat-embed-body">对手 ${esc(share.opponentName)} · ${esc(share.opponentFormation)}${share.environment ? ` · ${esc(share.environment)}` : ''}</span>
    <div class="chat-embed-foot"><span>${share.lastScore ? `最近比分 ${share.lastScore.home}:${share.lastScore.away}` : '暂无本关战报'}</span><span class="chat-embed-cta">查看挑战页 ${icon('right', 11)}</span></div>
  </button>`
}

function renderBestXIEmbed(msgId: string, shared: ChatSharedBestXI): string {
  const mvpId = resolveDailyBestXIMvpId(shared)
  const mvp = (mvpId ? shared.players.find((p) => p.playerId === mvpId) : undefined) ?? shared.players[0]
  const topOthers = [...shared.players]
    .filter((p) => p.playerId !== mvp?.playerId)
    .sort((a, b) => b.rating - a.rating || (b.goals + b.assists) - (a.goals + a.assists))
    .slice(0, 2)
  const highlightList = [mvp, ...topOthers].filter((item): item is NonNullable<typeof item> => !!item)
  const chips = highlightList
    .map((p) => `<span class="chat-lineup-star${p.playerId === mvp?.playerId ? ' is-mvp' : ''}">${posBadge(p.position)}<span>${esc(shortName(p.playerName))}</span><small class="muted">${esc(p.clubName)}</small><b class="num-text">${p.rating.toFixed(1)}</b></span>`)
    .join('')
  const rounds = formatDailyBestXIRounds(shared.rounds)
  return `<button type="button" class="chat-embed chat-embed-best-xi" data-action="chat-preview-msg" data-msg-id="${esc(msgId)}" aria-label="查看${esc(shared.tierLabel)}每日最佳阵容">
    <div class="chat-embed-match-meta">
      <span class="tag gold">${icon('star', 11)} ${esc(shared.tierLabel)}每日最佳 · ${esc(shared.formationId)}</span>
      <span class="chat-embed-rank num-text">均分 <b>${shared.avgRating.toFixed(1)}</b></span>
    </div>
    <div class="chat-lineup-stars">${chips}</div>
    <div class="chat-embed-foot">
      <span class="muted small">${esc(shared.dateLabel)} · S${shared.seasonIndex}${rounds ? ` ${esc(rounds)}` : ''}${shared.ownCount > 0 ? ` · 分享队 ${shared.ownCount} 人入选` : ''}</span>
      <span class="chat-embed-cta">查看阵容图 ${icon('right', 11)}</span>
    </div>
  </button>`
}

function renderAttachmentEmbed(msgId: string, share: ChatAttachment): string {
  switch (share.kind) {
    case 'card': return renderCardEmbed(msgId, share)
    case 'match': return renderMatchEmbed(msgId, share)
    case 'goal': return renderGoalEmbed(msgId, share)
    case 'facilities': return renderFacilitiesEmbed(msgId, share)
    case 'book': return renderBookEmbed(msgId, share)
    case 'books': return renderBooksEmbed(msgId, share)
    case 'tactics': return renderTacticsEmbed(msgId, share)
    case 'lineup': return renderLineupEmbed(msgId, share)
    case 'honors': return renderHonorsEmbed(msgId, share)
    case 'achievement': return renderAchievementEmbed(msgId, share)
    case 'youth': return renderYouthEmbed(msgId, share)
    case 'performance': return renderPerformanceEmbed(msgId, share)
    case 'peak': return renderPeakEmbed(msgId, share)
    case 'best-xi': return renderBestXIEmbed(msgId, share)
  }
}

const ASSISTANT_LINK = /\[\[(nav:[a-z]+|club:[A-Za-z0-9_-]+)\|([^\[\]\n]{1,24})\]\]/gu
export const CHAT_ASSISTANT_PREVIEW_CHARS = 200

/** 按显示字符而不是内部链接标记计数；被截断的链接只显示已保留的文字。 */
function assistantPreview(text: string): { text: string; truncated: boolean } {
  const displayText = text.replace(ASSISTANT_LINK, '$2')
  if ([...displayText].length <= CHAT_ASSISTANT_PREVIEW_CHARS) return { text, truncated: false }
  let out = '', start = 0, remaining = CHAT_ASSISTANT_PREVIEW_CHARS
  const appendPlain = (value: string) => {
    const chars = [...value]
    out += chars.slice(0, remaining).join('')
    remaining -= Math.min(chars.length, remaining)
  }
  for (const match of text.matchAll(ASSISTANT_LINK)) {
    appendPlain(text.slice(start, match.index))
    if (remaining <= 0) break
    const label = [...match[2]]
    if (label.length <= remaining) { out += match[0]; remaining -= label.length }
    else { out += label.slice(0, remaining).join(''); remaining = 0 }
    start = match.index + match[0].length
    if (remaining <= 0) break
  }
  if (remaining > 0) appendPlain(text.slice(start))
  return { text: out, truncated: true }
}

function assistantBody(msg: ChatMessage): { prefix: string; body: string } {
  const label = msg.mentions?.[0]?.clubName ? `@${msg.mentions[0].clubName}` : ''
  return label && msg.text.startsWith(`${label} `)
    ? { prefix: `${label} `, body: msg.text.slice(label.length + 1) }
    : { prefix: '', body: msg.text }
}

/** 小助手消息里由服务端生成的站内跳转链接；其他消息按纯文本转义。 */
function renderAssistantLinks(text: string): string {
  let html = ''
  let start = 0
  for (const match of text.matchAll(ASSISTANT_LINK)) {
    const [kind, id] = match[1].split(':')
    html += esc(text.slice(start, match.index))
      + (kind === 'nav'
        ? `<button type="button" class="link chat-nav" data-nav="${esc(id)}">${esc(match[2])}</button>`
        : `<button type="button" class="link chat-club" data-club-open="${esc(id)}" title="查看球队名单">${esc(match[2])}</button>`)
    start = match.index + match[0].length
  }
  return html + esc(text.slice(start))
}

function renderChatText(msg: ChatMessage, me?: string): string {
  if (msg.accountId === CHAT_ASSISTANT_ID) {
    const target = msg.mentions?.[0]
    const label = target?.clubName ? `@${target.clubName}` : ''
    const rest = target?.clubName && msg.text.startsWith(`${label} `) ? msg.text.slice(label.length + 1) : msg.text
    return rest !== msg.text
      ? `<b class="chat-mention ${target!.accountId === me ? 'is-me' : ''}">${esc(label)}</b> ${renderAssistantLinks(rest)}`
      : renderAssistantLinks(rest)
  }
  if (!msg.mentions?.length) return esc(msg.text)
  const resolved = new Map(msg.mentions.flatMap(mention => mention.clubName ? [[mention.clubName, mention.accountId] as const] : []))
  let html = ''
  let start = 0
  for (const token of matchChatMentionNames(msg.text, [...resolved.keys()])) {
    const id = resolved.get(token.name)
    html += esc(msg.text.slice(start, token.start))
      + `<b class="chat-mention ${id === me ? 'is-me' : ''}">@${esc(token.name)}</b>`
    start = token.end
  }
  return html + esc(msg.text.slice(start))
}

function renderMentionPicker(): string {
  const query = ui.chatMentionQuery
  if (query === null) return ''
  const key = clubNameKey(query)
  const recent = [...chatState.messages].reverse().filter(m => m.accountId !== onlineState.user?.id && m.accountId !== CHAT_ASSISTANT_ID && !isSuperAiChatAccount(m.accountId)).map(m => m.clubName)
  const candidates = [...new Map([...recent, ...chatState.mentionClubs, CHAT_ASSISTANT_NAME]
    .filter(name => isChatClubMentionName(name) && clubNameKey(name).startsWith(key))
    .map(name => [clubNameKey(name), name])).values()]
  if (candidates.includes(CHAT_ASSISTANT_NAME)) candidates.splice(0, 0, ...candidates.splice(candidates.indexOf(CHAT_ASSISTANT_NAME), 1))
  return `<div class="chat-mentions" role="group" aria-label="提及球队">
    ${candidates.length ? candidates.slice(0, CHAT_MENTION_SUGGESTIONS).map(name => `<button type="button" class="btn small ghost" data-action="chat-mention" data-mention="${esc(name)}">@${esc(name)}${name === CHAT_ASSISTANT_NAME ? ' · 官方' : ''}</button>`).join('') : '<span class="muted small">输入球队名查找</span>'}
  </div>`
}

/** 超级AI 发言的头像：🤖 + 俱乐部主色的全息光环。 */
function superAiChatAvatar(clubName: string): string {
  return `<span class="super-ai-avatar" role="img" aria-label="${esc(SUPER_AI_NAME)} · ${esc(clubName)}"><span aria-hidden="true">${SUPER_AI_MARK}</span></span>`
}

function shouldShowCaption(msg: ChatMessage): boolean {
  if (!msg.share) return true
  return !isDefaultShareText(msg.text)
}

export function renderChatDrawer(): string {
  if (!ui.chatOpen) return ''
  const online = isOnlineMode()
  const now = serverNow()
  const me = onlineState.user?.id
  const messages = chatState.messages
  const hasCards = (cardsOf(game).length ?? 0) > 0
  const hasMatches = ((game?.matchHistory?.length ?? 0) + (game?.challengeHistory?.length ?? 0)) > 0
  const hasBooks = (game?.legendBooks?.length ?? 0) > 0
  const hasLineup = (game?.lineup?.starters?.length ?? 0) > 0
  const bestXISource = (online ? publicWorld?.dailyBestXI : undefined) ?? game?.world?.dailyBestXI
  const hasBestXI = !!bestXISource && (['champions', 'division1', 'division2'] as const).some((t) => (bestXISource[t]?.players?.length ?? 0) > 0)
  const pending = ui.chatPendingShare
  const coaches = (game?.world?.clubs ?? []).filter(c => onlineState.clubCoaches?.[c.id] === 'superAi')

  const body = !online
    ? `<div class="chat-offline">
        <p>全服聊天仅在联机世界开放，登录或注册后即可与全服执教教练实时交流战术、晒角色卡名片、设施、技能书、首发阵容与精彩战报。</p>
        <button class="btn primary" data-action="chat-login">${icon('user', 14)}<span>登录 / 注册联机账号</span></button>
      </div>`
    : `<div id="chat-messages" class="chat-messages" data-key="chat-messages">
        ${messages.length === 0
          ? '<div class="chat-empty">暂时还没有人发言，晒出一张得意角色卡、战术或设施进度打个招呼吧！</div>'
          : messages.map((msg) => {
              const mine = msg.accountId === me
              const assistant = msg.accountId === CHAT_ASSISTANT_ID
              const superAi = isSuperAiChatAccount(msg.accountId)
              const mentioned = msg.mentions?.some(m => m.accountId === me)
              const color = sanitizeChatColor(msg.clubColor)
              const cosmetics = mine ? publicClubCosmetics(game.cosmetics) : currentChatCosmetics(msg.clubId, msg)
              const clubNode = msg.clubId
                ? `<button class="link chat-club" data-club-open="${esc(msg.clubId)}" title="查看球队名单">${styledClubName(msg.clubId, msg.clubName, mine, cosmetics)}</button>${clubTitleBadge(cosmetics)}`
                : `<b class="chat-club-plain">${styledClubName(undefined, msg.clubName, mine, cosmetics)}</b>`
              const superAiLabel = superAi ? superAiTag(SUPER_AI_NAME, msg.clubId) : ''
              const embed = msg.share ? renderAttachmentEmbed(msg.id, msg.share) : ''
              const entities = assistant && msg.entityCards?.length ? `<div class="chat-entity-list">${msg.entityCards.map(renderPublicEntityCard).join('')}</div>` : ''
              const parts = assistant ? assistantBody(msg) : undefined
              const preview = parts ? assistantPreview(parts.body) : undefined
              const shown = preview?.truncated ? { ...msg, text: parts!.prefix + preview.text } : msg
              const more = preview?.truncated ? `… <button type="button" class="link chat-assistant-more" data-action="chat-assistant-detail" data-msg-id="${esc(msg.id)}">显示详情</button>` : ''
              return `<div class="chat-msg ${mine ? 'mine' : ''} ${mentioned && !mine ? 'is-mentioned' : ''}${superAi ? ' chat-msg--super-ai' : ''}" data-key="${esc(msg.id)}"${superAi ? ` style="--sai-club:${esc(color)}"` : ''}>
                ${superAi ? superAiChatAvatar(msg.clubName) : crest({ name: msg.clubName, color, ...cosmetics }, 26)}
                <div class="chat-msg-body">
                  <div class="chat-msg-meta">
                    ${assistant ? '' : clubNode}
                    ${superAiLabel}
                    ${assistant
                      ? `<button type="button" class="link chat-user" data-action="chat-mention" data-mention="${esc(CHAT_ASSISTANT_NAME)}" title="向小助手提问">@${esc(CHAT_ASSISTANT_NAME)}</button>`
                      : !mine && !superAi && isChatClubMentionName(msg.clubName)
                        ? `<button type="button" class="link chat-user" data-action="chat-mention" data-mention="${esc(msg.clubName)}" title="提及这支球队">@${esc(msg.clubName)}</button>`
                        : ''}
                    ${assistant ? '<span class="tag">官方</span>' : ''}
                    ${mine ? '<span class="chat-mine-tag">我</span>' : ''}
                    <time class="chat-time num-text">${esc(formatChatTime(msg.at, now))}</time>
                  </div>
                  ${shouldShowCaption(msg) ? `<p class="chat-text${assistant ? ' chat-text--assistant' : ''}${superAi ? ' chat-text--super-ai' : ''}">${renderChatText(shown, me)}${more}</p>` : ''}
                  ${embed}
                  ${entities}
                </div>
              </div>`
            }).join('')}
      </div>
      <div class="chat-feedback">
        ${ui.chatError ? `<div class="chat-error" role="alert">${icon('alert', 13)}<span>${esc(ui.chatError)}</span></div>` : ''}
        ${ui.chatNotice ? `<div class="chat-notice" role="status">${esc(ui.chatNotice)}</div>` : ''}
      </div>
      <div class="chat-share-bar">
        ${coaches.length ? `<div class="chat-super-coaches" role="group" aria-label="快捷提及超级AI">
          <span>${SUPER_AI_MARK} 超级AI</span>
          ${coaches.map(c => `<button type="button" class="btn small chat-super-mention" data-action="chat-mention" data-mention="${esc(c.name)}" title="再次 @ 同一支球队可接着聊，回复公开可见" ${chatState.sending ? 'disabled' : ''}>@${esc(c.name)}</button>`).join('')}
        </div>` : ''}
        ${pending
          ? `<div class="chat-pending-pill">
              <span class="tag solid">${pendingKindLabel(pending.kind)}</span>
              <span class="chat-pending-label">${esc(pending.label)}</span>
              <button type="button" class="btn small ghost chat-pending-clear" data-action="chat-clear-share" aria-label="移除待发送卡片">${icon('close', 12)}</button>
            </div>`
          : `<div class="chat-quick-actions">
              <button type="button" class="btn small ghost" data-action="chat-pick-best-card" ${hasCards ? '' : 'disabled title="库存里还没有已培养的角色卡"'}>${icon('cards', 12)}最强卡</button>
              <button type="button" class="btn small ghost" data-action="chat-pick-last-match" ${hasMatches ? '' : 'disabled title="还没有比赛记录"'}>${icon('review', 12)}战报</button>
              <button type="button" class="btn small ghost" data-action="chat-share-lineup" ${hasLineup ? '' : 'disabled title="还没有排好首发阵容"'}>${icon('lineup', 12)}首发</button>
              <button type="button" class="btn small ghost" data-action="chat-share-tactics">${icon('tactics', 12)}战术</button>
              <button type="button" class="btn small ghost" data-action="chat-share-facilities">${icon('stadium', 12)}设施</button>
              <button type="button" class="btn small ghost" data-action="chat-share-books" ${hasBooks ? '' : 'disabled title="书库里还没有技能书"'}>${icon('badge', 12)}书库</button>
              <button type="button" class="btn small ghost" data-action="chat-share-honors">${icon('star', 12)}荣誉</button>
              <button type="button" class="btn small ghost" data-action="chat-pick-best-xi" ${hasBestXI ? '' : 'disabled title="每日 22:30 公布最佳阵容"'}>${icon('star', 12)}最佳阵</button>
            </div>`}
      </div>
      <div class="chat-mention-slot">${renderMentionPicker()}</div>
      <div class="chat-composer">
        <button type="button" class="btn ghost chat-at-btn" data-action="chat-mention" aria-label="提及球队" ${chatState.sending ? 'disabled' : ''}>@</button>
        <button type="button" class="btn chat-ask-btn" data-action="chat-mention" data-mention="${esc(CHAT_ASSISTANT_NAME)}" title="点击插入提及；可附球员卡、战报或首发请小助手分析" ${chatState.sending ? 'disabled' : ''}>@${esc(CHAT_ASSISTANT_NAME)}</button>
        <input id="chat-input" type="text" maxlength="${CHAT_MAX_LENGTH}" placeholder="${pending?.kind === 'card' ? '直接发送分享，或点 @小助手 分析这张卡…' : pending ? '配一句留言（留空也可直接发送）…' : `输入消息或 @ 球队（最多 ${CHAT_MAX_LENGTH} 字）…`}" autocomplete="off" ${chatState.sending ? 'disabled' : ''}>
        <button class="btn primary chat-send-btn" data-action="chat-send" ${chatState.sending ? 'disabled' : ''}>${icon('send', 14)}<span>${chatState.sending ? '发送中' : '发送'}</span></button>
      </div>`

  return `<div class="chat-backdrop" data-action="chat-close">
    <aside class="chat-drawer" data-stop="true" role="dialog" aria-modal="true" aria-label="全服聊天">
      <header class="chat-head">
        <div class="chat-title">
          ${icon('chat', 16)}
          <b>全服聊天</b>
          <span class="tag">${online ? `${messages.length} / ${CHAT_HISTORY_LIMIT}` : '仅联机'}</span>
        </div>
        <button class="modal-close chat-close" data-action="chat-close" aria-label="关闭全服聊天">${icon('close', 16)}</button>
      </header>
      <div class="chat-sub">全服执教教练实时频道 · ${online ? `可 @ 玩家，或 @${CHAT_ASSISTANT_NAME} 公开提问；附战术卡只评方案；复盘可附战报或直接问最近一场。回答对全服公开` : '登录后可发言与分享'}</div>
      ${body}
    </aside>
  </div>`
}

function renderSharedCardModalBody(msg: ChatMessage, card: ChatSharedCard): string {
  const isGk = (card.positions.GK ?? 0) > 0
  const pos = primaryPosition({ positions: card.positions })
  const keys = mainAttrsFor(isGk)
  const routeText = card.routeId && ROUTE_LABELS[card.routeId] ? ROUTE_LABELS[card.routeId] : '未选路线'
  const posChips = POSITIONS
    .filter((p) => (card.positions[p] ?? 0) > 0)
    .sort((a, b) => (card.positions[b] ?? 0) - (card.positions[a] ?? 0))
    .map((p) => `<span class="tag">${esc(positionLabel(p))} ${Math.round(card.positions[p])}</span>`)
    .join('')
  const attrRows = keys.map((k) => {
    const raw = card.attrs[k] ?? 0
    const val = Math.round(raw)
    return `<div class="share-attr-row">
      <span class="share-attr-name">${esc(ATTR_META[k].label)}</span>
      ${attrBarHtml('share-attr-bar', k, raw, isGk, 4)}
      <span class="num">${attrHeat(val)}</span>
    </div>`
  }).join('')

  return `
    <div class="share-modal-head">
      ${playerPortrait({ id: card.playerId, name: card.playerName, country: card.country ?? '英格兰', age: card.age ?? 22, positions: card.positions }, 56)}
      ${posBadge(pos)}
      <div class="share-modal-title">
        <h1>${esc(card.playerName)} <small>${esc(card.cardTitle)}</small></h1>
        <p class="hint">来自 ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 16)} <b>${styledClubName(msg.clubId, msg.clubName, false, msg)}</b> ${clubTitleBadge(msg)}（@${esc(msg.username)}） · 路线：${esc(routeText)}${card.country ? ` · ${esc(card.country)}` : ''}${card.age ? ` · ${card.age}岁` : ''}</p>
      </div>
      <div class="share-modal-ca"><small>当前 CA</small>${caHeat(card.ca, 1)}</div>
    </div>
    <div class="share-card-grid">
      <div class="share-radar-box">
        ${attributeRadar({ attrs: card.attrs, positions: card.positions }, undefined, 200)}
      </div>
      <div class="share-attrs-box">
        ${attrRows}
      </div>
    </div>
    <div class="share-card-sec">
      <h3>擅长位置</h3>
      <div class="tag-row">${posChips || '<span class="muted small">—</span>'}</div>
    </div>
    ${card.routeId && ROUTE_LABELS[card.routeId] ? `<div class="share-card-sec">
      <h3>球风烙印 <small class="muted">（随卡生效 · 不占技能槽）</small></h3>
      <div class="tag-row"><span class="tag info">烙印 · ${esc(ROUTE_LABELS[card.routeId])}</span><span class="muted small">${esc(ROUTE_EFFECT_DESC[card.routeId])}</span></div>
    </div>` : ''}
    <div class="share-card-sec">
      <h3>实战技能 <small class="muted">（悬停查看效果）</small></h3>
      ${skillGroups(card)}
    </div>`
}

function renderSharedMatchModalBody(msg: ChatMessage, match: ChatSharedMatch): string {
  const homeKit = sanitizeChatColor(match.homeColor)
  const awayKit = distinctKit(sanitizeChatColor(match.awayColor), homeKit)
  const canOpenOwnReview = [...(game?.matchHistory ?? []), ...(game?.challengeHistory ?? [])].some((r) => r.id === match.recordId)
  const goalItems = match.goals.map((g, idx) => `<div class="share-goal-row ${g.side}">
      <span class="share-goal-min num-text">${esc(g.minute)}</span>
      <b>${esc(g.playerName)}</b>
      ${g.assistName ? `<small class="muted">（${esc(g.assistName)} 助攻）</small>` : ''}
      <span class="tag">${sharedMatchTeamName(match, g.side)}</span>
      <button type="button" class="btn small ghost share-goal-3d" data-action="chat-highlight-3d" data-msg-id="${esc(msg.id)}" data-goal-index="${idx}" title="3D 重演此粒进球">🎬 3D</button>
    </div>`).join('')
  const hlItems = match.highlights.map((h) => `<span class="hl-chip is-static"><span class="hl-chip-badge">${esc(h.badge)}</span><span>${esc(h.shortLabel)}</span></span>`).join('')
  const sharedPlayers = match.players ?? []
  const renderSharedPlayersCol = (side: 'home' | 'away') => {
    const list = sharedPlayers.filter((p) => p.side === side)
    if (list.length === 0) return ''
    const swatch = side === 'home' ? 'cmp-swatch-home' : 'cmp-swatch-away'
    return `<div class="share-match-players-col">
      <div class="share-match-players-head"><i class="swatch ${swatch}"></i><span>${sharedMatchTeamName(match, side)}</span></div>
      <div class="share-match-players-list">
        ${list.map((p) => `<div class="share-player-row">
          ${matchRatingBadge(p.rating, { compact: true })}
          <div class="share-player-info">
            <div class="share-player-top">${matchPositionBadge(p.position)}<b>${esc(p.name)}</b><span class="pr-min">${Math.round(p.minutes)}'</span></div>
            <div class="share-player-brief">${esc(p.brief)}</div>
          </div>
        </div>`).join('')}
      </div>
    </div>`
  }
  const playersSec = sharedPlayers.length > 0
    ? `<div class="share-card-sec" style="--home:${esc(homeKit)};--away:${esc(awayKit)}">
        <h3>球员评分与简要数据</h3>
        <div class="share-match-players">
          ${renderSharedPlayersCol('home')}
          ${renderSharedPlayersCol('away')}
        </div>
      </div>`
    : ''

  return `
    <div class="share-match-top">
      <span class="tag info">${esc(match.competition)}</span>
      <span class="muted small">由 @${esc(msg.username)}（${styledClubName(msg.clubId, msg.clubName, false, msg)}）分享</span>
    </div>
    <section class="report-score share-match-score" style="--home:${esc(homeKit)};--away:${esc(awayKit)}">
      <span class="share-team-col home">${crest({ ...publicClubCosmetics(match.homeCosmetics), name: match.homeName, color: homeKit }, 30)}<b>${sharedMatchTeamName(match, 'home')}</b></span>
      <div class="report-digits">
        <b>${match.score.home} : ${match.score.away}</b>
        ${match.shootout ? `<small>点球 ${match.shootout.home}:${match.shootout.away}</small>` : ''}
      </div>
      <span class="share-team-col away"><b>${sharedMatchTeamName(match, 'away')}</b>${crest({ ...publicClubCosmetics(match.awayCosmetics), name: match.awayName, color: awayKit }, 30)}</span>
    </section>
    ${match.mvp ? `<div class="banner gold share-mvp-bar">${icon('star', 15)}<b>本场最佳：${esc(match.mvp.name)}</b><span>${esc(match.mvp.line)}</span></div>` : ''}
    <div class="share-match-cols" style="--home:${esc(homeKit)};--away:${esc(awayKit)}">
      <div class="share-card-sec">
        <h3>核心统计对比</h3>
        <div class="cmp-head"><span><i class="swatch cmp-swatch-home"></i>${sharedMatchTeamName(match, 'home')}</span><span>${sharedMatchTeamName(match, 'away')}<i class="swatch cmp-swatch-away"></i></span></div>
        ${compareRow('控球率', match.stats.possession[0], match.stats.possession[1], `${match.stats.possession[0]}%`, `${match.stats.possession[1]}%`)}
        ${compareRow('射门', match.stats.shots[0], match.stats.shots[1])}
        ${compareRow('射正', match.stats.shotsOnTarget[0], match.stats.shotsOnTarget[1])}
        ${compareRow('预期进球 xG', match.stats.xg[0], match.stats.xg[1], match.stats.xg[0].toFixed(2), match.stats.xg[1].toFixed(2))}
      </div>
      <div class="share-card-sec">
        <h3>进球时间线</h3>
        ${goalItems ? `<div class="share-goal-list">${goalItems}</div>` : '<p class="muted small">本场常规时间互交白卷。</p>'}
      </div>
    </div>
    ${playersSec}
    ${hlItems ? `<div class="share-card-sec"><h3>关键高光时刻</h3><div class="rp-hl-chips">${hlItems}</div></div>` : ''}
    <div class="share-modal-foot">
      <button type="button" class="btn hl3d-entry-btn" data-action="chat-highlight-3d" data-msg-id="${esc(msg.id)}" title="按战报坐标合成半场禁区 3D 进球重演">🎬 3D 进球剧场</button>
      ${canOpenOwnReview ? `<button type="button" class="btn primary" data-action="chat-open-own-review" data-record="${esc(match.recordId)}">${icon('play', 14)}打开完整复盘 / 2D 重看</button>` : ''}
    </div>`
}

function renderSharedFacilitiesModalBody(msg: ChatMessage, shared: ChatSharedFacilities): string {
  const rows = shared.items.map((item) => {
    const pct = Math.max(4, Math.min(100, (item.stage / item.maxStage) * 100))
    return `<div class="share-fac-row${item.maxed ? ' is-max' : ''}">
      <span class="share-fac-name">${icon(FACILITY_ICONS[item.id] ?? 'club', 14)}<b>${esc(item.label)}</b></span>
      <span class="share-attr-bar"><i style="width:${pct.toFixed(1)}%"></i></span>
      <span class="share-fac-lv num-text"><b>LV${item.level}</b> <small class="muted">${item.stageInLevel}/5 · ${item.stage}/${item.maxStage}</small></span>
    </div>`
  }).join('')

  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 46)}
      <div class="share-modal-title">
        <h1>${styledClubName(msg.clubId, msg.clubName, false, msg)} ${clubTitleBadge(msg)} <small>俱乐部设施</small></h1>
        <p class="hint">由 @${esc(msg.username)} 分享 · 第 ${shared.seasonIndex} 赛季 · ${esc(shared.tierLabel)}</p>
      </div>
      <div class="share-modal-ca"><small>总阶段</small><b class="num-text share-big-num">${shared.totalStages}<small>/${shared.maxTotalStages}</small></b></div>
    </div>
    <div class="share-kpi-strip">
      <div class="share-kpi"><span>球迷规模</span><b class="num-text">${shared.fans.toLocaleString()}</b></div>
      <div class="share-kpi"><span>满级设施</span><b class="num-text">${shared.maxedCount} / ${shared.items.length}</b></div>
      <div class="share-kpi"><span>主场氛围</span><b class="num-text">+${shared.homeAtmosphereAttrBonus} 主属性</b></div>
      <div class="share-kpi"><span>商业工资帽加成</span><b class="num-text">+${shared.commercialWageBonus.toLocaleString()}/轮</b></div>
    </div>
    <div class="share-card-sec">
      <h3>设施等级进度</h3>
      <div class="share-fac-list">${rows}</div>
    </div>`
}

function renderSharedBookModalBody(msg: ChatMessage, shared: ChatSharedBook): string {
  return `
    <div class="share-modal-head">
      <span class="share-book-art-lg">${bookArt(shared.tier, 54, shared.label)}</span>
      <div class="share-modal-title">
        <h1>${bookTitle(shared.label, shared.tier)}</h1>
        <p class="hint">由 ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 16)} <b>${styledClubName(msg.clubId, msg.clubName, false, msg)}</b> ${clubTitleBadge(msg)}（@${esc(msg.username)}）分享 · ${BOOK_TIER_NAME[shared.tier]}技能书 · ${BOOK_CAT_LABEL[shared.category]}</p>
      </div>
    </div>
    <div class="share-book-effect-box tier-${shared.tier}">
      <span class="muted small">${BOOK_TIER_NAME[shared.tier]}档位效果</span>
      <p>${esc(shared.effect)}</p>
    </div>
    <div class="share-card-sec">
      <h3>技能说明</h3>
      <p class="muted small">${esc(shared.desc)}</p>
    </div>
    <div class="share-card-sec">
      <h3>学习条件 / 携带规则</h3>
      <div class="tag-row"><span class="tag info">${esc(shared.requirement || '无额外属性门槛')}</span></div>
    </div>`
}

function renderSharedBooksModalBody(msg: ChatMessage, shared: ChatSharedBooks): string {
  const items = shared.featured.map((b) => `<div class="share-books-cell tier-${b.tier}">
      ${bookArt(b.tier, 26, b.label)}
      <div class="share-books-cell-main">
        ${bookTitle(b.label, b.tier)}
        <small class="muted">${BOOK_CAT_LABEL[b.category]}</small>
      </div>
    </div>`).join('')
  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 46)}
      <div class="share-modal-title">
        <h1>${styledClubName(msg.clubId, msg.clubName, false, msg)} ${clubTitleBadge(msg)} <small>技能书库</small></h1>
        <p class="hint">由 @${esc(msg.username)} 分享 · 永久保留、培养期不消耗</p>
      </div>
      <div class="share-modal-ca"><small>总藏书</small><b class="num-text share-big-num">${shared.total} 本</b></div>
    </div>
    <div class="share-kpi-strip share-kpi-strip-3">
      <div class="share-kpi"><span class="tier-rainbow-text">彩虹书</span><b class="num-text">${shared.rainbow}</b></div>
      <div class="share-kpi"><span class="tier-gold-text">金色书</span><b class="num-text">${shared.gold}</b></div>
      <div class="share-kpi"><span class="tier-silver-text">银色书</span><b class="num-text">${shared.silver}</b></div>
    </div>
    <div class="share-card-sec">
      <h3>馆藏精选 ${shared.total > shared.featured.length ? `<small class="muted">（按稀有度展示前 ${shared.featured.length} / ${shared.total} 本）</small>` : ''}</h3>
      <div class="share-books-grid">${items}</div>
    </div>`
}

function renderSharedTacticsModalBody(msg: ChatMessage, shared: ChatSharedTactics): string {
  const color = sanitizeChatColor(msg.clubColor)
  const customSpotCount = Object.keys(shared.customPositions ?? {}).length
  const pitchDots = shared.slots.map((slot) => {
    const spot = boardSpot(slot.x, slot.y)
    return `<div class="share-pitch-dot" style="left:${spot.left}%;top:${spot.top}%">
      <span class="share-pitch-circle" style="--dot:${esc(color)}">${esc(slot.position)}</span>
      <span class="share-pitch-label"><b>${esc(slot.label)}</b><small>${esc(slot.roleLabel)}</small></span>
    </div>`
  }).join('')
  const groupsHtml = INSTRUCTION_GROUPS.map((group) => {
    const rows = group.fields.map((field) => {
      const val = getInstructionField(shared.instructions, field.id)
      const opt = field.options.find((o) => o.value === val)
      const active = triOf(val) !== 0
      return `<div class="share-inst-row${active ? ' is-active' : ''}">
        <span>${esc(field.label)}</span>
        <b>${esc(opt?.label ?? val)}</b>
      </div>`
    }).join('')
    return `<div class="share-inst-group"><h4>${esc(group.title)}</h4><div class="share-inst-list">${rows}</div></div>`
  }).join('')
  const canImport = (game?.roster?.length ?? 0) > 0

  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color, ...publicClubCosmetics(msg) }, 46)}
      <div class="share-modal-title">
        <h1>${esc(shared.presetName || '战术方案')} <small>${esc(shared.formationLabel)}</small></h1>
        <p class="hint">来自 <b>${styledClubName(msg.clubId, msg.clubName, false, msg)}</b> ${clubTitleBadge(msg)}（@${esc(msg.username)}） · 风格：${esc(shared.styleName)}${shared.styleAdjusted ? '（已微调）' : ''} · 计划：${esc(shared.matchPlanName)}</p>
      </div>
      <div class="share-modal-ca"><small>战术执行</small><b class="num-text share-big-num">${shared.familiarityPct}%</b></div>
    </div>
    <div class="tag-row">
      <span class="tag info">阵型 ${esc(shared.formationLabel)}</span>
      <span class="tag">${esc(shared.styleName)}${shared.styleAdjusted ? ' · 微调' : ''}</span>
      <span class="tag">比赛计划：${esc(shared.matchPlanName)}</span>
      ${customSpotCount > 0 ? `<span class="tag gold">${customSpotCount} 处自定义摆位</span>` : ''}
      ${shared.customRuleCount > 0 ? `<span class="tag">${shared.customRuleCount} 条自定义规则</span>` : ''}
      ${shared.backupCount > 0 ? `<span class="tag">${shared.backupCount} 套备选变阵</span>` : ''}
    </div>
    <div class="share-tactics-grid">
      <div class="share-mini-pitch-wrap">
        <div class="board share-mini-pitch">${boardMarkings()}${pitchDots}</div>
      </div>
      <div class="share-inst-col">${groupsHtml}</div>
    </div>
    ${canImport ? `<div class="share-modal-foot">
      <button type="button" class="btn primary" data-action="chat-import-tactics" data-msg-id="${esc(msg.id)}" title="按这套阵型、自定义摆位、槽位职责、十二项指令与比赛计划自动排入你的现有阵容（作为草稿，保存后生效）">${icon('lineup', 14)}载入到我的战术板</button>
      <button type="button" class="btn" data-action="chat-save-tactics-preset" data-msg-id="${esc(msg.id)}" title="直接把这套战术方案另存为你的战术预设">${icon('plus', 14)}存为我的战术预设</button>
    </div>` : ''}`
}

function renderSharedLineupModalBody(msg: ChatMessage, shared: ChatSharedLineup): string {
  const color = sanitizeChatColor(msg.clubColor)
  const pitchDots = shared.starters.map((s) => {
    const spot = boardSpot(s.x, s.y)
    return `<div class="share-pitch-dot" style="left:${spot.left}%;top:${spot.top}%">
      <span class="share-pitch-circle num-text" style="--dot:${esc(color)}">${Math.round(s.ca)}</span>
      <span class="share-pitch-label"><b>${esc(shortName(s.playerName))}</b><small>${esc(s.roleLabel)}</small></span>
    </div>`
  }).join('')
  const rows = shared.starters.map((s) => {
    const skills = s.skills.slice(0, 3).map((id) => skillTag({ skillTiers: s.skillTiers }, id)).join('')
    return `<tr>
      <td>${posBadge(s.position)} <span class="muted small">${esc(s.slotLabel)}</span></td>
      <td><b>${esc(s.playerName)}</b>${s.cardTitle ? ` <small class="muted">${esc(s.cardTitle)}</small>` : ''}</td>
      <td class="muted small">${esc(s.roleLabel)}</td>
      <td class="num">${caHeat(s.ca)}</td>
      <td><div class="tag-row">${skills || '<span class="muted small">—</span>'}</div></td>
    </tr>`
  }).join('')

  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color, ...publicClubCosmetics(msg) }, 46)}
      <div class="share-modal-title">
        <h1>${styledClubName(msg.clubId, msg.clubName, false, msg)} ${clubTitleBadge(msg)} <small>首发十一人 · ${esc(shared.formationLabel)}</small></h1>
        <p class="hint">由 @${esc(msg.username)} 分享 · ${esc(shared.tierLabel)} · ${esc(shared.styleName)} · 均 CA ${shared.avgCa} · 执行 ${shared.familiarityPct}%</p>
      </div>
      <div class="share-modal-ca"><small>球队 RANK</small><b class="num-text share-big-num">${shared.rating.toLocaleString()}</b></div>
    </div>
    <div class="share-mini-pitch-wrap share-lineup-pitch-wrap">
      <div class="board share-mini-pitch">${boardMarkings()}${pitchDots}</div>
    </div>
    <div class="share-card-sec">
      <h3>首发名单 <small class="muted">（仅展示公开能力与装备技能）</small></h3>
      <div class="table-scroll"><table class="dt share-lineup-table">
        <thead><tr><th>位置</th><th>球员</th><th>职责</th><th class="num">CA</th><th>技能</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`
}

function renderSharedHonorsModalBody(msg: ChatMessage, shared: ChatSharedHonors): string {
  const totalBonus = shared.cupCeilingBonus + shared.achCeilingBonus
  const trophiesHtml = shared.trophies.length
    ? `<div class="share-trophy-grid">${shared.trophies.map((t) => `<div class="share-trophy-item">
        ${trophyImage(t.cupId, 38, t.cupName)}
        <div><b>${esc(t.cupName)}</b><small class="muted">×${t.count} · 最近 S${t.lastSeason}</small></div>
      </div>`).join('')}</div>`
    : '<p class="muted small">暂未收获杯赛奖杯，正在向首个冠军冲刺！</p>'

  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 48)}
      <div class="share-modal-title">
        <h1>${styledClubName(msg.clubId, msg.clubName, false, msg)} ${clubTitleBadge(msg)} <small>荣誉与进度</small></h1>
        <p class="hint">由 @${esc(msg.username)} 分享 · 第 ${shared.seasonIndex} 赛季 · ${esc(shared.tierLabel)}${shared.leagueRank ? `（第 ${shared.leagueRank}/${shared.leagueSize} 名）` : ''}</p>
      </div>
      <div class="share-modal-ca"><small>球队 RANK</small><b class="num-text share-big-num">${shared.rating.toLocaleString()}</b></div>
    </div>
    <div class="share-kpi-strip">
      <div class="share-kpi"><span>杯赛奖杯</span><b class="num-text">${shared.trophyTotal} 座</b></div>
      <div class="share-kpi"><span>联赛冠军</span><b class="num-text">${shared.leagueTitles} 冠</b></div>
      <div class="share-kpi"><span>巅峰之路</span><b class="num-text">${shared.peakCleared > shared.peakTotal ? `无尽 ${shared.peakCleared} 关` : `${shared.peakCleared} / ${shared.peakTotal}`}</b></div>${shared.peakCleared > shared.peakTotal && shared.peakChallenged ? `<div class="share-kpi"><span>最高挑战</span><b class="num-text">第 ${shared.peakChallenged} 关</b></div>` : ''}
      <div class="share-kpi"><span>传奇挑战</span><b class="num-text">${shared.legendWins} / ${shared.legendTotal}</b></div>
      <div class="share-kpi"><span>俱乐部成就</span><b class="num-text">${shared.achUnlocked} / ${shared.achTotal}</b></div>
      <div class="share-kpi"><span>球迷规模</span><b class="num-text">${shared.fans.toLocaleString()}</b></div>
    </div>
    ${totalBonus > 0 ? `<div class="banner gold share-mvp-bar">${icon('star', 15)}<b>俱乐部主属性上限总加成 +${totalBonus}</b><span>奖杯上限 +${shared.cupCeilingBonus} · 成就上限 +${shared.achCeilingBonus}</span></div>` : ''}
    <div class="share-card-sec">
      <h3>荣誉橱窗</h3>
      ${trophiesHtml}
    </div>`
}

function renderSharedAchievementModalBody(msg: ChatMessage, shared: ChatSharedAchievement): string {
  return `
    <div class="share-modal-head">
      ${achievementBadgeArt(shared.badge, 54)}
      <div class="share-modal-title">
        <h1>${esc(shared.title)} <small>成就</small></h1>
        <p class="hint">${styledClubName(msg.clubId, msg.clubName, false, msg)} · @${esc(msg.username)}</p>
      </div>
      <div class="share-modal-ca"><small>最高纪录</small><b class="num-text share-big-num">${esc(formatAchievementValue(shared.best, shared.unit, shared.recordLowerBound))}</b></div>
    </div>
    <div class="share-card-sec">
      <h3>达成条件</h3>
      <p class="muted">${esc(shared.desc)}</p>
    </div>`
}

function renderSharedYouthModalBody(msg: ChatMessage, shared: ChatSharedYouth): string {
  const pos = DETAILED_TO_POSITION[shared.position] ?? 'CM'
  return `
    <div class="share-modal-head">
      ${playerPortrait({ id: shared.playerId, name: shared.playerName, country: shared.country, age: shared.age, positions: { [pos]: 100 } }, 58, { youth: true })}
      ${posBadge(pos)}
      <div class="share-modal-title">
        <h1>${esc(shared.playerName)} ${tag(shared.tierLabel, shared.tier === 'genius' ? 'gold' : 'info')}</h1>
        <p class="hint">来自 ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor), ...publicClubCosmetics(msg) }, 16)} <b>${styledClubName(msg.clubId, msg.clubName, false, msg)}</b> ${clubTitleBadge(msg)}（@${esc(msg.username)}） · ${shared.age} 岁 · ${esc(shared.positionLabel)} · ${esc(shared.country)}</p>
      </div>
    </div>
    <div class="share-kpi-strip share-kpi-strip-2">
      <div class="share-kpi"><span>当前能力评价</span><div>${starRating(shared.currentStars, '当前能力', true)}</div></div>
      <div class="share-kpi"><span>潜力上限评价</span><div>${starRating(shared.potentialStars, '潜力', true)}</div></div>
    </div>
    <div class="share-card-sec">
      <h3>培养状态</h3>
      <div class="tag-row">
        <span class="tag info">目标位置：${esc(shared.positionLabel)}</span>
        <span class="tag">重点方向：${esc(shared.focusLabel)}</span>
        <span class="tag ${shared.calledUp ? 'solid' : shared.completed ? 'gold' : ''}">${shared.calledUp ? '一线队临时征召中' : shared.completed ? '青训成长已完成' : '青训营培养中'}</span>
        <span class="tag">累计成长 ${shared.growthCount} 次</span>
      </div>
    </div>`
}

function renderSharedPerformanceModalBody(msg: ChatMessage, shared: ChatSharedPerformance): string {
  const t = shared.totals
  const count = (value: number | null, label: string, coverage?: number, digits = 0): [string, string] => [
    coverage === undefined ? label : `${label}（${coverage}/${t.appearances} 场）`, performanceValue(value, digits),
  ]
  const pct = (success: number | null, attempts: number | null): string => success === null || attempts === null || attempts <= 0 || success > attempts ? '—' : `${Math.round(success / attempts * 100)}%`
  const per90 = (value: number | null, minutes: number): string => value === null || minutes <= 0 ? '—' : performanceValue(value / minutes * 90, 2)
  const rows: [string, string][] = [
    ['出场', String(t.appearances)], ['出场时间', `${performanceValue(t.minutes)} 分钟`], ['胜场 / 已知赛果', `${t.wins} / ${t.resultsKnown}`], ['胜率（已知赛果）', pct(t.wins, t.resultsKnown)],
    ...(shared.isGk ? [
      count(t.saves, '扑救', t.coverage.saves), [`扑救 / 90（${t.coverage.saves}/${t.appearances} 场）`, per90(t.saves, t.metricMinutes.saves)] as [string, string],
      count(t.goalsConceded, '失球', t.coverage.goalsConceded), [`失球 / 90（${t.coverage.goalsConceded}/${t.appearances} 场）`, per90(t.goalsConceded, t.metricMinutes.goalsConceded)] as [string, string],
      count(t.coverage.goalsConceded ? t.cleanSheets : null, '零封', t.coverage.goalsConceded), [`零封率（${t.coverage.goalsConceded}/${t.appearances} 场）`, pct(t.coverage.goalsConceded ? t.cleanSheets : null, t.coverage.goalsConceded)] as [string, string],
      [`扑救成功率（${t.saveRate.matches}/${t.appearances} 场）`, pct(t.saveRate.success, t.saveRate.attempts)] as [string, string],
      count(t.claims, '出击摘球', t.coverage.claims), count(t.xgConceded, '面对预期失球', t.coverage.xgConceded, 2),
      count(t.goalsPrevented.matches ? t.goalsPrevented.value : null, '阻止失球', t.goalsPrevented.matches, 2),
    ] : [
      count(t.goals, '进球'), ['进球 / 90', per90(t.goals, t.minutes)] as [string, string], count(t.assists, '助攻'), ['助攻 / 90', per90(t.assists, t.minutes)] as [string, string],
      count(t.shots, '射门'), ['射门 / 90', per90(t.shots, t.minutes)] as [string, string], count(t.shotsOnTarget, '射正', t.coverage.shotsOnTarget), count(t.xg, '预期进球', t.coverage.xg, 2),
      count(t.chancesCreated, '创造机会', t.coverage.chancesCreated), count(t.chancesConverted, '创造机会转化', t.coverage.chancesConverted), count(t.xa, '预期助攻', t.coverage.xa, 2),
      [`机会转化率（${t.chanceRate.matches}/${t.appearances} 场）`, pct(t.chanceRate.success, t.chanceRate.attempts)] as [string, string],
    ]),
    count(t.passes, '传球'), count(t.passesCompleted, '成功传球'), ['成功传球 / 90', per90(t.passesCompleted, t.minutes)], ['传球成功率', pct(t.passesCompleted, t.passes)],
    count(t.tackles, '抢断'), count(t.tackleAttempts, '抢断尝试', t.coverage.tackleAttempts), [`抢断成功率（${t.tackleRate.matches}/${t.appearances} 场）`, pct(t.tackleRate.success, t.tackleRate.attempts)],
    count(t.interceptions, '拦截'), ['拦截 / 90', per90(t.interceptions, t.minutes)], count(t.touches, '触球'), count(t.distance, '跑动距离（米）'), ['跑动距离 / 90（米）', per90(t.distance, t.minutes)], count(t.yellowCards, '黄牌'), count(t.redCards, '红牌'),
    count(t.rating !== null && t.coverage.rating ? t.rating / t.coverage.rating : null, '平均评分', t.coverage.rating, 1),
  ]
  return `<div class="share-modal-head"><div class="share-modal-title"><h1>${esc(shared.playerName)} <small>球员数据</small></h1><p class="hint">${styledClubName(msg.clubId, msg.clubName, false, msg)} · @${esc(msg.username)} · ${esc(performancePeriodLabel(shared))} · ${esc(performanceCompetitionLabel(shared))}</p></div></div>
    <div class="share-card-sec"><h3>正式赛事数据</h3><dl class="facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></div>
    <p class="hint">仅统计分享时已保存的联赛与赛季杯赛战报；未收录的场次不计入。新增数据仅汇总有记录的场次，括号为已记录 / 出场场次；— 表示无法计算。该卡片为分享时快照，不会自动更新。</p>`
}

function resolveSharedBestXIClub(entry: DailyBestXIEntry): ReturnType<typeof resolveBestXIEntryClub> {
  if (game?.world) return resolveBestXIEntryClub(entry, game.world, isOnlineMode() ? publicWorld : null)
  const ownClubId = isOnlineMode() ? publicWorld?.ownClubId : null
  const isOwn = entry.clubId === PLAYER_TEAM_ID || (!!ownClubId && entry.clubId === ownClubId)
  return {
    displayClubId: isOwn ? PLAYER_TEAM_ID : entry.clubId,
    clubName: isOwn && game?.clubName ? game.clubName : entry.clubName,
    clubColor: sanitizeChatColor(entry.clubColor),
    isOwn,
  }
}

function renderSharedBestXIModalBody(msg: ChatMessage, shared: ChatSharedBestXI): string {
  const mvpId = resolveDailyBestXIMvpId(shared)
  const mvp = (mvpId ? shared.players.find((p) => p.playerId === mvpId) : undefined) ?? shared.players[0]
  const mvpClub = mvp ? resolveSharedBestXIClub(mvp) : undefined
  const rounds = formatDailyBestXIRounds(shared.rounds)
  return `
    <div class="share-modal-head">
      ${crest({ name: msg.clubName, color: sanitizeChatColor(msg.clubColor) }, 46)}
      <div class="share-modal-title">
        <h1>${esc(shared.tierLabel)} · 每日最佳阵容 <small>${esc(shared.formationId)}</small></h1>
        <p class="hint">由 @${esc(msg.username)}（${esc(msg.clubName)}）分享 · ${esc(shared.dateLabel)} · 第 ${shared.seasonIndex} 赛季${rounds ? ` ${esc(rounds)}` : ''}${shared.ownCount > 0 ? ` · 本队 ${shared.ownCount} 人入选` : ''}</p>
      </div>
      <div class="share-modal-ca"><small>阵容均分</small><b class="num-text share-big-num">${shared.avgRating.toFixed(1)}</b></div>
    </div>
    ${mvp && mvpClub ? `<div class="banner gold share-mvp-bar">${icon('star', 15)}<b>今日 MVP：${esc(mvp.playerName)}（${esc(mvpClub.clubName)}）· ${mvp.rating.toFixed(1)} 分</b><span>${esc(formatBestXIEntryStats(mvp))}</span></div>` : ''}
    <div class="bxi-grid">
      ${renderBestXIPitchView(shared, resolveSharedBestXIClub, { compact: true })}
      ${renderBestXIListView(shared, resolveSharedBestXIClub)}
    </div>
    <div class="share-modal-foot">
      <button type="button" class="btn" data-action="best-xi-copy-text" data-msg-id="${esc(msg.id)}">${icon('copy', 14)}复制文字榜单</button>
      <button type="button" class="btn primary" data-action="best-xi-poster" data-msg-id="${esc(msg.id)}">${icon('image', 14)}生成分享图</button>
    </div>`
}

function modalLabelOf(msg: ChatMessage, share: Exclude<ChatAttachment, ChatSharedGoalClip>): string {
  switch (share.kind) {
    case 'card': return `${share.playerName} 角色卡名片`
    case 'match': return `${share.homeName} vs ${share.awayName} 战报预览`
    case 'facilities': return `${msg.clubName} 俱乐部设施`
    case 'book': return `${share.label} 技能书详情`
    case 'books': return `${msg.clubName} 技能书库`
    case 'tactics': return `${share.presetName || '战术方案'} (${share.formationLabel})`
    case 'lineup': return `${msg.clubName} 首发阵容`
    case 'honors': return `${msg.clubName} 俱乐部荣誉`
    case 'achievement': return `${share.title} 成就详情`
    case 'youth': return `${share.playerName} 青训小妖名片`
    case 'performance': return `${share.playerName} 球员数据`
    case 'peak': return `巅峰之路 · 第 ${share.stage} 关`
    case 'best-xi': return `${share.tierLabel} 每日最佳阵容 (${share.dateLabel})`
  }
}

/** 完整回答与摘要共用服务端保存的同一条消息，不重新生成。 */
export function renderChatAssistantModal(): string {
  if (!ui.chatAssistantDetailMsgId) return ''
  const msg = chatState.messages.find(item => item.id === ui.chatAssistantDetailMsgId && item.accountId === CHAT_ASSISTANT_ID)
  if (!msg) return ''
  return `<div class="overlay chat-share-overlay" data-action="chat-assistant-detail-close">
    <div class="modal chat-assistant-detail" data-stop="true" role="dialog" aria-modal="true" aria-label="小助手回答详情">
      <button class="modal-close" data-action="chat-assistant-detail-close" aria-label="关闭">${icon('close', 16)}</button>
      <h2>小助手回答</h2>
      <div class="chat-assistant-detail-text">${renderChatText(msg, onlineState.user?.id)}</div>
    </div>
  </div>`
}

/** 点击聊天室里的分享名片时弹出的详情预览层。 */
export function renderChatShareModal(): string {
  if (!ui.chatPreviewMsgId) return ''
  const msg = chatState.messages.find((m) => m.id === ui.chatPreviewMsgId)
  if (!msg?.share || msg.share.kind === 'goal') return ''
  const share = msg.share
  let content = ''
  switch (share.kind) {
    case 'card': content = renderSharedCardModalBody(msg, share); break
    case 'match': content = renderSharedMatchModalBody(msg, share); break
    case 'facilities': content = renderSharedFacilitiesModalBody(msg, share); break
    case 'book': content = renderSharedBookModalBody(msg, share); break
    case 'books': content = renderSharedBooksModalBody(msg, share); break
    case 'tactics': content = renderSharedTacticsModalBody(msg, share); break
    case 'lineup': content = renderSharedLineupModalBody(msg, share); break
    case 'honors': content = renderSharedHonorsModalBody(msg, share); break
    case 'achievement': content = renderSharedAchievementModalBody(msg, share); break
    case 'youth': content = renderSharedYouthModalBody(msg, share); break
    case 'performance': content = renderSharedPerformanceModalBody(msg, share); break
    case 'best-xi': content = renderSharedBestXIModalBody(msg, share); break
  }
  const wideCls = share.kind === 'best-xi' ? ' is-wide' : ''
  return `<div class="overlay chat-share-overlay" data-action="chat-preview-close">
    <div class="modal share-preview-modal${wideCls}" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(modalLabelOf(msg, share))}">
      <button class="modal-close" data-action="chat-preview-close" aria-label="关闭">${icon('close', 16)}</button>
      ${content}
    </div>
  </div>`
}
