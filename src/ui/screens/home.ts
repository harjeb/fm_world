import { scoutPreview } from '../season-features.ts'
import { renderHomePredictionStrip } from './match-prediction.ts'
import { resolveDerbyInfo } from '../../game/rivalry.ts'
import { renderSponsorBountyStrip } from '../s7-features.ts'
import { pendingAchievementRewards } from '../achievement-rewards.ts'
import { UNPAID_PERFORMANCE, economyOf, wageArrearsOf } from '../../game/economy.ts'
import { FFP_START_SEASON, ffpOverviewAlert, previewGameFfp } from '../../game/ffp.ts'
import { matchEdition, transferEdition, type Story } from '../../game/football-news.ts'
import { FORMATIONS } from '../../game/data/formations.ts'
import { PLAYER_TEAM_ID, inPostseason, nextSeasonCountdown, roundKickoffAt, shortCountdown, teamName } from '../../game/season.ts'
import { validateLineup } from '../../game/squad.ts'
import { SQUAD_LIMIT } from '../../game/market.ts'
import { isRetiringThisSeason } from '../../game/retirement.ts'
import { trainingActionsTotal } from '../../game/training.ts'
import { worldDivisionLabel, worldTierLabel } from '../../game/world.ts'
import { BOARD_AMBITION_META, BOARD_CHOICE_MAX_ROUND, availableClubOperatingFunds, boardEffectiveWageCap, canSwitchCurrentBoardAmbition, ensureBoard, isBoardWageCapReplacedByFfp, refreshOffseasonBoardPreview, syncBoardLockState, transferBudgetAvailable } from '../../game/board.ts'
import { achievementSummary } from '../../game/achievements.ts'
import { legendCupMetaById } from '../../game/data/legend-cup-teams.ts'
import { isOnlineMode, onlineState, serverNow } from '../../online.ts'
import { POLL_COMMENT_MAX_LENGTH, POLL_COMMENT_MIN_LENGTH_OTHER, formatPollCountdown, normalizePollComment, type PollClientView, type SchedulePollOptionId } from '../../game/poll.ts'
import { assetUrl, boardMarkings, boardSpot, caHeat, clubLook, crest, distinctKit, emptyState, environmentVisualBadge, formPills, humanMark, icon, injuryLabel, leagueTable, meter, pageHead, panel, recordResult, resultPill, styledClubName, tag, teamForm, tile } from '../components.ts'
import { isHighOffer } from '../../game/transfers.ts'
import { countdownText, esc, kickoffTimeLabel, matchModeLabel, playerCA, pveModeLabel, seasonCupRoundLabel, shortName } from '../format.ts'
import { fmRich } from '../fm-text.ts'
import { leagueRoundEnvironment } from '../../game/match/official-environment.ts'
import { seasonCupRoundEnvironment } from '../../game/season-cups.ts'
import { renderPendingSatisfactionBanner } from '../satisfaction-view.ts'
import { game, ui } from '../state.ts'
import { worldLeagueZones } from '../league-zones.ts'
import { kitDuel, miniJersey } from '../kit-showcase.ts'
import type { IconName } from '../icons.ts'
import type { MatchRecord } from '../../game/types.ts'

function divisionText(): string {
  if (!game.world) return '联赛'
  return worldDivisionLabel(game.world, game.season.divisionId ?? game.world.playerDivisionId)
}

function rankOf(teamId: string): number {
  return game.season.table.findIndex((row) => row.teamId === teamId) + 1
}

function nextMatchSide(teamId: string, align: 'left' | 'right', isMe: boolean): string {
  const look = clubLook(teamId)
  const rank = rankOf(teamId)
  const row = game.season.table.find((item) => item.teamId === teamId)
  const legend = legendCupMetaById(teamId)
  const meta = rank ? `第 ${rank} 名 · ${row?.points ?? 0} 分` : legend ? `传奇杯豪门 · CA ${legend.targetCa}` : ''
  return `<div class="nm-team ${align} ${isMe ? 'me' : ''}">
    ${crest(look, 64)}
    <div class="nm-team-text">
      <b>${styledClubName(teamId, look.name, isMe)}${humanMark(teamId)}</b>
      <span class="muted">${esc(meta)}</span>
      ${formPills(teamForm(teamId, game.season.fixtures))}
    </div>
  </div>`
}

/** 下一轮预告的双方球衣：与比赛日 2D 球场一致——自己保留主色，对手撞色时换备用色。 */
function nextMatchKits(homeId: string, awayId: string, center: string): string {
  const home = clubLook(homeId)
  const away = clubLook(awayId)
  const homeIsMe = homeId === PLAYER_TEAM_ID
  const homeColor = homeIsMe ? home.color : distinctKit(home.color, away.color)
  const awayColor = homeIsMe ? distinctKit(away.color, home.color) : away.color
  return kitDuel({ color: homeColor, kit: home, name: home.name }, { color: awayColor, kit: away, name: away.name }, `nm-${homeId}-${awayId}`, center)
}

function recentLeagueResult(): string {
  const fixture = game.season.fixtures.filter(item => item.isPlayer && item.played && item.score)
    .sort((a, b) => b.round - a.round)[0]
  if (!fixture?.score) return ''
  const record = fixture.matchId
    ? game.matchHistory.find(item => item.id === fixture.matchId)
    : game.matchHistory.find(item => item.isLeague && item.round === fixture.round && (item.seasonIndex === game.season.index || item.seasonIndex === undefined && game.season.index === 1))
  const text = `<span class="nm-recent-label">第 ${fixture.round} 轮结果</span><span>${styledClubName(fixture.homeId, teamName(game, fixture.homeId), fixture.homeId === PLAYER_TEAM_ID)} <b>${fixture.score.home} : ${fixture.score.away}</b> ${styledClubName(fixture.awayId, teamName(game, fixture.awayId), fixture.awayId === PLAYER_TEAM_ID)}</span>`
  return record
    ? `<button class="nm-recent" data-action="open-review" data-record="${esc(record.id)}">${text}<small>查看战报 ${icon('right', 12)}</small></button>`
    : `<div class="nm-recent">${text}</div>`
}

