import { alumniPanel } from '../season-features.ts'
import { GAME_RULES } from '../../game/pes/spec.ts'
import { DYNASTY_ENABLED } from '../../game/tours/model.ts'
import { CLUB_NAME_STYLES, CLUB_TITLES, type PublicClubCosmetics } from '../../game/club-cosmetics.ts'
import { renderKitStudio } from '../kit-studio.ts'
import type { BoardAmbition, BoardEvaluation, BoardFocus, BoardGoalOption, Player, PositionFacilityId, SeasonState, TierId } from '../../game/types.ts'
import { CLUB_NAME_MAX } from '../../game/club-name.ts'
import { lineupRating } from '../../game/club-rating.ts'
import { PLAYER_TEAM_ID } from '../../game/season.ts'
import { worldTierLabel, worldWageBill } from '../../game/world.ts'
import { isPlayerAutoRenew, previewContractRenewal, rosterWageBill } from '../../game/wages.ts'
import { isYouthTrainee } from '../../game/youth.ts'
import { isRetiringThisSeason } from '../../game/retirement.ts'
import { conferenceLabel } from '../../game/data/world-clubs.ts'
import { isOnlineMode, marketState, onlineState, serverNow } from '../../online.ts'
import { isRivalryUnlocked, rivalryHeatLabel, rivalryReasonLabel } from '../../game/rivalry.ts'
import { ensureSponsorBountyOffers, isSponsorBountyUnlocked, SPONSOR_BOUNTY_TRIGGER_ROUNDS } from '../../game/sponsor-bounty.ts'
import { ensureStaffMarket, isClubStaffUnlocked, STAFF_ROLE_META, STAFF_ROLE_ORDER } from '../../game/club-staff.ts'
import {
  availablePositionWings,
  formatConstructionRemaining,
  isPositionComplexUnlocked,
  nextPositionBuilderCost,
  POSITION_COMPLEX_MAX_BUILDERS,
  POSITION_FACILITIES,
  POSITION_FACILITY_MAX_LEVEL,
  positionComplexActiveJobs,
  positionComplexBuilders,
  positionComplexMaxTotalLevel,
  positionComplexOf,
  positionComplexTotalLevel,
  positionWingLevel,
  positionWingUpgradeCost,
  positionWingUpgradeHours,
  settlePositionComplex,
} from '../../game/position-complex.ts'
import '../position-complex.css'
import {
  analyticsBonusExpeditions,
  analyticsScoutFeeScale,
  availableFacilityIds,
  BASE_ROUND_INCOME,
  economyOf,
  facilityLevel,
  facilityRoundIncome,
  facilityStageChance,
  facilityStageInLevel,
  facilityUpgradeCost,
  GOAL_INCOME_BONUS,
  HOME_ATMOSPHERE_BASE,
  HOME_STADIUM_MAX_BONUS,
  homeAtmosphereBonus,
  LEAGUE_WIN_BONUS,
  MAX_FACILITY_LEVEL,
  MAX_FACILITY_STAGE,
  projectedRoundIncome,
  STAGES_PER_LEVEL,
  TIER_EFFECTIVE_FAN_CAP,
  TIER_FAN_INCOME_CAP,
  weatherFacilityHomeMastery,
  weatherFacilitySurfaceMitigation,
  weatherFacilityWeatherMitigation,
  weatherFacilityWindMitigation,
  type FacilityId,
} from '../../game/economy.ts'
import { committedFunds } from '../../game/auction.ts'
import {
  BOARD_AMBITION_META,
  BOARD_AMBITIOUS_MIN_CONFIDENCE,
  BOARD_CHOICE_MAX_ROUND,
  BOARD_COMMERCIAL_WAGE_SHARE,
  BOARD_CRISIS_CONFIDENCE,
  BOARD_CUP_ACTUAL_STAGE_LABELS,
  BOARD_CUP_LABELS,
  BOARD_CUP_STAGE_LABELS,
  BOARD_CUP_STAGE_RANK,
  BOARD_FOCUS_META,
  BOARD_FOCUS_ORDER,
  BOARD_GRADE_META,
  BOARD_WAGE_SLIDER_ROUNDS,
  ambitiousLockReason,
  boardCommercialWageBonus,
  boardEffectiveWageCap,
  boardSliderBounds,
  canSwitchCurrentBoardAmbition,
  effectiveCrossCupBonus,
  ensureBoard,
  evaluateClubCupStage,
  isBoardBudgetActive,
  isBoardTrustCrisis,
  isBoardWageCapReplacedByFfp,
  refreshOffseasonBoardPreview,
  resolveBoardFocus,
  syncBoardLockState,
} from '../../game/board.ts'
import { MAIN_ATTR_SCALE } from '../../game/scale.ts'
import { CATEGORY_BONUS_PER_LEVEL, STADIUM_BONUS_PER_LEVEL } from '../../game/training.ts'
import { ACHIEVEMENTS } from '../../game/achievements.ts'
import { achievementCeilingBonus, cupCeilingBonus } from '../../game/cup-rewards.ts'
import { legendBookLabel } from '../../game/legend-books.ts'
import { FFP_MAX_REGISTERED, FFP_MIN_REGISTERED, FFP_REPEATER_RESET_COMPLIANT_ROUNDS, FFP_SOFT_CAP, FFP_START_SEASON, ffpCardLockError, ffpRepeaterCurve, ffpTransferRestrictionError, isFfpActive, previewGameFfp, previewStrongestSquadFfp, registrationAdjustmentWindow, resolveFfpRegistration } from '../../game/ffp.ts'
import { wageCapSummary } from '../wage-cap.ts'
import { bestMarketValue, transferWindowOpen } from '../../game/market.ts'
import {
  HOF_MIN_APPS,
  HOF_MIN_CLEAN_SHEETS,
  HOF_MIN_GOAL_CONTRIBUTIONS,
  HOF_MIN_TITLE_APPS,
  HOF_MIN_TITLES,
  HOF_TRIBUTE_MAX_LEN,
  MAX_RETIRED_NUMBERS,
  collectHallOfFameOverview,
} from '../../game/hall-of-fame.ts'
import { jerseyPreview } from '../club-kit.ts'
import '../hall-of-fame.css'
import { assetUrl, caHeat, clubLook, clubTitleBadge, crest, styledClubName, icon, loanBadge, meter, pageHead, panel, playerPositionBadge, staffAvatar, tag, tile, trophyImage } from '../components.ts'
import { esc, playerCA, positionLabel } from '../format.ts'
import { renderPendingSatisfactionBanner, satisfactionRoleBrief, satisfactionSummaryTag } from '../satisfaction-view.ts'
import { tipAttrs } from '../tooltip.ts'
import type { IconName } from '../icons.ts'
import { game, ui, type ClubTab } from '../state.ts'
import { styleImprintTableTag } from '../style-imprint-view.ts'

const FACILITY_INFO: Record<FacilityId, { label: string; icon: IconName; badge: string; image: string; effect: string }> = {
  stadium: { label: '球场', icon: 'stadium', badge: '核心主场 · 全属性', image: 'assets/facilities/facility-stadium.webp', effect: `所有属性成长 +${STADIUM_BONUS_PER_LEVEL} / 等级` },
  academy: { label: '青训设施', icon: 'cap', badge: '培养加成 · 技术', image: 'assets/facilities/facility-academy.webp', effect: `技术属性成长 +${CATEGORY_BONUS_PER_LEVEL} / 等级；更容易发现高潜力苗子` },
  medical: { label: '医疗设施', icon: 'cross', badge: '培养加成 · 身体', image: 'assets/facilities/facility-medical.webp', effect: `身体属性成长 +${CATEGORY_BONUS_PER_LEVEL} / 等级；另缩短新伤恢复` },
  psychology: { label: '心理辅导室', icon: 'psychology', badge: '培养加成 · 心理', image: 'assets/facilities/facility-psychology.webp', effect: `决断、团队合作、镇定成长 +${CATEGORY_BONUS_PER_LEVEL} / 等级` },
  tactics: { label: '战术研究室', icon: 'tactics', badge: '培养加成 · 意识', image: 'assets/facilities/facility-tactics.webp', effect: `视野、预判、无球跑动、防守站位成长 +${CATEGORY_BONUS_PER_LEVEL} / 等级` },
  shop: { label: '球迷商店', icon: 'bag', badge: '商业收入 · 工资帽', image: 'assets/facilities/facility-shop.webp', effect: '只提高每轮余额收入，不加属性' },
  sponsor: { label: '赞助商', icon: 'badge', badge: '商业收入 · 工资帽', image: 'assets/facilities/facility-sponsor.webp', effect: '只提高每轮余额收入，不加属性' },
  analytics: { label: '运动科学实验室', icon: 'analytics', badge: '上限透视 · 球探联动', image: 'assets/facilities/facility-analytics.webp', effect: '在球员详情中查看本队主/隐藏属性上限与突破空间；LV5 享球探 8 折，满级每日外派 +1 次' },
  weather: { label: '全天候训练基地', icon: 'weather', badge: '环境适应 · 主场专精', image: 'assets/facilities/facility-weather.webp', effect: '减免泥/沙/雪场地、雨/雪/强风及 S6+ 极端温度惩罚（巅峰无尽 150+ 与 S5+ 正式赛生效）；LV4+ 享主场专属适应加深并缓和极端强风' },
}

/** 只有这几座设施参与培养加成；球迷商店和赞助商只影响收入。 */
const GROWTH_FACILITIES = new Set<FacilityId>(['stadium', 'academy', 'medical', 'psychology', 'tactics'])

const TABS: { id: ClubTab; label: string }[] = [
  { id: 'board', label: '董事会' },
  { id: 'ffp', label: 'FFP 薪资帽' },
  { id: 'facilities', label: '设施' },
  { id: 'staff', label: '教练组' },
  { id: 'contracts', label: '合同与工资' },
  { id: 'shirt-numbers', label: '球衣号码' },
  { id: 'hall-of-fame', label: '名人堂' },
  { id: 'appearance', label: '外观与头衔' },
  { id: 'history', label: '历史成绩' },
]

const TIER_RANK: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }

/** 历史赛季里对手可能已经不在本赛季的名单里了：先查世界球队，再查当前 AI 球队。 */
function clubNameOf(id: string | null): string {
  if (!id) return '—'
  const ownSquadKey = game.world?.clubs.find((club) => club.id === PLAYER_TEAM_ID)?.squadKey
  if (id === PLAYER_TEAM_ID || (ownSquadKey && id === ownSquadKey)) return game.clubName
  return game.world?.clubs.find((club) => club.id === id || club.squadKey === id)?.name ?? game.aiTeams.find((team) => team.id === id)?.name ?? id
}

function seasonLeague(season: SeasonState): string {
  if (!season.tier) return '联赛'
  const conference = season.conference ? ` · ${conferenceLabel(season.conference, season.tier)}` : ''
  return `${worldTierLabel(season.tier)}${season.tier === 'division1' || season.tier === 'division2' ? conference : ''}`
}

/** 杯赛冠军陈列：按杯赛汇总次数 + 最近夺冠记录。 */
function trophyCabinet(): string {
  const trophies = [...(game.pve?.trophies ?? [])].sort((a, b) => b.seasonIndex - a.seasonIndex || b.wonAt - a.wonAt)
  const cupBonus = cupCeilingBonus(game)
  const achBonus = achievementCeilingBonus(game)
  const totalBonus = cupBonus + achBonus
  const bonusParts = [
    cupBonus > 0 ? `<span class="tag gold">奖杯上限 +${cupBonus}（取最高）</span>` : '',
    achBonus > 0 ? `<span class="tag gold">成就上限 +${achBonus}（独立叠加）</span>` : '',
  ].filter(Boolean)
  if (cupBonus > 0 && achBonus > 0) bonusParts.push(`<span class="tag info" title="所有上限奖励（杯赛 + 成就 + 传奇教练 + 技能书 + 突破卡/突破书）单项合计封顶 +500">总上限 +${Math.min(500, totalBonus)} / 500</span>`)
  bonusParts.push(`<button type="button" class="btn small ghost" data-action="chat-share-honors" title="把俱乐部荣誉与全模式进度晒到全服聊天">${icon('chat', 12)}晒荣誉</button>`)
  const aside = bonusParts.join(' ')
  if (trophies.length === 0) {
    return panel('荣誉橱窗', '<p class="muted pad">还没有奖杯。赢得杯赛冠军后，奖杯和决赛记录会陈列在这里。</p>', { flush: true, aside })
  }
  const counts = new Map<string, { cupId: string; name: string; count: number; last: number }>()
  for (const trophy of trophies) {
    const row = counts.get(trophy.cupId) ?? { cupId: trophy.cupId, name: trophy.cupName, count: 0, last: 0 }
    row.count += 1
    row.last = Math.max(row.last, trophy.seasonIndex)
    counts.set(trophy.cupId, row)
  }
  return panel(`荣誉橱窗 <small>${trophies.length}</small>`, `
    <div class="trophy-grid">
      ${[...counts.values()].map((row) => `<div class="trophy-card">
        ${trophyImage(row.cupId, 46, row.name)}
        <div><b>${esc(row.name)}</b><span class="muted small">×${row.count} · 最近第 ${row.last} 赛季</span></div>
      </div>`).join('')}
    </div>
    <div class="rows trophy-list">
      ${trophies.map((trophy) => `<div class="row trophy-row">
        ${trophyImage(trophy.cupId, 24, trophy.cupName)}
        <span class="result-teams"><b>${esc(trophy.cupName)}</b> <span class="muted">第 ${trophy.seasonIndex} 赛季 · 决赛 ${esc(trophy.finalOpponent)}</span>${trophy.ceilingBonus ? ` <span class="tag gold">主属性上限 +${trophy.ceilingBonus}</span>` : ''}${trophy.rewardBook ? ` ${tag(esc(legendBookLabel(trophy.rewardBook)), 'skill-rainbow')}` : ''}${trophy.goldPrize ? ` <span class="tag gold">夺冠金币 ${trophy.goldPrize.toLocaleString()}</span>` : ''}</span>
        <span class="num"><b>${trophy.finalScore.home}:${trophy.finalScore.away}</b>${trophy.finalShootout ? ` <small class="muted">点球 ${trophy.finalShootout.home}:${trophy.finalShootout.away}</small>` : ''}</span>
        ${trophy.matchId && game.challengeHistory.some((record) => record.id === trophy.matchId) ? `<button class="btn small ghost" data-action="open-review" data-record="${esc(trophy.matchId)}">决赛战报</button>` : ''}
      </div>`).join('')}
    </div>`, { flush: true, aside })
}

