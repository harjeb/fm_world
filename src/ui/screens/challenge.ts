import type { AITeam, MatchRecord } from '../../game/types.ts'
import { caOf } from '../../game/ca.ts'
import { attrHardLimit, mainAttrsFor } from '../../game/rating.ts'
import { MAX_ATTR_BREAKTHROUGHS_PER_ATTR, MAX_TOTAL_CEILING_BONUS, playerAttrBreakthroughCount, remainingCeilingBonusRoom } from '../../game/peak-milestones.ts'
import { attrLabel } from '../../game/data/attributes.ts'
import { CLASSIC_LEGEND_TEAMS, LEGEND_TEAMS, SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS, isHighLegendTier } from '../../game/data/legend-teams.ts'
import { legendTeamById } from '../../game/legend.ts'
import { PEAK_CHAPTER_SIZE, PEAK_FIXED_STAGE_COUNT, PEAK_STAGE_COUNT, canPreviewPeakStage, peakChapterFirstStage, peakChapterOf, peakEndlessChapter, peakStageDef, buildPeakTeam } from '../../game/peak.ts'
import { isEndlessChapterFinal } from '../../game/data/peak-endless.ts'
import { nationalTeamIndexForStage } from '../../game/data/peak-config.ts'
import { PEAK_REWARD_STAGE, peakRewardReady, scaledPeakRewardAttrs } from '../../game/peak-reward.ts'
import { PEAK_DAILY_LIMIT, peakDailyStatus } from '../../game/peak-attempts.ts'
import { LEGEND_DAILY_LIMIT, legendDailyStatus } from '../../game/legend-attempts.ts'
import { peakStageReward } from '../../game/data/peak-rewards.ts'
import { LEGEND_KIT_REWARDS, type KitReward } from '../../game/data/kit-rewards.ts'
import { kitRewardDetails } from '../../game/club-cosmetics.ts'
import { peakStageShopPoints } from '../../game/shop.ts'
import { peakSkillForStage } from '../../game/data/peak-skills.ts'
import { SQUAD_LIMIT } from '../../game/market.ts'
import { legendRecordOf } from '../../game/pve.ts'
import { legendSkillForTeam } from '../../game/data/legend-skills.ts'
import { SKILLS, skillCategory } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { legendBookLabel } from '../../game/legend-books.ts'
import { cupTeam } from '../../game/cup-run.ts'
import { clubRatings, lineupRating } from '../../game/club-rating.ts'
import { pveContentReady } from '../../game/pve-content.ts'
import { assetUrl, bookArt, bookTitle, breakthroughCardArt, caHeat, clubName, icon, styledClubName, pageHead, panel, recordResult, resultPill, tag, tile } from '../components.ts'
import { tipAttrs } from '../tooltip.ts'
import { aiTeamTacticLabel, countdownText, esc, kickoffTimeLabel, playerCA, skillName } from '../format.ts'
import { divisionRatings } from '../club-view.ts'
import { starRating } from '../stars.ts'
import { game, ui } from '../state.ts'
import { conferenceLabel } from '../../game/data/world-clubs.ts'
import { inPostseason, PLAYER_TEAM_ID } from '../../game/season.ts'
import { draftEventUnlockAt, featuredEventForSeason, isDraftEventUnlocked, isSeasonEventsOpen } from '../../game/events/season-events.ts'
import { isOnlineMode, onlineState, serverNow } from '../../online.ts'
import { DEFAULT_FORMATION, FORMATIONS } from '../../game/data/formations.ts'
import { coreNames, pveRoster, pveTeamButton } from '../pve-details.ts'
import { renderCup } from '../cup-view.ts'
import { legendCoachCommandBadge } from '../legend-coach.ts'
import { adaptationSkillForSurface, matchEnvironmentSummary, peakStageEnvironment } from '../../game/match/environment.ts'
import { startingCa } from '../../game/pve-strength.ts'
import { peakCoachBonus, peakCoachBonusPoints, peakCoachBonusText } from '../../game/data/peak-coach.ts'
import type { SkillId } from '../../game/types.ts'

import { isTourPage, renderTours } from '../tours.ts'
import { DYNASTY_ENABLED } from '../../game/tours/model.ts'
import { tourSeason } from '../../game/tours.ts'