function nextMatchPanel(): string {
  const season = game.season
  if (game.activeMatch) {
    const active = game.activeMatch
    return panel('比赛进行中', `<div class="nm-stack"><div class="nm-live">
      <div>${icon('live', 22)}</div>
      <div><b>对阵 ${esc(active.context.opponentName)}</b><p class="muted">${active.context.isLeague ? `${tag('联赛', 'info')} 第 ${active.context.round} 轮 · 按现实时间进行` : `${tag(esc(pveModeLabel(active.context.mode, active.context.stage)), active.context.mode === 'cup' ? 'gold' : '')}`} · 种子 ${active.context.seed}</p></div>
      <button class="btn primary" data-nav="match">${icon('play', 14)}继续比赛</button>
    </div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
  }
  const clubId = game.world?.clubs.find(club => club.id === 'player')?.squadKey
  const seasonCups = game.world?.seasonCupMode === 1 && game.world.seasonCups?.seasonIndex === season.index ? game.world.seasonCups : undefined
  const cup = clubId && seasonCups ? seasonCups.cups.flatMap(item => item.rounds.flatMap(round => round.fixtures.map(fixture => ({ cup: item, fixture }))))
    .filter(item => !item.fixture.played && (item.fixture.homeId === clubId || item.fixture.awayId === clubId))
    .sort((a, b) => a.fixture.kickoffAt - b.fixture.kickoffAt)[0] : undefined
  if (season.finished && !cup) {
    const promo = seasonCups?.cups.find(item => item.id === 'promotion')
    const d1Promo = seasonCups?.cups.find(item => item.id === 'd1-promotion')
    const now = isOnlineMode() ? serverNow() : Date.now()
    const wonD1Promo = !!clubId && !!(d1Promo?.promotedIds?.includes(clubId) || d1Promo?.championId === clubId)
    if (wonD1Promo && inPostseason(game, now)) {
      return panel('精英升级附加赛', `<div class="nm-stack"><div class="nm-live">
        <div>${icon('star', 22)}</div>
        <div><b>精英升级附加赛 · 已锁定升入冠军联赛！</b><p class="muted">恭喜你在主客场两回合附加赛中胜出，成功拿到下赛季冠军联赛入场券！等待赛后剩余赛事结束后于新赛季正式升级。</p></div>
        <button class="btn primary" data-action="go-cup" data-cup="d1-promotion">${icon('badge', 14)}查看精英升级附加赛</button>
      </div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
    }
    if ((promo && !promo.championId) || (d1Promo && !d1Promo.championId)) {
      const inPromo = !!clubId && !!promo?.entrants.includes(clubId)
      const inD1Promo = !!clubId && !!d1Promo?.entrants.includes(clubId)
      const promoted = !!clubId && !!promo?.promotedIds?.includes(clubId)
      const currentRound = promo?.rounds.at(-1)
      const hasBye = !!clubId && !!currentRound?.byes.includes(clubId)
      const nextDate = promo ? (promo.dates[promo.rounds.length] ?? currentRound?.kickoffAt) : undefined
      const preferD1 = (inD1Promo || (season.tier === 'division1' && !!d1Promo && !d1Promo.championId)) && !inPromo
      const title = promoted
        ? '升级杯 · 已锁定升入精英联赛！'
        : hasBye
          ? `升级杯 · 本轮轮空（下一阶段 ${nextDate ? kickoffTimeLabel(nextDate) : '待定'}）`
          : preferD1
            ? '精英升级附加赛进行中'
            : inPromo
              ? '升级杯赛程进行中'
              : `赛后休整 · ${d1Promo && !d1Promo.championId ? '升级杯与精英升级附加赛' : '升级杯'}进行中（距下赛季 ${nextSeasonCountdown(game, now)}）`
      const isSixSpotPromo = (promo?.groups?.length ?? 0) >= 3 || ((promo?.rounds[0]?.byes.length ?? 0) + (promo?.rounds[0]?.fixtures.length ?? 0) >= 12)
      const desc = promoted
        ? '恭喜你已拿到下赛季精英联赛入场券！等待升级杯剩余场次结束后于新赛季正式升级。'
        : hasBye
          ? (currentRound?.round === 1
              ? (isSixSpotPromo
                  ? '首轮轮空直通小组赛，资格赛结束后将自动抽签分入 A / B / C 三组（每组 4 队）踢小组赛。'
                  : '作为赛区第 1 名首轮轮空，资格赛结束后将自动抽签分入 A / B 两组踢小组赛。')
              : '本轮小组赛轮空休整，可在升级杯页面查看同组实时比分与积分。')
          : preferD1
            ? '精英联赛两区第 2 名主客场两回合附加赛按赛程自动开赛并直播，可在杯赛页查看比分与战报。'
            : `${d1Promo && !d1Promo.championId ? '升级杯与精英升级附加赛' : '升级杯'}按赛程自动开赛并直播，可在杯赛页查看完整对阵与实时战报。`
      const targetCup = preferD1 ? 'd1-promotion' : 'promotion'
      const btnLabel = preferD1 ? '查看精英升级附加赛' : '查看升级杯'
      return panel(preferD1 ? '精英升级附加赛' : '升级杯赛程', `<div class="nm-stack"><div class="nm-live">
        <div>${icon(promoted ? 'star' : 'clock', 22)}</div>
        <div><b>${esc(title)}</b><p class="muted">${esc(desc)}</p></div>
        <button class="btn primary" data-action="go-cup" data-cup="${targetCup}">${icon('badge', 14)}${btnLabel}</button>
      </div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
    }
    if (isOnlineMode() && inPostseason(game, now)) {
      const bothDone = !!promo?.championId && (!d1Promo || !!d1Promo.championId)
      return panel('赛后休整', `<div class="nm-stack"><div class="nm-live">
        <div>${icon('clock', 22)}</div>
        <div><b>冠军：${styledClubName(season.champion ?? undefined, teamName(game, season.champion ?? ''), season.champion === PLAYER_TEAM_ID)} · 距下赛季 ${esc(nextSeasonCountdown(game, now))}</b><p class="muted">你的最终排名：第 ${season.playerFinish ?? '—'} 名。${bothDone ? '赛后升级赛事已完赛，升降级与下赛季联赛球队即将完成切换（第 1 轮按原定时间开球）。' : `休整期间可调整阵容与约友谊赛，${d1Promo ? '升级杯与精英升级附加赛' : '升级杯'}全部结束后将自动更新下赛季联赛球队。`}</p></div>
        ${season.tier === 'division1' && d1Promo ? '<button class="btn primary" data-action="go-cup" data-cup="d1-promotion">查看附加赛结果</button>' : promo ? '<button class="btn primary" data-action="go-cup" data-cup="promotion">查看升级杯结果</button>' : ''}
      </div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
    }
    return panel('赛季结束', `<div class="nm-stack"><div class="nm-live">
      <div>${icon('star', 22)}</div>
      <div><b>冠军：${styledClubName(season.champion ?? undefined, teamName(game, season.champion ?? ''), season.champion === PLAYER_TEAM_ID)}</b><p class="muted">你的最终排名：第 ${season.playerFinish ?? '—'} 名。升降级和合同会在新赛季开始时结算。</p></div>
      <button class="btn primary" data-action="next-season">${icon('play', 14)}开始下一赛季</button>
    </div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
  }
  const league = season.finished ? undefined : season.fixtures.filter(item => item.isPlayer && !item.played).sort((a, b) => a.round - b.round)[0]
  const cupFirst = !!cup && (!league || cup.fixture.kickoffAt < roundKickoffAt(game, league.round))
  const fixture = cupFirst ? { ...cup!.fixture, homeId: cup!.fixture.homeId === clubId ? PLAYER_TEAM_ID : cup!.fixture.homeId, awayId: cup!.fixture.awayId === clubId ? PLAYER_TEAM_ID : cup!.fixture.awayId, isPlayer: true } : league
  if (!fixture) {
    return panel('下一场比赛', `<div class="nm-stack"><div class="nm-live"><div>${icon('clock', 22)}</div><div><b>暂无待进行的联赛</b><p class="muted">等待本赛季赛程结算。</p></div></div>${recentLeagueResult()}</div>`, { className: 'next-match span-8' })
  }
  const homeIsMe = fixture.homeId === PLAYER_TEAM_ID
  const kickoffAt = cupFirst ? cup!.fixture.kickoffAt : roundKickoffAt(game, fixture.round)
  const now = isOnlineMode() ? serverNow() : Date.now()
  const countdown = kickoffAt > now ? shortCountdown(kickoffAt - now) : '比赛待结算'
  const startButton = !isOnlineMode() && !cupFirst && fixture.round === season.round
    ? `<button class="btn primary nm-go" data-action="start-league">${icon('play', 14)}跳至比赛日</button>` : ''
  const cupRoundText = cupFirst
    ? seasonCupRoundLabel(cup!.cup, cup!.fixture)
    : `第 ${fixture.round} 轮`
  const environment = cupFirst
    ? seasonCupRoundEnvironment(cup!.cup, cup!.fixture.round)
    : leagueRoundEnvironment(game.season, fixture.round)
  const opponentId = homeIsMe ? fixture.awayId : fixture.homeId
  const derby = resolveDerbyInfo(game, opponentId)
  return panel('下一轮预告', `<div class="nm-stack" data-next-round="${fixture.round}"><div class="nm-body">
      ${nextMatchSide(fixture.homeId, 'left', homeIsMe)}
      <div class="nm-center">
        ${nextMatchKits(fixture.homeId, fixture.awayId, '<div class="nm-vs">VS</div>')}
        ${derby ? `<div class="nm-meta"><span class="derby-badge">🔥 ${esc(derby.label)}</span></div>` : ''}
        <div class="nm-meta">${homeIsMe ? '主场' : '客场'} · ${cupFirst ? tag(esc(cup!.cup.name), 'gold') : tag('联赛', 'info')} ${esc(cupRoundText)}</div>
        <div class="nm-meta">${icon('clock', 13)} ${esc(kickoffTimeLabel(kickoffAt))} · ${kickoffAt > now ? `距开赛 ${esc(countdown)}` : esc(countdown)}</div>
        ${environment ? environmentVisualBadge(environment) : ''}
        ${startButton}
      </div>
      ${nextMatchSide(fixture.awayId, 'right', !homeIsMe)}
    </div>${scoutPreview(game, fixture, environment, cupFirst)}${recentLeagueResult()}</div>`, { aside: derby ? `<span class="derby-badge is-sm">🔥 ${esc(derby.heatLabel)}</span>` : cupFirst ? tag(`${esc(cup!.cup.name)} · ${esc(cupRoundText)}`, 'gold') : tag(`联赛 · ${esc(cupRoundText)}`, 'info'), className: 'next-match span-8' })
}

function clubStatusPanel(): string {
  const economy = economyOf(game)
  const table = game.season.table
  const me = table.find((row) => row.teamId === PLAYER_TEAM_ID)
  const rank = rankOf(PLAYER_TEAM_ID)
  const wages = game.roster.reduce((sum, player) => sum + (player.contract?.wage ?? 0), 0)
  const sessions = Object.values(game.training).filter((session) => !session.completed).length
  const diff = me ? me.gf - me.ga : 0
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const ffpEval = isBoardWageCapReplacedByFfp(game) ? previewGameFfp(game, isOnlineMode() ? onlineState.user?.id : undefined) : null
  const hardCap = seasonIdx >= FFP_START_SEASON && !ffpEval ? boardEffectiveWageCap(game) : null
  const arrears = economy.ffpTaxArrears ?? 0
  const debtArrears = economy.transferDebtArrears ?? 0
  const debtFunds = availableClubOperatingFunds(game)
  const debtPayBtn = debtArrears > 0
    ? ` <button class="btn small primary" data-action="pay-transfer-debt-arrears" ${debtFunds >= debtArrears ? '' : `disabled title="可用资金不足，还差 ${(debtArrears - debtFunds).toLocaleString()}"`}>还清分期</button>`
    : ''
  const balSub = arrears > 0 || debtArrears > 0
    ? `工资 ${wages.toLocaleString()}/轮${arrears > 0 ? ` · FFP欠税 ${arrears.toLocaleString()}` : ''}${debtArrears > 0 ? ` · 分期欠款 ${debtArrears.toLocaleString()}${debtPayBtn}` : ''}`
    : economy.lastFfpTax
      ? `工资 ${wages.toLocaleString()}/轮 · 上轮FFP税 ${economy.lastFfpTax.toLocaleString()}`
      : `工资 ${wages.toLocaleString()} / 轮`
  return panel('俱乐部状态', `<div class="tile-grid">
    ${tile('联赛排名', rank ? `${rank}<small> / ${table.length}</small>` : '—', me ? `${me.points} 分${(me.pointsDeducted ?? 0) > 0 ? ` (FFP-${me.pointsDeducted})` : ''}` : '')}
    ${tile('战绩', me ? `${me.won}-${me.drawn}-${me.lost}` : '—', `净胜 ${diff > 0 ? '+' : ''}${diff}`)}
    ${tile('余额', economy.balance.toLocaleString(), balSub)}
    ${ffpEval
      ? tile('FFP 薪资帽', `${Math.round(ffpEval.ratio * 100)}%`, `${ffpEval.tierLevel === 0 ? '合规' : `${ffpEval.tierLevel} 档超帽`} · ${ffpEval.totalCapHit.toLocaleString()} / ${ffpEval.capLimit.toLocaleString()}`)
      : hardCap !== null && wages > hardCap
        ? tile('董事会工资帽', `超 ${(wages - hardCap).toLocaleString()}`, `${wages.toLocaleString()} / ${hardCap.toLocaleString()} · 可在董事会调拨`)
        : tile('阵容', `${game.roster.length}<small> / ${SQUAD_LIMIT}</small>`, sessions ? `${sessions} 人培养中` : '无人培养')}
  </div>`, { className: 'club-status span-4' })
}

function tablePanel(): string {
  const table = game.season.table
  const myIndex = Math.max(0, table.findIndex((row) => row.teamId === PLAYER_TEAM_ID))
  const span = 12
  const from = Math.max(0, Math.min(myIndex - 5, table.length - span))
  return panel('积分榜', leagueTable(table, { tier: game.season.tier, ...worldLeagueZones(game.world), fixtures: game.season.fixtures, compact: true, window: { from, to: from + span } }), {
    flush: true,
    aside: `<button class="link" data-nav="season">完整榜单 ${icon('right', 12)}</button>`,
    className: 'span-4',
  })
}

function newsPanel(): string {
  const world = game.world
  const own = game.season.divisionId ?? world?.playerDivisionId
  const selected = world?.divisions.find(d => d.divisionId === ui.newsDivision)
  const season = selected && selected.divisionId !== own ? selected : game.season
  const active = season.divisionId ?? own
  const ids = [own, ...(world?.divisions.map(d => d.divisionId) ?? [])]
  const selector = world ? `<select aria-label="新闻赛区" data-news-division>${[...new Set(ids)].map(id => id ? `<option value="${esc(id)}" ${id === active ? 'selected' : ''}>${esc(worldDivisionLabel(world, id))}${id === own ? '（我的赛区）' : ''}</option>` : '').join('')}</select>` : ''
  const issue = active ? world?.newsEditions?.[active] : undefined
  const fixed = issue?.season === season.index ? issue : undefined
  const shared = !!game.shared && !!world
  let matches = fixed?.matches ?? [], transfers = fixed?.transfers ?? []
  if (!shared) {
    const clubs = new Map(world?.clubs.map(c => [c.id, c.name]))
    const names = new Map(season.table.map(({ teamId: id }) => [id, id === PLAYER_TEAM_ID ? game.clubName : clubs.get(id) ?? teamName(game, id)]))
    const regionClubs = new Set(names.values())
    const deals = transferEdition((game.transferNews ?? []).filter(d => !world || (d.club && regionClubs.has(d.club)) || (d.seller && regionClubs.has(d.seller))))
    matches = matchEdition(season, names, true).slice(0, deals.length ? 3 : 4)
    transfers = deals.slice(0, 4 - matches.length)
  }
  const newsTerms = { dict: false, clubs: [game.clubName, ...(world?.clubs.map(c => c.name) ?? [])], people: game.roster.map(p => p.name) }
  const article = (s: Story, index: number, date = '') => `<details data-key="${esc(shared && fixed ? [active, fixed.season, fixed.round, date ? 'deal' : 'match', index].join(':') : s.title + s.detail)}">
    <summary>${esc(s.title)}</summary>
    <small class="muted">${s.byAssistant ? '绿茵周报 · 小助手撰稿 · ' : ''}${esc(s.angle)}${date ? ' · ' + esc(date) : ''}</small>${s.detail.split('\n\n').map(paragraph => `<p>${fmRich(paragraph, newsTerms)}</p>`).join('')}
    ${s.recordId && game.matchHistory.some(r => r.id === s.recordId) ? `<button class="link" data-action="open-review" data-record="${esc(s.recordId)}">查看战报</button>` : ''}
  </details>`
  return panel('足坛新闻' + (shared && fixed ? ` · 第 ${fixed.round} 轮` : ''), `<div class="news-columns"><section><h3>赛区战报</h3>${matches.map((s, i) => article(s, i)).join('') || '<p class="muted">本赛区整轮结束后刊出战报。</p>'}</section><section><h3>转会动态</h3>${transfers.map((s, i) => article(s, i, kickoffTimeLabel(s.at))).join('') || '<p class="muted">本期暂无转会新闻。</p>'}</section></div>`, { className: 'football-news', aside: selector })
}

function recentModeBadge(record: MatchRecord): string {
  const label = esc(matchModeLabel(record))
  if (record.isLeague) return tag(label, 'info')
  if (record.mode === 'cup') return tag(label, 'gold')
  return `<small class="muted">${label}</small>`
}

function recentPanel(): string {
  const records = game.matchHistory.slice(0, 5)
  const body = records.length === 0
    ? '<p class="muted pad">还没有比赛记录。</p>'
    : `<div class="rows">${records.map((record) => `<button class="row-btn result-row" data-action="open-review" data-record="${esc(record.id)}">
        ${resultPill(recordResult(record.result))}
        <span class="result-teams">${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)} <b>${record.score.home}:${record.score.away}</b> ${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}${record.shootout ? ` <small class="muted">点球 ${record.shootout.home}:${record.shootout.away}</small>` : ''}</span>
        ${recentModeBadge(record)}
      </button>`).join('')}</div>`
  return panel('最近比赛', body, { flush: true, aside: `<button class="link" data-nav="review">全部复盘 ${icon('right', 12)}</button>` })
}

function trainingPanel(): string {
  const sessions = Object.values(game.training).filter((session) => game.roster.some((player) => player.id === session.playerId)).slice(0, 4)
  const body = sessions.length === 0
    ? '<p class="muted pad">还没有进行中的培养。选一名球员，培养一张角色卡。</p>'
    : `<div class="rows">${sessions.map((session) => {
      const player = game.roster.find((item) => item.id === session.playerId)!
      const total = trainingActionsTotal(session)
      const state = session.pendingEventId ? '<span class="tag gold">待处理事件</span>' : session.completed ? '<span class="tag good">新卡</span>' : ''
      return `<button class="row-btn training-row" data-action="open-training" data-player="${esc(player.id)}">
        <span class="training-name">${esc(player.name)}</span>
        <span class="progress-mini"><i style="width:${((session.action / total) * 100).toFixed(1)}%"></i></span>
        <small class="muted num-text">${session.action}/${total}</small>
        ${state}
      </button>`
    }).join('')}</div>`
  return panel('培养进度', body, { flush: true, aside: `<button class="link" data-nav="training">培养页 ${icon('right', 12)}</button>` })
}

type InboxItem = { tone: 'bad' | 'warn' | 'info' | 'good'; icon: IconName; title: string; detail: string; attrs: string }

function inboxItems(): InboxItem[] {
  const items: InboxItem[] = []
  const check = validateLineup(game.roster, game.lineup)
  if (!check.valid) items.push({ tone: 'bad', icon: 'alert', title: '阵容不合法', detail: check.errors[0] ?? '', attrs: 'data-nav="lineup"' })
  if (game.roster.length > SQUAD_LIMIT) {
    items.push({ tone: 'bad', icon: 'alert', title: `阵容超编 ${game.roster.length} / ${SQUAD_LIMIT}`, detail: `裁掉 ${game.roster.length - SQUAD_LIMIT} 人才能进入比赛。`, attrs: 'data-nav="transfer"' })
  }
  const ffpAlertState = ffpOverviewAlert(game, isOnlineMode() ? onlineState.user?.id : undefined)
  if (ffpAlertState) {
    items.push({
      tone: ffpAlertState.severity,
      icon: 'alert',
      title: ffpAlertState.inboxTitle,
      detail: ffpAlertState.inboxDetail,
      attrs: 'data-action="go-club" data-tab="ffp"',
    })
  }
  const retiring = game.roster.filter((player) => isRetiringThisSeason(game, player))
  if (retiring.length) {
    const names = retiring.slice(0, 3).map((player) => player.name).join('、')
    items.push({
      tone: 'bad',
      icon: 'clock',
      title: `${retiring.length} 名球员宣布本赛季末退役`,
      detail: `${names}${retiring.length > 3 ? ` 等 ${retiring.length} 人` : ''} · 告别赛季，不可交易、外租或续约。`,
      attrs: 'data-nav="squad"',
    })
  }
  const offers = (game.transferOffers ?? []).filter((offer) => offer.status === 'pending')
  if (offers.length) {
    const soonest = Math.min(...offers.map((offer) => offer.expiresAt))
    items.push({ tone: 'warn', icon: 'swap', title: `收到 ${offers.length} 份转会报价`, detail: `最早的 ${countdownText(soonest - serverNow())} 后过期，不回复算拒绝。`, attrs: 'data-action="go-transfer" data-tab="offers"' })
  }
  for (const player of game.roster) {
    if (!player.unhappy || player.unhappy.until <= serverNow()) continue
    items.push({ tone: 'warn', icon: 'alert', title: `${player.name} 短暂不满`, detail: `${player.unhappy.reason}；${countdownText(player.unhappy.until - serverNow())} 内精力恢复降至 50%。`, attrs: `data-action="detail" data-player="${esc(player.id)}"` })
  }
  const inLineup = new Set([...game.lineup.starters.map((starter) => starter.playerId), ...game.lineup.bench])
  for (const id of Object.keys(game.suspensions ?? {})) {
    const player = game.roster.find((item) => item.id === id)
    if (!player) continue
    items.push({ tone: inLineup.has(id) ? 'bad' : 'warn', icon: 'flag', title: `${player.name} 停赛 ${game.suspensions![id].matches} 场`, detail: inLineup.has(id) ? '仍在比赛名单中，开赛前必须调整。' : '已不在比赛名单中。', attrs: 'data-nav="lineup"' })
  }
  for (const player of game.roster) {
    const label = injuryLabel(player)
    if (label && inLineup.has(player.id)) items.push({ tone: 'warn', icon: 'cross', title: `${player.name} 受伤`, detail: label.replace('受伤 · ', ''), attrs: 'data-nav="lineup"' })
  }
  for (const session of Object.values(game.training)) {
    const player = game.roster.find((item) => item.id === session.playerId)
    if (!player) continue
    if (session.pendingEventId) items.push({ tone: 'warn', icon: 'info', title: `${player.name}：培养事件待处理`, detail: `进度 ${session.action}/${trainingActionsTotal(session)}`, attrs: `data-action="open-training" data-player="${esc(player.id)}"` })
    else if (session.completed) items.push({ tone: 'good', icon: 'check', title: `${player.name}：培养出新球员卡`, detail: '已进入库存，去看看要不要换上。', attrs: `data-action="open-training" data-player="${esc(player.id)}"` })
  }
  const expiring = game.roster.filter((player) => player.contract && player.contract.expiresSeason <= game.season.index)
  if (expiring.length) items.push({ tone: 'warn', icon: 'coach', title: `${expiring.length} 份合同本赛季到期`, detail: expiring.slice(0, 3).map((player) => player.name).join('、'), attrs: 'data-action="go-club" data-tab="contracts"' })
  const listings = game.market?.listings.length ?? 0
  if (listings) items.push({ tone: 'info', icon: 'coin', title: `${listings} 名球员挂牌中`, detail: '下一轮结算时可能成交。', attrs: 'data-action="go-transfer" data-tab="market"' })
  if (game.world) items.push({ tone: 'info', icon: 'swap', title: '转会窗口常开', detail: '随时可参与自由球员竞拍或向 AI 球队谈判买人。', attrs: 'data-action="go-transfer" data-tab="free"' })
  return items
}

/** 转会分期欠款置顶警示条：转会预算与余额合计足够时一键还清，解除买人与竞猜限制。 */
function transferDebtArrearsAlert(): string {
  const eco = economyOf(game)
  const owed = Math.max(0, Math.round(eco.transferDebtArrears ?? 0))
  if (owed <= 0) return ''
  const avail = availableClubOperatingFunds(game)
  const tb = transferBudgetAvailable(game)
  const canPay = avail >= owed
  const fundsNote = tb > 0
    ? `可用资金 <b class="num-text">${avail.toLocaleString()}</b>（转会预算 ${tb.toLocaleString()} + 余额 ${eco.balance.toLocaleString()}）`
    : `当前余额 <b class="num-text">${eco.balance.toLocaleString()}</b>`
  return `<section class="offer-alert arrears-alert" role="alert">
    <div class="offer-alert-head">${icon('alert', 18)}<b>转会分期欠款 ${owed.toLocaleString()}：还清前限制买人、追加预算与金币竞猜</b>
      <span class="muted">${fundsNote}${canPay ? '，已足够一次还清' : `，还差 ${(owed - avail).toLocaleString()}`}</span>
      <button class="btn small primary" data-action="pay-transfer-debt-arrears" ${canPay ? '' : `disabled title="可用资金不足，还差 ${(owed - avail).toLocaleString()}"`}>一键还清分期</button></div>
  </section>`
}

/** 欠薪时总览最上面的醒目提示：欠多少、球员只发挥一半、能不能马上补发（优先使用董事会转会预算）。 */
function wageArrearsAlert(): string {
  const owed = wageArrearsOf(game)
  if (owed <= 0) return ''
  const balance = economyOf(game).balance
  const avail = availableClubOperatingFunds(game)
  const tb = transferBudgetAvailable(game)
  const canPay = avail >= owed
  const fundsLabel = tb > 0
    ? `可用资金 <b class="num-text">${avail.toLocaleString()}</b>（转会预算 ${tb.toLocaleString()} + 余额 ${balance.toLocaleString()}）`
    : `余额 <b class="num-text">${balance.toLocaleString()}</b>`
  return `<section class="offer-alert arrears-alert" role="alert">
    <div class="offer-alert-head">${icon('alert', 18)}<b>欠薪 ${owed.toLocaleString()}：球员只能发挥 ${Math.round(UNPAID_PERFORMANCE * 100)}%</b>
      <span class="muted">欠薪期间所有比赛属性减半，直到全部补发${isOnlineMode() ? '（联机按开球前 30 分钟锁定时的状态算）' : ''}</span>
      <button class="btn small danger" data-action="pay-wage-arrears" ${canPay ? '' : 'disabled'}>补发欠薪</button></div>
    <p class="arrears-detail">${fundsLabel}${canPay ? '，够一次还清。' : `，还差 <b class="num-text">${(owed - avail).toLocaleString()}</b>。卖人、接受报价可以凑钱；下次发薪时资金够也会先自动补发。`}
      <button class="link" data-action="go-transfer" data-tab="market">去卖人 ${icon('right', 12)}</button></p>
  </section>`
}

/** 收到转会报价时总览最上面的醒目提示：列出待回复的报价，点任意一条去「收到的报价」。 */
function offerAlert(): string {
  const offers = (game.transferOffers ?? []).filter((offer) => offer.status === 'pending').sort((a, b) => a.expiresAt - b.expiresAt)
  if (!offers.length) return ''
  const shown = offers.slice(0, 3)
  const rows = shown.map((offer) => {
    const totalVal = offer.amount + (offer.swapPlayer?.value ?? 0)
    const premium = offer.value > 0 ? totalVal / offer.value - 1 : 0
    return `<button class="offer-alert-row" data-action="go-transfer" data-tab="offers">
      <b>${esc(offer.clubName)}</b>${offer.swapPlayer ? `<span>提出互换</span><b>${esc(offer.swapPlayer.playerName)}(${esc(offer.swapPlayer.position)})</b>${offer.amount > 0 ? `<span>+ 现金</span><b class="num-text">${offer.amount.toLocaleString()}</b>` : ''}` : `<span>出价</span><b class="num-text">${offer.amount.toLocaleString()}</b>`}<span>求购</span><b>${esc(offer.playerName)}</b>
      <span class="${premium >= 0 ? 'up' : 'down'} num-text">${premium >= 0 ? '+' : ''}${Math.round(premium * 100)}%</span>
      ${isHighOffer(offer) ? tag('高价：拒绝他会不满', 'gold') : ''}
      <span class="offer-alert-time muted">剩余 <span class="countdown" data-countdown-end="${offer.expiresAt}">${countdownText(offer.expiresAt - serverNow())}</span></span>
    </button>`
  }).join('')
  return `<section class="offer-alert" role="alert">
    <div class="offer-alert-head">${icon('swap', 18)}<b>收到 ${offers.length} 份转会报价</b><span class="muted">过期不回复算拒绝</span>
      <button class="btn small danger" data-action="go-transfer" data-tab="offers">去处理 ${icon('right', 12)}</button></div>
    <div class="offer-alert-list">${rows}${offers.length > shown.length ? `<span class="muted small">还有 ${offers.length - shown.length} 份…</span>` : ''}</div>
  </section>`
}

function inboxPanel(): string {
  const items = inboxItems()
  return panel('待办事项', items.length === 0
    ? emptyState('一切就绪。')
    : `<div class="rows inbox">${items.slice(0, 7).map((item) => `<button class="row-btn msg msg-${item.tone}" ${item.attrs}>
        ${icon(item.icon, 15)}
        <span class="msg-text"><b>${esc(item.title)}</b><small>${fmRich(item.detail, { people: game.roster.map(p => p.name) })}</small></span>
      </button>`).join('')}</div>`, { flush: true, aside: items.length ? `<span class="muted">${items.length}</span>` : '' })
}

function lineupPanel(): string {
  const formation = FORMATIONS[game.lineup.formationId]
  const look = clubLook(PLAYER_TEAM_ID)
  const tokens = formation?.slots.map((slot) => {
    const starter = game.lineup.starters.find((item) => item.slotId === slot.id)
    const player = starter ? game.roster.find((item) => item.id === starter.playerId) : undefined
    const { left, top } = boardSpot(slot.x, slot.y)
    return `<div class="mini-token" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%"><i style="background:${esc(look.color)}"></i><span>${esc(player ? shortName(player.name) : slot.label)}</span></div>`
  }).join('') ?? ''
  const starters = game.lineup.starters.map((starter) => game.roster.find((item) => item.id === starter.playerId)).filter((item) => !!item)
  const averageCA = starters.length ? starters.reduce((sum, player) => sum + playerCA(player), 0) / starters.length : 0
  const condition = starters.length ? starters.reduce((sum, player) => sum + (player.condition ?? 100), 0) / starters.length : 0
  return panel(`首发 · ${esc(game.lineup.formationId)}`, `<div class="home-lineup">
      <div class="board mini">${boardMarkings()}${tokens}</div>
      <div class="home-lineup-stats">
        <div><span class="muted small">平均 CA</span>${caHeat(averageCA)}</div>
        <div><span class="muted small">平均体能</span>${meter(condition)}</div>
      </div>
    </div>`, { aside: `<button class="link" data-nav="lineup">调整 ${icon('right', 12)}</button>` })
}

/** 休赛期或开季前 6 轮的董事会目标提示条：直达「俱乐部 → 董事会」。 */
function boardAlert(): string {
  const board = ensureBoard(game)
  syncBoardLockState(game)
  if (game.season.finished) {
    if (!board.offseasonPreview) refreshOffseasonBoardPreview(game)
    const prev = board.offseasonPreview
    if (!prev) return ''
    if (!prev.confirmed) {
      const isD1Playoff = prev.projectedTier === 'division1'
      const promoTier = isD1Playoff ? 'champions' : 'division1'
      const stayTier = prev.projectedTier
      const promoShort = isD1Playoff ? '升冠联' : '升精英'
      const stayShort = isD1Playoff ? '留精英' : '留先锋'
      const eventName = isD1Playoff ? '精英升级附加赛' : '升级杯'
      const promoText = board.pendingChoicesByTier?.[promoTier] ? BOARD_AMBITION_META[board.pendingChoicesByTier[promoTier]!].label : '默认基准档'
      const stayText = board.pendingChoicesByTier?.[stayTier] ? BOARD_AMBITION_META[board.pendingChoicesByTier[stayTier]!].label : '默认基准档'
      return `<section class="offer-alert board-alert" role="status">
        <div class="offer-alert-head">${icon('flag', 18)}<b>${eventName}激战中 · 可提前为「${promoShort} / ${stayShort}」分别预选第 ${prev.nextSeasonIndex} 赛季目标</b>
          <span class="muted">若${promoShort}：${esc(promoText)} · 若${stayShort}：${esc(stayText)}（换季按最终结果自动生效）</span>
          <button class="btn small primary" data-action="go-club" data-tab="board">预选两套方案 ${icon('right', 12)}</button></div>
      </section>`
    }
    const picked = board.pendingChoice ? BOARD_AMBITION_META[board.pendingChoice].label : '尚未选定（默认基准档）'
    return `<section class="offer-alert board-alert" role="status">
      <div class="offer-alert-head">${icon('flag', 18)}<b>董事会已发布第 ${prev.nextSeasonIndex} 赛季目标方案（${esc(worldTierLabel(prev.projectedTier))}）</b>
        <span class="muted">当前预选：${esc(picked)} · 换季时将按档位独立发放转会预算与设施预算</span>
        <button class="btn small primary" data-action="go-club" data-tab="board">前往选择目标 ${icon('right', 12)}</button></div>
    </section>`
  }
  if (canSwitchCurrentBoardAmbition(game) && board.current) {
    const m = board.current
    const shiftText = m.previewTargetBeforeRoll
      ? `换季分完组后目标由前 ${m.previewTargetBeforeRoll.leagueTarget} 名调整为前 ${m.leagueTarget} 名，请在第 ${BOARD_CHOICE_MAX_ROUND} 轮结束前核对或改选档位`
      : isBoardWageCapReplacedByFfp(game)
        ? `第 ${BOARD_CHOICE_MAX_ROUND} 轮结束前可切换档位，FFP 软帽不随档位变化`
        : `第 ${BOARD_CHOICE_MAX_ROUND} 轮结束前可切换档位，并可用滑块调节转会预算与工资帽`
    return `<section class="offer-alert board-alert" role="status">
      <div class="offer-alert-head">${icon('flag', 18)}<b>第 ${m.seasonIndex} 赛季董事会目标待确认（当前：${esc(BOARD_AMBITION_META[m.ambition].label)} · 联赛前 ${m.leagueTarget} 名）</b>
        <span class="muted">${shiftText}</span>
        <button class="btn small primary" data-action="go-club" data-tab="board">查看董事会 ${icon('right', 12)}</button></div>
    </section>`
  }
  return ''
}

function retirementAlert(): string {
  const retiring = game.roster.filter((player) => isRetiringThisSeason(game, player))
  if (!retiring.length) return ''
  const names = retiring.slice(0, 4).map((player) => `${player.name}（${player.age ?? 35}岁）`).join('、')
  const extra = retiring.length > 4 ? ` 等 ${retiring.length} 人` : ''
  return `<section class="offer-alert retire-alert" role="status">
    <div class="offer-alert-head">${icon('clock', 18)}<b>告别赛季通知 · 本赛季共有 ${retiring.length} 名一线队球员将在赛季末退役</b>
      <span class="muted">${esc(names + extra)} · 已退出转会市场，本赛季内不可出售、外租、解约或续约。</span>
      <button class="btn small" data-nav="squad">查看阵容 ${icon('right', 12)}</button>
      <button class="btn small ghost" data-action="go-club" data-tab="contracts">合同总览 ${icon('right', 12)}</button></div>
  </section>`
}

function achievementAlert(): string {
  const summary = achievementSummary(game)
  if (summary.claimable <= 0) return ''
  const rewards = pendingAchievementRewards(summary)
  return `<section class="offer-alert ach-alert" role="status">
    <div class="offer-alert-head">${icon('star', 18)}<b>有 ${summary.claimable} 项俱乐部成就已完成待领取</b>
      <span class="muted">可领取：${esc(rewards.join(' · '))}</span>
      <button class="btn small primary" data-action="claim-achievement-all">一键领取</button>
      <button class="btn small ghost" data-nav="achievements">查看成就 ${icon('right', 12)}</button></div>
  </section>`
}

/** FFP 注册与薪资帽异常/开季前 6 轮窗口提示：直达「俱乐部 → FFP 薪资帽」。 */
function ffpAlert(): string {
  const alert = ffpOverviewAlert(game, isOnlineMode() ? onlineState.user?.id : undefined)
  if (!alert) return ''
  const bad = alert.severity === 'bad'
  const lineupBtn = alert.unregisteredInLineup.length > 0
    ? `<button class="btn small" data-nav="lineup">调整阵容 ${icon('right', 12)}</button>`
    : ''
  const ffpBtn = `<button class="btn small ${bad ? 'danger' : 'primary'}" data-action="go-club" data-tab="ffp">前往 FFP 注册 ${icon('right', 12)}</button>`
  return `<section class="offer-alert ${bad ? 'arrears-alert ffp-alert-bad' : 'ffp-alert-warn'}" role="${bad ? 'alert' : 'status'}">
    <div class="offer-alert-head">${icon('alert', 18)}<b>${esc(alert.title)}</b>
      <span class="muted">${fmRich(alert.detail)}</span>
      <span class="ffp-alert-actions">${lineupBtn}${ffpBtn}</span></div>
  </section>`
}

function schedulePollCollapseKey(pollId: string): string {
  return `fm-poll-collapsed:${pollId}:${onlineState.user?.id ?? 'guest'}`
}

export function readPollCollapsedPreference(pollId: string): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(schedulePollCollapseKey(pollId)) === '1'
  } catch {
    return false
  }
}