/** 每个赛季一行：级别、名次、战绩、冠军，以及下赛季是升级还是降级。 */
function historyTab(): string {
  const seasons = [...(game.seasonHistory ?? []).filter((season) => season.index !== game.season.index), game.season]
    .sort((a, b) => a.index - b.index)
  const ownSquadKey = game.world?.clubs.find((club) => club.id === PLAYER_TEAM_ID)?.squadKey
  const isOwnTeamId = (id: string | null | undefined): boolean => id === PLAYER_TEAM_ID || (!!ownSquadKey && id === ownSquadKey)
  const finishOf = (season: SeasonState): number | null => {
    if (typeof season.playerFinish === 'number' && Number.isFinite(season.playerFinish) && season.playerFinish > 0) {
      return season.playerFinish
    }
    const position = season.table.findIndex((row) => isOwnTeamId(row.teamId))
    return position >= 0 ? position + 1 : null
  }
  const rows = seasons.map((season, index) => {
    const position = season.table.findIndex((row) => isOwnTeamId(row.teamId))
    const row = position >= 0 ? season.table[position] : undefined
    const current = season === game.season && !season.finished
    const next = seasons[index + 1]
    const moved = next?.tier && season.tier ? TIER_RANK[next.tier] - TIER_RANK[season.tier] : 0
    const finish = finishOf(season)
    const isChamp = season.finished && (isOwnTeamId(season.champion) || finish === 1)
    const badges = [
      current ? tag('进行中', 'info') : '',
      isChamp ? tag('冠军', 'gold') : '',
      moved > 0 ? tag('升级', 'good') : moved < 0 ? tag('降级', 'bad') : '',
    ].join(' ')
    return `<tr data-key="season-${season.index}">
      <td class="strong">第 ${season.index} 赛季</td>
      <td>${esc(seasonLeague(season))}</td>
      <td class="num strong">${finish ? `${current ? '暂列' : ''}第 ${finish} 名` : '—'}<small class="muted"> / ${season.table.length}</small></td>
      <td class="num">${row ? `${row.played}` : '—'}</td>
      <td class="num">${row ? `${row.won} / ${row.drawn} / ${row.lost}` : '—'}</td>
      <td class="num">${row ? `${row.gf} : ${row.ga}` : '—'}</td>
      <td class="num strong">${row?.points ?? '—'}</td>
      <td>${season.finished ? styledClubName(season.champion ?? undefined, clubNameOf(season.champion), isOwnTeamId(season.champion)) : '<span class="muted">—</span>'}</td>
      <td>${badges}</td>
    </tr>`
  }).reverse().join('')
  const done = seasons.filter((season) => season.finished)
  const total = done.reduce((sum, season) => {
    const row = season.table.find((item) => isOwnTeamId(item.teamId))
    if (row) { sum.won += row.won; sum.drawn += row.drawn; sum.lost += row.lost; sum.gf += row.gf; sum.ga += row.ga }
    return sum
  }, { won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 })
  const titles = done.filter((season) => isOwnTeamId(season.champion) || finishOf(season) === 1).length
  const promotions = seasons.filter((season, index) => {
    const next = seasons[index + 1]
    return !!(next?.tier && season.tier && TIER_RANK[next.tier] > TIER_RANK[season.tier])
  }).length
  const finishes = done.map(finishOf).filter((value): value is number => value !== null && value > 0)
  const best = done.reduce<SeasonState | null>((pick, season) => {
    if (!season.tier || finishOf(season) === null) return pick
    if (!pick?.tier) return season
    const rank = (item: SeasonState) => TIER_RANK[item.tier!] * 100 - (finishOf(item) ?? 99)
    return rank(season) > rank(pick) ? season : pick
  }, null)
  const bestFinish = best ? finishOf(best) : null
  return `${trophyCabinet()}<div class="kpi-row club-kpis">
      ${tile('已完成赛季', String(done.length), seasons.length > done.length ? '本赛季进行中' : '')}
      ${tile('联赛冠军', String(titles))}
      ${tile('升级次数', String(promotions))}
      ${tile('历史最佳', best && bestFinish !== null ? `${seasonLeague(best)} 第 ${bestFinish} 名` : finishes.length ? `第 ${Math.min(...finishes)} 名` : '—')}
      ${tile('联赛总战绩', `${total.won} 胜 ${total.drawn} 平 ${total.lost} 负`, `进 ${total.gf} 失 ${total.ga}`)}
    </div>
    ${panel('历年联赛成绩', `<div class="table-scroll"><table class="dt"><thead><tr><th>赛季</th><th>联赛</th><th class="num">名次</th><th class="num">场次</th><th class="num">胜 / 平 / 负</th><th class="num">进 : 失</th><th class="num">积分</th><th>冠军</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint pad">只统计联赛；友谊赛和升级附加赛不计入。升降级按下一个赛季所在的联赛级别判断。</p>`, { flush: true })}`
}

/** 联机时可以改俱乐部名字；名字由服务器查重名和字数。 */
function renameRow(): string {
  if (!isOnlineMode()) return ''
  return `<div class="club-rename">
    <label for="club-name-input">俱乐部名字</label>
    <input id="club-name-input" type="text" maxlength="${CLUB_NAME_MAX}" value="${esc(game.clubName)}" placeholder="最多 ${CLUB_NAME_MAX} 个字" autocomplete="off" data-club-name-input>
    <button class="btn small" data-action="club-rename" ${game.activeMatch ? 'disabled' : ''}>改名</button>
    <span class="muted small">最多 ${CLUB_NAME_MAX} 个字，不能和全服已有球队重名；改名后所有玩家看到的都是新名字。</span>
  </div>`
}

/** 等级内的 5 个阶段；每个等级的第 5 阶段必成。 */
function stagePips(stage: number): string {
  const current = facilityStageInLevel(stage)
  return `<span class="pips" aria-label="第 ${current} 阶段 / ${STAGES_PER_LEVEL}">${Array.from({ length: STAGES_PER_LEVEL }, (_, index) => `<i class="${index < current ? 'on' : ''}"></i>`).join('')}</span>`
}

function nameCell(player: Player): string {
  return `<td class="name-cell"><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${loanBadge(player)}${player.youthOrigin ? '<span class="youth-badge">青训</span>' : ''}<small>${esc(player.enName)}</small>${player.styleImprint || player.routeId ? `<small class="imprint-line">${styleImprintTableTag(player)}</small>` : ''}</td>`
}

function boardConfidenceLabel(confidence: number): { text: string; tone: string } {
  if (confidence >= 80) return { text: '高度信任', tone: 'good' }
  if (confidence >= 60) return { text: '信任稳固', tone: 'info' }
  if (confidence >= 40) return { text: '保持观望', tone: 'gold' }
  return { text: '信任危机', tone: 'bad' }
}

function boardFocusSelector(
  selected: BoardFocus,
  scope: 'offseason' | 'current',
  disabled: boolean,
  tier?: TierId,
): string {
  return `<div class="board-focus-box">
    <div class="board-focus-head">
      <b>考核重心（调整联赛 / 杯赛评分比重）</b>
      <span class="muted small">不改变预算与工资帽，与目标档位同步在第 ${BOARD_CHOICE_MAX_ROUND} 轮结束后锁定</span>
    </div>
    <div class="board-focus-grid">
      ${BOARD_FOCUS_ORDER.map((focus) => {
        const meta = BOARD_FOCUS_META[focus]
        const active = focus === selected
        return `<button type="button" class="board-focus-card ${active ? 'selected' : ''}" data-action="board-choose-focus" data-focus="${focus}" data-scope="${scope}" ${tier ? `data-tier="${tier}"` : ''} aria-pressed="${active}" ${disabled || active ? 'disabled' : ''}>
          <div class="board-focus-card-head"><b>${esc(meta.label)}</b>${tag(meta.shortLabel, active ? 'gold' : '')}</div>
          <small class="muted">${esc(meta.tagline)}</small>
        </button>`
      }).join('')}
    </div>
  </div>`
}

function boardOptionCard(
  option: BoardGoalOption,
  selected: boolean,
  scope: 'offseason' | 'current',
  disabled: boolean,
  tier?: TierId,
  lockReason?: string | null,
  ffpUnified = false,
  balanceCover?: { total: number; affordable: boolean } | null,
): string {
  const meta = BOARD_AMBITION_META[option.ambition]
  const cupName = BOARD_CUP_LABELS[option.cupId]
  const locked = !!lockReason
  const badge = locked
    ? tag('已锁定', 'bad')
    : option.ambition === 'expected'
      ? tag('推荐', 'gold')
      : option.ambition === 'ambitious'
        ? tag('高风险高回报', 'info')
        : tag('稳健', '')
  const btnText = locked
    ? '已锁定（不可选）'
    : selected
      ? (scope === 'offseason' ? '已预选（换季生效）' : '当前已选')
      : (scope === 'offseason' ? `预选${meta.label}` : `切换为${meta.label}`)
  const grantText = (value: number) => value === 0 ? '0（信任危机停发）' : value.toLocaleString()
  const coverNote = !locked && !selected && balanceCover && balanceCover.total > 0
    ? `<p class="small ${balanceCover.affordable ? 'warn-text' : 'down'} board-opt-lock">${balanceCover.affordable
      ? `已花预算超出该档位，切换将从余额补足 ${balanceCover.total.toLocaleString()}`
      : `已花预算超出该档位 ${balanceCover.total.toLocaleString()}，当前余额不足补足`}</p>`
    : ''
  return `<div class="board-opt ${selected ? 'selected' : ''} ${locked ? 'locked' : ''}">
    <div class="board-opt-head">
      <b>${esc(meta.label)}</b>
      ${badge}
    </div>
    <p class="muted small board-opt-desc">${esc(meta.tagline)}</p>
    ${locked ? `<p class="small down board-opt-lock">${esc(lockReason!)}</p>` : coverNote}
    <dl class="board-opt-dl">
      <div><dt>联赛目标</dt><dd><b>前 ${option.leagueTarget} 名</b></dd></div>
      <div><dt>${esc(cupName)}目标</dt><dd><b>${esc(BOARD_CUP_STAGE_LABELS[option.cupTarget])}</b></dd></div>
      <div><dt>独立转会预算</dt><dd class="num-text ${option.transferGrant === 0 ? 'down' : ''}"><b>${grantText(option.transferGrant)}</b></dd></div>
      <div><dt>独立设施预算</dt><dd class="num-text ${option.facilityGrant === 0 ? 'down' : ''}"><b>${grantText(option.facilityGrant)}</b></dd></div>
      ${ffpUnified
        ? '<div><dt>薪资帽口径</dt><dd><b>FFP 统一接管</b></dd></div>'
        : `<div><dt>基础工资帽 / 轮</dt><dd class="num-text"><b>${option.wageCap.toLocaleString()}</b></dd></div>`}
      <div><dt>达标 / 超额奖金</dt><dd class="num-text">${option.meetBonus.toLocaleString()} / ${option.exceedBonus.toLocaleString()}</dd></div>
    </dl>
    <button class="btn small ${selected && !locked ? 'ghost' : 'primary'}" data-action="board-choose" data-ambition="${option.ambition}" data-scope="${scope}" ${tier ? `data-tier="${tier}"` : ''} ${disabled || selected || locked ? 'disabled' : ''}>${btnText}</button>
  </div>`
}

