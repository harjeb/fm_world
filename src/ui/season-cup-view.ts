import type { GameState } from '../game/types.ts'
import { LEGEND_GROUP_ROUNDS, SEASON_CUP_NAMES, SEASON_CUP_QUALIFICATION_ROUND, completedWorldRound, d1PromotionQualifiers, isPromotionCupId, previousChampionsTop4, promotionCupQualifiers, seasonCupChampions, seasonCupEntrants, seasonCupRoundEnvironment, type SeasonCup, type SeasonCupId } from '../game/season-cups.ts'
import type { MatchEnvironment } from '../game/match/environment.ts'
import { computeWorldTable, division2ZoneCount, hasDualD1, promotionSpotCount, worldDivisionLabel } from '../game/world.ts'
import { d1PromotionRuleDescription, postseasonScheduleInfo, promotionCupFormatSummary, promotionCupRuleDescription, type PostseasonScheduleSlot } from './league-zones.ts'
import { LEGEND_CUP_META, legendCupMetaById } from '../game/data/legend-cup-teams.ts'
import { SEASON_CUP_REWARDS } from '../game/data/season-cup-rewards.ts'
import { seasonCupLeaders, type CupLeaderKind } from '../game/season-cup-stats.ts'
import { currentPlayerClubId } from './leaderboard.ts'
import { CUP_DEFS } from '../game/data/cup-config.ts'
import { buildSeasonCupBracket, type CupBracketNode } from './season-cup-bracket.ts'
import { assetUrl, bookTitle, clubName, cupFixturePair, emptyState, ownName, pageHead, panel, tag, trophyImage } from './components.ts'
import { cupRoundLabel, environmentCompactLabel, environmentTag, environmentTooltip, esc, kickoffTimeLabel, seasonCupRoundLabel } from './format.ts'
import { tipAttrs } from './tooltip.ts'
import { ensureSpectateList, spectateBroadcastFor, spectateEntryHtml } from './spectate.ts'

const BASE_CUP_ORDER: SeasonCupId[] = ['community', 'league', 'champions', 'cross', 'legend', 'promotion']
const DUAL_D1_CUP_ORDER: SeasonCupId[] = ['community', 'league', 'champions', 'cross', 'legend', 'd1-promotion', 'promotion']
type SeasonCupFixture = SeasonCup['rounds'][number]['fixtures'][number]

function liveEntry(cupId: string, fixtureId: string): string {
  return spectateEntryHtml(spectateBroadcastFor(cupId, fixtureId))
}

function displayId(id: string, ownId: string): string { return id === ownId ? 'player' : id }
function fixtureRow(game: GameState, fixture: SeasonCupFixture, ownId: string, label: string, environment?: MatchEnvironment | null): string {
  const score = fixture.played ? fixture.score : undefined
  const shootout = score && fixture.shootout
  const replay = fixture.matchId && game.challengeHistory.some(record => record.id === fixture.matchId)
  const meta = replay
    ? `<button class="link small" data-action="open-review" data-record="${esc(fixture.matchId)}">${fixture.cupId === 'promotion' ? '查看战报' : '战报'}</button>`
    : `<time class="muted small">${esc(kickoffTimeLabel(fixture.kickoffAt))}</time>`
  return `<div class="sc-group-fx">
    <span class="sc-group-fx-label muted small">${esc(label)}</span>
    ${cupFixturePair(
      clubName(displayId(fixture.homeId, ownId), 14),
      score ? `${score.home}:${score.away}` : 'VS',
      clubName(displayId(fixture.awayId, ownId), 14),
      shootout ? `${shootout.home}:${shootout.away}` : undefined,
    )}
    <span class="sc-group-fx-meta">${environmentTag(environment)} ${meta} ${liveEntry(fixture.cupId, fixture.id)}</span>
  </div>`
}

