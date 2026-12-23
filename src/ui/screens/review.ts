import type { CommentaryEntry, MatchLogEntry, MatchRecord } from '../../game/types.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { displayClock } from '../../game/match/time.ts'
import { tacticCommentaryText, type CommentaryTeamNames } from '../../game/match/commentary.ts'
import { shotPositionText } from '../../game/match/shooting.ts'
import { formatPlayerMatchDetailLine } from '../../game/match/performance.ts'
import { buildAssistantDiagnosisForGame, buildMatchPlayerSummaries, buildReview, extractMatchHighlights, type MatchPlayerRatingsSummary, type MatchPlayerSummary } from '../../game/review.ts'
import { PLAYER_TEAM_ID } from '../../game/season.ts'
import { RATING_STOPS, bookTitle, clubLook, clubName, compareRow, crest, distinctKit, emptyState, heatLegend, icon, matchPositionBadge, matchRatingBadge, pageHead, panel, recordResult, resultPill, staffAvatar, styledClubName, tag } from '../components.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { isStyleImprintMatch, styleImprintRoute } from '../../game/style-imprint.ts'
import { styleImprintGainText } from '../style-imprint-view.ts'
import { clockText, esc, matchModeLabel, matchSeasonCupId, seasonCupRoundLabel, skillName } from '../format.ts'
import { tipAttrs } from '../tooltip.ts'
import { fmRich } from '../fm-text.ts'
import { game, replay, resetReplay, ui } from '../state.ts'
import { hasReplay2D, renderReplay2D } from '../replay-2d.ts'
import { officialEnvironmentHint, officialEnvironmentSummary, officialWindFromText, officialWindTowardText } from '../../game/match/official-environment.ts'

export function eventTypeLabel(type: string): string {
  const labels: Record<string, string> = { goal: '进球', shot: '射门', save: '扑救', block: '封堵', foul: '犯规', pass: '传球', dribble: '盘带', tackle: '抢断', contest: '争夺', setpiece: '定位球', penalty: '点球', kickoff: '开球', half: '半场', full: '终场', sub: '换人', injury: '受伤', tactic: '战术', shout: '喊话', miss: '偏出', info: '信息' }
  return labels[type] ?? type
}

function failureLabel(reason: string): string {
  return { unrecognized: '视野不足 / 没识别线路', misjudged: '选择错误', position_timing: '跑位与时机', execution: '执行失败' }[reason] ?? reason
}

function ratingText(ratings: Record<string, number>): string {
  const labels: Record<string, string> = { a: 'A', d: 'D', c: 'C', p0: 'p0', deviation: '跑位偏差', block: '封堵', onTarget: '射正', goalGiven: '射正后进球', finish: '终结', gk: '门将' }
  return `评分 ${Object.entries(ratings).map(([key, value]) => `${labels[key] ?? key} ${value.toFixed(2)}`).join(' · ')}`
}

function probabilityText(probs: Record<string, number>): string {
  const labels: Record<string, string> = { success: '成功', intercepted: '拦截', out: '出界', loose: '争夺', block: '封堵', off: '偏出', save: '扑救', goal: '进球', tackle: '夺球', foul: '犯规', miss: '罚失', draw: '平' }
  return Object.entries(probs).map(([key, value]) => `${labels[key] ?? key} ${(value * 100).toFixed(0)}%`).join(' / ')
}

/** 解说文本的着色名单：队名 + 双方球员名（可缺省）。 */
export type CommentaryNames = CommentaryTeamNames & { people?: readonly string[] }

function commentaryHtml(text: string, names?: CommentaryNames): string {
  return fmRich(text, { dict: false, people: names?.people, clubs: names ? [names.homeName, names.awayName] : undefined })
}

export function renderCommentary(entry: CommentaryEntry, durationSeconds = 600, names?: CommentaryNames): string {
  const shootout = entry.shootoutScore ? ` · 点球 ${entry.shootoutScore.home}:${entry.shootoutScore.away}` : ''
  return `<div class="event-line ${esc(entry.type)}"><span class="clock">${clockText(displayClock(entry.clock, durationSeconds))}</span><span class="type">${esc(eventTypeLabel(entry.type))}</span><p>${commentaryHtml(tacticCommentaryText(entry, names), names)} <small>${entry.score.home}:${entry.score.away}${shootout}</small></p></div>`
}

