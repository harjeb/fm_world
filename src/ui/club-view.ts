import { publicClubCosmetics } from '../game/club-cosmetics.ts'
import { publicHallOfFameOf } from '../game/hall-of-fame.ts'
import { jerseyPreview, type ClubKit } from './club-kit.ts'
import './hall-of-fame.css'
import type { AITeam, EconomyState, PublicClubHallOfFame, WorldState } from '../game/types.ts'
import { clubRatings, lineupRating } from '../game/club-rating.ts'
import { availableFacilityIds, FACILITIES, facilityLevel, facilityStageInLevel } from '../game/economy.ts'
import { buildOwnerlessTeams } from '../game/world.ts'
import { ATTR_GROUPS } from '../game/data/attributes.ts'
import { mainAttrsFor } from '../game/rating.ts'
import { loadedPublicClub, publicWorld, onlineState, type WorldPublicClub, type WorldPublicPlayer } from '../online.ts'
import { PLAYER_TEAM_ID } from '../game/season.ts'
import { isLegendCupTeamId, legendCupMetaById, legendCupTeamById } from '../game/data/legend-cup-teams.ts'
import { isHighLegendTier, legendTierOf } from '../game/data/legend-teams.ts'
import { legendTeamById } from '../game/legend.ts'
import { pveContentReady } from '../game/pve-content.ts'
import { pveRoster } from './pve-details.ts'
import { attrBarHtml, attrHeat, attributeRadar, caHeat, clubTitleBadge, crest, humanMark, icon, isSuperAiClub, panel, superAiMark, superAiTag, playerPositionBadge, positionMap, skillGroups, styledClubName, tag, traitLabel } from './components.ts'
import { attrLabel, esc, playerCA, positionLabel } from './format.ts'
import { tipAttrs } from './tooltip.ts'
import { renderClubRankTrendPanel } from './rank-chart.ts'
import { game, ui } from './state.ts'
import { renderScoutControls } from './screens/scouting.ts'
import { youthBadge } from './components.ts'
import { publicYouthOrigin } from '../game/youth.ts'
import { ageProfileOf } from '../game/age-profile.ts'
import { unlockedAIAchievementTitles } from '../game/achievements.ts'
import { legendCoachClubId } from '../game/legend-coaches.ts'
import { legendCoachPanel } from './legend-coach.ts'
import { superAiPersonality } from '../game/super-ai-personality.ts'
import { fmRich } from './fm-text.ts'
import { MATCH_PLANS } from '../game/pes/match-plan.ts'
import { STYLES_REV3 } from '../game/pes/tactics.ts'
import { applyAbstractStyleImprint } from '../game/style-imprint-abstract.ts'
import { styleImprintSummary, styleImprintTableTag } from './style-imprint-view.ts'

let ownerlessMemo: { key: string; teams: Record<string, AITeam> } | null = null

/**
 * 按世界种子复原的全部球队名单，并带上后台培养出来的卡（单机时 AI 账本在本地推进）。
 * 同一轮、账本没变化时复用上次结果，免得每次渲染都重新生成上千名球员。
 */
export function ownerlessTeamsNow(world: WorldState): Record<string, AITeam> {
  const book = game.aiClubs
  const progress = Object.values(book ?? {}).reduce((sum, club) => sum + club.trained + (club.signings?.length ?? 0), 0)
  const key = `${game.seed}|${world.seasonIndex}|${game.season?.round ?? 0}|${progress}`
  if (ownerlessMemo?.key !== key) ownerlessMemo = { key, teams: buildOwnerlessTeams(world, game.seed, book) }
  return ownerlessMemo.teams
}

/**
 * 一个联赛里每支球队的 RANK（首发 CA 之和）。联机时用服务器算好的值；
 * 单机时本联赛用真实阵容，其他联赛用复原名单（含后台培养出的卡）。
 */
export function divisionRatings(world: WorldState, teamIds: string[]): Map<string, number> {
  const snapshot = onlineState.status === 'online' ? publicWorld : null
  const ratings = new Map<string, number>()
  if (snapshot) {
    for (const club of snapshot.clubs) {
      if (club.rating !== undefined) ratings.set(club.id === snapshot.ownClubId ? PLAYER_TEAM_ID : club.id, club.rating)
    }
    return ratings
  }
  const own = clubRatings(game)
  let ownerless: Record<string, AITeam> | undefined
  for (const id of teamIds) {
    const known = own.get(id)
    if (known !== undefined) {
      ratings.set(id, known)
      continue
    }
    if (onlineState.status === 'online') continue // 等服务器榜单，不在联机页面临时生成对手。
    const team = (ownerless ??= ownerlessTeamsNow(world))[id]
    if (team) ratings.set(id, lineupRating(team.players, team.lineup))
  }
  return ratings
}