function nodeWinner(node: CupBracketNode): string | undefined {
  if (node.byeTeam) return node.byeTeam
  if (node.leg2Round) return node.leg2?.played ? node.leg2.winnerId : undefined
  return node.fixture?.played ? node.fixture.winnerId : undefined
}
function goalsForTeam(teamId: string | undefined, fixture?: SeasonCup['rounds'][number]['fixtures'][number]): number {
  if (!teamId || !fixture?.played || !fixture.score) return 0
  if (fixture.homeId === teamId) return fixture.score.home
  if (fixture.awayId === teamId) return fixture.score.away
  return 0
}
function teamCell(id: string | undefined, ownId: string, placeholder: string, score?: number, won = false): string {
  return `<div class="sc-team${won ? ' is-winner' : ''}">${id ? clubName(displayId(id, ownId), 17) : `<span class="sc-pending">${esc(placeholder)}</span>`}${score !== undefined ? `<b class="sc-score">${score}</b>` : ''}</div>`
}
function bracketCard(game: GameState, cup: SeasonCup, node: CupBracketNode, ownId: string): string {
  if (node.leg2Round) {
    const leg1 = node.leg1
    const leg2 = node.leg2
    // 首轮淘汰赛上方显示小组头名（首回合客、次回合主）；后续按签位顺序显示。
    const top = node.children ? (leg1?.homeId ?? nodeWinner(node.children[0])) : (leg2?.homeId ?? leg1?.awayId)
    const bot = node.children ? (leg1?.awayId ?? nodeWinner(node.children[1])) : (leg2?.awayId ?? leg1?.homeId)
    const hasScore = !!(leg1?.played || leg2?.played)
    const topAgg = hasScore ? goalsForTeam(top, leg1) + goalsForTeam(top, leg2) : undefined
    const botAgg = hasScore ? goalsForTeam(bot, leg1) + goalsForTeam(bot, leg2) : undefined
    const winnerId = leg2?.played ? leg2.winnerId : undefined
    const shootout = leg2?.played && leg2.shootout && top
      ? (leg2.homeId === top ? leg2.shootout : { home: leg2.shootout.away, away: leg2.shootout.home })
      : undefined
    const legLine = (label: string, date: number | undefined, fx: SeasonCup['rounds'][number]['fixtures'][number] | undefined) => {
      const replay = fx?.matchId && game.challengeHistory.some(record => record.id === fx.matchId)
      const scoreText = fx?.played && fx.score && top && bot ? `${goalsForTeam(top, fx)}:${goalsForTeam(bot, fx)}` : date ? kickoffTimeLabel(date) : '待定'
      const watch = fx ? liveEntry(fx.cupId, fx.id) : ''
      return `<div class="sc-card-extra sc-leg-line"><span>${esc(label)}</span><span class="num-text">${esc(scoreText)}</span>${replay ? `<button class="link" data-action="open-review" data-record="${esc(fx!.matchId!)}">战报</button>` : ''}${watch}</div>`
    }
    return `<article class="sc-card sc-two-leg" data-cup-node="${esc(node.id)}"><header><span>${esc(node.tieTitle ?? '两回合淘汰赛')}</span><time>${hasScore ? '总比分' : esc(kickoffTimeLabel(cup.dates[node.round - 1]))}</time></header>
      ${teamCell(top, ownId, node.homePlaceholder ?? '前轮胜者待定', topAgg, !!winnerId && winnerId === top)}
      ${teamCell(bot, ownId, node.awayPlaceholder ?? '前轮胜者待定', botAgg, !!winnerId && winnerId === bot)}
      ${legLine('首回合', cup.dates[node.round - 1], leg1)}
      ${legLine('次回合', cup.dates[node.leg2Round - 1], leg2)}
      ${shootout ? `<div class="sc-card-extra">点球 ${shootout.home} : ${shootout.away}</div>` : ''}</article>`
  }
  const fixture = node.fixture
  const home = fixture?.homeId ?? (node.children ? nodeWinner(node.children[0]) : node.byeTeam)
  const away = fixture?.awayId ?? (node.children ? nodeWinner(node.children[1]) : undefined)
  const score = fixture?.played ? fixture.score : undefined
  const replay = fixture?.matchId && game.challengeHistory.some(record => record.id === fixture.matchId)
  const bye = !!node.byeTeam
  const title = node.tieTitle ?? cupRoundLabel(node.round, cup.dates.length, !cup.groups?.length && (cup.rounds[0]?.byes.length ?? 0) > 0, 'knockout')
  const environment = seasonCupRoundEnvironment(cup, node.round)
  return `<article class="sc-card${bye ? ' sc-bye' : ''}" data-cup-node="${esc(node.id)}"><header><span>${esc(title)}</span><time>${esc(kickoffTimeLabel(cup.dates[node.round - 1]))}</time></header>
    ${environment ? `<div class="sc-card-extra" title="${esc(environmentTooltip(environment))}">${esc(environmentCompactLabel(environment))}</div>` : ''}
    ${teamCell(home, ownId, node.homePlaceholder ?? '前轮胜者待定', score?.home, !!fixture?.winnerId && fixture.winnerId === home)}
    ${bye ? '<div class="sc-bye-label">轮空 · 直接晋级</div>' : teamCell(away, ownId, node.awayPlaceholder ?? '前轮胜者待定', score?.away, !!fixture?.winnerId && fixture.winnerId === away)}
    ${fixture?.shootout ? `<div class="sc-card-extra">点球 ${fixture.shootout.home} : ${fixture.shootout.away}</div>` : ''}
    ${replay ? `<button class="link sc-card-extra" data-action="open-review" data-record="${esc(fixture!.matchId)}">查看战报</button>` : ''}
    ${fixture ? `<div class="sc-card-extra">${liveEntry(fixture.cupId, fixture.id)}</div>` : ''}</article>`
}
function renderBranch(game: GameState, cup: SeasonCup, node: CupBracketNode, ownId: string): string {
  const card = bracketCard(game, cup, node, ownId)
  if (!node.children) return card
  return `<div class="sc-branch"><div class="sc-children"><div class="sc-child">${renderBranch(game, cup, node.children[0], ownId)}</div><div class="sc-child">${renderBranch(game, cup, node.children[1], ownId)}</div></div><div class="sc-parent">${card}</div></div>`
}
function fixtureList(cup: SeasonCup, ownId: string): string {
  return cup.rounds.map(round => `<section class="sc-fallback-round"><h3>${esc(seasonCupRoundLabel(cup, round))} · ${esc(kickoffTimeLabel(round.kickoffAt))}${round.environment ? ` · ${esc(environmentCompactLabel(round.environment))}` : ''}</h3><div class="rows">${round.byes.map(id => `<div class="row-line">${clubName(displayId(id, ownId), 17)}<span class="muted">轮空</span></div>`).join('')}${round.fixtures.map(fixture => `<div class="row-line">${cupFixturePair(
    clubName(displayId(fixture.homeId, ownId), 17),
    fixture.score ? `${fixture.score.home}:${fixture.score.away}` : 'VS',
    clubName(displayId(fixture.awayId, ownId), 17),
  )}${liveEntry(fixture.cupId, fixture.id)}</div>`).join('')}</div></section>`).join('')
}
function groupStagePanel(game: GameState, cup: SeasonCup, ownId: string): string {
  const groups = cup.groups
  if (!groups?.length) return ''
  const groupFixtures = cup.rounds.filter(round => round.stage === 'group').flatMap(round => round.fixtures)
  const cards = groups.map(group => {
    const rowsHtml = group.table.map((row, index) => {
      const gd = row.gf - row.ga
      const isMe = row.teamId === ownId
      return `<tr class="${index < 2 ? 'sc-group-qual' : ''}${isMe ? ' me' : ''}">
        <td class="num">${index + 1}</td>
        <td>${clubName(displayId(row.teamId, ownId), 15)}</td>
        <td class="num">${row.played}</td>
        <td class="num dim">${row.won}-${row.drawn}-${row.lost}</td>
        <td class="num dim">${gd > 0 ? `+${gd}` : gd}</td>
        <td class="num strong">${row.points}</td>
      </tr>`
    }).join('')
    const matches = groupFixtures.filter(fixture => fixture.groupIndex === group.index)
    const fxHtml = matches.map(fixture => fixtureRow(game, fixture, ownId, `第 ${fixture.round} 轮`, seasonCupRoundEnvironment(cup, fixture.round))).join('')
    return panel(group.name, `<div class="table-scroll"><table class="dt"><thead><tr><th class="num">#</th><th>球队</th><th class="num">赛</th><th class="num">胜平负</th><th class="num">净胜</th><th class="num">分</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>${fxHtml ? `<div class="sc-group-fx-list">${fxHtml}</div>` : ''}`, { flush: true, aside: '<span class="muted small">前 2 晋级</span>' })
  }).join('')
  return `<section class="sc-groups-section"><h2>小组赛积分榜与赛果</h2><p class="hint">${groups.length} 组单循环共 ${LEGEND_GROUP_ROUNDS} 轮，常规时间允许平局（胜 3 分 / 平 1 分 / 负 0 分），每组前 2 名晋级 ${groups.length * 2} 强淘汰赛；同分依次比较净胜球、进球数与相互战绩。小组赛不发放参赛奖金。</p><div class="grid sc-groups-grid">${cards}</div></section>`
}
function bracketPanel(game: GameState, cup: SeasonCup, ownId: string, drawSeed: number | undefined): string {
  const root = buildSeasonCupBracket(cup, drawSeed)
  const qualified = (cup.groups?.length ?? 0) * 2
  const heading = qualified ? `淘汰赛对阵图（${qualified} 强 → 决赛）` : '淘汰赛对阵图'
  const hint = qualified
    ? '每组前 2 名按签位晋级，同组球队分在不同半区。决赛前为主客场两回合，首轮淘汰赛小组第 1 享次回合主场；不计客场进球优势。次回合总比分战平，或单场决赛打平，先踢加时，仍平再踢点球。'
    : '从左至右查看晋级路径；尚未决出的球队显示“待定”，轮空球队直接晋级。'
  const body = root
    ? `<p class="hint pad">${hint}</p><div class="sc-tree-viewport" aria-label="${esc(cup.name)}淘汰赛对阵树"><div class="sc-tree">${renderBranch(game, cup, root, ownId)}</div></div>`
    : `<p class="hint pad">签表来源未完整记录，显示已公布对阵，避免画错晋级路径。</p>${fixtureList(cup, ownId)}`
  return panel(heading, body, { flush: true })
}
function leaderPanel(cup: SeasonCup, ownId: string, kind: CupLeaderKind, title: string, unit: string): string {
  const leaders = seasonCupLeaders(cup, kind, 10, currentPlayerClubId)
  const body = leaders.length ? `<div class="rows leader-rows">${leaders.map((row, index) => `<div class="row-line"><span class="rank-no">${index + 1}</span><span class="leader-name"><button class="name-btn" data-club-player="${esc(row.playerId)}" data-club="${esc(displayId(row.teamId, ownId))}">${esc(row.name)}</button></span><span class="sc-leader-club">${clubName(displayId(row.teamId, ownId), 14)}</span><b class="num strong">${row.value}</b></div>`).join('')}</div>` : emptyState('暂无已公布数据。')
  return panel(title, body, { flush: true, aside: `<span class="muted small">${esc(unit)}</span>` })
}
function legacyHistory(game: GameState): string {
  const runs = [...Object.values(game.pve?.cups ?? {}), ...(game.pve?.cupHistory ?? [])].filter(run => !!run)
  const unique = new Map(runs.map(run => [`${run.cupId}:${run.seasonIndex}`, run]))
  if (!unique.size) return ''
  const labels: Record<string, string> = { active: '旧版赛程已关闭', champion: '已夺冠', eliminated: '已淘汰', void: '已归档' }
  const rows = [...unique.values()].sort((a, b) => b.seasonIndex - a.seasonIndex).map(run => {
    const name = CUP_DEFS.find(def => def.id === run.cupId)?.name ?? run.cupId
    const fixtures = [...(run.groups ?? []).flatMap(group => group.fixtures ?? []), ...(run.rounds ?? []).flatMap(round => round.ties.flatMap(tie => tie.legs))].filter(fixture => fixture.played && fixture.score)
    const teamName = (id: string) => ownName(id === 'player' ? game.clubName : run.participants[id]?.name ?? id, id === 'player')
    return `<details><summary>第 ${run.seasonIndex} 赛季 · ${esc(name)} · ${esc(labels[run.status] ?? run.status)}</summary><div class="rows">${fixtures.map(fixture => `<div class="row-line">${cupFixturePair(teamName(fixture.homeId), `${fixture.score!.home}:${fixture.score!.away}`, teamName(fixture.awayId))}</div>`).join('') || '<p class="hint pad">没有已保存的比赛。</p>'}</div></details>`
  }).join('')
  return panel('旧版挑战杯历史', `<p class="hint pad">旧赛程已关闭，已获得的奖杯和奖励保留。</p>${rows}`, { flush: true })
}