export function renderEvent(entry: MatchLogEntry, durationSeconds = 600, names?: CommentaryNames): string {
  const chance = entry.shotChance ? ` <small class="tag">${esc(entry.shotChance.label)} · 保底 ${(entry.shotChance.floor * 100).toFixed(0)}%</small>` : ['shot', 'goal', 'save', 'block', 'miss'].includes(entry.type) ? ' <small class="tag">旧版未记录机会类型</small>' : ''
  const probs = entry.probabilities ? ` <small>${probabilityText(entry.probabilities)}</small>` : ''
  const ratings = entry.ratings ? ` <small class="ratings">${ratingText(entry.ratings)}</small>` : ''
  const skill = entry.skill ? ` <small class="tag" ${tipAttrs(skillName(entry.skill.id), `${skillEffectText(entry.skill.id)}（银级数值）`)}>${esc(skillName(entry.skill.id))}${entry.skill.condition ? ' 生效' : ' 未满足'}</small>` : ''
  return `<div class="event-line ${esc(entry.type)}"><span class="clock">${clockText(displayClock(entry.clock, durationSeconds))}</span><span class="type">${esc(eventTypeLabel(entry.type))}</span><p>${commentaryHtml(tacticCommentaryText(entry, names), names)}${chance}${probs}${ratings}${skill}</p></div>`
}

function recordKits(record: MatchRecord): string {
  const home = clubLook(record.homeId).color
  const protectHome = record.homeId === PLAYER_TEAM_ID
  const away = clubLook(record.awayId).color
  const homeKit = protectHome ? home : distinctKit(home, away)
  const awayKit = protectHome ? distinctKit(away, home) : away
  return `--home:${esc(homeKit)};--away:${esc(awayKit)}`
}

const KEY_TEXT_EVENT_TYPES = new Set<string>(['goal', 'penalty', 'save', 'shot', 'miss', 'block', 'sub', 'tactic', 'injury', 'half', 'full'])

function isKeyCommentaryEntry(entry: CommentaryEntry | MatchLogEntry): boolean {
  if ('card' in entry && entry.card === 'red') return true
  if (entry.type === 'foul') return entry.text.includes('红牌') || entry.text.includes('点球')
  return KEY_TEXT_EVENT_TYPES.has(entry.type)
}