/** 任意界面点开一支球队时用的公开资料；联机时以服务器快照为准。 */
export function publicClubFor(world: WorldState | undefined, id: string): WorldPublicClub | null {
  const snapshot = onlineState.status === 'online' ? publicWorld : null
  if (onlineState.status === 'online') {
    const loaded = loadedPublicClub(id, game.season.index)
    if (loaded) return loaded
  }
  const legendTeam = legendCupTeamById(id)
  if (legendTeam) {
    return {
      id: legendTeam.id,
      name: legendTeam.name,
      color: legendTeam.color,
      tier: 'champions',
      formationId: legendTeam.formationId,
      rating: Math.round(lineupRating(legendTeam.players, legendTeam.lineup)),
      players: legendTeam.players.map(({ youthOrigin, id: playerId, name, enName, country, era, age, foot, height, positions, detailedPositions, positionProfile, attrs, baseAttrs, traitId, skills, skillTiers }) => ({
        id: playerId, name, enName, country, era, age, foot, height, positions, detailedPositions, primaryDetailedPosition: positionProfile?.primary, youthOrigin: publicYouthOrigin(youthOrigin),
        attrs: Object.fromEntries(mainAttrsFor(positions.GK > 0).map((key) => [key, attrs[key]])),
        traitId, skills, skillTiers, ca: playerCA({ attrs, positions }),
        baseCa: baseAttrs ? playerCA({ attrs: baseAttrs, positions }) : undefined,
      })),
    }
  }
  const found = snapshot?.clubs.find((club) => club.id === id || (id === 'player' && club.id === snapshot.ownClubId))
  if (found) return found
  if (snapshot) return null
  const localTeam = game.aiTeams.find((item) => item.id === id)
  const club = world ? world.clubs.find((item) => item.id === id) : onlineState.status === 'offline' ? localTeam : undefined
  if (!club) return null
  const deferred = onlineState.status === 'online' && id !== PLAYER_TEAM_ID
  const roster = id === PLAYER_TEAM_ID
    ? game.roster
    : deferred ? [] : localTeam?.players ?? world?.transferTeams?.[id]?.players ?? (world ? ownerlessTeamsNow(world)[id]?.players : undefined) ?? []
  const ownHallOfFame = id === PLAYER_TEAM_ID ? publicHallOfFameOf(game) : undefined
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const rawTycoon = id === PLAYER_TEAM_ID ? undefined : (world?.tycoons?.[id] ?? game.aiClubs?.[id]?.tycoon)
  const activeTycoon = rawTycoon && seasonIndex >= rawTycoon.startedSeason && seasonIndex <= rawTycoon.expiresSeason ? rawTycoon : undefined
  return {
    id,
    name: id === PLAYER_TEAM_ID ? game.clubName : club.name,
    color: club.color,
    ...publicClubCosmetics(id === PLAYER_TEAM_ID ? game.cosmetics : club),
    tier: club.tier ?? game.season.tier ?? 'champions',
    conference: club.conference,
    formationId: club.formationId,
    ...(deferred ? { rosterDeferred: true as const } : {}),
    ...(activeTycoon ? { tycoon: activeTycoon } : {}),
    facilities: id === PLAYER_TEAM_ID ? undefined : publicFacilityStages(game.aiClubs?.[id]?.economy),
    aiAchievements: id === PLAYER_TEAM_ID ? undefined : unlockedAIAchievementTitles(game.aiClubs?.[id]),
    ...(ownHallOfFame ? { hallOfFame: ownHallOfFame } : {}),
    players: (world && id !== PLAYER_TEAM_ID && !localTeam ? roster.map(p => applyAbstractStyleImprint(world, p)) : roster).map(({ styleImprint, youthOrigin, id: playerId, name, enName, country, era, age, foot, height, positions, detailedPositions, positionProfile, attrs, baseAttrs, traitId, skills, skillTiers }) => ({
      id: playerId, name, enName, country, era, age, foot, height, positions, detailedPositions, primaryDetailedPosition: positionProfile?.primary, youthOrigin: publicYouthOrigin(youthOrigin), styleImprint,
      attrs: Object.fromEntries(mainAttrsFor(positions.GK > 0).map((key) => [key, attrs[key]])),
      traitId, skills, skillTiers, ca: playerCA({ attrs, positions }),
      baseCa: baseAttrs ? playerCA({ attrs: baseAttrs, positions }) : undefined,
    })),
  }
}