function legendPreview(game: GameState, ownId: string): string {
  const reward = SEASON_CUP_REWARDS.legend
  const prevTop4 = game.world ? previousChampionsTop4(game.world) : []
  const champTable = game.world?.divisions.find(div => div.divisionId === 'champions')?.table ?? []
  const currentTop4 = champTable.slice(0, 4).map(row => row.teamId)
  const qualifierTitle = prevTop4.length === 4 ? '本赛季已获资格（上赛季冠军联赛前 4）' : '下赛季暂定晋级席位（当前冠军联赛前 4）'
  const qualifierIds = prevTop4.length === 4 ? prevTop4 : currentTop4
  const qualifierHtml = qualifierIds.length
    ? `<div class="rows">${qualifierIds.map((id, index) => `<div class="row-line sc-ranked-team"><span class="rank-no">${index + 1}</span>${clubName(displayId(id, ownId), 17)}</div>`).join('')}</div>`
    : '<p class="hint pad">待冠军联赛积分榜产生前 4 名。</p>'
  const legendRows = LEGEND_CUP_META.map((meta, index) => `<tr>
    <td class="num">${index + 1}</td>
    <td>${clubName(meta.id, 17)}</td>
    <td>${esc(meta.coach)}</td>
    <td class="num strong">${tag(`CA ${meta.targetCa}`, 'gold')}</td>
    <td class="dim">${esc(meta.note)}</td>
  </tr>`).join('')
  const summary = `<div class="sc-summary"><span>状态：<b>${prevTop4.length === 4 ? '第 5 轮后开赛（至赛季末）' : '下赛季开启'}</b></span><span>赛制：<b>4 组 × 4 队小组赛 + 8 强主客场淘汰赛（决赛单场）</b></span><span>淘汰赛每轮参赛金：<b>${reward.appearance.toLocaleString()}（小组赛不发奖金）</b></span><span>冠军额外金币：<b>${reward.champion.toLocaleString()}</b></span><span>首次夺冠专属奖励：${tag('传奇之星', 'skill-rainbow')}</span></div>
    <p class="hint pad">冠军联赛每赛季最终前 4 名获得下赛季传奇杯资格，与真实足球史上最强的 12 支传奇俱乐部（一俱乐部一支，首发 CA 1300–1600）分入 4 个小组（每组 1 支联赛队 + 3 支历史豪门）踢单循环小组赛；赛程从第 5 轮起一直延续到赛季结束（决赛在赛季收官休整期压轴进行），小组赛允许平局且不发奖金，各组前 2 名晋级 8 强（1/4 决赛与半决赛主客场两回合、决赛单场，淘汰赛每轮发放一次参赛金）。传奇杯首次夺冠不叠加属性上限，改为发放专属技能书 ${bookTitle('传奇之星', 'rainbow')}：培养前带入书槽即全程生效（不占实战技能槽），每次常规行动 10% 概率触发彩色事件，从 2 项随机未满主属性中二选一 +100（每轮最多 3 次）。</p>`
  const rosterTable = panel('特邀 12 支历史最强俱乐部（点击查看阵容）', `<div class="table-scroll"><table class="dt"><thead><tr><th class="num">#</th><th>俱乐部</th><th>主教练</th><th class="num">首发 CA</th><th>历史成就</th></tr></thead><tbody>${legendRows}</tbody></table></div>`, { flush: true })
  return `${summary}${panel(qualifierTitle, qualifierHtml, { flush: true })}${rosterTable}`
}

function postseasonScheduleChips(slots: readonly PostseasonScheduleSlot[]): string {
  if (!slots.length) return ''
  const chips = slots.map(slot => `<span>${esc(slot.label)}：<b>${esc(kickoffTimeLabel(slot.at))}</b></span>`).join('')
  return `<div class="sc-summary">${chips}<span>锁阵规则：<b>每场赛前 30 分钟</b></span></div>`
}