function renderReplay(record: MatchRecord): string {
  if (record.detailDeferred) {
    return panel('文字播放器', '<p class="muted pad">正在按需加载完整文字解说与复盘明细…</p>', { className: 'replay-panel' })
  }
  const duration = record.durationSeconds ?? 600
  const entries = record.commentary
  const count = entries?.length ?? record.keyEvents.length
  const shown = entries?.slice(0, replay.index)
  const last = shown?.at(-1)
  const highlights = !hasReplay2D(record) ? extractMatchHighlights(record) : []
  const names: CommentaryNames = { homeName: record.homeName, awayName: record.awayName, people: record.playerStats?.map(p => p.name) }
  const drawerShown = replay.drawerOpen || replay.index >= count

  const textQuickBar = highlights.length > 0
    ? `<div class="rp-hl-section">
        <div class="rp-hl-head">
          <button type="button" class="btn small ghost rp-hl-toggle" data-action="replay-drawer" aria-expanded="${drawerShown}">
            <span>${drawerShown ? '收起关键镜头' : `关键镜头速跳 (${highlights.length})`}</span>
          </button>
          <span class="muted small">点击胶囊直接推进文字解说到对应回合</span>
        </div>
        ${drawerShown ? `<div class="rp-hl-chips" role="list" aria-label="关键镜头列表">${highlights.map((h) => `<button type="button" class="hl-chip kind-${h.kind} ${h.isOwn ? 'is-own' : 'is-opp'}" data-action="replay-jump" data-clock="${h.clock}" title="${esc(h.detail)}"><span class="hl-chip-badge">${esc(h.badge)}</span><span>${esc(h.shortLabel)}</span></button>`).join('')}</div>` : ''}
      </div>`
    : ''

  const renderedLines = entries
    ? shown!
        .filter((e) => !replay.highlightsOnly || isKeyCommentaryEntry(e))
        .slice()
        .reverse()
        .map((entry) => renderCommentary(entry, duration, names))
        .join('')
    : record.keyEvents
        .slice(0, replay.index)
        .filter((e) => !replay.highlightsOnly || isKeyCommentaryEntry(e))
        .reverse()
        .map((entry) => renderEvent(entry, duration, names))
        .join('')

  return panel('文字播放器', `
    <div class="replay-score">
      <span class="replay-team">${crest(clubLook(record.homeId), 30)}<b>${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)}</b></span>
      <b class="replay-digits">${entries ? (last ? `${last.score.home} : ${last.score.away}` : '0 : 0') : '— : —'}</b>
      <span class="replay-team away"><b>${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}</b>${crest(clubLook(record.awayId), 30)}</span>
      ${last?.shootoutScore ? `<small class="replay-shootout">点球 ${last.shootoutScore.home} : ${last.shootoutScore.away}</small>` : ''}
    </div>
    <div class="replay-controls">
      <button class="btn primary" data-action="replay-toggle" ${count === 0 || replay.index >= count ? 'disabled' : ''}>${replay.playing ? `${icon('pause', 14)}暂停` : `${icon('play', 14)}开始 / 继续`}</button>
      <button class="btn ${replay.highlightsOnly ? 'active hl-mode-btn' : ''}" data-action="replay-highlights" title="折叠普通中场倒脚，只保留射门、进球、红牌与战术调整">只看关键镜头</button>
      ${!hasReplay2D(record) ? `<button class="btn hl3d-entry-btn" data-action="open-highlight-3d" data-record="${esc(record.id)}" title="按射门坐标与落点合成半场 3D 进球与扑救特写">🎬 3D 高光剧场</button>` : ''}
      <button class="btn" data-action="replay-reset">重新播放</button>
      <button class="btn" data-action="replay-speed">${replay.speed}×</button>
      <span class="muted small">${entries ? '按比赛时钟逐条播放；比分随事件更新。' : '旧记录只有关键事件，历史比分不可用。'}</span>
    </div>
    ${textQuickBar}
    <div class="event-log commentary-log">${renderedLines}${replay.index === 0 ? '<p class="muted pad">点击开始播放，或直接点关键镜头速跳。</p>' : replay.index > 0 && !renderedLines ? '<p class="muted pad">当前时段暂无关键射门或进球事件。</p>' : ''}</div>
  `, { className: 'replay-panel', aside: `<span class="muted small">${replay.index} / ${count}</span>` })
}

function renderAssistantDiagnosis(record: MatchRecord): string {
  if (record.detailDeferred) return ''
  const list = buildAssistantDiagnosisForGame(record, game)
  if (list.length === 0) return ''
  const cards = list.map((item, idx) => {
    const toneTag = item.tone === 'bad' ? 'bad' : item.tone === 'warn' ? 'warn' : 'good'
    return `<div class="diag-card tone-${item.tone}">
      <div class="diag-card-head">
        <span class="diag-step">0${idx + 1}</span>
        ${tag(esc(item.tag), toneTag)}
      </div>
      <b class="diag-title">${esc(item.title)}</b>
      <p class="diag-detail">${fmRich(item.detail, { people: record.playerStats?.map(p => p.name), clubs: [record.homeName, record.awayName] })}</p>
      ${item.cta ? `<div class="diag-cta"><button type="button" class="btn small ghost" data-nav="${item.cta.nav}">${esc(item.cta.label)} ${icon('right', 12)}</button></div>` : ''}
    </div>`
  }).join('')

  return `<section class="panel assistant-diagnosis-panel">
    <header class="panel-head">
      <div class="diag-lead">
        ${staffAvatar('youth-director', 38, '首席助教')}
        <div>
          <h2>首席助教 · 三句话战术诊断</h2>
          <p class="hint">综合本场预期进球（xG）、机会质量、传控盲区、主力体能与技能兑现自动提炼</p>
        </div>
      </div>
    </header>
    <div class="panel-body">
      <div class="diag-grid">${cards}</div>
    </div>
  </section>`
}

// S6 暂屏蔽像素动画回放入口，保留底层模块待后续版本启用。
export const pixelEnabled = () => false

function pixelButton(record: MatchRecord, index?: number) {
  if (!pixelEnabled()) return ''
  const attr = index === undefined ? '' : `data-goal-index="${index}"`
  return `<button type="button" class="btn small ghost" data-action="open-pixel-replay" data-record="${esc(record.id)}" ${attr}>${index === undefined ? '像素高光' : '像素动画'}</button>`
}