/** 公开球员详情：CA、主属性、位置、技能；不显示体能/精力/伤病。 */
export function publicPlayerPanel(player: WorldPublicPlayer): string {
  const gk = player.positions.GK > 0
  const attrs = ATTR_GROUPS.filter((group) => gk || group.name !== '门将').map((group) => {
    const keys = group.attrs.filter((key) => mainAttrsFor(gk).includes(key))
    return keys.length
      ? `<div class="attr-group"><div class="attr-group-title">${esc(group.name)}</div>${keys.map((key) => `<div class="attr-row"><span>${esc(attrLabel(key))}</span>${attrBarHtml('attr-bar', key, player.attrs[key] ?? 0, gk)}${attrHeat(player.attrs[key] ?? 0)}</div>`).join('')}</div>`
      : ''
  }).join('')
  const ageInfo = ageProfileOf(player.age ?? 24, gk)
  return `<div class="profile-grid"><div>${attributeRadar(player)}${attrs}</div><div><h3>位置熟练度</h3>${positionMap(player)}<h3>技能与特性</h3>${traitLabel(player.traitId, true)}${skillGroups(player)}${styleImprintSummary(player)}</div><div><h3>档案</h3><dl class="facts"><div><dt>年龄</dt><dd>${player.age ?? 24} 岁 · ${esc(ageInfo.stageLabel)}</dd></div><div><dt>年龄影响</dt><dd>${esc(ageInfo.summary)}</dd></div><div><dt>国籍</dt><dd>${esc(player.country)}</dd></div><div><dt>身高</dt><dd>${player.height} cm</dd></div><div><dt>惯用脚</dt><dd>${esc(player.foot)}</dd></div><div><dt>装备球员卡</dt><dd>${equippedCardCell(player)}</dd></div></dl><p class="hint">实时体能、训练精力与伤病状态不公开。</p></div></div>`
}

function publicFacilityStages(economy: EconomyState | undefined): WorldPublicClub['facilities'] {
  if (!economy) return undefined
  return Object.fromEntries(availableFacilityIds(game.season.index).map((id) => [id, economy[id] ?? 1]))
}

/** 电脑球队的设施等级：比如“球场 3级2阶”。 */
function facilityTags(facilities: NonNullable<WorldPublicClub['facilities']>): string {
  return availableFacilityIds(game.season.index).filter((id) => facilities[id] !== undefined).map((id) => {
    const stage = facilities[id]!
    return tag(`${FACILITIES[id].label} ${facilityLevel(stage)}级${facilityStageInLevel(stage)}阶`, facilityLevel(stage) >= 3 ? 'gold' : '')
  }).join(' ')
}

/** 他现在装备的球员卡：比原始属性强多少。没练过（或没有原始数据）就只标原始。 */
export function equippedCardGain(player: Pick<WorldPublicPlayer, 'ca' | 'baseCa'>): number | null {
  if (player.baseCa === undefined) return null
  const gain = Math.round(player.ca) - Math.round(player.baseCa)
  return gain >= 1 ? gain : 0
}

function equippedCardCell(player: WorldPublicPlayer): string {
  const gain = equippedCardGain(player)
  if (gain === null) return '<span class="muted small">—</span>'
  if (gain === 0) return '<span class="muted small">原始</span>'
  const tip = tipAttrs('装备球员卡', `原始 CA ${Math.round(player.baseCa!)} → 装备卡 CA ${Math.round(player.ca)}`)
  return `<span class="has-tip" ${tip}><span class="muted small">原始 ${Math.round(player.baseCa!)}</span> ${tag(`卡 +${gain}`, 'gold')}</span>`
}