function d1PromotionPreview(game: GameState, ownId: string, completedRound: number): string {
  const world = game.world
  if (!world || !hasDualD1(world)) {
    return panel('精英升级附加赛', '<p class="hint pad">精英联赛处于双区制（群英区 / 豪强区）时，两区第 2 名将在常规赛第 38 轮开球后第 8 小时（首回合）与第 16 小时（次回合，换季前 4 小时）通过主客场两回合附加赛争夺冠军联赛升级名额（每场赛前 30 分钟锁阵）。</p>', { flush: true })
  }
  const qual = completedRound > 0 ? d1PromotionQualifiers(world, completedRound) : undefined
  const schedule = postseasonScheduleInfo(world, 'd1-promotion')
  const detailText = d1PromotionRuleDescription(world, 'preview')
  const summary = `<div class="sc-summary"><span>状态：<b>第 38 轮常规赛结束后开赛${schedule.slots[0] ? `（${esc(kickoffTimeLabel(schedule.slots[0].at))} 起）` : ''}</b></span><span>赛制：<b>主客场两回合（总比分决胜，不计客场进球）</b></span><span>升级名额：<b>胜者升入冠军联赛（1 席）</b></span></div>
    ${postseasonScheduleChips(schedule.slots)}
    <p class="hint pad">${esc(detailText)}</p>`
  const matchupBody = qual
    ? `<div class="rows">
        <div class="row-line">
          <span class="rank-no">1</span>
          ${clubName(displayId(qual.seeded.row.teamId, ownId), 17)}
          <span class="muted small">${esc(worldDivisionLabel(world, qual.seeded.divisionId))} 第 2 · ${qual.seeded.row.points} 分 / 净胜 ${qual.seeded.row.gf - qual.seeded.row.ga >= 0 ? `+${qual.seeded.row.gf - qual.seeded.row.ga}` : qual.seeded.row.gf - qual.seeded.row.ga} · ${tag('先客后主 · 次回合主场', 'good')}</span>
        </div>
        <div class="row-line">
          <span class="rank-no">2</span>
          ${clubName(displayId(qual.unseeded.row.teamId, ownId), 17)}
          <span class="muted small">${esc(worldDivisionLabel(world, qual.unseeded.divisionId))} 第 2 · ${qual.unseeded.row.points} 分 / 净胜 ${qual.unseeded.row.gf - qual.unseeded.row.ga >= 0 ? `+${qual.unseeded.row.gf - qual.unseeded.row.ga}` : qual.unseeded.row.gf - qual.unseeded.row.ga} · ${tag('先主后客 · 首回合主场', 'info')}</span>
        </div>
      </div>`
    : '<p class="hint pad">等待精英联赛两区积分榜更新。</p>'
  return `${summary}${panel('当前暂定精英升级附加赛对阵（2 队）', matchupBody, { flush: true })}`
}

function d1PromotionStatusLabel(cup: SeasonCup, ownId: string): string {
  if (cup.promotedIds?.includes(ownId) || cup.championId === ownId) return '已升级（升入冠军联赛）'
  if (!cup.entrants.includes(ownId)) return '未获得资格'
  if (cup.championId) return '未获升级'
  const current = cup.rounds.at(-1)
  if (!current) return '待开赛'
  return `${seasonCupRoundLabel(cup, current)}进行中`
}

function renderD1PromotionCup(game: GameState, cup: SeasonCup, ownId: string): string {
  const status = d1PromotionStatusLabel(cup, ownId)
  const leg1 = cup.rounds[0]?.fixtures[0]
  const leg2 = cup.rounds[1]?.fixtures[0]
  const leg1Home = leg1?.homeId ?? cup.entrants[0]
  const leg2Home = leg1?.awayId ?? cup.entrants[1]
  const winnerId = cup.championId ?? cup.promotedIds?.[0]
  const promotedHtml = winnerId ? clubName(displayId(winnerId, ownId), 15) : '<span class="muted">待决出</span>'
  const schedule = game.world
    ? postseasonScheduleInfo(game.world, 'd1-promotion')
    : { slots: cup.dates.map((at, idx) => ({ label: idx === 0 ? '首回合' : '次回合', at })), text: '' }
  const detailText = game.world
    ? d1PromotionRuleDescription(game.world, 'live')
    : '精英联赛群英区第 2 名与豪强区第 2 名进行主客场两回合决战（第 38 轮开球后第 8 小时首回合、第 16 小时次回合，每场赛前 30 分钟锁阵、2D 正式赛直播、完整战报进复盘）：常规赛成绩较优者先客后主，享有次回合主场优势。首回合允许平局；次回合按两回合总比分决胜（不计客场进球优势），总比分战平则踢 30 分钟加时赛，仍平踢点球大战，胜者升入冠军联赛。'
  const summary = `<div class="sc-summary"><span>状态：<b>${esc(status)}</b></span><span>参赛球队：<b>${cup.entrants.length}</b></span><span>升入冠军联赛（${winnerId ? 1 : 0}/1）：<b>${promotedHtml}</b></span></div>
    ${postseasonScheduleChips(schedule.slots)}
    <p class="hint pad">${esc(detailText)}</p>`

  const hasScore = !!(leg1?.played || leg2?.played)
  const seededAgg = hasScore ? goalsForTeam(leg2Home, leg1) + goalsForTeam(leg2Home, leg2) : undefined
  const unseededAgg = hasScore ? goalsForTeam(leg1Home, leg1) + goalsForTeam(leg1Home, leg2) : undefined
  const shootout = leg2?.played && leg2.shootout
    ? (leg2.homeId === leg2Home ? leg2.shootout : { home: leg2.shootout.away, away: leg2.shootout.home })
    : undefined

  const legRow = (label: string, date: number | undefined, fixture: SeasonCupFixture | undefined, fallbackHome: string | undefined, fallbackAway: string | undefined) => {
    const homeId = fixture?.homeId ?? fallbackHome
    const awayId = fixture?.awayId ?? fallbackAway
    const score = fixture?.played ? fixture.score : undefined
    const penalties = score && fixture?.shootout
    const matchId = fixture?.matchId
    const meta = matchId && game.challengeHistory.some(record => record.id === matchId)
      ? `<button class="link small" data-action="open-review" data-record="${esc(matchId)}">查看战报</button>`
      : `<time class="muted small">${date ? esc(kickoffTimeLabel(date)) : '待定'}</time>`
    const watch = fixture ? liveEntry(fixture.cupId, fixture.id) : ''
    return `<div class="sc-group-fx">
      <span class="sc-group-fx-label muted small">${esc(label)}</span>
      ${cupFixturePair(
        homeId ? clubName(displayId(homeId, ownId), 15) : '<span class="muted">待定</span>',
        score ? `${score.home}:${score.away}` : 'VS',
        awayId ? clubName(displayId(awayId, ownId), 15) : '<span class="muted">待定</span>',
        penalties ? `${penalties.home}:${penalties.away}` : undefined,
      )}
      <span class="sc-group-fx-meta">${meta} ${watch}</span>
    </div>`
  }

  const aggHtml = `<div class="rows">
      <div class="row-line">
        <span>${leg2Home ? clubName(displayId(leg2Home, ownId), 17) : '<span class="muted">待定</span>'} ${tag('次回合主场', 'info')}${winnerId && winnerId === leg2Home ? ` ${tag('升入冠联', 'good')}` : ''}</span>
        <b class="num strong">${seededAgg !== undefined ? seededAgg : '—'}</b>
      </div>
      <div class="row-line">
        <span>${leg1Home ? clubName(displayId(leg1Home, ownId), 17) : '<span class="muted">待定</span>'} ${tag('首回合主场', 'gold')}${winnerId && winnerId === leg1Home ? ` ${tag('升入冠联', 'good')}` : ''}</span>
        <b class="num strong">${unseededAgg !== undefined ? unseededAgg : '—'}</b>
      </div>
      ${shootout ? `<div class="row-line"><span class="muted small">次回合点球大战</span><b class="num-text">${shootout.home} : ${shootout.away}</b></div>` : ''}
    </div>`
  const legsHtml = `<div class="sc-group-fx-list">
      ${legRow('首回合', cup.dates[0], leg1, leg1Home, leg2Home)}
      ${legRow('次回合', cup.dates[1], leg2, leg2Home, leg1Home)}
    </div>`
  const tiePanel = panel('主客场两回合总比分与赛程', `${aggHtml}${legsHtml}`, { flush: true })
  const leaders = `<div class="grid sc-leader-grid">${leaderPanel(cup, ownId, 'goals', '射手榜', '进球')}${leaderPanel(cup, ownId, 'assists', '助攻榜', '助攻')}${leaderPanel(cup, ownId, 'shots', '射门榜', '射门')}${leaderPanel(cup, ownId, 'tackles', '抢断榜', '抢断')}${leaderPanel(cup, ownId, 'saves', '扑救榜', '扑救')}</div>`
  return `${summary}${tiePanel}<h2>比赛数据排行</h2>${leaders}`
}