function renderGoals(record: MatchRecord): string {
  const duration = record.durationSeconds ?? 600
  const body = { left: '左脚', right: '右脚', head: '头球' }
  const technique = { power: '力量', placed: '推射', header: '头球' }
  const situation = { open: '运动战', penalty: '点球', free_kick: '任意球' }
  const target = { top_left: '左上', top_center: '中上', top_right: '右上', bottom_left: '左下', bottom_center: '中下', bottom_right: '右下' }
  const rows = record.goalDetails?.map((goal, idx) => `<tr>
      <td class="num">${clockText(displayClock(goal.clock, duration))}</td>
      <td class="dim">${goal.half === 1 ? '上半场' : '下半场'}</td>
      <td><b>${esc(goal.playerName)}</b></td>
      <td class="dim">${goal.side === 'home' ? '主队' : '客队'}</td>
      <td class="dim">${esc(shotPositionText(goal))} (${goal.origin.x.toFixed(1)}, ${goal.origin.y.toFixed(1)}) · ${goal.distance.toFixed(1)} 米</td>
      <td class="dim">${body[goal.bodyPart]}${goal.technique === 'header' ? '' : ` · ${technique[goal.technique]}`} · ${situation[goal.situation]}${goal.chance ? ` · ${esc(goal.chance)}` : ' · 旧版未记录机会'} · 落点 ${target[goal.target]}</td>
      <td class="num"><div class="goal-3d-actions">${pixelButton(record, idx)}<button type="button" class="btn small ghost" data-action="open-highlight-3d" data-record="${esc(record.id)}" data-goal-index="${idx}" title="在 3D 球场特写重演此粒进球">🎬 3D 重演</button><button type="button" class="btn small ghost" data-action="chat-share-goal" data-record="${esc(record.id)}" data-goal-index="${idx}" title="将这粒进球的 3D 动画分享到全服聊天">💬 分享</button></div></td>
    </tr>`).join('')
  return panel('进球详情', rows
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th class="num">时间</th><th>半场</th><th>球员</th><th>球队</th><th>位置 · 距离</th><th>方式</th><th class="num">${pixelEnabled() ? '重演与分享' : '3D 特写'}</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p class="muted pad">暂无记录。</p>', { flush: true, aside: '<span class="muted small">落点为进攻视角 · 可逐球 3D 重演</span>' })
}

export function renderStyleImprintGains(record: MatchRecord): string {
  const gains = record.styleImprintGains
  if (!gains?.length || !isStyleImprintMatch(record)) return ''
  const rows = gains.map(gain => {
    const { gained, detail, progress, promoted } = styleImprintGainText(gain)
    return `<div class="row-line"><span><b>${esc(gain.name)}</b> · 《${styleImprintRoute(gain.id).name}》 ${promoted ? tag(promoted === 'rainbow' ? '晋升彩色' : '晋升金色', promoted === 'rainbow' ? 'skill-rainbow' : 'gold') : ''}<small class="muted"> +${gained} XP：${detail}｜进度 ${progress}</small></span></div>`
  }).join('')
  return panel('风格烙印进度', `<div class="rows">${rows}</div>`, { flush: true })
}

function renderBookDrops(record: MatchRecord): string {
  if (!record.isLeague || !record.bookDrops) return ''
  const playerSide = record.awayId === PLAYER_TEAM_ID ? 'away' : 'home'
  const rows = record.bookDrops.map((drop) => `<div class="row-line"><span>${bookTitle(skillName(drop.id), drop.tier)} <small class="muted">来自${drop.side === playerSide ? '我方' : '对方'} ${esc(drop.playerName)} · 上场 ${drop.minutes} 分钟</small></span></div>`).join('')
  return panel(`赛后技能书掉落 <small>${record.bookDrops.length}</small>`, rows
    ? `<div class="rows">${rows}</div><div class="btn-row pad"><button class="btn small" data-nav="training">去培养配置技能卡 ${icon('right', 12)}</button></div>`
    : '<p class="muted pad">本场没有掉落新的技能书。场上球员每人按上场时间有约 5% 概率掉落其一项未收集技能。</p>', { flush: true, className: 'book-slot-panel' })
}

function reviewCompetitionLabel(record: MatchRecord): string {
  const name = matchModeLabel(record)
  const cupId = matchSeasonCupId(record)
  if (!cupId) {
    if (record.isLeague && record.seasonIndex) return `第 ${record.seasonIndex} 赛季 · ${name}`
    return name
  }

  const world = game.world
  const current = world?.seasonCups
  const schedule = current?.seasonIndex === record.seasonIndex ? current
    : world?.seasonCupHistory?.find(season => season.seasonIndex === record.seasonIndex)
  const cup = schedule?.cups.find(item => item.id === cupId)
  const round = cup?.rounds.find(item => item.fixtures.some(fixture => fixture.played && (fixture.id === record.cupFixtureId || fixture.matchId === record.id)))
  const roundLabel = cup && round ? seasonCupRoundLabel(cup, round) : record.round ? `第 ${record.round} 轮` : ''
  return [name, record.seasonIndex ? `第 ${record.seasonIndex} 赛季` : '', roundLabel].filter(Boolean).join(' · ')
}

function renderPlayerRatingRow(item: MatchPlayerSummary, playerSide: 'home' | 'away'): string {
  const detailTitle = `${item.name}${item.rating !== undefined ? ` · 评分 ${item.rating.toFixed(1)}` : ''}`
  const cardMark = (item.stats.redCards ?? 0) > 0
    ? '<span class="mark red">红</span>'
    : (item.stats.yellowCards ?? 0) > 0
      ? '<span class="mark yellow">黄</span>'
      : ''
  return `<div class="pr-row${item.mvp ? ' is-mvp' : ''}${item.side === playerSide ? ' is-own' : ''}" ${tipAttrs(detailTitle, formatPlayerMatchDetailLine(item.stats))}>
    <div class="pr-rating">${matchRatingBadge(item.rating, { mvp: item.mvp })}</div>
    <div class="pr-main">
      <div class="pr-head">
        ${matchPositionBadge(item.position)}
        ${item.number !== undefined ? `<span class="pr-num">#${item.number}</span>` : ''}
        <b class="pr-name">${esc(item.name)}</b>
        ${item.mvp ? '<span class="tag gold pr-mvp-tag">MVP</span>' : ''}
        ${item.subbedOn ? '<span class="pr-sub-tag" title="替补登场">替补</span>' : ''}
        ${cardMark}
        <span class="pr-min">${item.minutes}'</span>
      </div>
      <div class="pr-brief">${esc(item.brief)}</div>
    </div>
  </div>`
}

function renderPlayerRatingsSummary(
  record: MatchRecord,
  summary: MatchPlayerRatingsSummary,
  playerSide: 'home' | 'away',
): string {
  if (summary.players.length === 0) {
    if (record.detailDeferred) {
      return panel('球员评分与简要数据', '<p class="muted pad">正在按需加载本场球员评分与详细数据…</p>', { className: 'player-ratings-panel' })
    }
    return ''
  }

  const mvpBanner = summary.mvp
    ? `<div class="pr-mvp-banner">
        <span class="pr-mvp-badge">${icon('star', 14)}<span>本场最佳</span></span>
        ${matchRatingBadge(summary.mvp.rating, { mvp: true })}
        <b class="pr-mvp-name">${esc(summary.mvp.name)}</b>
        <span class="tag">${summary.mvp.side === 'home'
          ? styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)
          : styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}</span>
        <span class="pr-mvp-brief">${esc(summary.mvp.briefWithCards)}</span>
      </div>`
    : ''

  const renderTeamCol = (
    side: 'home' | 'away',
    teamId: string,
    teamName: string,
    list: MatchPlayerSummary[],
    avg: number | null,
  ) => {
    const swatchClass = side === 'home' ? 'cmp-swatch-home' : 'cmp-swatch-away'
    const avgHtml = avg !== null ? `<span class="pr-team-avg">均分 <b>${avg.toFixed(1)}</b></span>` : ''
    const body = list.length > 0
      ? `<div class="pr-list">${list.map((item) => renderPlayerRatingRow(item, playerSide)).join('')}</div>`
      : `<p class="muted small pr-col-empty">${record.detailDeferred ? '对手球员明细加载中…' : '暂无出场记录'}</p>`
    return `<div class="pr-team-col">
      <div class="pr-team-head">
        <span class="pr-team-title"><i class="swatch ${swatchClass}"></i>${styledClubName(teamId, teamName, teamId === PLAYER_TEAM_ID)}</span>
        ${avgHtml}
      </div>
      ${body}
    </div>`
  }

  return panel('球员评分与简要数据', `
    ${mvpBanner}
    <div class="pr-teams">
      ${renderTeamCol('home', record.homeId, record.homeName, summary.home, summary.homeAvgRating)}
      ${renderTeamCol('away', record.awayId, record.awayName, summary.away, summary.awayAvgRating)}
    </div>
  `, { className: 'player-ratings-panel', aside: heatLegend('评分', RATING_STOPS) })
}

function renderPlayerStatsTable(
  record: MatchRecord,
  summary: MatchPlayerRatingsSummary,
  playerSide: 'home' | 'away',
): string {
  const rows = summary.players.map((item) => {
    const player = item.stats
    const cardMark = (player.redCards ?? 0) > 0
      ? '<span class="mark red">红</span>'
      : (player.yellowCards ?? 0) > 0
        ? '<span class="mark yellow">黄</span>'
        : ''
    const shotsCell = typeof player.shotsOnTarget === 'number' && player.shots > 0
      ? `${player.shots}<small class="muted">(${player.shotsOnTarget})</small>`
      : `${player.shots}`
    const assistsCell = typeof player.assists === 'number' ? String(player.assists) : '—'
    return `<tr class="${player.side === playerSide ? 'me' : ''}" ${tipAttrs(`${player.name}${item.rating !== undefined ? ` · 评分 ${item.rating.toFixed(1)}` : ''}`, formatPlayerMatchDetailLine(player))}>
      <td class="pr-table-name">${matchPositionBadge(item.position)}<span>${esc(player.name)}</span>${item.mvp ? ' <span class="tag gold pr-mvp-tag">MVP</span>' : ''}${cardMark}</td>
      <td class="dim">${player.side === playerSide ? '你' : '对手'}</td>
      <td class="num">${matchRatingBadge(item.rating, { mvp: item.mvp, compact: true })}</td>
      <td class="num">${player.minutes.toFixed(0)}</td>
      <td class="num ${player.goals ? 'strong' : ''}">${player.goals}</td>
      <td class="num ${(player.assists ?? 0) > 0 ? 'strong' : 'dim'}">${assistsCell}</td>
      <td class="num">${shotsCell}</td>
      <td class="num">${player.passesCompleted}/${player.passes}</td>
      <td class="num ${player.saves ? 'strong' : 'dim'}">${player.saves ? player.saves : '—'}</td>
      <td class="num">${player.tackles}</td>
      <td class="num">${player.interceptions}</td>
      <td class="num">${player.distance.toFixed(0)}</td>
      <td class="num">${player.staminaLeft}%</td>
    </tr>`
  }).join('')
  return panel('球员详细数据', rows
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th>球员</th><th>队</th><th class="num">评分</th><th class="num">分钟</th><th class="num">进球</th><th class="num">助攻</th><th class="num" title="射门次数（括号内为射正）">射门</th><th class="num">传球</th><th class="num">扑救</th><th class="num">抢断</th><th class="num">拦截</th><th class="num">跑动</th><th class="num">体力</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<p class="muted pad">${record.detailDeferred ? '正在按需加载完整球员数据…' : '暂无球员数据记录。'}</p>`, { flush: true })
}