const MODE_LABEL = { friendly: '友谊赛', legend: '传奇挑战', cup: '杯赛挑战', peak: '巅峰之路', dynasty: '王朝远征', superLeague: '传奇超级联赛' }
const MODE_SUB = {
  dynasty: '18 人白板队起步。培养、招募、战术三条路，三章九战，打造属于你的冠军阵容。',
  superLeague: '用你的 23 人名单对阵十支 SSS 传奇队。十场定排名，每季一次正式资格。',
  friendly: '不计联赛积分，平局直接进入点球大战。',
  legend: '经典档位胜平可得技能书，首胜发球迷和资金。SS / SSS 全通解锁荣誉外观。',
  cup: '两个 16 队杯和一个 32 队杯。世界球队 + 随机队，小组循环后淘汰赛；决赛单场。',
  peak: '逐章挑战，最多预览下一章。首通固定路线后进入无尽之路；所有玩家对手相同。',
}
const MODE_BANNER = {
  dynasty: { path: 'assets/banners/banner-challenge-peak.webp', position: '65% 45%', accent: '#39c6ab' },
  superLeague: { path: 'assets/banners/banner-challenge-legend.webp', position: '82% 40%', accent: '#dbab50' },
  friendly: { path: 'assets/banners/banner-challenge-friendly.webp', position: '84% 56%', accent: '#4fd08a' },
  legend: { path: 'assets/banners/banner-challenge-legend.webp', position: '76% 52%', accent: '#b57bff' },
  cup: { path: 'assets/banners/banner-challenge-cup.webp', position: '82% 38%', accent: '#f2b84b' },
  peak: { path: 'assets/banners/banner-challenge-peak.webp', position: '78% 52%', accent: '#cdf33f' },
} as const

function recordsPanel(records: MatchRecord[], title = '挑战记录'): string {
  return panel(`${title} <small>${records.length}</small>`, records.length ? `<div class="rows">${records.slice(0, 30).map((record) => `<button class="row-btn result-row" data-action="open-review" data-record="${esc(record.id)}">${resultPill(recordResult(record.result))}<span class="result-teams">${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)} <b>${record.score.home}:${record.score.away}</b> ${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}${record.shootout ? ` <small>点球 ${record.shootout.home}:${record.shootout.away}</small>` : ''}</span>${icon('right', 12)}</button>`).join('')}</div>` : '<p class="muted pad">还没有挑战记录。</p>', { flush: true })
}

function renderFriendly(): string {
  const options = game.world ? game.world.divisions.map((division) => ({ id: division.divisionId!, label: division.tier === 'champions' ? '冠军联赛' : division.tier === 'division1' ? (division.conference ? `精英联赛 · ${conferenceLabel(division.conference, 'division1')}` : '精英联赛') : `先锋联赛 · ${conferenceLabel(division.conference)}` })) : [{ id: 'own', label: '本联赛' }]
  const fallback = game.world?.playerDivisionId ?? 'own'
  const active = options.some((entry) => entry.id === ui.challengeDivision) ? ui.challengeDivision! : fallback
  const own = !game.world || active === game.world.playerDivisionId
  const ids = game.world?.divisions.find((division) => division.divisionId === active)?.clubIds ?? []
  const teams = own ? game.aiTeams : ids.filter((id) => id !== 'player').flatMap((id) => {
    const club = game.world!.clubs.find((entry) => entry.id === id)
    return club ? [{
      ...club,
      formationId: club.liveFormationId ?? club.formationId ?? DEFAULT_FORMATION,
      tactics: club.liveTactics ?? club.tactics,
      tacticalStyle: club.liveTacticalStyle,
      players: [],
    }] : []
  })
  const ratings = game.world ? divisionRatings(game.world, teams.map((team) => team.id)) : clubRatings(game)
  return `${inPostseason(game) ? '<div class="banner info">赛后休整期间也可以约战世界球队。</div>' : ''}<div class="toolbar"><span>选择联赛</span><div class="seg">${options.map((entry) => `<button class="${active === entry.id ? 'active' : ''}" data-challenge-div="${entry.id}">${esc(entry.label)}</button>`).join('')}</div>${onlineState.status === 'online' ? '<span class="muted small">联机对手名单由服务器提供。</span>' : ''}</div>
    <div class="grid challenge-grid">${panel(`可挑战球队 <small>${teams.length}</small>`, `<div class="table-scroll"><table class="dt"><thead><tr><th>球队</th><th>阵型</th><th>战术</th><th>实力</th><th class="num" title="首发 CA 之和">RANK</th><th>核心球员</th><th></th></tr></thead><tbody>${teams.map((team) => {
      const best = [...team.players].sort((a, b) => playerCA(b) - playerCA(a))
      const rank = ratings.get(team.id) ?? ('lineup' in team && team.lineup ? lineupRating(team.players, team.lineup) : undefined)
      const formationId = 'lineup' in team && team.lineup ? team.lineup.formationId : team.formationId
      return `<tr><td>${clubName(team.id)}</td><td>${formationId}</td><td>${esc(aiTeamTacticLabel(team))}</td><td>${starRating(team.strength, '球队实力')}</td><td class="num strong">${rank ? Math.round(rank) : '约战后再看'}</td><td>${best.slice(0, 3).map((p) => esc(p.name)).join('、')}</td><td><button class="btn small" data-action="start-world-challenge" data-team="${esc(team.id)}" ${game.activeMatch || ui.completing ? 'disabled' : ''}>约战</button></td></tr>`
    }).join('')}</tbody></table></div>`, { flush: true })}${recordsPanel(game.challengeHistory.filter((record) => !record.mode || record.mode === 'friendly'))}</div>`
}