function promotionPreview(game: GameState, ownId: string, completedRound: number): string {
  const world = game.world
  const d2Zones = world ? division2ZoneCount(world) : 2
  const spots = world ? promotionSpotCount(world) : 3
  const qualified = world && completedRound > 0 ? promotionCupQualifiers(world, completedRound) : undefined
  const entrants = qualified?.entrants ?? []
  const seedMeta = new Map<string, { divLabel: string; rank: number }>()
  if (world && completedRound > 0) {
    const names = new Map(world.clubs.map(club => [club.id, club.name]))
    for (const div of world.divisions.filter(d => d.tier === 'division2')) {
      const table = div.clubIds?.length
        ? computeWorldTable(div.clubIds, div.fixtures.filter(f => f.round <= completedRound), names)
        : div.table
      const divLabel = worldDivisionLabel(world, div.divisionId ?? 'd2-north')
      table.forEach((row, idx) => seedMeta.set(row.teamId, { divLabel, rank: idx + 1 }))
    }
  }
  const rows = entrants.map((id, index) => {
    const meta = seedMeta.get(id)
    const origin = meta ? `${esc(meta.divLabel)} 第 ${meta.rank} · ` : ''
    const stageText = qualified?.champions.includes(id) ? '直通小组赛（首轮轮空）' : '首轮资格赛'
    return `<div class="row-line sc-ranked-team"><span class="rank-no">${index + 1}</span>${clubName(displayId(id, ownId), 17)}<span class="muted small">${origin}${stageText}</span></div>`
  }).join('')
  const schedule = world ? postseasonScheduleInfo(world, 'promotion') : { slots: [], text: '' }
  const d1Schedule = world && hasDualD1(world) ? postseasonScheduleInfo(world, 'd1-promotion') : undefined
  const formatText = promotionCupFormatSummary(d2Zones, spots)
  const detailText = promotionCupRuleDescription(d2Zones, spots, 'preview', schedule.text)
  const summary = `<div class="sc-summary"><span>状态：<b>第 38 轮常规赛结束后开赛${schedule.slots[0] ? `（${esc(kickoffTimeLabel(schedule.slots[0].at))} 起）` : ''}</b></span><span>赛制：<b>${esc(formatText)}</b></span><span>升级名额：<b>共 ${spots} 支球队升入精英联赛</b></span></div>
    ${postseasonScheduleChips(schedule.slots)}
    <p class="hint pad">${esc(detailText)}</p>`
  const dualD1Hint = world && hasDualD1(world)
    ? `<p class="hint pad">另注：精英联赛群英区与豪强区第 2 名将在赛后（${d1Schedule?.text ? `预计 ${esc(d1Schedule.text)}` : '第 38 轮开球后第 8、16 小时'}）进行主客场两回合「精英升级附加赛」，争夺最后一个冠军联赛席位。<button class="link" data-action="go-cup" data-cup="d1-promotion">查看精英升级附加赛</button></p>`
    : ''
  return `${summary}${dualD1Hint}${panel(`当前暂定升级杯资格（${entrants.length} 队）`, rows ? `<div class="rows">${rows}</div>` : '<p class="hint pad">等待先锋联赛积分榜更新。</p>', { flush: true })}`
}

function promotionStatusLabel(cup: SeasonCup, ownId: string): string {
  if (cup.promotedIds?.includes(ownId)) return '已升级（升入精英联赛）'
  if (!cup.entrants.includes(ownId)) return '未获得资格'
  if (cup.championId) return '未获升级'
  const current = cup.rounds.at(-1)
  if (!current) return '待开赛'
  if (current.byes.includes(ownId)) return current.round === 1 && current.stage !== 'group' ? '首轮轮空（直通小组赛）' : '本轮轮空'
  const playing = current.fixtures.some(f => !f.played && (f.homeId === ownId || f.awayId === ownId))
  if (playing) return seasonCupRoundLabel(cup, current)
  const round1 = cup.rounds[0]
  if (round1 && round1.stage !== 'group' && round1.fixtures.some(f => f.played && (f.homeId === ownId || f.awayId === ownId) && f.winnerId !== ownId)) return '资格赛出局'
  if (cup.groups?.length && current.round > 1 && current.stage === 'knockout') return '小组赛出局'
  return '参赛中'
}