function publicHallOfFamePanel(
  hof: PublicClubHallOfFame,
  look: ClubKit & { color: string },
  previewId: string,
): string {
  const jerseys = hof.retiredNumbers.length
    ? `<div class="hof-jersey-wall is-compact">${hof.retiredNumbers.map((item) => {
        const backName = item.enName ?? item.playerName
        const svg = jerseyPreview(look.color, look, `${previewId}-ret-${item.number}`, `退役球衣 #${item.number} ${item.playerName}`, {
          view: 'back',
          number: item.number,
          name: backName,
        })
        return `<div class="hof-jersey-card">
          <div class="hof-jersey-svg">${svg}</div>
          <div class="hof-plaque">
            <span class="hof-plaque-num">永久封存 #${item.number}</span>
            <b class="hof-plaque-name">${esc(item.playerName)}</b>
            <span class="hof-plaque-meta">${esc(positionLabel(item.position))} · S${item.retiredSeason} 封存</span>
            ${item.note ? `<div class="hof-plaque-note">“${esc(item.note)}”</div>` : ''}
          </div>
        </div>`
      }).join('')}</div>`
    : ''
  const legends = hof.entries.length
    ? `<div class="hof-public-list">${hof.entries.map((entry) => {
        const statText = entry.position === 'GK'
          ? `${entry.stats.apps}场 · ${entry.stats.cleanSheets}零封${entry.stats.titles > 0 ? ` · ${entry.stats.titles}冠` : ''}`
          : `${entry.stats.apps}场 · ${entry.stats.goals}球${entry.stats.assists}助${entry.stats.titles > 0 ? ` · ${entry.stats.titles}冠` : ''}`
        const tipLines = [
          `${entry.name}（#${entry.shirtNumber} · ${positionLabel(entry.position)} · S${entry.fromSeason}–S${entry.toSeason}）`,
          `正式赛：${statText}`,
          entry.reasons.length ? `荣誉头衔：${entry.reasons.join(' / ')}` : '',
          entry.tribute ? `俱乐部铭文：“${entry.tribute}”` : '',
        ].filter(Boolean).join('\n')
        return `<span class="hof-public-pill has-tip" ${tipAttrs('俱乐部名人堂名宿', tipLines, { tone: 'good', badge: entry.status === 'active' ? '现役传奇' : entry.status === 'retired' ? '本队退役' : '功勋名宿' })}>
          ${tag(`#${entry.shirtNumber}`, 'gold')}
          <b>${esc(entry.name)}</b>
          <small>${esc(statText)}</small>
        </span>`
      }).join('')}</div>`
    : ''
  return panel('俱乐部名人堂 & 退役球衣', `${jerseys}${legends}`, {
    aside: `<span class="muted small">${hof.entries.length} 位名宿 · ${hof.retiredNumbers.length} 件封存球衣</span>`,
  })
}

/** 任意界面点击球队后弹出的名单（世界页也复用同一份）。 */
export function clubRosterPanel(club: WorldPublicClub, selectedId?: string | null, previewId = `public-kit-${club.id}`): string {
  const coach = legendCoachPanel(club.id === PLAYER_TEAM_ID ? legendCoachClubId(game) : club.id)
  const own = club.id === PLAYER_TEAM_ID || (onlineState.status === 'online' && publicWorld?.ownClubId === club.id)
  const manager = !own && isSuperAiClub(club.id) ? superAiPersonality(club.id) : undefined
  const look = { name: club.name, color: club.color, ...publicClubCosmetics(own ? game.cosmetics : club) }
  const badge = clubTitleBadge(look)
  const appearance = jerseyPreview(look.color, look, previewId, '俱乐部球衣')
  const identity = `<div class="club-public-appearance">${crest(look, 38)}${styledClubName(own ? PLAYER_TEAM_ID : club.id, club.name, own, look)}${badge}${appearance}</div>`
  if (club.rosterDeferred) return `${coach}${identity}<p class="hint pad" role="status">正在加载球队名单；如未加载成功，可重新打开该球队。</p>`
  const selected = selectedId ? club.players.find((player) => player.id === selectedId) : undefined
  const rows = [...club.players].sort((a, b) => b.ca - a.ca).map((player) => `<tr class="${player.id === selectedId ? 'me' : ''}">
    <td>${playerPositionBadge(player)}</td>
    <td><button class="name-btn" data-club-player="${esc(player.id)}" data-club="${esc(club.id)}">${esc(player.name)}</button>${youthBadge(player)}</td>
    <td class="num">${player.age ?? 24}</td><td class="num strong">${caHeat(player.ca)}</td>
    <td>${styleImprintTableTag(player)}</td>
    <td>${equippedCardCell(player)}</td>
    <td>${traitLabel(player.traitId)}</td></tr>`).join('')
  const legendMeta = legendCupMetaById(club.id)
  const subtitle = legendMeta
    ? `传奇杯历史特邀豪门 · 首发平均 CA ${legendMeta.targetCa} · 主教练：${esc(legendMeta.coach)} · ${esc(legendMeta.note)}`
    : `公开 CA、属性、位置、技能和他们现在装备的球员卡；实时体能、训练精力与伤病状态不公开。CA 是装备卡的评分，“原始”是没练过的属性。${club.aiTakeover ? ' 该球队教练已超过 3 天未上线，当前由 AI 临时接管阵容轮换与日常培养；若连续 7 天未上线将自动清理账号并释放球队席位。' : ''}`
  const hof = club.hallOfFame ?? (own ? publicHallOfFameOf(game) : undefined)
  const hofSection = hof && (hof.entries.length > 0 || hof.retiredNumbers.length > 0)
    ? publicHallOfFamePanel(hof, look, previewId)
    : ''
  const tycoonNotice = !club.managed && club.tycoon
    ? `<p class="hint">${tag('顶级财团注资中', 'gold')} <b>${esc(club.tycoon.sponsorName)}</b> 已注资 ${Math.round(club.tycoon.grantAmount / 10_000).toLocaleString()} 万金币（蜜月期至 S${club.tycoon.expiresSeason} 末，仍受 FFP 薪资帽约束）。</p>`
    : ''
  return `${coach}${panel(`${styledClubName(own ? PLAYER_TEAM_ID : club.id, club.name, own, look)}${humanMark(club.id, !!club.managed, !!club.aiTakeover)}${manager ? ` ${superAiTag('超级AI 执教', club.id)}` : club.aiTakeover ? ` ${tag('AI 接管中', 'gold')}` : ''}${legendMeta ? ` ${tag(`传奇杯 CA ${legendMeta.targetCa}`, 'gold')}` : ''} · 球员名单`, `${badge || appearance ? identity : ''}<p class="hint">${subtitle}</p>${tycoonNotice}
    ${manager ? `<section class="super-ai-dossier">
      <header>${superAiMark('lg', club.id)}<strong>${esc(manager.label)}</strong>${tag(esc(STYLES_REV3[manager.style].name), 'info')}${tag(esc(MATCH_PLANS[manager.plan].name))}</header>
      <p><b>战术偏好</b><span>${fmRich(manager.tactics)}</span></p>
      <p><b>引援思路</b><span>${fmRich(manager.recruitment)}</span></p>
      <p><b>发言风格</b><span>${fmRich(manager.voice)}</span></p>
    </section>` : ''}
    ${club.facilities ? `<p class="hint">设施：${facilityTags(club.facilities)}</p>` : ''}
    ${club.aiAchievements?.length ? `<details class="hint"><summary>已解锁 ${club.aiAchievements.length} 项成就</summary><p>${club.aiAchievements.map((title) => tag(esc(title), 'gold')).join(' ')}</p></details>` : ''}
    <div class="table-scroll"><table class="dt"><thead><tr><th>位置</th><th>球员</th><th class="num">年龄</th><th class="num">CA</th><th>风格烙印</th><th>装备卡</th><th>特性</th></tr></thead><tbody>${rows}</tbody></table></div>`, { flush: true })}
    ${hofSection}
    ${selected ? `<div id="club-player-detail">${publicPlayerPanel(selected)}${!own && !isLegendCupTeamId(club.id) && !game.roster.some(p => p.id === selected.id) ? renderScoutControls(selected.id, 'club', club.id) : ''}</div>` : selectedId ? '<p class="hint pad">该球员已不在当前球队名单中，可能已转会或离队。</p>' : ''}`
}

export function renderClubOverlay(): string {
  const id = ui.clubViewId
  if (!id) return ''
  const isHonorOpponent = isHighLegendTier(legendTierOf(id))
  const team = isHonorOpponent && pveContentReady() ? legendTeamById(id.replace(/^legend-/, '')) : undefined
  const club = isHonorOpponent ? null : publicClubFor(game.world, id)
  if (!club && !isHonorOpponent) return ''
  const name = team?.name ?? club?.name ?? '传奇球队'
  const roster = club ? renderClubRankTrendPanel(club.id) + clubRosterPanel(club, ui.clubViewPlayerId, 'club-overlay-kit')
    : team ? pveRoster(team) : '<p class="hint" role="status">正在加载球队名单。</p>'
  return `<div class="overlay" data-action="close-club-view">
    <div class="modal club-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(name)} 球员名单">
      <button class="modal-close" data-action="close-club-view" aria-label="关闭">${icon('close', 16)}</button>
      ${roster}
    </div>
  </div>`
}