const BOOK_TIER_ORDER = { rainbow: 0, gold: 1, silver: 2 } as const
const BOOK_TIER_NAME = { rainbow: '彩虹', gold: '金色', silver: '银色' } as const

function legendBooksPanel(): string {
  const books = game.legendBooks ?? []
  if (!books.length) return ''
  const sorted = books.slice().sort((a, b) =>
    BOOK_TIER_ORDER[a.tier] - BOOK_TIER_ORDER[b.tier] || legendBookLabel(a).localeCompare(legendBookLabel(b), 'zh-CN'),
  )
  const counts = { rainbow: 0, gold: 0, silver: 0 }
  for (const book of sorted) counts[book.tier]++
  const summary = (['rainbow', 'gold', 'silver'] as const)
    .filter((tier) => counts[tier] > 0)
    .map((tier) => `<span class="book-tier-chip tier-${tier}">${BOOK_TIER_NAME[tier]} ${counts[tier]}</span>`)
    .join('')
  const items = sorted.map((book) => {
    const label = legendBookLabel(book)
    const def = SKILLS[book.id as keyof typeof SKILLS]
    const effect = def ? skillEffectText(book.id as keyof typeof SKILLS, book.tier) : ''
    const tipBody = [def?.desc, effect, '可在培养页带进书槽'].filter(Boolean).join('\n')
    const tip = tipAttrs(`${label} · ${BOOK_TIER_NAME[book.tier]}技能书`, tipBody)
    return `<div class="book-card tier-${book.tier}" role="listitem" ${tip} data-book-id="${esc(book.id)}" data-book-tier="${book.tier}">
      <div class="book-cover">
        <span class="book-spine" aria-hidden="true"></span>
        <span class="book-emblem" aria-hidden="true">${bookArt(book.tier, 36)}</span>
        <span class="book-cover-title">${bookTitle(label, book.tier)}</span>
        <span class="book-cover-rule" aria-hidden="true"></span>
      </div>
      <span class="book-pages" aria-hidden="true"></span>
      <span class="book-ribbon" aria-hidden="true"></span>
    </div>`
  }).join('')
  return panel(
    `技能书库存 <small>${books.length}</small>`,
    `<p class="hint pad">获得更高稀有度时自动升级同名技能书。悬停或点击书本可查看详细效果；前往培养页选择球员并配置到书槽。</p><div class="book-shelf" role="list" aria-label="技能书库存书架">${items}</div><div class="btn-row pad"><button class="btn small" data-nav="training">去培养配置技能卡 ${icon('right', 12)}</button></div>`,
    { flush: true, aside: summary ? `<span class="book-tier-summary">${summary}</span>` : undefined },
  )
}