function renderPromotionCup(game: GameState, cup: SeasonCup, ownId: string): string {
  const status = promotionStatusLabel(cup, ownId)
  const firstRound = cup.rounds[0]
  const hasQualifier = firstRound?.stage !== 'group'
  const r1 = hasQualifier ? firstRound : undefined
  const groupCount = cup.groups?.length ?? 0
  const isSixSpot = groupCount >= 3 || ((r1?.byes.length ?? 0) + (r1?.fixtures.length ?? 0) >= 12) || (game.world ? promotionSpotCount(game.world) === 6 : false)
  const spots = isSixSpot ? 6 : 3
  const promoted = cup.promotedIds ?? []
  const promotedHtml = promoted.length
    ? promoted.map(id => clubName(displayId(id, ownId), 15)).join(' · ')
    : '<span class="muted">待决出</span>'
  const schedule = game.world
    ? postseasonScheduleInfo(game.world, 'promotion')
    : {
        slots: cup.dates.map((date, idx) => {
          const stage = (hasQualifier && idx === 0) || idx === cup.dates.length - 1 ? 'knockout' : 'group'
          return { label: seasonCupRoundLabel(cup, { round: idx + 1, stage }), at: date }
        }),
        text: '',
      }
  const d2Zones = game.world ? division2ZoneCount(game.world) : (isSixSpot ? 4 : 2)
  const summaryNote = promotionCupRuleDescription(d2Zones, spots, 'live', schedule.text)
  const d1Schedule = game.world && hasDualD1(game.world) ? postseasonScheduleInfo(game.world, 'd1-promotion') : undefined
  const dualD1Hint = game.world && hasDualD1(game.world)
    ? `<p class="hint pad">另注：精英联赛两区第 2 名同期${d1Schedule?.text ? `（${esc(d1Schedule.text)}）` : ''}进行主客场两回合「精英升级附加赛」决定升入冠军联赛名额。<button class="link" data-action="go-cup" data-cup="d1-promotion">查看精英升级附加赛</button></p>`
    : ''
  const summary = `<div class="sc-summary"><span>状态：<b>${esc(status)}</b></span><span>参赛球队：<b>${cup.entrants.length}</b></span><span>已锁定升级（${promoted.length}/${spots}）：<b>${promotedHtml}</b></span></div>
    ${postseasonScheduleChips(schedule.slots)}
    <p class="hint pad">${summaryNote}</p>${dualD1Hint}`

  // 1. 首轮资格赛
  const qualifierPanel = r1 ? panel(`第 1 阶段 · 资格赛（${kickoffTimeLabel(r1.kickoffAt)}）`, `${r1.fixtures.length ? `<div class="sc-group-fx-list">${r1.fixtures.map(f => fixtureRow(game, f, ownId, '资格赛', seasonCupRoundEnvironment(cup, f.round))).join('')}</div>` : '<p class="hint pad">本轮无对阵。</p>'}${r1.byes.length ? `<p class="hint pad">首轮轮空（直通小组赛）：${r1.byes.map(id => clubName(displayId(id, ownId), 14)).join('、')}</p>` : ''}`, { flush: true }) : ''

  // 2. 小组赛（2 组或 A/B/C 3 组）
  let groupSection = ''
  if (cup.groups?.length) {
    const groupFixtures = cup.rounds.filter(round => round.stage === 'group').flatMap(round => round.fixtures)
    const playoffCutoff = isSixSpot ? 3 : 2
    const groupCards = cup.groups.map(group => {
      const rowsHtml = group.table.map((row, index) => {
        const gd = row.gf - row.ga
        const isMe = row.teamId === ownId
        return `<tr class="${index === 0 ? 'sc-group-qual' : ''}${isMe ? ' me' : ''}">
          <td class="num">${index + 1}</td>
          <td>${clubName(displayId(row.teamId, ownId), 15)}${index === 0 ? ` ${tag('升级区', 'good')}` : index < playoffCutoff ? ` ${tag('附加赛', 'gold')}` : ''}</td>
          <td class="num">${row.played}</td>
          <td class="num dim">${row.won}-${row.drawn}-${row.lost}</td>
          <td class="num dim">${gd > 0 ? `+${gd}` : gd}</td>
          <td class="num strong">${row.points}</td>
        </tr>`
      }).join('')
      const matches = groupFixtures.filter(f => f.groupIndex === group.index)
      const fxHtml = matches.map(f => fixtureRow(game, f, ownId, seasonCupRoundLabel(cup, f), seasonCupRoundEnvironment(cup, f.round))).join('')
      return panel(group.name, `<div class="table-scroll"><table class="dt"><thead><tr><th class="num">#</th><th>球队</th><th class="num">赛</th><th class="num">胜平负</th><th class="num">净胜</th><th class="num">分</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>${fxHtml ? `<div class="sc-group-fx-list">${fxHtml}</div>` : ''}`, { flush: true, aside: `<span class="muted small">${isSixSpot ? '第 1 升级 · 第 2/3 进附加赛' : '第 1 升级 · 第 2 进附加赛'}</span>` })
    }).join('')
    groupSection = `<section class="sc-groups-section"><h2>${hasQualifier ? '第 2 阶段 · ' : ''}小组循环赛</h2><p class="hint">常规时间允许平局（胜 3 分 / 平 1 分 / 负 0 分），同分依次比较净胜球、进球数与相互战绩。每组第 1 直接升入精英联赛，${isSixSpot ? '各组第 2 与第 3 进入最终跨组附加赛。' : '第 2 进入最终附加赛。'}</p><div class="grid sc-groups-grid">${groupCards}</div></section>`
  } else {
    groupSection = panel('第 2 阶段 · 小组循环赛', `<p class="hint pad">资格赛（${esc(kickoffTimeLabel(cup.dates[0]))}）公布结果后，胜者与轮空队自动抽签分成 ${isSixSpot ? 'A / B / C 三组（每组 4 队）' : 'A / B 两组'}，并于 ${esc(kickoffTimeLabel(cup.dates[1]))} 起开踢小组赛。</p>`, { flush: true })
  }

  // 3. 升级附加赛
  const finalRound = cup.groups?.length ? cup.rounds.find(round => round.round > 1 && round.stage === 'knockout') : undefined
  const finalDate = cup.dates[cup.dates.length - 1]
  const finalLabels = isSixSpot ? ['A2 vs B3', 'B2 vs C3', 'C2 vs A3'] : ['附加赛']
  const finalBody = finalRound?.fixtures.length
    ? `<div class="sc-group-fx-list">${finalRound.fixtures.map((f, idx) => fixtureRow(game, f, ownId, finalLabels[idx] ?? '附加赛', seasonCupRoundEnvironment(cup, f.round))).join('')}</div>`
    : `<p class="hint pad">${isSixSpot ? '3 场跨组单场决胜（A 组第 2 vs B 组第 3、B 组第 2 vs C 组第 3、C 组第 2 vs A 组第 3，平局先踢加时、仍平点球），3 支胜者拿下其余 3 个升级名额' : 'A 组第 2 vs B 组第 2，单场决胜（平局先踢加时、仍平点球），胜者拿下第 3 个升级名额'} · 开球时间 ${esc(kickoffTimeLabel(finalDate))}。</p>`
  const finalPanel = panel(`${hasQualifier ? '第 3 阶段 · ' : ''}${isSixSpot ? '跨组升级附加赛' : '小组第二附加赛'}（${kickoffTimeLabel(finalDate)}）`, finalBody, { flush: true })

  const leaders = `<div class="grid sc-leader-grid">${leaderPanel(cup, ownId, 'goals', '射手榜', '进球')}${leaderPanel(cup, ownId, 'assists', '助攻榜', '助攻')}${leaderPanel(cup, ownId, 'shots', '射门榜', '射门')}${leaderPanel(cup, ownId, 'tackles', '抢断榜', '抢断')}${leaderPanel(cup, ownId, 'saves', '扑救榜', '扑救')}</div>`
  return `${summary}${qualifierPanel}${groupSection}${finalPanel}<h2>比赛数据排行</h2>${leaders}`
}