export function writePollCollapsedPreference(pollId: string, collapsed: boolean): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (collapsed) localStorage.setItem(schedulePollCollapseKey(pollId), '1')
    else localStorage.removeItem(schedulePollCollapseKey(pollId))
  } catch {
    // 忽略浏览器隐私模式存储限制
  }
}

export function syncPollDraftState(poll: PollClientView): { selected: SchedulePollOptionId | null; comment: string; collapsed: boolean } {
  const draftKey = `${poll.pollId}:${onlineState.user?.id ?? 'guest'}`
  if (ui.pollDraftPollId !== draftKey) {
    ui.pollDraftPollId = draftKey
    ui.pollSelectedOption = poll.myVote?.optionId ?? null
    ui.pollCommentDraft = poll.myVote?.comment ?? ''
    ui.pollError = ''
    ui.pollCollapsed = poll.myVote ? readPollCollapsedPreference(poll.pollId) : false
  }
  const collapsed = ui.pollCollapsed ?? false
  return {
    selected: ui.pollSelectedOption,
    comment: ui.pollCommentDraft,
    collapsed,
  }
}

/** 总览 48 小时赛程节奏调查问卷卡片（仅联机有效期内显示）。 */
export function schedulePollCard(): string {
  if (!isOnlineMode() || !onlineState.poll) return ''
  const poll = onlineState.poll
  const t = serverNow()
  if (t >= poll.displayUntil) return ''
  const { selected, comment, collapsed } = syncPollDraftState(poll)
  const isOpen = poll.isOpen && t < poll.closesAt
  const myVote = poll.myVote
  const showResults = !isOpen || Boolean(myVote) || poll.resultsVisible
  const remainingText = isOpen ? `剩余 ${formatPollCountdown(poll.closesAt - t)}` : '投票已截止'
  const myOption = myVote ? poll.options.find((item) => item.id === myVote.optionId) : undefined

  if (myVote && collapsed) {
    return `<section class="offer-alert poll-card poll-collapsed" role="region" aria-label="${esc(poll.title)}" data-key="poll-${esc(poll.pollId)}-collapsed">
      <div class="offer-alert-head poll-head">
        ${icon('flag', 18)}
        <b>${esc(poll.title)}</b>
        <span class="tag good">已投票：${esc(myOption?.label ?? myVote.optionId)}</span>
        <span class="muted">${isOpen ? `<span data-poll-countdown-end="${poll.closesAt}">${esc(remainingText)}</span>` : '已截止'} · 已有 ${poll.totalVotes} 人参与</span>
        <button type="button" class="btn small ghost" data-action="poll-toggle-collapse">${isOpen ? '查看/修改' : '展开结果'}</button>
      </div>
    </section>`
  }

  const normalizedDraft = normalizePollComment(comment)
  const needsComment = selected === 'other'
  const commentValid = !needsComment || normalizedDraft.length >= POLL_COMMENT_MIN_LENGTH_OTHER
  const unchanged = Boolean(
    myVote
    && selected === myVote.optionId
    && normalizedDraft === (myVote.comment ?? ''),
  )
  const canSubmit = isOpen && !ui.pollSubmitting && selected !== null && commentValid && !unchanged

  const optionsHtml = poll.options.map((opt) => {
    const count = poll.counts[opt.id] ?? 0
    const pct = poll.totalVotes > 0 ? Math.round((count / poll.totalVotes) * 100) : 0
    const isPicked = selected === opt.id
    const isMySaved = myVote?.optionId === opt.id
    return `<button type="button" class="poll-option${isPicked ? ' is-selected' : ''}${isMySaved ? ' is-mine' : ''}" data-action="poll-select" data-poll-option="${esc(opt.id)}" aria-pressed="${isPicked}" ${isOpen ? '' : 'disabled'}>
      <div class="poll-opt-top">
        <span class="poll-radio" aria-hidden="true"><i></i></span>
        <span class="poll-opt-title">${esc(opt.label)}</span>
        ${isMySaved ? '<span class="tag good">我的选择</span>' : ''}
        ${showResults ? `<span class="poll-opt-stat num-text">${count} 票 · ${pct}%</span>` : ''}
      </div>
      <p class="poll-opt-desc">${esc(opt.description)}</p>
      ${showResults ? `<span class="poll-bar"><i style="width:${pct}%"></i></span>` : ''}
    </button>`
  }).join('')

  const commentBox = isOpen && needsComment
    ? `<div class="poll-comment-box" data-key="poll-comment-wrap">
        <label class="poll-comment-label" for="poll-comment-input">
          <span>填写您的赛程建议（必填，${POLL_COMMENT_MIN_LENGTH_OTHER}–${POLL_COMMENT_MAX_LENGTH} 字）</span>
          <small class="muted num-text" data-poll-char-count>${normalizedDraft.length}/${POLL_COMMENT_MAX_LENGTH}</small>
        </label>
        <textarea id="poll-comment-input" class="poll-comment-input" rows="2" maxlength="${POLL_COMMENT_MAX_LENGTH}" placeholder="例如：希望保留 10:00 / 16:00 / 22:00 每天 3 轮，或周末加场等建议…" data-key="poll-comment-input">${esc(comment)}</textarea>
      </div>`
    : ''

  const savedCommentPreview = myVote?.optionId === 'other' && myVote.comment
    ? `<p class="poll-saved-note muted small">已提交的补充意见：「${esc(myVote.comment)}」</p>`
    : ''

  const submitLabel = ui.pollSubmitting
    ? '提交中…'
    : myVote
      ? (unchanged ? '已提交当前选择' : '更新投票')
      : '提交投票'

  return `<section class="offer-alert poll-card${isOpen ? '' : ' is-closed'}" role="region" aria-label="${esc(poll.title)}" data-key="poll-${esc(poll.pollId)}">
    <div class="offer-alert-head poll-head">
      ${icon('flag', 18)}
      <b>${esc(poll.title)}</b>
      <span class="tag ${isOpen ? 'info' : ''}">${isOpen ? `<span data-poll-countdown-end="${poll.closesAt}">${esc(remainingText)}</span>` : '已截止'}</span>
      <span class="muted">已有 <b class="num-text">${poll.totalVotes}</b> 位教练参与${showResults ? (myVote ? (isOpen ? ' · 可随时修改至截止' : ' · 感谢参与') : '') : ' · 投票后可查看当前结果'}</span>
      ${myVote ? `<button type="button" class="btn small ghost" data-action="poll-toggle-collapse">收起</button>` : ''}
    </div>
    <p class="poll-desc muted">${esc(poll.description)}</p>
    <div class="poll-options" role="radiogroup" aria-label="${esc(poll.title)}">${optionsHtml}</div>
    ${commentBox}
    ${savedCommentPreview}
    ${ui.pollError ? `<p class="poll-error" role="alert">${esc(ui.pollError)}</p>` : ''}
    ${isOpen ? `<div class="poll-actions">
      <button type="button" class="btn primary small" data-action="poll-submit" ${canSubmit ? '' : 'disabled'}>${submitLabel}</button>
      ${myVote ? '<span class="muted small">已记录您的意向，截止前修改选项后点击「更新投票」即可覆盖。</span>' : '<span class="muted small">请先点选上方任意一项，点击「提交投票」后即可查看当前实时投票结果。</span>'}
    </div>` : '<p class="muted small">48 小时意见收集已结束，以上为本次最终统计结果。</p>'}
  </section>`
}