function renderLegend(): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const quota = legendDailyStatus(game, now)
  const progress = (defs: typeof LEGEND_TEAMS) => `${defs.filter(({ id }) => (game.pve?.legends?.[id]?.won ?? 0) > 0).length} / ${defs.length}`
  const eras = [...new Set(LEGEND_TEAMS.map((def) => `${Math.floor(Number(def.season.slice(0, 4)) / 10) * 10}`))].sort()
  const countries = [...new Set(LEGEND_TEAMS.map((def) => def.country).filter((country): country is string => !!country))].sort()
  const search = ui.legendSearch.trim().toLocaleLowerCase()
  const teams = LEGEND_TEAMS.filter((def) => (ui.legendTier === 'ALL' || def.tier === ui.legendTier) &&
    (ui.legendCountry === 'ALL' || def.country === ui.legendCountry) &&
    (ui.legendEra === 'ALL' || def.season.startsWith(ui.legendEra.slice(0, 3))) &&
    (!search || [def.club, def.clubEn, def.season, def.coach, ...def.players.flatMap((p) => [p[0], p[1], p[2]])].join(' ').toLocaleLowerCase().includes(search)))
  const startDisabled = !!game.activeMatch || !!ui.completing || quota.remaining <= 0
  return `<div class="kpi-row">${tile('经典档通关', progress(CLASSIC_LEGEND_TEAMS))}${tile('SS 通关', progress(SS_LEGEND_TEAMS))}${tile('SSS 通关', progress(SSS_LEGEND_TEAMS))}${tile('今日剩余', `${quota.remaining} / ${LEGEND_DAILY_LIMIT}`)}</div>
    <div class="banner info legend-honor">
      <b>SS / SSS 荣誉外观</b>
      <span>SS / SSS 不掉落技能书，每支球队首胜解锁一款球衣花纹或贴花。SS 全通解锁专属头衔和 <strong class="club-name-gold">金色流光队名</strong>，SSS 全通解锁专属头衔和 <strong class="club-name-rainbow">彩色流光队名</strong>。</span>
      <button class="btn small" data-action="go-club" data-tab="appearance">俱乐部外观 ${icon('right', 12)}</button>
    </div>
    <p class="hint pad" data-legend-reset-at="${quota.resetAt}">每个现实日（北京时间 00:00 重置）最多挑战 ${LEGEND_DAILY_LIMIT} 次；开赛即消耗，胜负平及重打均计入。下次重置：<span class="countdown" data-countdown-end="${quota.resetAt}">${esc(countdownText(quota.resetAt - now))}</span>。</p>
    <div class="toolbar"><select id="legend-country" aria-label="俱乐部国家"><option value="ALL">全部国家</option>${countries.map((country) => `<option ${country === ui.legendCountry ? 'selected' : ''} value="${country}">${country}</option>`).join('')}</select><input id="legend-search" type="search" aria-label="搜索传奇队" placeholder="球队、球员、国家或年份" value="${esc(ui.legendSearch)}"><select id="legend-era" aria-label="传奇队年代"><option value="ALL">全部年代</option>${eras.map((era) => `<option value="${era}" ${ui.legendEra === era ? 'selected' : ''}>${era} 年代</option>`).join('')}</select><div class="seg">${(['ALL', 'SSS', 'SS', 'S+', 'S', 'A', 'B'] as const).map((tier) => `<button data-legend-tier="${tier}" class="${ui.legendTier === tier ? 'active' : ''}" aria-pressed="${ui.legendTier === tier}">${tier === 'ALL' ? '全部' : tier}</button>`).join('')}</div></div>
    ${panel(`传奇球队 <small>${teams.length}</small>`, teams.length ? `<div class="table-scroll"><table class="dt"><thead><tr><th>球队</th><th>赛季</th><th>教练</th><th class="num" title="首发 CA 之和">RANK</th><th>核心球员</th><th>挑战奖励</th><th>战绩</th><th></th></tr></thead><tbody>${teams.map((def) => {
      const team = legendTeamById(def.id)!, record = legendRecordOf(game, def.id)
      const drop = legendSkillForTeam(def.id)
      const highTier = isHighLegendTier(def.tier)
      const coach = legendCoachCommandBadge(def.legendCoachClubId)
      const kit = LEGEND_KIT_REWARDS.get(def.id)
      const reward = kit ? tag(`${record.won > 0 ? '已解锁' : '首胜'} · ${esc(kitRewardLabel(kit))}`, def.tier === 'SSS' ? 'skill-rainbow' : 'gold') : drop ? `<span class="reward-book-tip" ${tipAttrs(`${drop.name} · 掉落技能书`, [
        drop.desc,
        `触发条件：${drop.condition}`,
        `平局 · 金色：${skillEffectText(drop.id, 'gold')}`,
        `获胜 · 彩虹：${skillEffectText(drop.id, 'rainbow')}`,
      ].join('\n'))}>${tag(esc(drop.name), 'skill-rainbow')}</span> ${tag(skillCategory(drop.id) === 'auxiliary' ? '辅助' : '主技能')}` : '—'
      const statusClass = record.won > 0 ? 'legend-row-won' : record.drawn > 0 ? 'legend-row-drawn' : ''
      const statusTag = record.won > 0 ? tag('已击败', 'good') : record.drawn > 0 ? tag('已打平', 'gold') : ''
      return `<tr${statusClass ? ` class="${statusClass}"` : ''}><td>${highTier ? '' : `${tag(def.tier, def.tier === 'S+' ? 'gold' : '')} `}${pveTeamButton(`legend:${def.id}`, def.club)}<details><summary>历史注解</summary>${esc(def.note)}</details></td><td>${def.season}</td><td>${esc(def.coach)}${coach ? `<div class="legend-coach-command">${coach}</div>` : ''}</td><td class="num strong">${Math.round(lineupRating(team.players, team.lineup))}</td><td>${esc(coreNames(team))}</td><td>${reward}</td><td>${statusTag ? `${statusTag} ` : ''}${record.played ? `${record.won}胜 ${record.drawn}平 ${record.lost}负 · ${record.goals}:${record.conceded}` : '尚未挑战'}</td><td><button class="btn small" data-action="start-legend-challenge" data-team="${def.id}" ${startDisabled ? 'disabled' : ''}>${quota.remaining <= 0 ? '次数已用完' : '开战'}</button></td></tr>`
    }).join('')}</tbody></table></div>` : '<p class="muted pad">没有符合条件的球队，请修改筛选。</p>', { flush: true })}
    ${legendBooksPanel()}
    ${recordsPanel(game.challengeHistory.filter((record) => record.mode === 'legend'), '传奇战报')}`
}