function cupStatusLabel(cup: SeasonCup, ownId: string): string {
  const entered = cup.entrants.includes(ownId)
  if (cup.championId === ownId) return '冠军'
  if (!entered) return '未获得资格'
  if (cup.groups?.length) {
    const koRounds = cup.rounds.filter(round => round.stage !== 'group')
    if (!koRounds.length) return '小组赛进行中'
    const inKo = koRounds[0].fixtures.some(fixture => fixture.homeId === ownId || fixture.awayId === ownId)
    if (!inKo) return '小组出局'
    // 两回合首回合不淘汰，仅次回合或单场决赛决出胜负后才判定出局
    const koEliminated = koRounds.flatMap(round => round.fixtures).some(fixture => fixture.played && fixture.leg !== 1 && (fixture.homeId === ownId || fixture.awayId === ownId) && fixture.winnerId !== ownId)
    if (koEliminated) return '淘汰赛出局'
    return cup.championId ? '已结束' : '淘汰赛参赛中'
  }
  const ownMatches = cup.rounds.flatMap(round => round.fixtures).filter(fixture => fixture.homeId === ownId || fixture.awayId === ownId)
  const eliminated = ownMatches.some(fixture => fixture.played && fixture.winnerId !== ownId)
  return eliminated ? '已淘汰' : cup.championId ? '已结束' : '参赛中'
}

function cupChampionsHistoryPanel(game: GameState, cupId: SeasonCupId, ownId: string): string {
  if (isPromotionCupId(cupId)) return ''
  const champions = seasonCupChampions(game, cupId, ownId)
  const body = champions.length
    ? `<div class="rows">${champions.map((entry) => `<div class="row-line sc-champion-row"><span class="dim">第 ${entry.seasonIndex} 赛季</span>${clubName(displayId(entry.championId, ownId), 17)}</div>`).join('')}</div>`
    : '<p class="muted pad">暂无历届冠军记录。</p>'
  return panel(`历届冠军 · ${SEASON_CUP_NAMES[cupId]}${champions.length ? ` <small>${champions.length}</small>` : ''}`, body, { flush: true })
}

/** 名单未公布时按最近完整联赛轮次推算；签表公布后只读取实际赛程，不预测晋级。 */
function currentCupEntrantsBadge(game: GameState, selected: SeasonCupId, ownId: string, cup: SeasonCup | undefined, completedRound: number): string {
  const world = game.world
  if (!world) return ''
  const names = new Map(world.clubs.map(club => [club.id, club.name]))
  const nameOf = (id: string) => id === ownId || id === 'player' ? game.clubName : names.get(id) ?? legendCupMetaById(id)?.name ?? id
  const list = (ids: readonly string[]) => ids.map(nameOf).join('、')
  const badge = (label: string, body: string, confirmed = false) =>
    `<span class="sc-entrants-badge tag ${confirmed ? 'good' : 'gold'}" ${tipAttrs(`${SEASON_CUP_NAMES[selected]} · 当前参赛队伍`, body, { details: true })}>当前参赛队伍 · ${esc(label)}</span>`

  if (cup) {
    const round = cup.rounds.at(-1)
    if (!round) return badge(`已公布 ${cup.entrants.length} 队`, `本届名单已锁定。\n${list(cup.entrants)}`, true)
    const teams = [...new Set(round.fixtures.flatMap(f => [f.homeId, f.awayId]))]
    const count = new Set([...teams, ...round.byes]).size
    const label = seasonCupRoundLabel(cup, round)
    const played = round.fixtures.every(f => f.played)
    const lines = [
      `已公布 · 本届 ${cup.entrants.length} 队 · ${label}${played ? '（已结束）' : ''}`,
      teams.length ? `对阵球队：${list(teams)}` : '',
      round.byes.length ? `轮空：${list(round.byes)}` : '',
      isPromotionCupId(cup.id) && cup.promotedIds?.length ? `已锁定升级：${list(cup.promotedIds)}` : '',
      !isPromotionCupId(cup.id) && cup.championId ? `冠军：${nameOf(cup.championId)}` : '',
      played && round.round < cup.dates.length ? '下一轮对阵待公布。' : '',
    ]
    for (const past of cup.rounds.slice(0, -1).reverse()) {
      const participants = [...new Set([...past.fixtures.flatMap(f => [f.homeId, f.awayId]), ...past.byes])]
      lines.push(`\n${seasonCupRoundLabel(cup, past)} · ${participants.length} 队：${list(participants)}`)
    }
    return badge(`${label} ${count} 队`, lines.filter(Boolean).join('\n'), true)
  }

  if (selected === 'legend') {
    const entrants = seasonCupEntrants(world, 0).legend
    return entrants.length
      ? badge(`已获资格 ${entrants.length} 队`, `依据上季冠军联赛最终前 4 名和特邀历史球队，不随本季联赛排名变化。\n${list(entrants)}`, true)
      : badge('未公布', '本赛季暂无传奇杯资格名单；不是按本季前几轮排名确定。')
  }

  const freezeRound = isPromotionCupId(selected) ? 38 : SEASON_CUP_QUALIFICATION_ROUND
  const round = Math.min(completedRound, freezeRound)
  const entries = (r: number) => selected === 'promotion'
    ? promotionCupQualifiers(world, r).entrants
    : selected === 'd1-promotion'
      ? (d1PromotionQualifiers(world, r)?.entrants ?? [])
      : seasonCupEntrants(world, r)[selected]
  if (round === 0 && selected !== 'champions' && !(selected === 'league' && world.divisions.filter(d => d.tier === 'division1').length === 1)) {
    return badge('待首轮结算', `首轮联赛完整公布后显示暂定名单；资格以第 ${freezeRound} 轮全部结算后公布的名单为准。`)
  }

  const current = entries(round)
  const previous = round > 1 ? entries(round - 1) : undefined
  const added = previous ? current.filter(id => !previous.includes(id)) : []
  const dropped = previous ? previous.filter(id => !current.includes(id)) : []
  const lines = [
    round ? `按联赛第 ${round} 轮完整积分榜推算 · ${current.length} 队` : '按本赛季联赛编制列出，签表待公布。',
    list(current) || '暂无可显示的球队。',
    added.length ? `本轮进入：${list(added)}` : '',
    dropped.length ? `本轮跌出：${list(dropped)}` : '',
    previous && !added.length && !dropped.length ? '较上一轮名单无变化。' : '',
    round < freezeRound ? `名单随联赛轮次更新，第 ${freezeRound} 轮后以官方公布为准。` : '签表尚未公布，以官方名单为准。',
  ]
  return badge(`暂定 ${current.length} 队`, lines.filter(Boolean).join('\n'))
}