function boardTab(): string {
  const board = ensureBoard(game)
  syncBoardLockState(game)
  if (game.season.finished && !board.offseasonPreview) {
    refreshOffseasonBoardPreview(game)
  }
  const active = isBoardBudgetActive(game)
  const ffpUnified = isBoardWageCapReplacedByFfp(game)
  const economy = economyOf(game)
  const confMeta = boardConfidenceLabel(board.confidence)
  const lastGrade = board.lastGrade ? BOARD_GRADE_META[board.lastGrade] : null
  const inCrisis = isBoardTrustCrisis(board.confidence)
  const currentAmbitiousLock = ambitiousLockReason(board.confidence, board.lastGrade)
  const statusBanner = inCrisis
    ? `<div class="banner bad" style="margin-top:10px">${icon('flag', 16)}<b>信任危机（信任度 &lt; ${BOARD_CRISIS_CONFIDENCE}）：已停发独立转会预算与设施预算，${ffpUnified ? '' : '基础工资帽大幅下调，'}并锁定「野心档」</b><span>请通过稳妥/基准档达成赛季目标恢复信任度（≥ ${BOARD_CRISIS_CONFIDENCE} 解除停发，≥ ${BOARD_AMBITIOUS_MIN_CONFIDENCE} 且上季达 B 及以上解锁野心档）。</span></div>`
    : currentAmbitiousLock
      ? `<div class="banner gold" style="margin-top:10px">${icon('flag', 16)}<b>${esc(currentAmbitiousLock)}</b><span>请先选择「稳妥档」或「基准档」并取得 B 级及以上表现。</span></div>`
      : ''

  const headerCard = panel('董事会信任度与政策', `
    <div class="board-conf-row">
      <div class="board-conf-lead">
        ${staffAvatar('chairman', 48, '董事会代表')}
        <div class="board-conf-main">
          <div class="board-conf-title">
            <span class="muted small">当前信任度</span>
            <b class="board-conf-num">${board.confidence} <small>/ 100</small></b>
            ${tag(confMeta.text, confMeta.tone)}
            ${lastGrade ? tag(`上季考核 ${lastGrade.label}`, lastGrade.tone) : tag('首次考核将于第 2 赛季末进行', 'info')}
          </div>
          ${meter(board.confidence)}
        </div>
      </div>
      <div class="board-policy-pills">
        <div><span class="muted small">卖人收入归属</span><b>100% 进俱乐部余额</b></div>
        ${ffpUnified ? `<div><span class="muted small">FFP 软帽</span><b>${FFP_SOFT_CAP[game.season.tier!].toLocaleString()} / 轮</b></div>` : `
        <div><span class="muted small">商业工资帽加成</span><b>+${boardCommercialWageBonus(economy).toLocaleString()} / 轮</b></div>
        <div><span class="muted small">滑块换算比率</span><b>${BOARD_WAGE_SLIDER_ROUNDS} : 1</b></div>`}
      </div>
    </div>
    ${statusBanner}
    <p class="hint">每赛季开启时由董事会分别拨付「独立转会预算」与「独立设施预算」，均与俱乐部自有余额互不冲突：买人优先抵扣转会预算、升级设施优先抵扣设施预算，预算用完后仍可直接用余额支付。${ffpUnified ? '商业收入和目标档位不改变 FFP 软帽。' : '每轮工资帽严格生效，超帽无法签人。'}星联杯成绩作为额外荣誉加分计入赛季末考核（仅加分不扣分，跨级下克上加分更高）。未达标会影响信任度和下季预算；信任度 &lt; ${BOARD_AMBITIOUS_MIN_CONFIDENCE} 或上季 C/D 级时锁定「野心档」，信任危机（&lt; ${BOARD_CRISIS_CONFIDENCE}）将停发全部独立转会与设施预算。</p>
  `)

  let currentSection = ''
  if (active && board.current) {
    const m = board.current
    const currentRank = game.season.table.findIndex((row) => row.teamId === PLAYER_TEAM_ID) + 1
    const leagueOnTrack = currentRank > 0 && currentRank <= m.leagueTarget
    const squadKey = game.world?.clubs.find((club) => club.id === 'player')?.squadKey
    const clubIds = ['player', ...(squadKey ? [squadKey] : [])]
    const cupStatus = evaluateClubCupStage(game.world?.seasonCups, clubIds, m.cupId)
    const cupOnTrack = BOARD_CUP_STAGE_RANK[cupStatus.stage] >= BOARD_CUP_STAGE_RANK[m.cupTarget]
    const currentFocus = resolveBoardFocus(m.focus)
    const focusMeta = BOARD_FOCUS_META[currentFocus]
    const leagueWeightPct = Math.round(focusMeta.leagueWeight * 100)
    const cupWeightPct = Math.round(focusMeta.cupWeight * 100)
    const crossStatus = evaluateClubCupStage(game.world?.seasonCups, clubIds, 'cross')
    const crossBonus = crossStatus.cupPresent ? effectiveCrossCupBonus(m.tier, crossStatus.stage, currentFocus) : 0

    const committed = isOnlineMode() ? committedFunds(marketState.auctions, onlineState.user?.id ?? '', undefined, game) : 0
    const ffpEval = ffpUnified ? previewGameFfp(game, isOnlineMode() ? onlineState.user?.id : undefined) : null
    const bounds = boardSliderBounds(game, committed)
    const effectiveCap = boardEffectiveWageCap(game) ?? m.wageCap
    const wages = worldWageBill(game)
    const wageHeadroom = effectiveCap - wages
    const commercialBonus = boardCommercialWageBonus(economy)

    // 计算当前滑块范围与安全步长（38 的整数倍）
    const sliderMin = bounds?.minTransferDelta ?? 0
    const sliderMax = bounds?.maxTransferDelta ?? 0
    const draftRaw = Math.max(sliderMin, Math.min(sliderMax, ui.boardSliderDraft))
    const draftWageDelta = draftRaw === 0
      ? 0
      : draftRaw > 0
        ? -Math.floor(draftRaw / BOARD_WAGE_SLIDER_ROUNDS)
        : Math.floor((-draftRaw) / BOARD_WAGE_SLIDER_ROUNDS)
    const draftTransferDelta = -draftWageDelta * BOARD_WAGE_SLIDER_ROUNDS
    ui.boardSliderDraft = draftTransferDelta
    const span = sliderMax - sliderMin
    const sliderStep = span >= BOARD_WAGE_SLIDER_ROUNDS * 500
      ? BOARD_WAGE_SLIDER_ROUNDS * 100
      : span >= BOARD_WAGE_SLIDER_ROUNDS * 50
        ? BOARD_WAGE_SLIDER_ROUNDS * 10
        : BOARD_WAGE_SLIDER_ROUNDS

    const previewTransfer = m.transferBudget + draftTransferDelta
    const previewBaseWage = m.wageCap + draftWageDelta
    const previewEffWage = previewBaseWage + commercialBonus

    const liveRankScore = Math.round(m.teamRating ?? lineupRating(game.roster, game.lineup, game.cards))
    const canSwitch = canSwitchCurrentBoardAmbition(game)
    const ambitionLabel = BOARD_AMBITION_META[m.ambition].label
    const cupOptional = m.cupTarget === 'none'
    const cupProgressTone = cupStatus.cupPresent && (cupOptional ? cupStatus.stage !== 'none' : cupOnTrack) ? 'up' : 'muted'
    const shiftedBanner = m.previewTargetBeforeRoll
      ? `<div class="banner gold" style="margin-bottom:10px">${icon('flag', 16)}<b>换季分完组后战力排位变化，开季目标已按新分区重算</b><span>休赛期预览「${esc(ambitionLabel)}」为联赛前 ${m.previewTargetBeforeRoll.leagueTarget} 名 / ${esc(BOARD_CUP_STAGE_LABELS[m.previewTargetBeforeRoll.cupTarget])}（预估第 ${m.previewTargetBeforeRoll.powerRank}），换季实测新分区战力第 ${m.powerRank} 名，现为联赛前 ${m.leagueTarget} 名 / ${esc(BOARD_CUP_STAGE_LABELS[m.cupTarget])}。第 ${BOARD_CHOICE_MAX_ROUND} 轮结束前可随时改选下方其他档位。</span></div>`
      : ''

    currentSection = `
      <div class="grid two board-grid">
        ${panel(`第 ${m.seasonIndex} 赛季董事会目标`, `
          <div class="board-targets">
            <div class="board-target-item">
              <span class="muted small">联赛目标（权重 ${cupOptional ? '100%' : `${leagueWeightPct}%`}）</span>
              <b>${esc(worldTierLabel(m.tier))} · 前 ${m.leagueTarget} 名</b>
              <span class="small ${currentRank ? (leagueOnTrack ? 'up' : 'down') : 'muted'}">${currentRank ? `当前第 ${currentRank} 名 · ${leagueOnTrack ? '达标区间' : '暂未达标'}` : '开赛后统计'}</span>
            </div>
            <div class="board-target-item">
              <span class="muted small">${esc(BOARD_CUP_LABELS[m.cupId])}目标（${cupOptional ? `无硬性要求 · 额外加分${focusMeta.cupBonusMul !== 1 ? ` ×${focusMeta.cupBonusMul.toFixed(2)}` : ''}` : `权重 ${cupWeightPct}%`}）</span>
              <b>${esc(BOARD_CUP_STAGE_LABELS[m.cupTarget])}</b>
              <span class="small ${cupProgressTone}">${cupStatus.cupPresent ? `当前进度：${esc(BOARD_CUP_ACTUAL_STAGE_LABELS[cupStatus.stage])}` : '第 6 轮后按排名抽签产生'}</span>
            </div>
            <div class="board-target-item">
              <span class="muted small">星联杯（荣誉加分${focusMeta.cupBonusMul !== 1 ? ` ×${focusMeta.cupBonusMul.toFixed(2)}` : ''} · 不扣分）</span>
              <b>${crossStatus.cupPresent ? esc(BOARD_CUP_ACTUAL_STAGE_LABELS[crossStatus.stage]) : '第 6 轮产生 32 强'}</b>
              <span class="small ${crossBonus > 0 ? 'up' : 'muted'}">${crossStatus.cupPresent ? (crossBonus > 0 ? `当前评分加成 +${Math.round(crossBonus * 100)} 分` : crossStatus.stage === 'qualified' ? '小组出线起计入荣誉加分' : '未参赛不扣分') : '跨级晋级/夺冠可大幅提振总评'}</span>
            </div>
          </div>
          <div class="board-meta-strip">
            <span>档位：<b>${esc(ambitionLabel)}</b> ${m.locked ? tag('已锁定', '') : tag(`第 ${BOARD_CHOICE_MAX_ROUND} 轮结束前可调`, 'gold')}</span>
            <span>考核重心：<b>${esc(focusMeta.label)}（${esc(focusMeta.shortLabel)}）</b></span>
            <span>赛季初战力：<b>RANK ${liveRankScore.toLocaleString()} · 第 ${m.powerRank} / ${m.totalClubs}</b></span>
            <span>达标 / 超额奖金：<b class="num-text">${m.meetBonus.toLocaleString()} / ${m.exceedBonus.toLocaleString()}</b></span>
          </div>
          <div class="board-budget-kpis">
            <div class="board-kpi">
              <span class="muted small">独立转会预算</span>
              <b class="num-text">${m.transferBudget.toLocaleString()}</b>
              <small class="muted">初始 ${m.initialTransferBudget.toLocaleString()} · 优先抵扣买人，用完可用余额${committed > 0 ? ` · 竞拍占 ${committed.toLocaleString()}` : ''}</small>
            </div>
            <div class="board-kpi">
              <span class="muted small">独立设施预算</span>
              <b class="num-text">${m.facilityBudget.toLocaleString()}</b>
              <small class="muted">初始 ${m.initialFacilityBudget.toLocaleString()} · 优先抵扣设施升级，用完可用余额</small>
            </div>
            ${ffpUnified && ffpEval ? `
            <div class="board-kpi ${ffpEval.tierLevel >= 3 ? 'over-cap' : ''}">
              <span class="muted small">FFP 注册薪资帽（已统一接管）</span>
              <b class="num-text">${ffpEval.totalCapHit.toLocaleString()} / ${ffpEval.capLimit.toLocaleString()}</b>
              <small class="${ffpEval.tierLevel >= 2 ? 'down' : 'muted'}">当前 ${ffpEval.tierLevel} 档 · 合同周薪 ${wages.toLocaleString()}/轮 · 不再触发旧董事会硬工资帽拦截</small>
            </div>` : `
            <div class="board-kpi ${wageHeadroom < 0 ? 'over-cap' : ''}">
              <span class="muted small">每轮有效工资帽</span>
              <b class="num-text">${wages.toLocaleString()} / ${effectiveCap.toLocaleString()}</b>
              <small class="${wageHeadroom < 0 ? 'down' : 'muted'}">${wageHeadroom >= 0 ? `剩余空间 +${wageHeadroom.toLocaleString()}/轮` : `已超帽 ${(-wageHeadroom).toLocaleString()}/轮（禁签高薪新援）`} · 基础 ${m.wageCap.toLocaleString()} + 商业 ${commercialBonus.toLocaleString()}</small>
            </div>`}
          </div>
        `)}
        ${ffpUnified ? panel('S5 薪资帽统一接管 · 预算管理', `
          <p class="hint">第 ${FFP_START_SEASON} 赛季起，全级别联赛（冠联 75 万 / 甲级 35 万 / 先锋 20 万）的薪资帽已<b>统一归口 FFP 财政公平规则</b>，不再启用旧董事会基础工资帽硬拦截与 38:1 预算滑块。董事会继续负责独立转会预算、设施预算、赛季目标考核与追加预算审批。</p>
          <div class="board-slider-actions" style="margin-top:12px">
            <button class="btn small primary" data-action="go-club" data-tab="ffp">前往 FFP 薪资帽面板</button>
            <button class="btn small" data-action="board-extra-budget" ${(game.boardExtraBudgetSeason === (game.world?.seasonIndex ?? game.season.index) || board.confidence < 70 || (economy.ffpTaxArrears ?? 0) > 0 || (economy.transferDebtArrears ?? 0) > 0) ? 'disabled title="需信任度 ≥ 70、无欠税分期欠款、余额充裕且每季限申请 1 次"' : ''}>申请额外转会预算 (+${board.confidence >= 85 ? '25%' : '15%'})</button>
          </div>
        `) : panel('转会预算 ↔ 工资帽调拨滑块', `
          <p class="hint">按 <b>${BOARD_WAGE_SLIDER_ROUNDS} : 1</b>（1 赛季 38 轮）自由在转会预算与每轮基础工资帽之间划转额度；<b>设施预算严格独立，不参与滑块调拨</b>。</p>
          <div class="board-slider-box">
            <div class="board-slider-ends">
              <span class="small muted">← 转入工资帽（最多 +${(bounds?.maxWageDelta ?? 0).toLocaleString()}/轮）</span>
              <span class="small muted">转入转会预算（最多 +${(bounds?.maxTransferDelta ?? 0).toLocaleString()}）→</span>
            </div>
            <input id="board-budget-slider" type="range" min="${sliderMin}" max="${sliderMax}" step="${sliderStep}" value="${draftTransferDelta}" ${sliderMin === sliderMax ? 'disabled' : ''} aria-label="转会预算与工资帽滑块">
            <div class="board-slider-preview" data-board-slider-preview data-base-transfer="${m.transferBudget}" data-base-wage="${m.wageCap}" data-commercial="${commercialBonus}" data-wages="${wages}">
              <div>
                <span class="muted small">调整后转会预算</span>
                <b class="num-text" data-board-preview-transfer>${previewTransfer.toLocaleString()}</b>
                <small class="${draftTransferDelta > 0 ? 'up' : draftTransferDelta < 0 ? 'down' : 'muted'}" data-board-preview-tdelta>${draftTransferDelta === 0 ? '未变动' : `${draftTransferDelta > 0 ? '+' : ''}${draftTransferDelta.toLocaleString()}`}</small>
              </div>
              <div>
                <span class="muted small">调整后有效工资帽 / 轮</span>
                <b class="num-text" data-board-preview-wage>${previewEffWage.toLocaleString()}</b>
                <small class="${draftWageDelta > 0 ? 'up' : draftWageDelta < 0 ? 'down' : 'muted'}" data-board-preview-wdelta>${draftWageDelta === 0 ? `基础 ${m.wageCap.toLocaleString()} + 商业 ${commercialBonus.toLocaleString()}` : `${draftWageDelta > 0 ? '+' : ''}${draftWageDelta.toLocaleString()}/轮（基础 ${previewBaseWage.toLocaleString()}）`}</small>
              </div>
            </div>
            <div class="board-slider-actions">
              <button class="btn small primary" data-action="board-slider-apply" data-board-slider-apply ${draftTransferDelta === 0 ? 'disabled' : ''}>应用调整</button>
              <button class="btn small ghost" data-action="board-slider-reset" data-board-slider-reset ${draftTransferDelta === 0 ? 'disabled' : ''}>重置</button>
              <button class="btn small" data-action="board-extra-budget" ${(game.boardExtraBudgetSeason === (game.world?.seasonIndex ?? game.season.index) || board.confidence < 70 || (economy.ffpTaxArrears ?? 0) > 0 || (economy.transferDebtArrears ?? 0) > 0) ? 'disabled title="需信任度 ≥ 70、无欠税分期欠款、余额充裕且每季限申请 1 次"' : ''}>申请额外转会预算 (+${board.confidence >= 85 ? '25%' : '15%'})</button>
              ${m.sliderShift !== 0 ? `<span class="muted small">本季累计滑块净调拨：转会预算 ${m.sliderShift > 0 ? '+' : ''}${m.sliderShift.toLocaleString()}</span>` : ''}
            </div>
          </div>
        `)}
      </div>
      ${canSwitch ? panel(`开季目标确认与档位切换（第 ${game.season.round} / ${BOARD_CHOICE_MAX_ROUND} 轮可调）`, `
        ${shiftedBanner}
        <p class="hint">三档目标按本队当前 RANK 在分区的战力排位动态生成；开季前 ${BOARD_CHOICE_MAX_ROUND} 轮内可切换目标档位（按新旧档位差额实时调整独立预算${ffpUnified ? '' : '与工资帽'}；下调时若已花预算超出新档位额度，可用俱乐部余额补足差额）与联赛/杯赛考核重心，第 ${BOARD_CHOICE_MAX_ROUND} 轮结束后自动锁定。</p>
        ${boardFocusSelector(currentFocus, 'current', false)}
        <div class="board-options">${m.options.map((opt) => {
          const transferShortfall = Math.max(0, -(m.transferBudget + (opt.transferGrant - m.initialTransferBudget)))
          const facilityShortfall = Math.max(0, -(m.facilityBudget + (opt.facilityGrant - m.initialFacilityBudget)))
          const totalShortfall = transferShortfall + facilityShortfall
          const cover = totalShortfall > 0
            ? { total: totalShortfall, affordable: economy.balance >= totalShortfall }
            : null
          return boardOptionCard(opt, opt.ambition === m.ambition, 'current', false, undefined, opt.ambition === 'ambitious' ? currentAmbitiousLock : null, ffpUnified, cover)
        }).join('')}</div>
        <div class="board-lock-row">
          <button class="btn small ghost" data-action="board-choose" data-ambition="${m.ambition}" data-scope="current" data-lock="1">确认并立即锁定「${esc(ambitionLabel)} · ${esc(focusMeta.label)}」</button>
        </div>
      `) : ''}
    `
  } else if (!game.season.finished) {
    currentSection = panel('第 1 赛季保护期（未启用预算与工资帽限制）', `
      <ul class="rule-list">
        <li>${icon('info', 13)}第 1 赛季由董事会全额承担球员工资，不限制转会预算、设施预算或工资帽，方便新俱乐部完成初步建队。</li>
        <li>${icon('flag', 13)}第 38 轮常规赛结束进入休赛期后，董事会将立即发布<b>第 2 赛季三档目标方案</b>（稳妥 / 基准 / 野心），供你提前选择并预览下赛季独立预算。</li>
        <li>${icon('coin', 13)}第 2 赛季起，每赛季换季时直接拨付独立的<b>转会预算</b>与<b>设施预算</b>（均优先抵扣，用完可用自有余额），并严格启用<b>每轮工资帽</b>与 <b>38 : 1 转会↔工资帽滑块</b>；未完成目标将扣减信任度并削减下赛季预算。</li>
      </ul>
    `)
  }

  let offseasonSection = ''
  if (game.season.finished && board.offseasonPreview) {
    const prev = board.offseasonPreview
    const prevLock = prev.ambitiousLockReason ?? null
    const budgetText = prev.inTrustCrisis ? '0%（信任危机停发）' : `${Math.round(prev.budgetMultiplier * 100)}%`
    const wagePolicy = (tier: TierId) => isFfpActive(prev.nextSeasonIndex, tier)
      ? `FFP 软帽 ${FFP_SOFT_CAP[tier].toLocaleString()}`
      : `工资帽系数 ${Math.round(prev.wageMultiplier * 100)}%`
    const prevRankScore = Math.round(prev.teamRating ?? lineupRating(game.roster, game.lineup, game.cards))
    if (!prev.confirmed) {
      const isD1Playoff = prev.projectedTier === 'division1'
      const promoTier = isD1Playoff ? 'champions' : 'division1'
      const stayTier = prev.projectedTier
      const eventName = isD1Playoff ? '精英升级附加赛' : '升级杯'
      const promoLabel = isD1Playoff ? '冠军联赛' : '精英联赛'
      const stayLabel = isD1Playoff ? '精英联赛' : '先锋联赛'
      const promoShort = isD1Playoff ? '升冠联' : '升精英'
      const stayShort = isD1Playoff ? '留精英' : '留先锋'
      const pickedPromo: BoardAmbition = board.pendingChoicesByTier?.[promoTier] ?? 'expected'
      const pickedStay: BoardAmbition = board.pendingChoicesByTier?.[stayTier] ?? 'expected'
      const pickedPromoFocus: BoardFocus = resolveBoardFocus(board.pendingFocusByTier?.[promoTier])
      const pickedStayFocus: BoardFocus = resolveBoardFocus(board.pendingFocusByTier?.[stayTier])
      const hasPromoPicked = !!board.pendingChoicesByTier?.[promoTier]
      const hasStayPicked = !!board.pendingChoicesByTier?.[stayTier]
      const hasPromoAnyPicked = hasPromoPicked || !!board.pendingFocusByTier?.[promoTier]
      const hasStayAnyPicked = hasStayPicked || !!board.pendingFocusByTier?.[stayTier]
      offseasonSection = panel(`休赛期通知 · ${eventName}激战中，请分别为「升级 / 留级」各预选一套第 ${prev.nextSeasonIndex} 赛季方案`, `
        <div class="banner gold">
          ${icon('clock', 16)}
          <b>正在争夺升级席位 · 支持双情景提前预选（换季自动匹配真实级别）</b>
          <span>当前 RANK ${prevRankScore.toLocaleString()} · ${promoShort}预选：<b>${esc(BOARD_AMBITION_META[pickedPromo].label)}/${esc(BOARD_FOCUS_META[pickedPromoFocus].label)}</b>${hasPromoAnyPicked ? '' : '（默认）'} · ${stayShort}预选：<b>${esc(BOARD_AMBITION_META[pickedStay].label)}/${esc(BOARD_FOCUS_META[pickedStayFocus].label)}</b>${hasStayAnyPicked ? '' : '（默认）'}</span>
        </div>
        <p class="hint">三档目标按本队当前 RANK 在目标级别中的战力排位动态生成 · 预算系数 ${budgetText} · 升级：${wagePolicy(promoTier)} · 留级：${wagePolicy(stayTier)}。现在就能把「升入${promoLabel.slice(0, 2)}」和「留在${stayLabel.slice(0, 2)}」两套意向（含联赛/杯赛考核重心）都选好，换季时系统自动按${eventName}最终结果生效对应那一套；开季前 ${BOARD_CHOICE_MAX_ROUND} 轮内仍可调整。</p>
        ${prev.promotionOptions?.length ? `<h4 class="board-scenario-title">${tag('情景一', 'good')} 若${eventName}成功升入「${promoLabel}」${prev.promotionPowerRank ? `（RANK ${prevRankScore.toLocaleString()} · 战力预估第 ${prev.promotionPowerRank}/${prev.promotionTotalClubs ?? 20}）` : ''}· 当前预选：<b>${esc(BOARD_AMBITION_META[pickedPromo].label)}</b>${hasPromoPicked ? '' : '<small class="muted">（默认）</small>'}</h4>
        ${boardFocusSelector(pickedPromoFocus, 'offseason', false, promoTier)}
        <div class="board-options">${prev.promotionOptions.map((opt) => boardOptionCard(opt, opt.ambition === pickedPromo, 'offseason', false, promoTier, opt.ambition === 'ambitious' ? prevLock : null, isFfpActive(prev.nextSeasonIndex, promoTier))).join('')}</div>` : ''}
        <h4 class="board-scenario-title">${tag('情景二', 'info')} 若${eventName}未出线留在「${stayLabel}」（RANK ${prevRankScore.toLocaleString()} · 战力预估第 ${prev.powerRank}/${prev.totalClubs}）· 当前预选：<b>${esc(BOARD_AMBITION_META[pickedStay].label)}</b>${hasStayPicked ? '' : '<small class="muted">（默认）</small>'}</h4>
        ${boardFocusSelector(pickedStayFocus, 'offseason', false, stayTier)}
        <div class="board-options">${prev.options.map((opt) => boardOptionCard(opt, opt.ambition === pickedStay, 'offseason', false, stayTier, opt.ambition === 'ambitious' ? prevLock : null, isFfpActive(prev.nextSeasonIndex, stayTier))).join('')}</div>
      `)
    } else {
      const picked: BoardAmbition = board.pendingChoicesByTier?.[prev.projectedTier] ?? board.pendingChoice ?? 'expected'
      const pickedFocus: BoardFocus = resolveBoardFocus(board.pendingFocusByTier?.[prev.projectedTier] ?? board.pendingFocus)
      offseasonSection = panel(`休赛期通知 · 第 ${prev.nextSeasonIndex} 赛季董事会目标与预算预选`, `
        <div class="banner ${prev.inTrustCrisis ? 'bad' : 'good'}">
          ${icon('star', 16)}
          <b>下赛季级别已确认：${esc(worldTierLabel(prev.projectedTier))}</b>
          <span>当前 RANK ${prevRankScore.toLocaleString()}（战力预估第 ${prev.powerRank}/${prev.totalClubs}）· 预算系数 ${budgetText} · ${wagePolicy(prev.projectedTier)} · 当前预选：<b>${esc(BOARD_AMBITION_META[picked].label)} · ${esc(BOARD_FOCUS_META[pickedFocus].label)}</b></span>
        </div>
        <p class="hint">三档目标按本队当前 RANK 在本分区的战力排位动态生成；休赛期可随时更改预选档位与联赛/杯赛考核重心，换季开启第 ${prev.nextSeasonIndex} 赛季时自动按所选方案生效（未选默认「基准档 · 均衡考核」）；开季前 ${BOARD_CHOICE_MAX_ROUND} 轮内仍可最后调整一次。</p>
        ${boardFocusSelector(pickedFocus, 'offseason', false, prev.projectedTier)}
        <div class="board-options">${prev.options.map((opt) => boardOptionCard(opt, opt.ambition === picked, 'offseason', false, prev.projectedTier, opt.ambition === 'ambitious' ? prevLock : null, isFfpActive(prev.nextSeasonIndex, prev.projectedTier))).join('')}</div>
      `)
    }
  }

  const budgetMultiplierCell = (entry: BoardEvaluation): string => {
    if (!entry.budgetMultiplierWaived) return `${Math.round(entry.nextBudgetMultiplier * 100)}%`
    const original = entry.originalBudgetMultiplier !== undefined ? `（原倍率 ${Math.round(entry.originalBudgetMultiplier * 100)}%）` : ''
    const tip = `董事会此前存在问题，导致本次考核的「下季预算倍率」被错误压低。已对所有教练一次性免除这项处罚，倍率按 100% 计算${original}，并已把当前赛季的转会与设施预算按 100% 补足。仅此一次，之后恢复正常规则。`
    return `<span class="mul-waived">100%</span><span class="help-dot" ${tipAttrs('预算倍率免罚', tip)}>?</span>`
  }

  const historyRows = board.history.map((entry) => {
    const grade = BOARD_GRADE_META[entry.grade]
    const delta = entry.confidenceAfter - entry.confidenceBefore
    return `<tr>
      <td class="strong">第 ${entry.seasonIndex} 赛季</td>
      <td>${esc(worldTierLabel(entry.tier))}</td>
      <td>${esc(BOARD_AMBITION_META[entry.ambition].label)}${entry.focus && entry.focus !== 'balanced' ? `<br><small class="muted">${esc(BOARD_FOCUS_META[entry.focus].label)}</small>` : ''}</td>
      <td class="num">前 ${entry.leagueTarget} / <b>第 ${entry.leagueActual}</b></td>
      <td>${esc(BOARD_CUP_LABELS[entry.cupId])} ${esc(BOARD_CUP_STAGE_LABELS[entry.cupTarget])} / <b>${esc(BOARD_CUP_ACTUAL_STAGE_LABELS[entry.cupActual])}</b>${entry.crossCupActual && entry.crossCupActual !== 'none' ? `<br><small class="muted">星联杯 <b>${esc(BOARD_CUP_ACTUAL_STAGE_LABELS[entry.crossCupActual])}</b>${entry.crossCupBonus && entry.crossCupBonus > 0 ? ` <span class="up">(+${Math.round(entry.crossCupBonus * 100)}分)</span>` : ''}</small>` : ''}</td>
      <td>${tag(grade.label, grade.tone)}</td>
      <td class="num ${delta >= 0 ? 'up' : 'down'}">${entry.confidenceBefore} → ${entry.confidenceAfter} (${delta >= 0 ? '+' : ''}${delta})</td>
      <td class="num">${entry.bonusPaid > 0 ? `+${entry.bonusPaid.toLocaleString()}` : '<span class="muted">—</span>'}</td>
      <td class="num">${budgetMultiplierCell(entry)}</td>
    </tr>`
  }).join('')

  const historySection = panel(`历年董事会考核 <small>${board.history.length}</small>`, historyRows
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th>赛季</th><th>联赛</th><th>档位</th><th class="num">联赛目标 / 实际</th><th>杯赛目标 / 实际</th><th>评级</th><th class="num">信任度变化</th><th class="num">奖金</th><th class="num">下季预算倍率</th></tr></thead><tbody>${historyRows}</tbody></table></div>`
    : '<p class="muted pad">暂无考核记录。第 2 赛季起，每赛季换季结算后将在此记录董事会评定结果与下季预算奖惩。</p>', { flush: true })

  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  let sponsorBountySection = ''
  if (isSponsorBountyUnlocked(seasonIndex)) {
    if (!isOnlineMode() && !game.season.finished) ensureSponsorBountyOffers(game)
    const sb = game.sponsorBounty
    const activeContract = sb?.seasonIndex === seasonIndex ? sb.active : undefined
    const pendingOffers = sb?.seasonIndex === seasonIndex ? (sb.offers ?? []) : []
    const sbHistory = (sb?.history ?? []).slice().reverse().slice(0, 6)
    const curRound = Math.max(1, game.season.round ?? 1)
    const nextTrigger = SPONSOR_BOUNTY_TRIGGER_ROUNDS.find((r) => r > curRound)
    let sbBody = ''
    if (activeContract) {
      const pct = Math.min(100, Math.round((activeContract.progress / Math.max(1, activeContract.target)) * 100))
      sbBody = `<div class="sb-active-box">
        <div class="sb-offer-head">
          <div>${tag('执行中', 'good')} <b>${esc(activeContract.sponsorName)} · ${esc(activeContract.title)}</b></div>
          <span class="tag info num-text">第 ${activeContract.startRound}–${activeContract.endRound} 轮</span>
        </div>
        <p class="sb-offer-desc">${esc(activeContract.description)}</p>
        <div>${meter(pct)}<div class="muted small num-text" style="margin-top:4px">当前进度：${activeContract.progress} / ${activeContract.target}</div></div>
        <div class="sb-offer-rewards num-text"><span>达标奖金：+${activeContract.rewardGold.toLocaleString()}</span><span>球迷：+${activeContract.rewardFans.toLocaleString()}</span></div>
      </div>`
    } else if (pendingOffers.length > 0) {
      sbBody = `<p class="muted small">本窗口收到 ${pendingOffers.length} 份短期悬赏邀约，可 2 选 1 接单（达标立即发奖，未达标无现金罚款）：</p>
        <div class="sb-offers">${pendingOffers.map((offer) => `<article class="sb-offer-card">
          <div class="sb-offer-head">
            <b>${esc(offer.sponsorName)} · ${esc(offer.title)}</b>
            ${tag(offer.difficulty === 'hard' ? '高难' : '标准', offer.difficulty === 'hard' ? 'gold' : 'info')}
          </div>
          <p class="sb-offer-desc">${esc(offer.description)}（${offer.windowRounds} 轮窗口）</p>
          <div class="sb-offer-rewards num-text"><span>+${offer.rewardGold.toLocaleString()} 金币</span><span>+${offer.rewardFans.toLocaleString()} 球迷</span></div>
          <div class="sb-offer-foot"><button type="button" class="btn small primary" data-action="sponsor-bounty-accept" data-offer-id="${esc(offer.id)}">签下此悬赏</button></div>
        </article>`).join('')}</div>
        <div style="margin-top:8px;display:flex;justify-content:flex-end"><button type="button" class="btn small ghost" data-action="sponsor-bounty-decline">暂不接单</button></div>`
    } else {
      sbBody = `<p class="muted">${nextTrigger ? `当前无待签约的短期悬赏。下一批赞助商邀约将于第 ${nextTrigger} 轮送达。` : '本赛季短期悬赏窗口已全部结束。'}</p>`
    }
    const sbHistoryHtml = sbHistory.length
      ? `<div class="sb-history">${sbHistory.map((h) => `<div class="sb-history-row">
          <span><b>S${h.seasonIndex}</b> · ${esc(h.sponsorName)} · ${esc(h.title)} <small class="muted">(${h.progress}/${h.target})</small></span>
          <span>${h.status === 'completed' ? tag(`达标 +${h.rewardGold.toLocaleString()}`, 'good') : tag('未达标', '')}</span>
        </div>`).join('')}</div>`
      : ''
    sponsorBountySection = panel('赞助商短期悬赏', `${sbBody}${sbHistoryHtml}`, {
      aside: activeContract ? tag('合约执行中', 'good') : pendingOffers.length ? tag('待签约', 'gold') : tag('每 6 轮触发', 'info'),
    })
  }

  let rivalrySection = ''
  if (isRivalryUnlocked(seasonIndex)) {
    const rivals = game.rivalries ?? []
    const rivalryBody = rivals.length
      ? `<div class="rivalry-list">${rivals.map((r) => `<div class="rivalry-row">
          <div class="rivalry-row-main">
            <span class="derby-badge is-sm">🔥 ${esc(r.label)}</span>
            <b>${esc(r.opponentName)}</b>
            ${tag(rivalryHeatLabel(r.heat), r.heat >= 3 ? 'bad' : 'gold')}
            ${tag(rivalryReasonLabel(r.reason), 'info')}
          </div>
          <span class="muted small num-text">历史交锋 ${r.wins}胜 ${r.draws}平 ${r.losses}负 · 结仇于 S${r.createdSeason}</span>
        </div>`).join('')}</div>`
      : '<p class="muted">当前尚未建立宿敌档案。与同赛区传统德比对手交手、或赛季末与争冠对手分差 ≤ 6 分时将自动记入宿敌档案。</p>'
    rivalrySection = panel('俱乐部宿敌与德比档案', `${rivalryBody}<p class="hint">德比战主场门票收入额外 +18%（世纪德比 +25%），赢下德比额外涨粉 +40%，并在赛前预告与对手球探报告中突出展示。</p>`, {
      aside: tag(`${rivals.length} / 3 宿敌`, rivals.length ? 'gold' : 'info'),
    })
  }

  return `${offseasonSection}${headerCard}${currentSection}${sponsorBountySection}${rivalrySection}${historySection}`
}

const POSITION_WING_ICONS: Readonly<Record<PositionFacilityId, IconName>> = {
  st: 'challenge',
  cb: 'badge',
  cm: 'tactics',
  w: 'training',
  gk: 'lock',
}

function facilityPanel(section: 'basic' | 'complex', title: string, body: string, aside: string): string {
  const collapsed = ui.facilityCollapsed[section]
  const toggle = `<button type="button" class="facility-toggle" data-action="toggle-facility-panel" data-section="${section}" aria-expanded="${!collapsed}" aria-controls="facility-${section}">
    ${title}${icon('chevron', 17)}
  </button>`
  return panel(toggle, `<div id="facility-${section}"${collapsed ? ' hidden' : ''}>${collapsed ? '' : body}</div>`, {
    aside, className: 'facility-section', flush: collapsed,
  })
}

function renderPositionComplexPanel(seasonIndex: number, eco: ReturnType<typeof economyOf>, wageReserve: number, now: number): string {
  if (!isPositionComplexUnlocked(seasonIndex)) return ''
  settlePositionComplex(eco, now)
  const complex = positionComplexOf(eco)
  const wings = availablePositionWings(seasonIndex)
  const totalLv = positionComplexTotalLevel(complex, seasonIndex)
  const maxTotal = positionComplexMaxTotalLevel(seasonIndex)
  const builders = positionComplexBuilders(complex)
  const nextBuilderCost = nextPositionBuilderCost(complex)
  const jobs = positionComplexActiveJobs(complex)
  const jobsByWing = new Map(jobs.map((j) => [j.wing, j]))
  const allBusy = jobs.length >= builders

  let unlockBtnDisabledReason = ''
  if (nextBuilderCost !== null) {
    if (eco.balance < nextBuilderCost) unlockBtnDisabledReason = `俱乐部现金不足（需要 ${nextBuilderCost.toLocaleString()}）`
    else if (wageReserve > 0 && eco.balance - nextBuilderCost < wageReserve) unlockBtnDisabledReason = `解锁后余额将低于下轮工资安全线（需预留 ${Math.ceil(wageReserve).toLocaleString()}）`
  }
  const unlockBuilderBtn = nextBuilderCost !== null
    ? `<button class="btn small ${unlockBtnDisabledReason ? 'ghost' : 'primary'}" data-action="position-complex-unlock-builder" ${unlockBtnDisabledReason ? `disabled title="${esc(unlockBtnDisabledReason)}"` : `title="永久解锁第 ${builders + 1} 支施工队，可同时扩建最多 ${builders + 1} 座专项训练馆"`}>+ 解锁第 ${builders + 1} 支施工队（${(nextBuilderCost / 10_000).toFixed(0)}万）</button>`
    : tag(`施工队已满 (${POSITION_COMPLEX_MAX_BUILDERS}/${POSITION_COMPLEX_MAX_BUILDERS})`, 'gold')

  const activeJobsText = jobs.map((j) => {
    const def = POSITION_FACILITIES[j.wing]
    const span = Math.max(1, j.finishAt - j.startedAt)
    const rem = Math.min(span, Math.max(0, j.finishAt - now))
    return `<b>${esc(def.shortName)}</b> LV${j.targetLevel}（余 ${esc(formatConstructionRemaining(rem))}）`
  }).join(' · ')

  const summaryHtml = `<div class="pos-complex-summary${allBusy ? ' is-busy' : ''}">
    <div class="pos-complex-builder">
      ${jobs.length > 0
        ? `${tag(`施工中 ${jobs.length}/${builders}`, allBusy ? 'info' : 'good')}<span>${activeJobsText}</span>`
        : `${tag(`施工队空闲 0/${builders}`, 'good')}<span>当前可用 <b>${builders}</b> 支施工队（最高 ${POSITION_COMPLEX_MAX_BUILDERS} 支）· 消耗俱乐部现金（不计入 FFP 工资帽），提供非属性场内执行微调。</span>`}
    </div>
    <div class="pos-complex-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      ${unlockBuilderBtn}
      <span class="pos-complex-total num-text">总等级 <b>${totalLv}</b> / ${maxTotal}</span>
    </div>
  </div>`

  const cards = wings.map((wingId, idx) => {
    const def = POSITION_FACILITIES[wingId]
    const lv = positionWingLevel(complex, wingId)
    const isMax = lv >= POSITION_FACILITY_MAX_LEVEL
    const wingJob = jobsByWing.get(wingId)
    const isBuilding = Boolean(wingJob)
    const wingSpan = wingJob ? Math.max(1, wingJob.finishAt - wingJob.startedAt) : 1
    const wingRemainingMs = wingJob ? Math.min(wingSpan, Math.max(0, wingJob.finishAt - now)) : 0
    const wingPct = wingJob ? Math.max(0, Math.min(100, Math.round(((now - wingJob.startedAt) / wingSpan) * 100))) : 0
    const featured = idx === 0
    const nextLv = lv + 1
    const cost = isMax ? 0 : positionWingUpgradeCost(nextLv)
    const hours = isMax ? 0 : positionWingUpgradeHours(nextLv)
    const mainPct = (lv * 0.25).toFixed(2)
    const fillPct = Math.round((lv / POSITION_FACILITY_MAX_LEVEL) * 100)
    const unlockedMilestones = def.milestones.filter((m) => lv >= m.level).length
    let disabledReason = ''
    if (isMax) disabledReason = '该专项训练馆已满级'
    else if (isBuilding) disabledReason = '施工队正在扩建该场馆'
    else if (allBusy) disabledReason = builders < POSITION_COMPLEX_MAX_BUILDERS ? `全部 ${builders} 支施工队忙碌中，完工后或解锁新施工队可继续` : `全部 ${builders} 支施工队均在施工中，完工后可继续`
    else if (eco.balance < cost) disabledReason = `俱乐部现金不足（需要 ${cost.toLocaleString()}）`
    else if (wageReserve > 0 && eco.balance - cost < wageReserve) disabledReason = `升级后余额将低于下轮工资安全线（需预留 ${Math.ceil(wageReserve).toLocaleString()}）`

    const milestonesHtml = def.milestones.map((ms) => {
      const unlocked = lv >= ms.level
      return `<span class="pos-wing-ms${unlocked ? ' is-unlocked' : ''}" ${tipAttrs(`${def.shortName} · LV${ms.level} ${ms.title}`, `${ms.desc}（${unlocked ? '已解锁' : `需升至 LV${ms.level} 解锁`}）`)}><b>LV${ms.level}</b><span>${esc(ms.title)}</span></span>`
    }).join('')

    const costLabel = cost >= 10_000 ? `${(cost / 10_000).toFixed(0)}万` : cost.toLocaleString()
    const btnText = isMax
      ? '已满级'
      : isBuilding
        ? `施工中 · ${formatConstructionRemaining(wingRemainingMs)}`
        : `升级 LV${nextLv} · ${costLabel}`
    const imgUrl = assetUrl(def.image)
    const canUpgrade = !disabledReason
    const rightMetricLabel = isMax ? '里程碑' : isBuilding ? '当前进度' : `LV${nextLv} 工期`
    const rightMetricValue = isMax
      ? `${unlockedMilestones} / 4 已解锁`
      : isBuilding
        ? `${wingPct}% · ${esc(formatConstructionRemaining(wingRemainingMs))}`
        : `${hours} 小时`

    return `<article class="facility-card pos-wing-card${featured ? ' is-featured' : ''}${isBuilding ? ' is-building' : ''}${isMax ? ' is-max' : ''}" data-position-wing="${wingId}">
      <div class="facility-media">
        <img src="${esc(imgUrl)}" alt="${esc(def.name)}" loading="lazy" decoding="async">
        ${isBuilding ? `<span class="pos-wing-live-badge"><i aria-hidden="true"></i>施工中 · ${esc(formatConstructionRemaining(wingRemainingMs))}</span>` : ''}
        <span class="facility-badge">${esc(def.badge)}</span>
        <div class="facility-media-title">
          <span class="facility-name">${icon(POSITION_WING_ICONS[wingId], 15)}<b>${esc(def.name)}</b><span class="lv">LV${lv}</span></span>
        </div>
      </div>
      <div class="facility-body">
        <div class="facility-progress">
          <div class="pos-wing-meter" aria-hidden="true">
            <i style="width:${fillPct}%"></i>
            <s style="left:25%"></s><s style="left:50%"></s><s style="left:75%"></s>
          </div>
          <small class="muted stage-count num-text">${lv} / ${POSITION_FACILITY_MAX_LEVEL} 级</small>
        </div>
        <div class="facility-metrics">
          <div><span class="muted small">${esc(def.mainEffectLabel)}</span><b class="num-text${lv > 0 ? ' up' : ' muted'}">+${mainPct}%</b></div>
          <div><span class="muted small">${rightMetricLabel}</span><b class="num-text">${rightMetricValue}</b></div>
        </div>
        <p class="facility-effect dim">${esc(def.shortDesc)}</p>
        <div class="pos-wing-milestones">${milestonesHtml}</div>
        <div class="facility-foot">
          <button class="btn small${canUpgrade ? ' primary' : ''}" data-action="position-complex-upgrade" data-wing="${wingId}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : ''}>${esc(btnText)}</button>
        </div>
      </div>
    </article>`
  }).join('')

  return facilityPanel('complex', '绿茵专项训练综合体', `${summaryHtml}<div class="facility-cards pos-complex-cards">${cards}</div>`,
    tag(`LV ${totalLv} / ${maxTotal}`, totalLv >= maxTotal ? 'gold' : 'info'))
}

function facilitiesTab(): string {
  const economy = economyOf(game)
  const boardActive = isBoardBudgetActive(game)
  const facilityBudget = boardActive ? game.board!.current!.facilityBudget : null
  const initialFacilityBudget = boardActive ? game.board!.current!.initialFacilityBudget : null
  const facilities = availableFacilityIds(game.season.index)
  const cards = facilities.map((id) => {
    const info = FACILITY_INFO[id]
    const stage = economy[id]
    const level = facilityLevel(stage)
    const cost = facilityUpgradeCost(id, stage)
    const income = facilityRoundIncome(economy, id)
    const chance = Math.round(facilityStageChance(stage) * 100)
    const atmoScale = GAME_RULES.homeAtmosphereScale ?? 1
    const effectText = id === 'stadium'
      ? `${info.effect}；仅主场收门票，主场全队约 +${Math.round(homeAtmosphereBonus(stage) * atmoScale * MAIN_ATTR_SCALE)} 主属性氛围`
      : id === 'analytics'
        ? level >= 5
          ? `已解锁精确主/隐藏上限与球探费用 8 折${analyticsBonusExpeditions(stage) > 0 ? '，满级每日球探外派 +1 次（共 3 次/日）' : '；升至 LV5 5/5 解锁每日外派 +1 次'}`
          : level === 4
            ? '已解锁本队球员主属性与 11 项隐藏属性精确个人上限；LV5 解锁球探 8 折与满级外派 +1 次/日'
            : level === 3
              ? '已解锁主属性上限与隐藏属性个人上限估值（±2）；LV4 解锁精确个人隐藏上限'
              : level === 2
                ? '已解锁主属性上限与隐藏属性个人上限分档（普通/优秀/卓越/殿堂）；LV3 解锁 ±2 估值'
                : '已解锁本队主属性基础/有效上限与突破空间；LV2 起逐步解锁隐藏属性上限'
        : id === 'weather'
          ? stage >= MAX_FACILITY_STAGE
            ? `场地减免 ${Math.round(weatherFacilitySurfaceMitigation(stage) * 100)}%、天气/温度 ${Math.round(weatherFacilityWeatherMitigation(stage) * 100)}%、强风 ${Math.round(weatherFacilityWindMitigation(stage) * 100)}%；满级主场专属适应再 +${Math.round(weatherFacilityHomeMastery(stage) * 100)}%（客队不享），并缓和 >8m/s 极端强风 35%`
            : level >= 5
              ? `场地减免 ${Math.round(weatherFacilitySurfaceMitigation(stage) * 100)}%、天气/温度 ${Math.round(weatherFacilityWeatherMitigation(stage) * 100)}%、强风 ${Math.round(weatherFacilityWindMitigation(stage) * 100)}%；LV5 主场专属适应再 +${Math.round(weatherFacilityHomeMastery(stage) * 100)}%（客队不享），并缓和 >8m/s 极端强风 30%`
              : level >= 4
                ? `场地减免 ${Math.round(weatherFacilitySurfaceMitigation(stage) * 100)}%、天气/温度 ${Math.round(weatherFacilityWeatherMitigation(stage) * 100)}%、强风 ${Math.round(weatherFacilityWindMitigation(stage) * 100)}%；LV4 主场专属适应再 +${Math.round(weatherFacilityHomeMastery(stage) * 100)}%（客队不享），并缓和 >8m/s 极端强风 20%`
                : `当前场地起步惩罚减免 ${Math.round(weatherFacilitySurfaceMitigation(stage) * 100)}%（与场地适应技能乘法叠加）${level >= 2 ? `、天气/温度减免 ${Math.round(weatherFacilityWeatherMitigation(stage) * 100)}%` : '；LV2 解锁雨雪/沙尘与极端温度减免'}${level >= 3 ? `、强风减免 ${Math.round(weatherFacilityWindMitigation(stage) * 100)}%` : '；LV3 解锁强风减免'}`
          : info.effect
    const incomeValue = income
      ? `${income.toLocaleString()}<small class="muted">${id === 'stadium' ? ' / 主场' : ' / 轮'}</small>`
      : '<span class="muted">—</span>'
    const chanceValue = GROWTH_FACILITIES.has(id) ? `${chance}%` : '<span class="muted">—</span>'
    const metricLeftLabel = id === 'analytics' ? '上限透视' : id === 'weather' ? '场地减免' : '成长概率'
    const metricLeftValue = id === 'analytics'
      ? (level >= 4 ? '精确隐藏' : level === 3 ? '隐藏 ±2' : level === 2 ? '隐藏分档' : '主属性')
      : id === 'weather'
        ? `${Math.round(weatherFacilitySurfaceMitigation(stage) * 100)}%`
        : chanceValue
    const metricRightLabel = id === 'analytics' ? '球探加成' : id === 'weather' ? '天气 / 强风' : (id === 'stadium' ? '主场门票收入' : '每轮收入')
    const metricRightValue = id === 'analytics'
      ? (analyticsBonusExpeditions(stage) > 0 ? '8折 · 外派+1' : analyticsScoutFeeScale(stage) < 1 ? '费用 8 折' : '<span class="muted">LV5 解锁</span>')
      : id === 'weather'
        ? `${Math.round(weatherFacilityWeatherMitigation(stage) * 100)}% / ${Math.round(weatherFacilityWindMitigation(stage) * 100)}%`
        : incomeValue
    const availBudget = facilityBudget ?? 0
    const lackedFunds = cost !== null && availBudget + economy.balance < cost
    const disabledReason = cost === null ? '已满级' : lackedFunds ? (availBudget > 0 ? '设施预算与余额合计不足' : '余额不足') : ''
    const payHint = cost !== null && !lackedFunds && facilityBudget !== null
      ? availBudget >= cost
        ? `优先扣除独立设施预算 ${cost.toLocaleString()}（不扣余额）`
        : availBudget > 0
          ? `扣除剩余设施预算 ${availBudget.toLocaleString()} + 余额 ${(cost - availBudget).toLocaleString()}`
          : `设施预算已用完，使用俱乐部余额 ${cost.toLocaleString()} 升级`
      : ''
    const imgUrl = assetUrl(info.image)
    const featured = id === 'stadium'
    const isMax = cost === null
    const canUpgrade = !disabledReason
    return `<article class="facility-card${featured ? ' is-featured' : ''}${isMax ? ' is-max' : ''}" data-facility-card="${id}">
      <div class="facility-media">
        <img src="${esc(imgUrl)}" alt="${esc(info.label)}" loading="lazy" decoding="async">
        <span class="facility-badge">${isBoardWageCapReplacedByFfp(game) && (id === 'shop' || id === 'sponsor') ? '商业收入' : esc(info.badge)}</span>
        <div class="facility-media-title">
          <span class="facility-name">${icon(info.icon, 15)}<b>${info.label}</b><span class="lv">LV${level}</span></span>
        </div>
      </div>
      <div class="facility-body">
        <div class="facility-progress">
          ${stagePips(stage)}
          <small class="muted stage-count">${facilityStageInLevel(stage)} / ${STAGES_PER_LEVEL} 阶段</small>
        </div>
        <div class="facility-metrics">
          <div><span class="muted small">${metricLeftLabel}</span><b class="num-text">${metricLeftValue}</b></div>
          <div><span class="muted small">${metricRightLabel}</span><b class="num-text">${metricRightValue}</b></div>
        </div>
        <p class="facility-effect dim">${effectText}</p>
        <div class="facility-foot">
          <button class="btn small ${canUpgrade ? 'primary' : ''}" data-action="club-upgrade" data-facility="${id}" ${disabledReason ? `disabled title="${esc(disabledReason)}"` : payHint ? `title="${esc(payHint)}"` : ''}>${isMax ? '已满级' : `升级 · ${cost.toLocaleString()}`}</button>
        </div>
      </div>
    </article>`
  }).join('')
  const atmoScale = GAME_RULES.homeAtmosphereScale ?? 1
  const minAtmo = Math.round(HOME_ATMOSPHERE_BASE * atmoScale * MAIN_ATTR_SCALE)
  const maxAtmo = Math.round((HOME_ATMOSPHERE_BASE + HOME_STADIUM_MAX_BONUS) * atmoScale * MAIN_ATTR_SCALE)
  const budgetBanner = boardActive
    ? `<div class="banner ${facilityBudget! > 0 ? 'info' : 'gold'}">${icon('coin', 16)}<b>本赛季独立设施预算：剩余 ${facilityBudget!.toLocaleString()} / 初始 ${initialFacilityBudget!.toLocaleString()}</b><span>升级设施优先扣除独立设施预算（不扣余额）；设施预算不足或用完后，自动使用俱乐部余额补足，两者互不冲突。</span><button class="btn small ghost" data-action="go-club" data-tab="board">查看董事会</button></div>`
    : ''
  const complexPanel = renderPositionComplexPanel(game.season.index, economy, rosterWageBill(game.roster), isOnlineMode() ? serverNow() : Date.now())
  return `${budgetBanner}<div class="grid club-grid">
    <div class="club-main-col">
      ${facilityPanel('basic', '俱乐部设施', `<div class="facility-cards">${cards}</div>`, `<button type="button" class="btn small ghost" data-action="chat-share-facilities" title="把俱乐部设施等级晒到全服聊天">${icon('chat', 12)}晒设施</button>`)}
      ${complexPanel}
    </div>
    ${panel('设施规则', `<ul class="rule-list">
      <li>${icon('coin', 13)}每轮保底 ${BASE_ROUND_INCOME.toLocaleString()}；球迷门票按分段边际递减计收（0–5 万 2.0/人、5–15 万 1.2/人、15–30 万 0.7/人、30 万以上 0.4/人）并受联赛有效球迷上限约束（先锋 ${(TIER_EFFECTIVE_FAN_CAP.division2 / 10_000).toFixed(0)} 万封顶 ${TIER_FAN_INCOME_CAP.division2.toLocaleString()} / 精英 ${(TIER_EFFECTIVE_FAN_CAP.division1 / 10_000).toFixed(0)} 万封顶 ${TIER_FAN_INCOME_CAP.division1.toLocaleString()} / 冠联 ${(TIER_EFFECTIVE_FAN_CAP.champions / 10_000).toFixed(0)} 万封顶 ${TIER_FAN_INCOME_CAP.champions.toLocaleString()}），球场、商店、赞助收入随球迷规模增长（最多按 4 倍计算）；其中<b>球场门票仅联赛主场发放</b>。</li>
      <li>${icon('stadium', 13)}球场在联赛/杯赛主场为全队提供微弱主场氛围加成（LV1 约 +${minAtmo} 至 LV5 满级约 +${maxAtmo} 主属性有效值），客场及中立挑战赛不生效。</li>
      <li>${icon('flag', 13)}联赛比分推动球迷增长：胜场与进球越多，下一轮收入越高；本轮每进一球另得 ${GOAL_INCOME_BONUS.toLocaleString()}，胜场加 ${LEAGUE_WIN_BONUS.toLocaleString()} + 球迷数的 35%。友谊赛不计收入或涨粉。</li>
      <li>${icon('training', 13)}培养免费，仅消耗 30 精力；设施共 ${MAX_FACILITY_LEVEL} 个等级、每级 ${STAGES_PER_LEVEL} 个阶段（合计 ${MAX_FACILITY_STAGE} 个阶段）。第 ${STAGES_PER_LEVEL} 阶段会升到下一等级，费用明显高于同级的前几个阶段。</li>
      <li>${icon('bag', 13)}球迷商店和赞助商只提高每轮余额收入，不再提供属性成长。${isBoardWageCapReplacedByFfp(game) ? '商业收入不会提高 FFP 软帽。' : `第 2 赛季起，其每轮收入的 ${Math.round(BOARD_COMMERCIAL_WAGE_SHARE * 100)}% 可增加董事会工资帽空间。`}</li>
      <li>${icon('up', 13)}每次培养或事件里，设施加成分两段独立判定：每个等级的第 ${STAGES_PER_LEVEL} 阶段必定触发，等级内其余阶段从该等级的下限线性上升（1 级 20%–100%、2 级 50%–100%、3 级 70%–100%、4 级 80%–100%、5 级 85%–100%）。升级不会让期望成长倒退。</li>
      <li>${icon('cap', 13)}设施提供额外成长，每项主属性各有自己的上限（由球员画像决定，通常不到 1500）。</li>
      <li>${icon('cross', 13)}每次行动或事件中，仅对基础成长为正的属性加成；例如医疗 3 级为每项符合条件的身体主属性额外 +${3 * CATEGORY_BONUS_PER_LEVEL}，球场另计。</li>
      <li>${icon('info', 13)}休息和位置训练不提供额外属性成长；属性达到上限后不再增长。</li>
      ${facilities.includes('analytics') ? `<li>${icon('analytics', 13)}<b>运动科学实验室</b>：在球员详情页展示本队球员的主属性基础/有效上限、理论峰值 CA 与剩余 +500 加成空间；LV2/LV3/LV4 依次解锁 11 项隐藏属性个人上限分档 / ±2 估值 / 精确值；LV5 享球探与外派费用 8 折，满级（25 阶段）额外增加每日 1 次市场外球探外派。</li>` : ''}
      ${facilities.includes('weather') ? `<li>${icon('weather', 13)}<b>全天候训练基地</b>：为全队减免泥地/沙地/雪地起步惩罚（最高 40%，与个人适应技能乘法叠加）、LV2 起减免雨雪接球、门将脱手与 S6+ 极端温度（炎热/酷暑体力损耗与寒冷/严寒跑动/接球损耗，最高 50%）、LV3 起减免强风高球偏移（最高 45%），在巅峰之路无尽 150+ 与正式赛生效；LV4–LV5 保留全部雨雪沙尘与场地特色，仅缓和 >8m/s 极端强风（20%–35%），并赋予主队专属「主场适应加深」（+15% / +25% / +35%，客队不享）。</li>` : ''}
      <li>${icon('clock', 13)}第 1 赛季单轮培养 15 天（30 时段），第 2 赛季延长 5 天至 20 天（40 时段），第 3 赛季起再延长 5 天至 25 天（50 时段），且第 3 周非比赛日（周二至周四、周六至周日）为国外特训，仅常规训练属性成长 ×3，同时技能卡装备上限提升至 5 张；设施等级在开始培养时锁定，升级从下一次培养生效。</li>
    </ul>`)}
  </div>`
}

function contractsTab(): string {
  const rows = [...game.roster]
    .sort((a, b) => (a.contract?.expiresSeason ?? 0) - (b.contract?.expiresSeason ?? 0) || playerCA(b) - playerCA(a))
    .map((player) => {
      const retiring = isRetiringThisSeason(game, player)
      const basePreview = previewContractRenewal(game, player)
      const draftYears = ui.renewYearsByPlayer[player.id]
      const chosenYears = draftYears !== undefined && basePreview.availableYears.includes(draftYears) ? draftYears : undefined
      const preview = chosenYears === undefined ? basePreview : previewContractRenewal(game, player, chosenYears)
      const expiryBadge = retiring
        ? tag('本季末退役', 'bad')
        : !player.contract
          ? ''
          : preview.remainingSeasons <= 0
            ? tag('本季到期', 'gold')
            : preview.remainingSeasons === 1
              ? tag('余 1 季', 'dim')
              : tag(`余 ${preview.remainingSeasons} 季`, 'dim')
      const renewals = player.contract?.renewals ?? 0
      const demandCell = preview.canRenew
        ? `<div class="contract-demand">
            <div>→ <b>${preview.demandedWage.toLocaleString()}</b>/轮 ${preview.raiseAmount > 0 ? `<span class="down">+${preview.raiseAmount.toLocaleString()} (+${preview.raisePct}%)</span>` : '<span class="dim">已封顶</span>'}</div>
            <small class="dim">至第 ${preview.nextExpiresSeason} 赛季 · 要求 ${preview.preferredYears} 年${preview.isEarlyRenewal ? ' · 提前续约' : ''}${preview.isYouthFirstRenewal ? ' · 青训首续75折' : ''}${preview.satisfactionPremiumPct ? ` · 留人溢价+${preview.satisfactionPremiumPct}%` : ''}</small>
          </div>`
        : retiring
          ? `<span class="dim">本赛季末退役，不可续约或交易</span>`
          : preview.blockedByTransferRequest
            ? `<span class="down">已提转会请求，拒绝常规续约（请点球员处理诉求）</span>`
            : `<span class="dim">已签满 5 年</span>`
      const renewControl = preview.canRenew
        ? `<select class="contract-years-select" data-renew-years="${esc(player.id)}" aria-label="续约年限">${preview.availableYears.map((y) => `<option value="${y}" ${y === preview.years ? 'selected' : ''}>${y} 年${y === preview.preferredYears ? '·要求' : ''}</option>`).join('')}</select><button class="btn small ${preview.isEarlyRenewal ? '' : 'primary'}" data-action="contract-renew" data-player="${esc(player.id)}" data-years="${preview.years}">${preview.isEarlyRenewal ? '提前续约' : '续约'}</button>`
        : `<button class="btn small" disabled title="${esc(preview.reason ?? (retiring ? '已宣布本赛季末退役，无法续约' : '已签满 5 年'))}">${retiring ? '禁续约' : preview.blockedByTransferRequest ? '拒续约' : '已签满'}</button>`
      const trainee = isYouthTrainee(player)
      const autoRenewOn = isPlayerAutoRenew(player)
      const autoRenewCell = !player.contract || trainee
        ? '<span class="muted small">—</span>'
        : retiring
          ? `<button class="btn small ghost" disabled title="已宣布本赛季末退役，无法续约">退役</button>`
          : `<button class="btn small ${autoRenewOn ? 'primary' : 'ghost'}" data-action="toggle-auto-renew" data-player="${esc(player.id)}" aria-pressed="${autoRenewOn}" title="${autoRenewOn ? (preview.blockedByTransferRequest ? '已开启自动续约（但球员已提转会请求，需先处理诉求）；点击关闭' : '已开启：合同到期将按常规条件自动续约，且免受 AI 博斯曼免签挖角；点击关闭') : '已关闭：合同到期将自由离队（R20 起可被 AI 博斯曼免签）；点击开启'}">${autoRenewOn ? '开' : '关'}</button>`
      const clauseTag = player.contract?.releaseClause
        ? `<small class="dim block-sub">违约金 ${player.contract.releaseClause.toLocaleString()}</small>`
        : ''
      const roleBrief = satisfactionRoleBrief(player)
      const satTag = satisfactionSummaryTag(player)
      const promiseTag = roleBrief
        ? `<small class="muted block-sub">${esc(roleBrief)} ${satTag}</small>`
        : player.contract?.promise
          ? `<small class="muted block-sub">定位承诺 ${player.contract.promise.playedRounds ?? 0}/${player.contract.promise.eligibleRounds ?? 0} 场 ${satTag}</small>`
          : satTag
      const cardLockTag = ffpCardLockError(game, player.id, player)
        ? `<small class="down block-sub">FFP 锁卡中</small>`
        : ''
      return `<tr data-key="${esc(player.id)}">
        <td>${playerPositionBadge(player)}</td>
        ${nameCell(player)}
        <td class="num">${player.age ?? 24}</td>
        <td class="num strong">${caHeat(playerCA(player))}</td>
        <td class="num">${player.contract ? `第 ${player.contract.expiresSeason} 赛季` : '—'} ${expiryBadge}${clauseTag}${promiseTag}</td>
        <td class="num">${player.contract?.wage?.toLocaleString() ?? '—'}${renewals > 0 ? `<small class="dim block-sub">已续 ${renewals} 次</small>` : ''}</td>
        <td class="num">${demandCell}</td>
        <td class="num dim">${bestMarketValue(game, player).toLocaleString()}${cardLockTag}</td>
        <td class="num">${autoRenewCell}</td>
        <td class="num actions-cell">${renewControl}<button class="btn small ghost" data-action="contract-release" data-player="${esc(player.id)}" ${retiring ? 'disabled title="已宣布本赛季末退役，不可解约或交易"' : ''}>解约</button></td>
      </tr>`
    }).join('')
  const wages = worldWageBill(game)
  const ffpUnified = isBoardWageCapReplacedByFfp(game)
  const cap = boardEffectiveWageCap(game)
  const headroom = cap === null ? null : cap - wages
  const ffpEval = ffpUnified ? previewGameFfp(game, isOnlineMode() ? onlineState.user?.id : undefined) : null
  const capBanner = ffpUnified && ffpEval
    ? `<div class="banner ${ffpEval.tierLevel >= 3 ? 'bad' : ffpEval.tierLevel >= 1 ? 'gold' : 'info'}">${icon('coin', 16)}<b>FFP 注册计帽 ${ffpEval.totalCapHit.toLocaleString()} / ${ffpEval.capLimit.toLocaleString()}（${ffpEval.tierLevel} 档）</b><span>全队合同基础周薪 ${wages.toLocaleString()}/轮 · S5 起已统一由 FFP 薪资帽接管，续约不再触发旧董事会硬工资帽拦截</span><button class="btn small ghost" data-action="go-club" data-tab="ffp">查看 FFP 详情</button></div>`
    : cap !== null
      ? `<div class="banner ${headroom! >= 0 ? 'info' : 'bad'}">${icon('coin', 16)}<b>每轮工资 ${wages.toLocaleString()} / 有效工资帽 ${cap.toLocaleString()}</b><span>${headroom! >= 0 ? `剩余薪资空间 +${headroom!.toLocaleString()}/轮（含商业设施 30% 加成）` : `已超出工资帽 ${(-headroom!).toLocaleString()}/轮：不能签入高薪新援或加薪续约`}</span><button class="btn small ghost" data-action="go-club" data-tab="board">调整工资帽滑块</button></div>`
      : ''
  return `${capBanner}${renderPendingSatisfactionBanner()}${panel('合同与工资', `<div class="table-scroll"><table class="dt"><thead><tr><th>位置</th><th>球员</th><th class="num">龄</th><th class="num">CA</th><th class="num">合同至</th><th class="num">现工资 / 轮</th><th class="num">续约要求（3–5 年）</th><th class="num">估值</th><th class="num">自动续约</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint pad">球员续约要求签订 3–5 年新合同（从当前赛季起算），每次续约均会根据现工资、培养成长、年龄与年限要求加薪（30 岁及以上涨幅放缓，青训出身球员首次续约享母队 75 折优惠）；合同余 2–4 季时可随时「提前续约」（需延长到期赛季，并含少量提前锁定溢价），签满 5 年后暂无需再续。每名球员默认开启「自动续约」：赛季末合同到期时按常规要求自动续约并避免被 AI 博斯曼免签挖角；关闭开关后到期进入自由市场（阵容不足 18 人时自动保底续约）。${ffpUnified ? '加薪会增加注册球员的 FFP 计帽额。' : '第 2–4 赛季加薪续约与签约新援受董事会每轮有效工资帽限制。'}</p>`, { flush: true, aside: `<span class="muted small">每轮工资 ${wages.toLocaleString()}${cap !== null ? ` / 帽 ${cap.toLocaleString()}` : ''}</span>` })}`
}

function shirtNumbersTab(): string {
  const retired = [...(game.hallOfFame?.retiredNumbers ?? [])].sort((a, b) => a.number - b.number)
  const retiredBanner = retired.length
    ? `<div class="banner gold">${icon('lock', 16)}<div><b>已退役封存的球衣号码（${retired.length} / ${MAX_RETIRED_NUMBERS}）</b><span>以下传奇号码已封存，不可分配给现役球员；如需传承启用，请前往「名人堂」解封。</span><div class="hof-retired-chips">${retired.map((item) => `<span class="hof-retired-chip"><b>#${item.number}</b>${esc(item.playerName)}</span>`).join('')}</div></div><button class="btn small ghost" data-action="go-club" data-tab="hall-of-fame">前往名人堂</button></div>`
    : ''
  const rows = game.roster.map((player) => `<tr>
    <td>${playerPositionBadge(player)}</td><td class="strong">${esc(player.name)}</td><td>${styleImprintTableTag(player)}</td>
    <td class="num"><input class="compact shirt-number-input" type="text" inputmode="numeric" size="3" data-shirt-number="${esc(player.id)}" aria-label="${esc(player.name)}的球衣号码" value="${esc(ui.shirtNumberDraft[player.id] ?? String(player.number))}"></td>
  </tr>`).join('')
  return `${retiredBanner}${panel('球衣号码', `<p class="hint pad">一线队球衣号码为 0–99，同队不能重复，且不能占用已在「名人堂」封存的退役号码。交换号码时，可以改好两人的号码再一起保存。</p>
    <div class="table-scroll"><table class="dt"><thead><tr><th>位置</th><th>球员</th><th>风格烙印</th><th class="num">号码</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="pad"><button class="btn primary" data-action="save-shirt-numbers">保存球衣号码</button> <button class="btn ghost" data-action="reset-shirt-numbers">撤销未保存修改</button></div>`, { flush: true })}`
}

function hallOfFameTab(): string {
  const overview = collectHallOfFameOverview(game)
  const look = clubLook(PLAYER_TEAM_ID)
  const retiredByPlayer = new Map(overview.retiredNumbers.map((item) => [item.playerId, item]))
  const activeNumberOwner = new Map(game.roster.map((player) => [player.number, player.name]))

  const rulesBar = `<div class="hof-rules-bar">
    <span>${icon('star', 14)} <b>名人堂入选门槛（仅计本俱乐部正式赛：联赛 + 正式赛季杯赛，满足其一即可）</b>：</span>
    <span>出场 ≥ <b>${HOF_MIN_APPS}</b> 场</span>
    <span>· 进球+助攻 ≥ <b>${HOF_MIN_GOAL_CONTRIBUTIONS}</b></span>
    <span>· 门将零封 ≥ <b>${HOF_MIN_CLEAN_SHEETS}</b> 场</span>
    <span>· 随队夺冠 ≥ <b>${HOF_MIN_TITLES}</b> 座且出场 ≥ <b>${HOF_MIN_TITLE_APPS}</b> 场</span>
    <span class="muted">（纯荣誉陈列与公开展示，不提供属性/训练加成；现役达标可先入选，退役或离队后方可封存号码，上限 ${MAX_RETIRED_NUMBERS} 件）</span>
  </div>`

  const jerseyCards = overview.retiredNumbers.map((item) => {
    const backName = item.enName ?? item.playerName
    const svg = jerseyPreview(look.color, look, `hof-jersey-${item.number}`, `退役球衣 #${item.number} ${item.playerName}`, {
      view: 'back',
      number: item.number,
      name: backName,
    })
    return `<article class="hof-jersey-card" data-retired-number="${item.number}">
      <div class="hof-jersey-svg">${svg}</div>
      <div class="hof-plaque">
        <span class="hof-plaque-num">永久封存 #${item.number}</span>
        <b class="hof-plaque-name">${esc(item.playerName)}</b>
        <span class="hof-plaque-meta">${esc(positionLabel(item.position))} · S${item.retiredSeason} 封存</span>
        ${item.note ? `<div class="hof-plaque-note">“${esc(item.note)}”</div>` : ''}
      </div>
      <button type="button" class="btn small ghost" data-action="hof-unretire-number" data-number="${item.number}" title="解封后新球员可重新披挂 #${item.number}，不影响名宿的名人堂席位">${icon('unlock', 12)}解封传承</button>
    </article>`
  })
  for (let i = overview.retiredNumbers.length; i < MAX_RETIRED_NUMBERS; i++) {
    jerseyCards.push(`<div class="hof-jersey-card is-empty">
      <div class="hof-jersey-slot"># ?</div>
      <span class="muted small">空缺封存席位 ${i + 1} / ${MAX_RETIRED_NUMBERS}</span>
      <span class="muted small">名宿退役或离队后可封存</span>
    </div>`)
  }
  const jerseyWallPanel = panel('退役球衣荣誉墙', `<div class="hof-jersey-wall">${jerseyCards.join('')}</div>`, {
    aside: `<span class="muted small">已封存 ${overview.retiredNumbers.length} / ${MAX_RETIRED_NUMBERS} 件</span>`,
  })

  const statusTag = (status: 'active' | 'retired' | 'departed') =>
    status === 'active' ? tag('现役传奇', 'good') : status === 'retired' ? tag('本队退役', 'gold') : tag('功勋离队', 'info')

  const legendCards = overview.entries.length
    ? `<div class="hof-legends-grid">${overview.entries.map((entry) => {
        const retiredInfo = retiredByPlayer.get(entry.playerId)
        const isGk = entry.position === 'GK'
        const conflictPlayer = activeNumberOwner.get(entry.shirtNumber)
        const atCap = overview.retiredNumbers.length >= MAX_RETIRED_NUMBERS
        const retireControl = retiredInfo
          ? tag(`#${retiredInfo.number} 球衣已封存`, 'gold')
          : entry.status === 'active'
            ? `<span class="muted small">现役效力中 · 退役或离队后可封存 #${entry.shirtNumber}</span>`
            : atCap
              ? `<button type="button" class="btn small" disabled title="已达封存上限 ${MAX_RETIRED_NUMBERS} 件，请先解封传承已有号码">封存已满 (${MAX_RETIRED_NUMBERS}/${MAX_RETIRED_NUMBERS})</button>`
              : conflictPlayer
                ? `<button type="button" class="btn small" disabled title="当前一线队球员 ${esc(conflictPlayer)} 正身穿 #${entry.shirtNumber}，请先在「球衣号码」换号后再封存">#${entry.shirtNumber} 正由 ${esc(conflictPlayer)} 穿着</button>`
                : `<button type="button" class="btn small primary" data-action="hof-retire-number" data-player="${esc(entry.playerId)}" data-number="${entry.shirtNumber}">${icon('lock', 12)}封存 #${entry.shirtNumber} 球衣</button>`

        const statCells = isGk
          ? `<div class="hof-stat-cell"><b>${entry.stats.apps}</b><span>正式出场</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.cleanSheets}</b><span>正式零封</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.saves}</b><span>正式扑救</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.titles}</b><span>随队冠军</span></div>`
          : `<div class="hof-stat-cell"><b>${entry.stats.apps}</b><span>正式出场</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.goals}</b><span>正式进球</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.assists}</b><span>正式助攻</span></div>
             <div class="hof-stat-cell"><b>${entry.stats.titles}</b><span>随队冠军</span></div>`

        return `<article class="hof-legend-card" data-hof-entry="${esc(entry.playerId)}">
          <div class="hof-legend-head">
            <div class="hof-legend-id">
              <span class="hof-legend-num${retiredInfo ? ' is-retired' : ''}">#${entry.shirtNumber}</span>
              <div class="hof-legend-title">
                <div class="hof-legend-name">${esc(entry.name)} ${statusTag(entry.status)}</div>
                <div class="hof-legend-sub">${esc(positionLabel(entry.position))} · S${entry.fromSeason}–S${entry.toSeason}${entry.peakCa > 0 ? ` · 巅峰 CA ${entry.peakCa}` : ''} · S${entry.inductedSeason} 入选</div>
              </div>
            </div>
          </div>
          <div class="hof-legend-stats">${statCells}</div>
          <div class="hof-legend-tags">${entry.reasons.map((r) => tag(esc(r), 'gold')).join('')}</div>
          ${entry.tribute ? `<p class="hof-tribute">“${esc(entry.tribute)}”</p>` : ''}
          <div class="hof-legend-foot">${retireControl}</div>
        </article>`
      }).join('')}</div>`
    : `<p class="hint">俱乐部尚未收录任何名人堂名宿。当球员在正式赛事达成百场功勋、锋线传奇、铜墙铁壁或冠军功臣任一门槛后，即可在此为其立碑铭记。</p>`

  const legendsPanel = panel('俱乐部名人堂名宿', legendCards, {
    aside: `<span class="muted small">共 ${overview.entries.length} 位名宿 · 所有玩家查看俱乐部时可见</span>`,
  })

  const candidateRows = overview.eligibleCandidates.length
    ? overview.eligibleCandidates.map((c) => {
        const isGk = c.position === 'GK'
        const summary = isGk
          ? `${c.stats.apps}场 · ${c.stats.cleanSheets}零封 · ${c.stats.saves}扑救 · ${c.stats.titles}冠`
          : `${c.stats.apps}场 · ${c.stats.goals}球 · ${c.stats.assists}助 · ${c.stats.titles}冠`
        return `<div class="hof-candidate-row" data-hof-candidate="${esc(c.playerId)}">
          <div class="hof-candidate-info">
            <div class="hof-legend-name">${tag(`#${c.shirtNumber}`, '')} <b>${esc(c.name)}</b> ${statusTag(c.status)} ${c.eligibility.reasons.map((r) => tag(esc(r), 'gold')).join('')}</div>
            <div class="hof-legend-sub">${esc(positionLabel(c.position))} · S${c.fromSeason}–S${c.toSeason}${c.peakCa > 0 ? ` · 巅峰 CA ${c.peakCa}` : ''} · ${esc(summary)}</div>
          </div>
          <div class="hof-candidate-actions">
            <input type="text" class="hof-tribute-input" maxlength="${HOF_TRIBUTE_MAX_LEN}" placeholder="写一句铭文寄语（可选，最多${HOF_TRIBUTE_MAX_LEN}字）" data-hof-tribute="${esc(c.playerId)}" aria-label="${esc(c.name)}的名人堂寄语">
            <button type="button" class="btn small primary" data-action="hof-induct" data-player="${esc(c.playerId)}">${icon('star', 12)}收录名人堂</button>
          </div>
        </div>`
      }).join('')
    : `<p class="hint">当前暂无达到门槛的待收录球员。继续率领功勋老将征战联赛与正式杯赛吧！</p>`

  const candidatesPanel = panel('合资格待收录传奇', candidateRows, {
    aside: overview.eligibleCandidates.length ? tag(`${overview.eligibleCandidates.length} 人可收录`, 'gold') : '<span class="muted small">暂无待收录</span>',
  })

  const progressPanel = overview.nearLegends.length
    ? panel('现役潜在传奇冲刺进度', `<div class="hof-progress-list">${overview.nearLegends.map((c) => {
        const pct = Math.round(c.eligibility.closestProgress * 100)
        return `<div class="hof-progress-card">
          <div class="hof-progress-head">
            <b>#${c.shirtNumber} ${esc(c.name)}</b>
            <span class="muted small">${esc(c.eligibility.progressLabel)}</span>
          </div>
          <div class="hof-progress-bar"><i style="width:${pct}%"></i></div>
        </div>`
      }).join('')}</div>`, {
        aside: '<span class="muted small">按距最近门槛完成度排序</span>',
      })
    : ''

  return `<div class="hof-stack">${rulesBar}${alumniPanel(game)}${jerseyWallPanel}${legendsPanel}${candidatesPanel}${progressPanel}</div>`
}

function appearanceOptions(
  title: string, slot: keyof PublicClubCosmetics, owned: readonly string[] | undefined,
  options: [string, { name: string; source?: string; price?: number }][],
): string {
  const equipped = game.cosmetics?.[slot]
  const button = (id: string, name: string, source?: string) => {
    const selected = (equipped ?? '') === id
    const locked = id !== '' && !owned?.includes(id)
    if (locked && id === 'tour_dynasty' && !DYNASTY_ENABLED) return ''
    return `<button type="button" class="appearance-choice${selected ? ' selected' : ''}" data-action="equip-club-cosmetics" data-cosmetic-slot="${slot}" data-cosmetic-id="${esc(id)}" aria-pressed="${selected}" ${selected || locked ? 'disabled' : ''}><b>${esc(name)}</b>${locked && source ? `<small>${esc(source)}</small>` : ''}</button>`
  }
  return `<section class="appearance-options"><h3>${title}</h3><div class="appearance-choices">
    ${button('', '默认')}
    ${options.map(([id, item]) => button(id, item.name,
      item.source ?? (item.price ? `商店兑换 · ${item.price.toLocaleString()} 点` : `成就 · ${ACHIEVEMENTS.find(def => def.id === id)?.title ?? ''}`))).join('')}
  </div></section>`
}

function appearanceTab(): string {
  const look = clubLook(PLAYER_TEAM_ID)
  const cosmetics = game.cosmetics
  return `${panel('球衣工坊', renderKitStudio(look.color))}
  ${panel('头衔与队名', `<div class="club-appearance">
    <div class="club-appearance-identity">${crest(look, 40)}<h3>${styledClubName(PLAYER_TEAM_ID, look.name, true, look)}</h3>${clubTitleBadge(look)}</div>
    <div class="club-appearance-controls">
      ${appearanceOptions('俱乐部头衔', 'equippedTitle', cosmetics?.unlockedTitles, Object.entries(CLUB_TITLES))}
      ${appearanceOptions('队名样式', 'equippedNameStyle', cosmetics?.unlockedNameStyles, Object.entries(CLUB_NAME_STYLES))}
    </div>
  </div>`)}`
}

function ffpTab(): string {
  const economy = economyOf(game)
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const tier = game.season.tier ?? 'division2'
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const accountId = isOnlineMode() ? onlineState.user?.id : undefined
  const arrears = economy.ffpTaxArrears ?? 0
  const payArrears = arrears > 0 ? '<button class="btn small primary" data-action="ffp-pay-arrears">一键清缴欠税</button>' : ''
  const summary = esc(wageCapSummary(game, accountId))
  if (!isFfpActive(seasonIndex, tier)) {
    const message = '当前赛季未启用 FFP（第 5 赛季起全级别联赛启用）'
    return `<div class="banner info">${icon('info', 16)}<b>${message}</b><span>${summary}</span>
      <button class="btn small" data-action="go-club" data-tab="board">查看董事会</button></div>
      ${arrears > 0 ? `<div class="banner bad">往季欠税 ${arrears.toLocaleString()} ${payArrears}</div>` : ''}`
  }
  const regSplit = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, { clubId, accountId })
  const defaultSeniorReg = regSplit.seniorIds
  const lockSeniorEdit = regSplit.seniorCount <= FFP_MAX_REGISTERED
  const draft = lockSeniorEdit ? null : ui.ffpRegDraft
  const seniorRegSet = new Set(draft ?? defaultSeniorReg)
  const regDirty = draft !== null && (draft.length !== defaultSeniorReg.length || draft.some(id => !defaultSeniorReg.includes(id)))
  const invalidSize = seniorRegSet.size > FFP_MAX_REGISTERED || seniorRegSet.size + regSplit.exemptIds.length < FFP_MIN_REGISTERED
  const evalRes = previewGameFfp(game, accountId, clubId, regDirty && !invalidSize ? draft : undefined)
  const strongestRes = previewStrongestSquadFfp(game, accountId, clubId, regDirty && !invalidSize ? draft : undefined)
  const strongestPct = Math.round(strongestRes.ratio * 100)
  const strongestDelta = strongestRes.totalCapHit - evalRes.totalCapHit
  const balanceNow = economyOf(game).balance
  const strongestTaxRounds = strongestRes.luxuryTax > 0 ? Math.floor(Math.max(0, balanceNow) / strongestRes.luxuryTax) : null
  const strongestForecastNote = strongestRes.forecast && strongestRes.forecast.taxFactor < 1
    ? `本轮实缴 ${strongestRes.forecast.luxuryTax.toLocaleString()} 税 · ${Number((strongestRes.forecast.revCutRate * 100).toFixed(1))}% 扣成（${strongestRes.forecast.graceUsed ? '宽限期' : strongestRes.forecast.taxFactor === 0 ? 'S5 前 4 轮免税' : 'S5 减半'}）`
    : strongestTaxRounds !== null
      ? `按当前余额 ${balanceNow.toLocaleString()} 约可单靠现金覆盖 ${strongestTaxRounds} 轮奢侈税`
      : '无奢侈税压力'
  const strongestPanel = panel('最强阵容 FFP 档位预估', `
    <div class="kpi-row">
      ${tile(
        '最强阵容计帽 / 红线',
        `${strongestRes.totalCapHit.toLocaleString()} / ${strongestRes.capLimit.toLocaleString()}`,
        `${strongestPct}% · ${tag(strongestRes.impact.tierLabel, strongestRes.impact.tierTone)}${strongestRes.upgradedRegisteredPlayers > 0 ? ` · 较当前 ${strongestDelta >= 0 ? `+${strongestDelta.toLocaleString()}` : strongestDelta.toLocaleString()}（${strongestRes.upgradedRegisteredPlayers} 名注册球员可换更强卡）` : ' · 已全员穿着仓库最强卡'}`,
      )}
      ${tile(
        '最强阵容常规每轮税费',
        `${strongestRes.luxuryTax.toLocaleString()} 税 · ${Number((strongestRes.revCutRate * 100).toFixed(1))}% 扣成`,
        strongestForecastNote,
      )}
      ${tile(
        '违规与引援影响',
        tag(strongestRes.impact.penaltyLabel, strongestRes.impact.penaltyTone),
        strongestRes.tierLevel > evalRes.tierLevel
          ? `较当前 ${evalRes.tierLevel} 档升至 ${strongestRes.tierLevel} 档`
          : '与当前阵容处于同一 FFP 档位',
      )}
    </div>
    <p class="hint">${esc(strongestRes.impact.summary)}（按当前注册名单为每位球员套用仓库最高 CA 卡试算，不改变实际装备。）</p>
  `)
  const forecast = evalRes.forecast
  const win = registrationAdjustmentWindow(game)
  const pct = Math.round(evalRes.ratio * 100)
  const tierTone = evalRes.tierLevel === 0 ? 'good' : evalRes.tierLevel === 1 ? 'info' : evalRes.tierLevel <= 2 ? 'warn' : 'bad'
  const tierLabel = evalRes.tierLevel === 0 ? '0 档合规' : `${evalRes.tierLevel} 档超帽`
  const resetsUsed = game.ffp?.complianceResetsUsed ?? 0
  const restriction = ffpTransferRestrictionError(game)
  const repeaterSeasons = game.ffp?.repeaterSeasons ?? 0
  const repeaterCurve = ffpRepeaterCurve(tier, repeaterSeasons)
  const repeaterBanner = repeaterSeasons > 0
    ? `<div class="banner warn">${icon('alert', 16)}<b>FFP 连年超帽累犯（第 ${repeaterSeasons} 层）</b><span>超帽时奢侈税 ×${repeaterCurve.taxMultiplier}、联赛收入额外扣成 +${Math.round(repeaterCurve.extraRevCut * 100)}%；本季降回 0 档免受影响，单季 0 档合规满 ${FFP_REPEATER_RESET_COMPLIANT_ROUNDS} 轮且无重度超帽即可清零累犯。</span></div>`
    : ''
  const statusBanner = `<div class="banner info">${icon('coin', 16)}<b>本队工资帽</b><span>${summary}</span></div>
    ${repeaterBanner}
    ${restriction ? `<div class="banner bad">${icon('alert', 16)}<b>引援受限</b><span>${esc(restriction)}</span></div>` : ''}
    ${regDirty ? `<div class="banner gold">${invalidSize ? '成年注册最多 25 人，合计至少 18 人。当前按已保存名单计帽。' : '下方按注册草稿试算，保存成功后生效。'}</div>` : ''}`
  const taxReason = !forecast ? '本季联赛已结算' : forecast.graceUsed ? '首次超帽宽限'
    : forecast.taxFactor === 0 ? 'S5 前 4 轮免税'
      : forecast.taxFactor === 0.5 ? 'S5 过渡期减半' : '常规征收'
  const registered = evalRes.players.filter(player => player.registered)
  const contract = registered.reduce((sum, player) => sum + player.contractWage, 0)
  const surcharge = registered.reduce((sum, player) => sum + player.caPayrollWage, 0)
  const discount = contract + surcharge - evalRes.totalCapHit
  const rows = evalRes.players
    .slice()
    .sort((a, b) => Number(b.homegrownExempt || seniorRegSet.has(b.playerId)) - Number(a.homegrownExempt || seniorRegSet.has(a.playerId)) || b.capHit - a.capHit)
    .map((b) => {
      const p = game.roster.find(x => x.id === b.playerId)
      const checked = b.homegrownExempt || seniorRegSet.has(b.playerId)
      const regBox = b.homegrownExempt
        ? `<input type="checkbox" checked disabled title="${b.youthTrainee || b.loyalHomegrownEligible ? '本队青训免占 25 人成年注册名额，具备参赛资格并计入 FFP' : 'U20（20 岁及以下）免占 25 人成年注册名额，具备参赛资格并计入 FFP'}" aria-label="免额 ${esc(b.playerName)}">`
        : `<input type="checkbox" data-ffp-reg="${esc(b.playerId)}" ${checked ? 'checked' : ''} ${lockSeniorEdit ? 'disabled title="成年非免额人数未超 25 人，全员自动注册"' : ''} aria-label="注册 ${esc(b.playerName)}">`
      const badge = b.youthTrainee
        ? ` ${tag('在营征召·免额', 'good')}`
        : b.homegrownLoyaltyDiscount
          ? ` ${tag('忠臣青训 5折·免额', 'good')}`
          : b.loyalHomegrownEligible
            ? ` ${tag('本队青训·免额', 'info')}`
            : b.u20Exempt
              ? ` ${tag('U20·免额', 'info')}`
              : b.homegrownExempt
                ? ` ${tag('免额', 'info')}`
                : ''
      return `<tr data-key="${esc(b.playerId)}">
        <td>${regBox}</td>
        <td>${p ? playerPositionBadge(p) : ''}</td>
        <td class="strong">${esc(b.playerName)}${badge}</td>
        <td class="num">${Math.round(b.currentCa)} / <span class="${b.rollingPeakCa > b.currentCa + 0.5 ? 'down' : 'dim'}" title="近 4 轮正式联赛/杯赛登场峰值 CA">${Math.round(b.rollingPeakCa)}</span></td>
        <td class="num">${b.contractWage.toLocaleString()}</td>
        <td class="num">${b.caPayrollWage.toLocaleString()}</td>
        <td class="num strong">${b.registered ? b.capHit.toLocaleString() : '<span class="muted">未注册 (0)</span>'}</td>
        <td>${b.cardLockedUntilRound ? tag(`锁升卡至R${b.cardLockedUntilRound}`, 'warn') : '<span class="muted small">可调卡</span>'}</td>
      </tr>`
    }).join('')

  const ledgerRows = (game.ffp?.history ?? []).slice(-8).reverse().map((h) => `<tr>
    <td>第 ${h.round} 轮</td>
    <td>${h.tierLevel === 0 ? tag('合规', 'good') : tag(`${h.tierLevel} 档`, h.tierLevel >= 3 ? 'bad' : 'warn')}</td>
    <td class="num">${h.totalCapHit.toLocaleString()}</td>
    <td class="num">${h.revenueWithheld > 0 ? `-${h.revenueWithheld.toLocaleString()}` : '0'}</td>
    <td class="num">${h.paidLuxuryTax.toLocaleString()}${h.arrearsAdded > 0 ? ` <small class="down">(欠+${h.arrearsAdded.toLocaleString()})</small>` : ''}</td>
    <td class="num">${h.pointsDeducted > 0 ? `<span class="down">-${h.pointsDeducted} 分</span>` : '0'}</td>
  </tr>`).join('')

  return `${statusBanner}
    <div class="kpi-row">
      ${tile('注册计帽 / 红线', `${evalRes.totalCapHit.toLocaleString()} / ${evalRes.capLimit.toLocaleString()}`, `${pct}% · ${tag(tierLabel, tierTone)}`)}
      ${tile(forecast ? `第 ${forecast.round} 轮预计应缴` : '预计应缴', forecast ? `${forecast.luxuryTax.toLocaleString()} 税 · ${Number((forecast.revCutRate * 100).toFixed(1))}% 扣成` : '—', `${taxReason} · 累计违规点 ${game.ffp?.violationPoints ?? 0} · 已扣 ${game.ffp?.pointsDeducted ?? 0} 分`)}
      ${tile('和解欠税账单', arrears.toLocaleString(), payArrears || '无欠税')}
      ${tile('25 人成年注册', `${seniorRegSet.size} / 25${regSplit.exemptIds.length > 0 ? ` <small>+${regSplit.exemptIds.length} 免额</small>` : ''}`, `${win.reason}${evalRes.loyalDiscountCount > 0 ? ` · 忠臣免 50%×${evalRes.loyalDiscountCount}` : ''}`)}
    </div>
    <p class="hint">注册球员合同周薪 ${contract.toLocaleString()} + 战力附加 ${surcharge.toLocaleString()} − 青训减免 ${discount.toLocaleString()} = 计帽 ${evalRes.totalCapHit.toLocaleString()}。未注册球员仍发合同周薪。${forecast ? '按现有阵容预估，实际按联赛锁阵结算。' : ''}</p>
    ${game.ffp?.promotedGrace && tier === 'champions' && forecast && forecast.round <= 10 ? '<p class="hint">升班马前 10 轮计帽不超过 862,500 免税免罚。</p>' : ''}
    ${seasonIndex === FFP_START_SEASON && forecast && forecast.round <= 10 ? `<p class="hint">S5 前 4 轮免税、免扣成和扣分，第 5–10 轮税和扣成减半，第 11 轮起恢复常规规则。${tier === 'champions' ? '前 10 轮不因四档限制引援。' : ''}按当前阵容，减免前每轮税 ${evalRes.luxuryTax.toLocaleString()}，扣成 ${Math.round(evalRes.revCutRate * 100)}%。</p>` : ''}
    ${strongestPanel}
    ${panel('FFP 合规管控工具箱', `
      <div class="toolbar">
        <button class="btn small primary" data-action="ffp-auto-cards">一键智能压帽配卡</button>
        <button class="btn small" data-action="ffp-compliance-reset" ${resetsUsed >= 2 ? 'disabled title="本赛季降帽整改 2 次额度已用完"' : ''}>提交降帽整改（清 4 轮峰值 · 剩余 ${Math.max(0, 2 - resetsUsed)} 次）</button>
        <button class="btn small ${regDirty && !invalidSize ? 'primary' : 'ghost'}" data-action="ffp-save-registration" ${regDirty && !invalidSize ? '' : 'disabled'}>保存成年注册名单 (${seniorRegSet.size} / 25)</button>
        ${regDirty ? `<button class="btn small ghost" data-action="ffp-reset-registration">还原</button>` : ''}
      </div>
      <p class="hint">每季至多 <b>25 名成年（21 岁及以上非本队青训）球员</b>占 A 名单注册席位，<b>开季第 1–6 轮及第 19–24 轮冬窗可自由调整，第 6 / 24 轮结束后锁定</b>；<b>本队青训（在营临时征召 + 本队连续效力自培青训）与 U20（20 岁及以下）球员作为 B 名单免占 25 人名额</b>，自动具备联赛与正式杯赛资格并照算 FFP 计帽（仅正式提拔忠臣前 4 名享 50% 减免）。未注册成年球员计帽为 0 且无法进联赛及正式杯赛 18 人名单（可训练/挂牌）。</p>
    `)}
    ${panel('一线队计帽明细', `<div class="table-scroll"><table class="dt"><thead><tr><th>注册</th><th>位置</th><th>球员</th><th class="num">现/峰值CA</th><th class="num">合同薪</th><th class="num">CA绩效</th><th class="num">计帽额度</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table></div>`, { flush: true })}
    ${ledgerRows ? panel('最近 FFP 结算记录', `<div class="table-scroll"><table class="dt"><thead><tr><th>轮次</th><th>档位</th><th class="num">计帽总额</th><th class="num">收入预扣</th><th class="num">实缴奢侈税</th><th class="num">累计扣分</th></tr></thead><tbody>${ledgerRows}</tbody></table></div>`, { flush: true }) : ''}`
}

function staffTab(): string {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isClubStaffUnlocked(seasonIndex)) {
    return panel('教练组 / 助教团', '<p class="muted">教练组与助教团系统将于第 7 赛季开放。</p>')
  }
  if (!isOnlineMode()) ensureStaffMarket(game)
  const state = game.staff ?? { slots: {}, market: [], marketSeason: seasonIndex }
  const balance = economyOf(game).balance
  const starsText = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n)

  const slotsHtml = STAFF_ROLE_ORDER.map((role) => {
    const meta = STAFF_ROLE_META[role]
    const hired = state.slots[role]
    if (!hired || seasonIndex > hired.expiresSeason) {
      return `<article class="staff-card">
        <div class="staff-card-head">
          <b>${esc(meta.title)}</b>
          ${tag('席位空缺', '')}
        </div>
        <p class="muted small" style="margin:0">${esc(meta.shortDesc)}</p>
        <div class="muted small">从下方本季候选名单中签约即可生效（不占 FFP 球员薪资帽）。</div>
      </article>`
    }
    const seasonsLeft = Math.max(1, hired.expiresSeason - seasonIndex + 1)
    const canRenew = hired.expiresSeason < seasonIndex + 3 && balance >= hired.seasonSalary
    const buyout = Math.round(seasonsLeft * hired.seasonSalary * 0.3)
    return `<article class="staff-card is-filled">
      <div class="staff-card-head">
        <div><b>${esc(meta.title)} · ${esc(hired.name)}</b> <span class="staff-stars">${starsText(hired.stars)}</span></div>
        ${tag(`合约至 S${hired.expiresSeason}`, 'good')}
      </div>
      <div class="staff-effect">${esc(meta.effectLabel(hired.stars))}</div>
      ${(hired.paidThroughSeason ?? seasonIndex) < seasonIndex ? '<div class="staff-cost">年薪未付，加成暂停。每轮联赛结算时将尝试补缴。</div>' : ''}
      <div class="staff-cost num-text">专长：${esc(hired.specialty)} · 续约年薪 ${hired.seasonSalary.toLocaleString()}</div>
      <div class="staff-card-foot">
        <button type="button" class="btn small primary" data-action="staff-renew" data-role="${esc(role)}" ${canRenew ? '' : 'disabled'}>续约 +1 季（${hired.seasonSalary.toLocaleString()}）</button>
        <button type="button" class="btn small ghost" data-action="staff-dismiss" data-role="${esc(role)}" ${balance >= buyout ? '' : 'disabled'}>解约（违约金 ${buyout.toLocaleString()}）</button>
      </div>
    </article>`
  }).join('')

  const marketByRole = STAFF_ROLE_ORDER.map((role) => {
    const meta = STAFF_ROLE_META[role]
    const list = (state.market ?? []).filter((c) => c.role === role)
    if (!list.length) return ''
    return `<div style="margin-top:12px">
      <h4 class="fm-h" style="margin:0 0 6px">${esc(meta.title)}候选</h4>
      <div class="staff-market-grid">${list.map((c) => {
        const total = c.signingFee + c.seasonSalary
        const occupied = !!state.slots[role]
        const affordable = balance >= total
        return `<article class="staff-card">
          <div class="staff-card-head">
            <b>${esc(c.name)}</b>
            <span class="staff-stars">${starsText(c.stars)}</span>
          </div>
          <div class="staff-effect">${esc(meta.effectLabel(c.stars))}</div>
          <div class="staff-cost num-text">专长：${esc(c.specialty)} · 合同 ${c.contractSeasons} 季</div>
          <div class="staff-cost num-text">签约费 ${c.signingFee.toLocaleString()} + 首季年薪 ${c.seasonSalary.toLocaleString()}</div>
          <div class="staff-card-foot">
            <button type="button" class="btn small primary" data-action="staff-hire" data-candidate-id="${esc(c.id)}" ${affordable && !occupied ? '' : 'disabled'}>${occupied ? '请先解约现任教练' : '签约（' + total.toLocaleString() + '）'}</button>
          </div>
        </article>`
      }).join('')}</div>
    </div>`
  }).join('')

  return `${panel('在职教练组席位', `<p class="hint">教练组提供轻度非属性策略增益（不直接修改球员属性或 CA），所有签约费与年薪均使用俱乐部自有现金支付，<strong>不占用 FFP 球员薪资帽</strong>。</p><div class="staff-slots-grid">${slotsHtml}</div>`, { aside: tag(`${Object.values(state.slots).filter(Boolean).length} / 4 在职`, 'info') })}
    ${panel(`第 ${seasonIndex} 赛季教练人才市场`, marketByRole || '<p class="muted">本季候选名单已全部签约，新赛季开启时将刷新人才市场。</p>', { aside: tag('每季刷新', 'info') })}`
}

export function renderClub(): string {
  const economy = economyOf(game)
  const wages = worldWageBill(game)
  const homeIncome = projectedRoundIncome(economy, game.season.tier, true)
  const awayIncome = projectedRoundIncome(economy, game.season.tier, false)
  const wagesDue = game.world && game.world.seasonIndex <= 1 ? 0 : wages

  const boardActive = isBoardBudgetActive(game)
  const ffpUnified = isBoardWageCapReplacedByFfp(game)
  const cap = boardEffectiveWageCap(game)
  const ffpTopEval = ffpUnified ? previewGameFfp(game, isOnlineMode() ? onlineState.user?.id : undefined) : null
  const netIncome = (income: number) => income - wagesDue - Math.round(income * (ffpTopEval?.forecast?.revCutRate ?? 0)) - (ffpTopEval?.forecast?.luxuryTax ?? 0)
  const net = netIncome(homeIncome)
  const awayNet = netIncome(awayIncome)
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const visibleTabs = TABS.filter((tab) => tab.id !== 'staff' || isClubStaffUnlocked(seasonIndex))
  const body = ui.clubTab === 'board' ? boardTab() : ui.clubTab === 'ffp' ? ffpTab() : ui.clubTab === 'staff' ? staffTab() : ui.clubTab === 'contracts' ? contractsTab() : ui.clubTab === 'shirt-numbers' ? shirtNumbersTab() : ui.clubTab === 'hall-of-fame' ? hallOfFameTab() : ui.clubTab === 'appearance' ? appearanceTab() : ui.clubTab === 'history' ? historyTab() : facilitiesTab()
  return `
    ${pageHead({
      kicker: '俱乐部',
      title: styledClubName(PLAYER_TEAM_ID, game.clubName, true),
      actions: isOnlineMode() ? `<button class="btn small ghost" data-action="account-open-credentials">${icon('user', 13)}修改账号 / 密码</button>` : '',
    })}
    ${renameRow()}
    <div class="kpi-row club-kpis">
      ${tile('余额', economy.balance.toLocaleString(), boardActive ? `转会预算 ${game.board!.current!.transferBudget.toLocaleString()} · 设施预算 ${game.board!.current!.facilityBudget.toLocaleString()}` : '')}
      ${tile('球迷', economy.fans.toLocaleString(), (() => {
        const tierKey = game.season.tier ?? 'division2'
        const effCap = TIER_EFFECTIVE_FAN_CAP[tierKey] ?? TIER_EFFECTIVE_FAN_CAP.division2
        const fanCap = TIER_FAN_INCOME_CAP[tierKey] ?? TIER_FAN_INCOME_CAP.division2
        const cappedNote = economy.fans > effCap ? ` · 本级别有效计收上限 ${(effCap / 10_000).toFixed(0)} 万（${fanCap.toLocaleString()}/轮）` : ''
        return (economy.lastFanChange === undefined ? '联赛赛果带动球迷增长' : `上轮 ${economy.lastFanChange >= 0 ? '+' : ''}${economy.lastFanChange.toLocaleString()}`) + cappedNote
      })())}
      ${tile('预计主场收入', homeIncome.toLocaleString(), economy.lastRoundIncome === undefined ? `客场 ${awayIncome.toLocaleString()}（无门票）` : `客场 ${awayIncome.toLocaleString()} · 上轮实收 ${economy.lastRoundIncome.toLocaleString()}`)}
      ${tile('每轮工资', wages.toLocaleString(), game.world && game.world.seasonIndex <= 1 ? '首赛季由董事会承担' : ffpTopEval ? `FFP 计帽 ${ffpTopEval.totalCapHit.toLocaleString()} / ${ffpTopEval.capLimit.toLocaleString()}（${ffpTopEval.tierLevel} 档）` : cap !== null ? `有效工资帽 ${cap.toLocaleString()}（${cap >= wages ? `余 +${(cap - wages).toLocaleString()}` : `超 ${(wages - cap).toLocaleString()}`}）` : `${game.roster.length} 名球员`)}
      ${tile('预计主场净收入', `<span class="${net >= 0 ? 'up' : 'down'}">${net >= 0 ? '+' : ''}${net.toLocaleString()}</span>`, `客场净 ${awayNet >= 0 ? '+' : ''}${awayNet.toLocaleString()}（${ffpTopEval?.forecast ? '含预计税费，' : ''}不含奖金交易）`)}
    </div>
    <div class="tabs" role="tablist">
      ${visibleTabs.map((tab) => `<button class="tab ${ui.clubTab === tab.id ? 'active' : ''}" role="tab" aria-selected="${ui.clubTab === tab.id}" data-club-tab="${tab.id}">${tab.label}</button>`).join('')}
    </div>
    ${body}
  `
}