function sponsorBountyStrip(): string {
  return renderSponsorBountyStrip(game)
}

export function renderHome(): string {
  const look = clubLook(PLAYER_TEAM_ID)
  return `
    ${pageHead({
      lead: `<span class="kit-show-lead">${crest(look, 52)}${miniJersey({ color: look.color, kit: look, name: look.name }, 'home-lead')}</span>`,
      kicker: `第 ${game.season.index} 赛季 · ${esc(divisionText())}`,
      title: styledClubName(PLAYER_TEAM_ID, game.clubName, true),
      actions: `<button type="button" class="btn" data-nav="guide">${icon('guide', 16)} 游戏指南</button>`,
      banner: assetUrl('assets/banners/banner-home-matchday.webp'),
      bannerPosition: '78% 58%',
      accent: look.color,
    })}
    ${wageArrearsAlert()}
    ${transferDebtArrearsAlert()}
    ${ffpAlert()}
    ${retirementAlert()}
    ${offerAlert()}
    ${renderPendingSatisfactionBanner()}
    ${boardAlert()}
    ${achievementAlert()}
    ${renderHomePredictionStrip()}
    ${sponsorBountyStrip()}
    ${schedulePollCard()}
    <div class="dash">
      ${nextMatchPanel()}
      ${clubStatusPanel()}
      ${newsPanel()}
      ${tablePanel()}
      <div class="dash-col span-4">${recentPanel()}${trainingPanel()}</div>
      <div class="dash-col span-4">${inboxPanel()}${lineupPanel()}</div>
    </div>
  `
}