/** 独立杯赛页只读取服务器已公布的签表和统计，不模拟或报名。 */
export function renderSeasonCups(game: GameState, selected: SeasonCupId = 'community'): string {
  ensureSpectateList()
  const world = game.world
  const enabled = world?.seasonCupMode === 1
  const season = enabled && world.seasonCups?.seasonIndex === game.season.index ? world.seasonCups : undefined
  const cup = season?.cups.find(item => item.id === selected)
  const ownId = world?.clubs.find(club => club.id === 'player')?.squadKey ?? 'player'
  const completedRound = enabled && !cup && selected !== 'legend' ? completedWorldRound(world) : 0
  const badge = enabled ? currentCupEntrantsBadge(game, selected, ownId, cup, completedRound) : ''
  const hasNewCross = season?.cups.some(item => item.id === 'cross' && item.crossFormatVersion === 1)
  const coreScheduleSub = hasNewCross
    ? '星联杯固定优先北京时间 12:00 / 00:00 加赛，传奇杯优先 08:00 / 16:00 / 20:00，其余级别杯赛优先 16:00 / 20:00'
    : '星联杯优先北京时间 12:00 / 00:00 加赛，传奇杯优先 08:00 / 16:00 / 20:00，其余常规杯赛优先 16:00 / 20:00（档期不足时顺延补齐）'
  const hasD1Promo = !!(world && (hasDualD1(world) || season?.cups.some(item => item.id === 'd1-promotion')))
  const promoSchedule = world ? postseasonScheduleInfo(world, 'promotion').text : ''
  const d1Schedule = hasD1Promo && world ? postseasonScheduleInfo(world, 'd1-promotion').text : ''
  const postseasonSub = hasD1Promo
    ? d1Schedule || promoSchedule
      ? `升级杯（${promoSchedule || '第 38 轮后第 8 小时起'}）与精英升级附加赛（${d1Schedule || '第 38 轮后第 8、16 小时'}）在赛后 16 小时休整期开赛，换季前 4 小时收官`
      : '升级杯与精英升级附加赛于第 38 轮开球后第 8 小时起在赛后 16 小时休整期开赛，换季前 4 小时收官'
    : promoSchedule
      ? `升级杯（${promoSchedule}）在赛后 16 小时休整期开赛，换季前 4 小时收官`
      : '升级杯于第 38 轮开球后第 8 小时起在赛后 16 小时休整期开赛，换季前 4 小时收官'
  const cupOrder = hasD1Promo ? DUAL_D1_CUP_ORDER : BASE_CUP_ORDER
  const heading = pageHead({
    lead: trophyImage(selected, 54, SEASON_CUP_NAMES[selected]),
    kicker: `第 ${game.season.index} 赛季 · 正式赛事`,
    title: '杯赛',
    sub: `${coreScheduleSub}；${postseasonSub}。联赛每天固定 6 轮，不顺延。杯赛提前 30 分钟锁阵，消耗体能并可能产生伤病。${badge ? ` ${badge}` : ''}`,
    banner: assetUrl('assets/banners/banner-season-cups.webp'),
    bannerPosition: '82% 38%',
    accent: '#f2b84b',
  })
  if (!enabled) return heading + panel('赛季杯赛', '<p class="hint pad">正式赛季杯赛目前仅在联机共享世界开放。</p>', { flush: true })
  const tabs = `<nav class="seg sc-tabs" aria-label="选择杯赛">${cupOrder.map(id => `<button data-season-cup-tab="${id}" class="${id === selected ? 'active' : ''}" aria-pressed="${id === selected}">${esc(SEASON_CUP_NAMES[id])}</button>`).join('')}</nav>`
  if (!cup) {
    if (selected === 'legend') return `${heading}${tabs}${legendPreview(game, ownId)}${cupChampionsHistoryPanel(game, selected, ownId)}${legacyHistory(game)}`
    if (selected === 'd1-promotion') return `${heading}${tabs}${d1PromotionPreview(game, ownId, completedRound)}${legacyHistory(game)}`
    if (selected === 'promotion') return `${heading}${tabs}${promotionPreview(game, ownId, completedRound)}${legacyHistory(game)}`
    const hasLegend = season?.cups.some(item => item.id === 'legend')
    const waitNote = `全服第 ${SEASON_CUP_QUALIFICATION_ROUND} 轮结算后确定参赛资格；赛程将在确认后公布。${hasLegend ? '传奇杯签表已公布，可切换到「传奇杯」查看。' : ''}`
    return `${heading}${tabs}${panel(SEASON_CUP_NAMES[selected], `<p class="hint pad">${waitNote}</p>`, { flush: true })}${cupChampionsHistoryPanel(game, selected, ownId)}${legacyHistory(game)}`
  }
  if (cup.id === 'd1-promotion') {
    return `${heading}${tabs}${renderD1PromotionCup(game, cup, ownId)}${legacyHistory(game)}`
  }
  if (cup.id === 'promotion') {
    return `${heading}${tabs}${renderPromotionCup(game, cup, ownId)}${legacyHistory(game)}`
  }
  const status = cupStatusLabel(cup, ownId)
  const reward = SEASON_CUP_REWARDS[cup.id]
  const hasGroups = !!cup.groups?.length
  const appearanceLabel = hasGroups ? '淘汰赛每轮参赛金' : '每场参赛金'
  const appearanceText = hasGroups ? `${reward.appearance.toLocaleString()}（小组赛不发奖金）` : reward.appearance.toLocaleString()
  const d2ZoneCount = world.divisions.filter(div => div.tier === 'division2').length
  const communityRule = cup.id === 'community' && d2ZoneCount > 4
    ? `当前先锋联赛共有 ${d2ZoneCount} 个分区（超过 4 区），社区杯自动按全先锋总积分榜（积分→净胜球→进球）取前 32 支球队踢 5 轮单场淘汰赛。`
    : ''
  const groupedRule = '小组赛没有参赛奖金；淘汰赛每轮发放一次参赛金，决赛单场决胜。'
  const cupCeilingRule = '各项杯赛的俱乐部主属性上限仅取已获冠军中的最高值（不叠加），同名旧挑战杯不重复计算。'
  const noteText = hasGroups
    ? `${groupedRule}${reward.book ? `首次夺冠发放专属技能书 ${bookTitle('传奇之星', 'rainbow')}（带入培养书槽即生效、不占实战技能槽，每次行动 10% 触发彩色事件随机 2 项未满主属性二选一 +100，每轮最多 3 次）。` : cupCeilingRule}`
    : `${communityRule}每场参赛双方均获金币，轮空不发；${cupCeilingRule}排行只统计已公布且已记录的数据。`
  const championSpecial = reward.book
    ? `<span>首次夺冠专属奖励：${tag('传奇之星', 'skill-rainbow')}</span>`
    : `<span>奖杯主属性上限：<b>+${reward.ceiling}（多杯取最高，不叠加）</b></span>`
  const summary = `<div class="sc-summary"><span>状态：<b>${esc(status)}</b></span><span>参赛球队：<b>${cup.entrants.length}</b></span><span>${appearanceLabel}：<b>${appearanceText}</b></span><span>冠军额外金币：<b>${reward.champion.toLocaleString()}</b></span>${championSpecial}</div><p class="hint pad">${noteText}</p>`
  const championsHistory = cupChampionsHistoryPanel(game, cup.id, ownId)
  const groupStage = hasGroups ? groupStagePanel(game, cup, ownId) : ''
  const board = bracketPanel(game, cup, ownId, season?.drawSeed)
  const leaders = `<div class="grid sc-leader-grid">${leaderPanel(cup, ownId, 'goals', '射手榜', '进球')}${leaderPanel(cup, ownId, 'assists', '助攻榜', '助攻')}${leaderPanel(cup, ownId, 'shots', '射门榜', '射门')}${leaderPanel(cup, ownId, 'tackles', '抢断榜', '抢断')}${leaderPanel(cup, ownId, 'saves', '扑救榜', '扑救')}</div>`
  return `${heading}${tabs}${summary}${championsHistory}${groupStage}${board}<h2>比赛数据排行</h2>${leaders}${legacyHistory(game)}`
}