function renderRecord(record: MatchRecord): string {
  if (replay.id !== record.id) resetReplay(record.id)
  const review = buildReview(record)
  const playerSummary = buildMatchPlayerSummaries(record)
  const home = record.stats.home
  const away = record.stats.away
  const playerSide = record.classicCupSide ?? (record.awayId === PLAYER_TEAM_ID ? 'away' : 'home')
  const passRate = (stats: typeof home) => (stats.passes > 0 ? Math.round((stats.passesCompleted / stats.passes) * 100) : 0)
  return `
    ${pageHead({
      kicker: `<button class="link" data-action="back-review">${icon('left', 12)} 返回记录</button><span class="kicker-sep">${esc(reviewCompetitionLabel(record))} · 种子 ${record.seed}</span>`,
      title: `${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)} vs ${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}`,
      actions: `${pixelButton(record)}<button class="btn small hl3d-entry-btn" data-action="open-highlight-3d" data-record="${esc(record.id)}" title="打开半场禁区 3D 进球与神扑特写剧场">🎬 3D 高光剧场</button><button class="btn small ghost" data-action="chat-share-match" data-record="${esc(record.id)}" title="把这场战报分享到全服聊天">${icon('chat', 13)}晒战报到聊天</button>`,
    })}
    ${record.environment ? `<p class="banner info">环境：${esc(officialEnvironmentSummary(record.environment))} · ${esc(officialWindFromText(record.environment))} · ${esc(officialWindTowardText(record.environment))}<br><small>${esc(officialEnvironmentHint(record.environment))}</small></p>` : ''}
    ${record.aggregateScore ? `<p class="banner info">两回合总比分：${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)} ${record.aggregateScore.home}:${record.aggregateScore.away} ${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}${record.shootout ? ` · 点球 ${record.shootout.home}:${record.shootout.away}` : ''}（不计客场进球）</p>` : ''}
    ${renderReplay2D(record)}
    ${renderReplay(record)}
    <details class="review-details"${ui.reviewAutoOpen ? ' open' : ''}><summary>${icon('review', 15)}展开完整赛后复盘与助教战术诊断（含最终结果）</summary>
      <div class="report" style="${recordKits(record)}">
        <section class="report-score">
          ${clubName(record.homeId, 28, record.homeName)}
          <div class="report-digits"><b>${record.score.home} : ${record.score.away}</b>${record.shootout ? `<small>点球 ${record.shootout.home}:${record.shootout.away}</small>` : ''}<span>${resultPill(recordResult(record.result))} ${record.result === 'win' ? '胜利' : record.result === 'loss' ? '失利' : '平局'}</span></div>
          ${clubName(record.awayId, 28, record.awayName)}
        </section>
        ${renderAssistantDiagnosis(record)}
        ${renderBookDrops(record)}
        ${renderStyleImprintGains(record)}
        ${renderPlayerRatingsSummary(record, playerSummary, playerSide)}
        ${renderGoals(record)}
        <div class="grid two">
          ${panel('比赛统计', `
            <div class="cmp-head"><span><i class="swatch cmp-swatch-home"></i>${styledClubName(record.homeId, record.homeName, record.homeId === PLAYER_TEAM_ID)}</span><span>${styledClubName(record.awayId, record.awayName, record.awayId === PLAYER_TEAM_ID)}<i class="swatch cmp-swatch-away"></i></span></div>
            ${compareRow('控球率', home.possession, away.possession, `${home.possession}%`, `${away.possession}%`)}
            ${compareRow('射门', home.shots, away.shots)}
            ${compareRow('射正', home.shotsOnTarget, away.shotsOnTarget)}
            ${compareRow('进球', home.goals, away.goals)}
            ${compareRow('xG', home.xg, away.xg, home.xg.toFixed(2), away.xg.toFixed(2))}
            ${compareRow('传球成功率', passRate(home), passRate(away), `${home.passesCompleted}/${home.passes}`, `${away.passesCompleted}/${away.passes}`)}
            ${compareRow('拦截', home.interceptions, away.interceptions)}
            ${compareRow('抢断', home.tackles, away.tackles)}
            ${compareRow('犯规', home.fouls, away.fouls)}
            ${compareRow('黄牌', home.yellowCards ?? 0, away.yellowCards ?? 0)}
            ${compareRow('红牌', home.redCards ?? 0, away.redCards ?? 0)}
          `)}
          ${panel('详细指标提示', review.map((item) => `<div class="advice ${item.tone}"><b>${esc(item.title)}</b><p>${fmRich(item.detail, { people: record.playerStats?.map(p => p.name) })}</p></div>`).join('') || '<p class="muted">没有特别的建议。</p>')}
        </div>
        <div class="grid two">
          ${panel('关键事件', `<div class="event-log">${record.keyEvents.slice().reverse().map((entry) => renderEvent(entry, record.durationSeconds ?? 600, record)).join('')}</div>`, { flush: true })}
          ${panel('技能 / 失败原因', `
            ${record.skillStats.filter((skill) => skill.conditions > 0).length === 0 ? '<p class="muted">本场没有技能触发。</p>' : `<table class="dt plain"><tbody>${record.skillStats.filter((skill) => skill.conditions > 0).map((skill) => `<tr><td>${esc(skill.name)} · ${esc(SKILLS[skill.skillId].name)} <small class="muted">${skill.side === playerSide ? '你' : '对手'}</small></td><td class="num">条件 ${skill.conditions} / 生效 ${skill.applied}</td></tr>`).join('')}</tbody></table>`}
            <div class="divider"></div>
            ${record.failureStats.map((item) => `<div class="row-line plain"><span>${esc(failureLabel(item.reason))}</span><b>${item.count}</b></div>${item.examples.slice(0, 2).map((example) => `<p class="hint">· ${esc(example)}</p>`).join('')}`).join('')}
          `)}
        </div>
        ${renderPlayerStatsTable(record, playerSummary, playerSide)}
      </div>
    </details>
  `
}