function peakRewardPanel(): string {
  const peak = game.pve?.peak
  if (!peak) return ''
  const claimed = peak.reward50
  if (claimed) {
    return panel('第 50 关全明星奖励', `<p class="hint pad">已加入：<b>${esc(claimed.name)}</b> · 当前 CA ${Math.round(claimed.ca)}</p>`, { flush: true })
  }
  if (!peakRewardReady(game)) return ''
  const team = buildPeakTeam(PEAK_REWARD_STAGE)
  const roles = new Map(team.lineup.starters.map((starter) => [starter.playerId, FORMATIONS[team.formationId].slots.find((slot) => slot.id === starter.slotId)?.label ?? '首发']))
  const full = game.roster.length >= SQUAD_LIMIT
  const rows = team.players.map((player) => {
    const gk = player.positions.GK > 0
    const ca = caOf(scaledPeakRewardAttrs(player), gk)
    return `<tr><td>${esc(roles.get(player.id) ?? '替补')}</td><td><b>${esc(player.name)}</b><small class="muted"> ${esc(player.enName)}</small></td><td class="num">${caHeat(ca)}</td><td><button class="btn small" data-action="claim-peak-reward" data-player="${esc(player.id)}" ${game.activeMatch || full ? 'disabled' : ''}>选择加入</button></td></tr>`
  }).join('')
  const warning = full ? `<p class="warn-text pad">阵容已满（${game.roster.length} / ${SQUAD_LIMIT}），请先裁掉一名球员再领取。</p>` : ''
  return panel('第 50 关全明星奖励 · 选择 1 人加入', `<p class="hint pad">击败足球小将全明星后，可从下面 16 人中选 1 人加入；入队当前 CA 按球星起跑线压缩，潜力上限完整保留。</p>${warning}<div class="table-scroll"><table class="dt"><thead><tr><th>位置</th><th>球员</th><th class="num">当前 CA</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`, { flush: true })
}