const REVIEW_FILTER_LABELS = { all: '全部比赛', league: '联赛', cup: '赛季杯赛' } as const

function pickBetterReviewRecord(a: MatchRecord, b: MatchRecord): MatchRecord {
  const diff = (b.createdAt ?? 0) - (a.createdAt ?? 0)
  if (diff !== 0) return diff > 0 ? b : a
  if (Boolean(a.detailDeferred) !== Boolean(b.detailDeferred)) return a.detailDeferred ? b : a
  return a
}

function dedupeReviewRecords(records: MatchRecord[]): MatchRecord[] {
  const byId = new Map<string, MatchRecord>()
  for (const item of records) {
    if (!item?.id) continue
    const prev = byId.get(item.id)
    byId.set(item.id, prev ? pickBetterReviewRecord(prev, item) : item)
  }
  return [...byId.values()]
}

export function reviewRecords(): MatchRecord[] {
  return [...game.matchHistory, ...game.challengeHistory, ...(game.tours?.records ?? [])]
}

export function renderReview(): string {
  const records = dedupeReviewRecords(reviewRecords())
  const record = ui.reviewId ? records.find((item) => item.id === ui.reviewId) : null
  if (record) return renderRecord(record)

  records.sort((a, b) => b.createdAt - a.createdAt)
  const groups = { all: records, league: records.filter(item => item.isLeague), cup: records.filter(matchSeasonCupId) }
  const matches = groups[ui.reviewFilter]
  const filterBar = `<div class="toolbar"><div class="seg" role="group" aria-label="筛选复盘赛事">${(Object.keys(REVIEW_FILTER_LABELS) as (keyof typeof REVIEW_FILTER_LABELS)[]).map(filter => {
    const active = filter === ui.reviewFilter
    return `<button type="button" data-action="review-filter" data-filter="${filter}" class="${active ? 'active' : ''}" aria-pressed="${active}">${REVIEW_FILTER_LABELS[filter]} ${groups[filter].length}</button>`
  }).join('')}</div></div>`
  const emptyMessage = ui.reviewFilter === 'cup' ? '暂无已保存的赛季杯赛战报。比赛结束并公布后，可在这里查看。'
    : ui.reviewFilter === 'all' ? '还没有比赛记录。' : '暂无该类比赛的战报。'
  return `
    ${pageHead({
      kicker: '复盘',
      title: '比赛记录',
      sub: '查看已保存的联赛、赛季杯赛和其他比赛战报。',
    })}
    ${filterBar}
    ${matches.length === 0 ? emptyState(emptyMessage) : panel(`${REVIEW_FILTER_LABELS[ui.reviewFilter]} <small>${matches.length}</small>`, `<div class="table-scroll"><table class="dt records"><thead><tr><th>赛事</th><th class="num">主队</th><th class="center">比分</th><th>客队</th><th>结果</th><th class="num">射门</th><th class="num">xG</th><th class="num">种子</th><th></th></tr></thead><tbody>
      ${matches.map((item) => `<tr tabindex="0" class="clickable" data-action="open-review" data-record="${esc(item.id)}" data-key="${esc(item.id)}">
        <td class="dim">${esc(reviewCompetitionLabel(item))}${item.bookDrops?.length ? ` <span class="tag skill-gold" title="赛后掉落技能书">书 ×${item.bookDrops.length}</span>` : ''}</td>
        <td class="num">${clubName(item.homeId, 18, item.homeName)}</td>
        <td class="center score-cell"><b>${item.score.home} : ${item.score.away}</b>${item.shootout ? `<small>点球 ${item.shootout.home}:${item.shootout.away}</small>` : ''}</td>
        <td>${clubName(item.awayId, 18, item.awayName)}</td>
        <td>${resultPill(recordResult(item.result))}</td>
        <td class="num dim">${item.stats.home.shots}-${item.stats.away.shots}</td>
        <td class="num dim">${item.stats.home.xg.toFixed(1)}-${item.stats.away.xg.toFixed(1)}</td>
        <td class="num dim">${item.seed}</td>
        <td class="num"><span class="link">查看 ${icon('right', 12)}</span></td>
      </tr>`).join('')}
    </tbody></table></div>`, { flush: true })}
  `
}