function peakBreakthroughPanel(): string {
  const pve = game.pve?.peak
  const cards = pve?.breakthroughCards ?? 0
  if (cards <= 0) return ''
  const player = game.roster.find((item) => item.id === ui.peakCardPlayerId) ?? game.roster[0]
  if (!player) return ''
  ui.peakCardPlayerId = player.id
  const gk = player.positions.GK > 0
  const attrs = mainAttrsFor(gk)
  if (!ui.peakCardAttr || !attrs.includes(ui.peakCardAttr)) ui.peakCardAttr = attrs[0]
  return panel(`属性突破卡 <small>${cards}</small>`, `<div class="breakthrough-box">${breakthroughCardArt(76)}<div class="breakthrough-body"><p class="hint">每张卡让一名球员的一项主属性上限 +100（硬顶 2000）；只加上限，不直接加当前属性。每名球员每项主属性最多突破 ${MAX_ATTR_BREAKTHROUGHS_PER_ATTR} 次（与商店属性突破书共享），且全部上限奖励合计封顶 +${MAX_TOTAL_CEILING_BONUS}。</p>
    <div class="form-row"><label for="peak-card-player">球员</label><select id="peak-card-player" data-peak-card-player>${game.roster.map((item) => `<option value="${esc(item.id)}" ${item.id === player.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div>
    <div class="form-row"><label for="peak-card-attr">属性</label><select id="peak-card-attr" data-peak-card-attr>${attrs.map((key) => {
      const hard = attrHardLimit(key, gk)
      const cap = Number.isFinite(player.ceilings?.[key]) && player.ceilings[key] > 0 ? player.ceilings[key] : hard
      const used = playerAttrBreakthroughCount(player, key)
      const room = remainingCeilingBonusRoom(game, player, key)
      const roomNote = room <= 0 ? ` · 已达 +${MAX_TOTAL_CEILING_BONUS} 总顶` : room < 100 ? ` · 余 +${room}` : ''
      return `<option value="${key}" ${key === ui.peakCardAttr ? 'selected' : ''}>${esc(attrLabel(key))}（上限 ${Math.round(cap)} · 已突破 ${used}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR}${roomNote}）</option>`
    }).join('')}</select></div>
    <button class="btn primary" data-action="use-peak-card" ${game.activeMatch ? 'disabled' : ''}>使用 1 张</button></div></div>`, { flush: true })
}

function kitRewardLabel(reward: KitReward): string {
  return `球衣${reward.kind === 'pattern' ? '花纹' : '贴花'}「${kitRewardDetails(reward).name}」`
}

function peakRewardHtml(stage: number): string {
  const parts: string[] = []
  const reward = peakStageReward(stage)
  if (reward) {
    parts.push(esc(reward.kind === 'money' ? `金币 ${reward.amount.toLocaleString()}` : `球迷 +${reward.amount.toLocaleString()}`))
    if (reward.breakthroughCards) parts.push(esc(`属性突破卡 ×${reward.breakthroughCards}`))
    if (reward.kit) parts.push(esc(kitRewardLabel(reward.kit)))
  }
  const shopPts = peakStageShopPoints(stage)
  if (shopPts > 0) parts.push(esc(`商店点数 +${shopPts}`))
  if (stage === PEAK_REWARD_STAGE) parts.push('从全明星名单中任选 1 人加入')
  const skill = peakSkillForStage(stage)
  if (skill) {
    const tip = tipAttrs(`${skill.name} · 彩虹技能书`, skillEffectText(skill.id, 'rainbow'))
    parts.push(`技能书 <span class="reward-book-tip" ${tip}>${bookTitle(skill.name, 'rainbow')}</span>`)
  }
  return parts.join(' · ')
}

function peakRewardsPanel(stage: number, cleared: number): string {
  const chapter = peakChapterOf(stage)
  const first = peakChapterFirstStage(chapter)
  const stages = Array.from({ length: PEAK_CHAPTER_SIZE }, (_, index) => first + index)
  const status = stage === PEAK_REWARD_STAGE && stage <= cleared && !game.pve?.peak.reward50
    ? '已通关，金币已发放；请在下方选择全明星球员。首次奖励不会重复发放。'
    : stage <= cleared ? '已通关，首次奖励不会重复发放' : '首次通关时自动发放（第 50 关球员需手动选择）'
  // 关卡预览按钮与技能书并列，让触屏点击书名只打开提示，不切换关卡。
  const choices = stages.map(n => `<div class="row-line peak-reward-row"><button type="button" class="link" data-peak-preview="${n}" aria-label="预览第 ${n} 关">第 ${n} 关</button><span>${peakRewardHtml(n)}</span><small>${n <= cleared ? '已通关' : '未通关'}</small></div>`).join('')
  return panel(`第 ${stage} 关奖励 <small>第 ${chapter} 章</small>`, `<div class="pad"><b>${peakRewardHtml(stage)}</b><p class="hint">${esc(status)}。悬停书名（触屏点击）查看效果。</p></div><details class="pad"><summary>查看本章（第 ${first}–${first + PEAK_CHAPTER_SIZE - 1} 关）奖励</summary><div class="rows">${choices}</div></details>`, { flush: true })
}

function renderPeak(): string {
  const cleared = game.pve?.peak.cleared ?? 0
  const challenged = Math.max(game.pve?.peak.challenged ?? 0, cleared)
  const endless = cleared >= PEAK_FIXED_STAGE_COUNT
  // 1 关起无限延伸：第 100 关之后当前关继续加一。
  const current = cleared + 1
  const selected = ui.peakPreviewStage
  const stage = canPreviewPeakStage(selected, cleared) ? selected : current
  const chapter = peakChapterOf(stage)
  const chapterFirst = peakChapterFirstStage(chapter)
  const def = peakStageDef(stage), team = buildPeakTeam(stage)
  const environment = peakStageEnvironment(stage)
  const adaptation = adaptationSkillForSurface(environment.surface)
  const coachBonus = peakCoachBonus(stage)
  const coachLabel = coachBonus ? peakCoachBonusText(stage, attrLabel) : ''
  // 221 关起同时给出「基础首发 CA」与「教练加成」，让玩家分清难度来自哪一层。
  const baseCa = coachBonus ? Math.round(startingCa(team)) : 0
  const adaptationCarriers = adaptation ? team.players.filter((player) => player.skills.includes(adaptation)).length : 0
  const canPlay = stage <= cleared + 1
  const replay = stage <= cleared
  const now = isOnlineMode() ? serverNow() : Date.now()
  const quota = peakDailyStatus(game, now)
  const disabled = !canPlay || !!game.activeMatch || !!ui.completing || quota.remaining <= 0
  const kindLabel = def.kind === 'national' ? '世界杯国家队'
    : def.kind === 'special' ? '动漫全明星'
      : def.kind === 'endless' ? (isEndlessChapterFinal(stage) ? '无尽之路 · 章末挑战' : '无尽之路')
        : '生成队'
  const teamRank = Math.round(lineupRating(team.players, team.lineup))
  const chapterLast = chapterFirst + PEAK_CHAPTER_SIZE - 1
  const cells = Array.from({ length: PEAK_CHAPTER_SIZE }, (_, index) => {
    const n = chapterFirst + index
    const passed = n <= cleared
    const isCurrent = n === current
    const locked = n > cleared + 1
    const national = nationalTeamIndexForStage(n) >= 0
    const boss = isEndlessChapterFinal(n)
    const status = passed ? '已通关' : isCurrent ? '当前关' : locked ? '未解锁' : '可挑战'
    return `<button type="button" class="peak-cell${passed ? ' done' : ''}${isCurrent ? ' current' : ''}${national ? ' national' : ''}${boss ? ' boss' : ''}${locked ? ' locked' : ''}" data-peak-preview="${n}" aria-label="第 ${n} 关，${status}${national ? '，世界杯国家队' : ''}${boss ? '，章末挑战' : ''}" aria-pressed="${n === stage}"${isCurrent ? ' aria-current="step"' : ''}>${n}</button>`
  }).join('')
  const prev = chapter > 1 ? `<button type="button" class="btn small ghost" data-peak-preview="${peakChapterFirstStage(chapter - 1)}" aria-label="上一章">‹ 上一章</button>` : ''
  const nextChapter = peakChapterFirstStage(chapter + 1)
  const next = canPreviewPeakStage(nextChapter, cleared) ? `<button type="button" class="btn small ghost" data-peak-preview="${nextChapter}" aria-label="下一章">下一章 ›</button>` : ''
  const jump = chapter !== peakChapterOf(current)
    ? `<button type="button" class="btn small" data-peak-preview="${current}" aria-label="回到当前关">回到第 ${current} 关</button>`
    : ''
  const chapterName = chapterFirst > PEAK_FIXED_STAGE_COUNT ? `无尽之路 · 第 ${peakEndlessChapter(chapterFirst)} 章` : `第 ${chapter} 章`
  return `<div class="kpi-row">${tile(endless ? '无尽最高通关' : '已通关', endless ? String(cleared) : `${cleared} / ${PEAK_STAGE_COUNT}`)}${tile('当前关', String(current))}${tile('最高挑战', String(challenged))}${tile('今日剩余', `${quota.remaining} / ${PEAK_DAILY_LIMIT}`)}</div>
    <p class="hint pad" data-peak-reset-at="${quota.resetAt}">每天（北京时间 00:00 重置）最多挑战 ${PEAK_DAILY_LIMIT} 次；开赛即消耗，胜负及重打均计入。下次重置：<span class="countdown" data-countdown-end="${quota.resetAt}">${esc(countdownText(quota.resetAt - now))}</span>。</p>
    ${panel(`进度 · ${esc(chapterName)}`, `<div class="peak-chapter-bar"><button type="button" class="btn small ghost" data-action="chat-share-peak" title="把最高通关与最高挑战分享到全服聊天">${icon('chat', 12)}分享最高挑战</button>${prev}<span class="peak-chapter-title">第 ${chapterFirst}–${chapterLast} 关</span>${next}${jump}</div>
      <div class="peak-track" role="group" aria-label="巅峰之路关卡">${cells}</div>
      <div class="peak-legend">
        <span><i class="done" aria-hidden="true"></i>已通关</span>
        <span><i class="current" aria-hidden="true"></i>当前关</span>
        <span><i class="selected" aria-hidden="true"></i>正在预览</span>
        ${nationalTeamIndexForStage(chapterFirst) >= 0 ? '<span><i class="national" aria-hidden="true"></i>世界杯国家队</span>' : ''}
        ${chapterLast >= 101 ? '<span><i class="boss" aria-hidden="true"></i>章末挑战</span>' : ''}
      </div>
      <p class="hint pad">可重打已通关关卡或挑战当前关；最多预览到下一章。${endless ? '每章最后一关是章末挑战。' : ''}</p>`, { flush: true })}
    ${peakRewardsPanel(stage, cleared)}
    ${peakRewardPanel()}
    ${peakBreakthroughPanel()}
    ${panel(replay ? '已通关对手' : canPlay ? '当前对手' : '关卡预览', `<div class="peak-current"><div class="peak-stage-no">第 ${stage} 关</div><div class="peak-stage-main"><b>${esc(team.name)}</b><span>${kindLabel} · ${team.formationId} · ${esc(aiTeamTacticLabel(team))}</span><span>核心：${esc(coreNames(team))}</span><span class="muted">环境：${esc(matchEnvironmentSummary(environment))}${adaptation && adaptationCarriers ? ` · 对手 ${adaptationCarriers} 人携带${esc(skillName(adaptation as SkillId))}` : ''}</span>${coachBonus ? `<span class="muted">基础首发 CA ${baseCa}</span><span class="tag gold" title="对手教练给每名在场球员额外加属性点；独立于球员培养上限，只影响本场比赛">教练加成 · ${esc(coachLabel)}（每人 ${peakCoachBonusPoints(stage)} 点）</span>` : ''}${def.kind === 'endless' ? `<span class="muted">${esc(def.team.note)}</span>` : ''}</div><div class="peak-stage-ca"><span>对手 RANK</span><b>${teamRank}</b></div>${pveTeamButton(`peak:${stage}`)}<button class="btn" data-action="start-peak-stage" data-stage="${stage}" ${disabled ? 'disabled' : ''}>${!canPlay ? '仅预览' : quota.remaining <= 0 ? '次数已用完' : replay ? '重打' : '挑战'}</button></div>`, { flush: true })}
    ${recordsPanel(game.challengeHistory.filter((record) => record.mode === 'peak'), '最近闯关')}
    <p class="hint pad">每关对手固定，每次开赛重新模拟；获胜推进当前关，重打不重复发首次通关奖励。调整阵容、战术不会受关卡预览影响。</p>`
}

function selectedRoster(): string {
  if (!ui.pveTeamId) return ''
  const [kind, key, ...rest] = ui.pveTeamId.split(':')
  let team: AITeam | undefined
  if (kind === 'legend') team = legendTeamById(key)
  if (kind === 'peak') {
    const stage = Number(key)
    if (!canPreviewPeakStage(stage, game.pve?.peak.cleared ?? 0)) return ''
    team = buildPeakTeam(stage)
  }
  if (kind === 'cup') {
    const run = game.pve?.cups[key]
    if (run) team = cupTeam(game, run, rest.join(':'))
  }
  return `<div class="pve-detail" id="pve-team-detail">${pveTeamButton('', '关闭阵容')}${team ? pveRoster(team) : '<p class="hint">历史仅保留赛果，当前没有这支球队的阵容快照。</p>'}</div>`
}

export function renderChallenge(): string {
  // 只有正式赛季杯赛已经启用时才替换旧入口，避免功能未开放期间隐藏现有杯赛。
  const seasonCupsEnabled = game.world?.seasonCupMode === 1
  const allowed = (key: string) =>
    (DYNASTY_ENABLED || key !== 'dynasty') &&
    (!seasonCupsEnabled || key !== 'cup') &&
    (!isTourPage(key) || tourSeason(game) >= 6)
  const mode = allowed(ui.challengeMode) ? ui.challengeMode : 'friendly'
  const loaded = mode === 'dynasty' || mode === 'friendly' || (mode === 'cup' ? !game.pve?.cupSeasonDeferred || game.pve.cupSeason?.seasonIndex === game.season.index : pveContentReady())
  const body = !loaded ? '<p class="banner info" role="status">正在加载对手名单，请稍候；加载失败时可重新选择此模式。</p>' :
    isTourPage(mode) ? renderTours(game, mode === 'superLeague', ui.completing, isOnlineMode() ? serverNow() : Date.now()) :
    mode === 'friendly' ? renderFriendly() : mode === 'legend' ? renderLegend() : mode === 'cup' ? renderCup() : renderPeak()
  const banner = MODE_BANNER[mode]
  const challengeNow = isOnlineMode() ? serverNow() : Date.now()
  const draftUnlockAt = draftEventUnlockAt(game)
  const draftBanner = isDraftEventUnlocked(game, challengeNow) || draftUnlockAt === undefined
    ? `<div class="toolbar"><strong>S${game.season.index} · 星秀轮抽杯（2D TCG 八人轮抽瑞士轮）</strong><button class="btn primary" data-nav="events">打开星秀轮抽杯</button><button class="btn" data-action="penalty-training">3D 点球练习场</button><small>8 人传包轮抽 · 4 轮瑞士轮 · 满练成品卡公平竞技</small></div>`
    : `<div class="toolbar"><strong>S${game.season.index} · 星秀轮抽杯（北京时间 ${esc(kickoffTimeLabel(draftUnlockAt))} 正式解锁）</strong><button class="btn" data-nav="events">查看活动预告</button><button class="btn" data-action="penalty-training">3D 点球练习场</button><small>将于第 ${game.season.index} 赛季开赛时间准时开放轮抽</small></div>`
  return `${pageHead({
    kicker: '挑战 · 纯 PvE',
    title: MODE_LABEL[mode],
    sub: MODE_SUB[mode],
    banner: assetUrl(banner.path),
    bannerPosition: banner.position,
    accent: banner.accent,
  })}
    ${isSeasonEventsOpen(game) ? (featuredEventForSeason(game.season.index) === 'pitch_cards'
      ? '<div class="toolbar"><strong>S' + game.season.index + ' · 绿茵牌局（异步卡牌天梯 TCG）</strong><button class="btn primary" data-nav="events">进入绿茵牌局</button><small>20 张卡组 · 六回合争三路 · 白蓝紫开包集卡</small></div>'
      : featuredEventForSeason(game.season.index) === 'classic'
        ? '<div class="toolbar"><strong>02 经典国家队杯</strong><button class="btn primary" data-nav="events">打开活动赛程</button><button class="btn" data-action="open-pitch-cards-practice">绿茵牌局（练习桌）</button><small>固定国家队 · 小组赛与淘汰赛</small></div>'
        : featuredEventForSeason(game.season.index) === 'draft'
          ? draftBanner
          : '<div class="toolbar"><strong>S3 · 十二码之夜（3D 点球活动）</strong><button class="btn" data-action="penalty-training">进入 3D 点球训练场</button><button class="btn primary" data-nav="events">打开点球活动</button><small>支持无门将空门与本季环境自由练习</small></div>') : ''}
    <div class="seg challenge-mode-tabs" aria-label="挑战模式">${(Object.keys(MODE_LABEL) as (keyof typeof MODE_LABEL)[]).filter(allowed).map((key) => `<button data-challenge-mode="${key}" class="${key === mode ? 'active' : ''}">${MODE_LABEL[key]}</button>`).join('')}</div>
    ${body}${loaded && !isTourPage(mode) ? selectedRoster() : ''}`
}
