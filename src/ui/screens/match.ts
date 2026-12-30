import type { MatchKits } from '../club-kit.ts'
import type { ActiveMatchSave, GameState, Player } from '../../game/types.ts'
import { restoreActiveEngine } from '../../game/actions.ts'
import { FORMATIONS } from '../../game/data/formations.ts'
import type { GameEngine } from '../../game/pes/engine.ts'
import { emptyAutoSubs, MATCH_MENTALITY_LABELS } from '../../game/match/management.ts'
import {
  SHOUT_LIST,
  SHOUT_LIVE_CUTOFF_MINUTE,
  SHOUT_META,
  SHOUT_MOOD_META,
  activeShoutStateOf,
  livePlayerRating,
  liveShoutStatusOf,
  matchMinuteOf,
  resolveShoutTarget,
  shoutStatusOf,
} from '../../game/match/shouts.ts'
import { displayClock, MATCH_DISPLAY_SECONDS } from '../../game/match/time.ts'
import { formatPlayerBriefStats } from '../../game/match/performance.ts'
import type { MatchPlayerState, MatchTeamState } from '../../game/match/types.ts'
import type { MatchShoutRecord } from '../../game/types.ts'
import { SUPER_AI_MARK, SUPER_AI_NAME, isSuperAiShoutId } from '../../game/super-ai.ts'
import { leagueDisplayClock, leagueMatchClock } from '../../game/realtime.ts'
import { lineupLockState, PLAYER_TEAM_ID } from '../../game/season.ts'
import { MAX_SUBS } from '../../game/squad.ts'
import { isOnlineMode, onlineState } from '../../online.ts'
import { renderAutoSubEditor } from '../auto-sub-editor.ts'
import { clubLook, compareRow, crest, distinctKit, emptyState, icon, isSuperAiClub, matchRatingBadge, meter, styledClubName, panel, posBadge, primaryPosition, superAiMark, tag } from '../components.ts'
import { clockText, esc, positionLabel, teamStatusTacticBadge, teamTacticSummary } from '../format.ts'
import { legendCoachForClub } from '../../game/legend-coaches.ts'
import { legendCoachCommandBadge } from '../legend-coach.ts'
import { tipAttrs } from '../tooltip.ts'
import { crestWithKit } from '../kit-showcase.ts'
import { matchPlanLabel, matchPlanPhaseName } from '../../game/pes/match-plan.ts'
import { game, ui } from '../state.ts'
import { renderCommentary, renderEvent, type CommentaryNames } from './review.ts'
import { isPesEngine, pesViewEngine } from '../pes-pitch.ts'
import { officialEnvironmentSummary } from '../../game/match/official-environment.ts'
import { environmentTooltip } from '../format.ts'
import { morph } from '../morph.ts'
import { matchEnvironmentSummary } from '../../game/match/environment.ts'
import { BRAWL_MODIFIERS, type MutationModifierId } from '../../game/events/mutation-brawl.ts'

/** 比赛双方的队服色：自己用俱乐部主色，对手撞色时换备用色。 */
export function matchKits(engine: GameEngine): MatchKits {
  const side = game.activeMatch?.context.homeAway ?? 'home'
  const [home, away] = engine.state.teams
  const mine = clubLook(PLAYER_TEAM_ID)
  const opponent = side === 'home' ? away : home
  const theirLook = clubLook(game.activeMatch?.context.opponentId ?? opponent.id)
  const theirColor = distinctKit(opponent.color, mine.color)
  return side === 'home'
    ? { home: mine.color, away: theirColor, homeCosmetics: mine, awayCosmetics: theirLook }
    : { home: theirColor, away: mine.color, homeCosmetics: theirLook, awayCosmetics: mine }
}

function onPitch(team: MatchTeamState): MatchPlayerState[] {
  const seen = new Set<string>()
  return [...team.players, ...team.bench].filter((player) => {
    if (!player.onPitch || seen.has(player.id)) return false
    seen.add(player.id)
    return true
  })
}

function staminaOf(player: MatchPlayerState): number {
  return player.maxStamina > 0 ? (player.stamina / player.maxStamina) * 100 : 0
}

function avgStamina(team: MatchTeamState): number {
  const players = onPitch(team)
  if (players.length === 0) return 0
  return Math.round((players.reduce((sum, player) => sum + staminaOf(player), 0) / players.length) * 10) / 10
}

function playerStatusTable(team: MatchTeamState, nameHtml: string, color: string, clock: number, minute: number): string {
  const rows = onPitch(team).map((player) => {
    const rating = livePlayerRating(player, Math.max(1, minute))
    const liveBrief = formatPlayerBriefStats({
      ...player.stats,
      position: player.detailedPosition ?? player.position,
      minutes: Math.max(player.stats.minutes || 0, Math.max(1, minute - (player.stats.onMinute ?? 0))),
      yellowCards: player.yellowCards,
      redCards: player.sentOff ? 1 : 0,
    }, { maxItems: 5, includeCards: true })
    const moodState = activeShoutStateOf(player, clock)
    const moodMeta = moodState ? SHOUT_MOOD_META[moodState.mood] : null
    const moodMark = moodMeta
      ? `<span class="mark mood-${moodMeta.tone}" ${tipAttrs(`情绪：${moodMeta.label}`, moodState!.delta > 0 ? `关键状态 +${moodState!.delta.toFixed(1)}` : moodState!.delta < 0 ? `关键状态 ${moodState!.delta.toFixed(1)}` : '无属性变化')}>${moodMeta.icon}${esc(moodMeta.shortLabel)}</span>`
      : ''
    const marks = [
      player.stats.goals ? `<span class="mark goal">${player.stats.goals} 球</span>` : '',
      player.stats.assists ? `<span class="mark assist">${player.stats.assists} 助</span>` : '',
      player.position === 'GK' && player.stats.saves ? `<span class="mark save">${player.stats.saves} 扑</span>` : '',
      player.sentOff ? '<span class="mark red">红</span>' : player.yellowCards ? '<span class="mark yellow">黄</span>' : '',
      player.injured ? '<span class="mark injured">伤</span>' : '',
      moodMark,
    ].join('')
    return `<tr data-key="${esc(player.id)}" ${tipAttrs(`${player.name} · 实时评分 ${rating.toFixed(1)}`, liveBrief)}><td>${posBadge(player.position)}</td><td class="name-cell"><span class="name-plain">${esc(player.name)}</span>${marks}</td><td class="num rating-cell">${matchRatingBadge(rating, { compact: true })}</td><td class="meter-cell">${meter(staminaOf(player))}</td></tr>`
  }).join('')
  return `<div class="status-team"><div class="status-head"><i class="swatch" style="background:${esc(color)}"></i><b>${nameHtml}</b><span class="muted small">换人 ${team.subsUsed} / ${MAX_SUBS}</span></div><div class="status-sub">${esc(teamStatusTacticBadge(team))}</div><table class="dt plain status-table"><tbody>${rows}</tbody></table></div>`
}

/** FM27 风格场边情绪喊话栏：全模式可用（含联机 10 分钟直播 85 分钟前实时重算），不消耗教练暂停。 */
function dugoutShoutPanel(engine: GameEngine): string {
  const active = game.activeMatch!
  if (active.context.cupId === 'season-event-classic-national') return ''
  const state = engine.state
  const side = active.context.homeAway
  const team = engine.getTeam(side)
  const preplayed = !!active.preplayed
  const liveClock = preplayed ? leagueMatchClock(active) : state.clock
  const minute = matchMinuteOf(liveClock, state.durationSeconds)
  const status = preplayed
    ? liveShoutStatusOf(team, active.liveShouts ?? [], liveClock, state.durationSeconds, state.finished)
    : shoutStatusOf(team, state.clock, state.durationSeconds, { finished: state.finished || state.phase === 'shootout' })
  const players = onPitch(team).filter((p) => !p.sentOff)
  const selectedTarget = resolveShoutTarget(team, ui.matchShoutTarget)?.sourceId ?? ''
  ui.matchShoutTarget = selectedTarget
  const lastFeedback = team.shoutHistory?.at(-1)?.dugoutFeedback
  const coach = legendCoachForClub(team.legendCoachClubId)
  const pendingNote = preplayed && (active.liveShouts ?? []).some((item) => item.side === side && item.atClock > Math.floor(state.clock))
    ? '（最新喊话已同步至服务器重算，画面即将生效）'
    : ''
  const statusBadge = ui.matchShoutPending
    ? tag('提交中…', 'info')
    : status.canShout
      ? tag(`可用 · 剩余 ${status.max - status.used}/${status.max}`, 'good')
      : tag(status.reason ?? '暂不可用', status.cooldownRemainingMinutes > 0 ? 'warn' : '')
  const buttons = SHOUT_LIST.map((def) => {
    const disabled = !status.canShout || ui.matchShoutPending
    return `<button class="btn small shout-btn tone-${def.tone}" data-action="match-shout" data-shout="${def.id}" ${disabled ? 'disabled' : ''} ${tipAttrs(`喊话 · ${def.label}（${def.enLabel}）`, `${def.shortDesc}。${def.hint}`)}>${esc(def.label)}</button>`
  }).join('')
  return `<section class="panel shout-bar">
    <div class="shout-head">
      <div class="shout-title">
        <b>📢 场边喊话</b>
        ${coach ? tag(`传奇教练 · ${esc(coach.name)}`, coach.command.tier === 'rainbow' ? 'skill-rainbow' : 'gold') : ''}
        ${statusBadge}
        ${preplayed ? `<span class="muted small">联机直播 ${SHOUT_LIVE_CUTOFF_MINUTE} 分钟前实时生效并重算后半场</span>` : '<span class="muted small">不消耗暂停 · 全队或单人点名 · 按局势/性格有正负反馈</span>'}
      </div>
      <div class="shout-target-wrap">
        <label class="muted small" for="match-shout-target">对象</label>
        <select id="match-shout-target" class="compact shout-target-select" aria-label="喊话对象">
          <option value="" ${selectedTarget === '' ? 'selected' : ''}>全队（${players.length} 人）</option>
          ${players.map((p) => {
            const rating = livePlayerRating(p, Math.max(1, minute), state.score)
            const mood = activeShoutStateOf(p, state.clock)
            const moodText = mood ? ` · ${SHOUT_MOOD_META[mood.mood].icon}${SHOUT_MOOD_META[mood.mood].shortLabel}` : ''
            const cardText = p.yellowCards ? ' · 黄牌' : ''
            return `<option value="${esc(p.sourceId)}" ${selectedTarget === p.sourceId ? 'selected' : ''}>#${p.number} ${esc(p.name)}（${positionLabel(p.position)} · ${rating.toFixed(1)}分${cardText}${moodText}）</option>`
          }).join('')}
        </select>
      </div>
    </div>
    <div class="shout-grid">${buttons}</div>
    <div class="shout-dugout muted small">${lastFeedback ? esc(`${lastFeedback}${pendingNote}`) : `助教：随时可向全队或单名球员喊话激励，注意比分、评分、黄牌与性格（喊错时机可能产生反效果）。${pendingNote}`}</div>
  </section>`
}

function coachPanel(engine: GameEngine): string {
  const side = game.activeMatch!.context.homeAway
  const team = engine.getTeam(side)
  const players = team.players.filter((player) => player.onPitch)
  const bench = engine.availableBench(side)
  const autoSubsDraft = ui.matchAutoSubsDraft ?? (ui.matchAutoSubsDraft = structuredClone(team.autoSubs ?? emptyAutoSubs()))
  const slots = FORMATIONS[team.formationId]?.slots ?? []
  const editorStarters = players.map((player) => ({
    slotId: player.slotId,
    slotLabel: slots.find((s) => s.id === player.slotId)?.label ?? positionLabel(player.position),
    playerId: player.sourceId,
    name: player.name,
    position: player.position,
    staminaPct: Math.round(staminaOf(player)),
    injured: player.injured,
  }))
  const editorBench = bench.map((player) => {
    const pos = primaryPosition({ positions: player.positions } as Player)
    return {
      playerId: player.sourceId,
      name: player.name,
      position: pos,
      proficiency: Math.round(player.positions[pos] ?? 0),
      staminaPct: Math.round(staminaOf(player)),
      injured: player.injured,
    }
  })
  const canSyncDefault = !isOnlineMode() || !lineupLockState(game).locked
  return panel('教练调整', `<div class="coach-grid">
      <div class="coach-block">
        <h3>战术心态</h3>
        <p class="hint">当前：${team.mentality ? MATCH_MENTALITY_LABELS[team.mentality] : '赛前战术'} · ${esc(teamTacticSummary(team))}</p>
        <div class="form-row"><label for="match-mentality">比赛指令</label><select id="match-mentality" data-keep-value><option value="attack" ${team.mentality === 'attack' ? 'selected' : ''}>全体进攻</option><option value="balanced" ${!team.mentality || team.mentality === 'balanced' ? 'selected' : ''}>均衡</option><option value="defend" ${team.mentality === 'defend' ? 'selected' : ''}>全体防守</option></select></div>
        <button class="btn primary small" data-action="match-tactics-apply">应用战术</button>
      </div>
      <div class="coach-block">
        <h3>立即换人</h3>
        <div class="form-row"><label for="match-out">换下</label><select id="match-out" data-keep-value>${players.map((player) => `<option value="${esc(player.id)}">${esc(player.name)} · ${positionLabel(player.position)} · 体力 ${Math.round(staminaOf(player))}%${player.injured ? ' · 受伤' : ''}</option>`).join('')}</select></div>
        <div class="form-row"><label for="match-in">换上</label><select id="match-in" data-keep-value>${bench.length === 0 ? '<option value="">没有可用替补</option>' : bench.map((player) => { const pos = primaryPosition({ positions: player.positions } as Player); return `<option value="${esc(player.id)}">${esc(player.name)} · ${positionLabel(pos)} 熟练 ${Math.round(player.positions[pos])} · 体力 ${Math.round(staminaOf(player))}%${player.injured ? ' · 受伤' : ''}</option>` }).join('')}</select></div>
        <button class="btn primary small" data-action="match-sub" ${bench.length === 0 ? 'disabled' : ''}>确认换人</button>
        <p class="hint">${game.activeMatch?.context.isLeague ? '联赛继续进行，调整立即生效' : `打开面板不消耗暂停；同一次暂停里第一次调整才用掉 1 次（还剩 ${game.activeMatch?.coachPausesLeft ?? 0} 次）`}；被换下球员不能再次上场。</p>
      </div>
      <div class="coach-block coach-block-wide">
        <h3>自动换人设置（本场实时生效）</h3>
        ${renderAutoSubEditor({ scope: 'match', plan: autoSubsDraft, formationId: team.formationId, starters: editorStarters, bench: editorBench })}
        <div class="coach-autosub-actions">
          ${canSyncDefault ? `<label class="field-inline check-field" for="match-autosubs-sync"><input type="checkbox" id="match-autosubs-sync" ${ui.matchAutoSubsSyncDefault ? 'checked' : ''}><span>同步保存为后续比赛默认设置（当规则与首发名单兼容时）</span></label>` : ''}
          <button class="btn primary small" data-action="match-autosubs-apply">${icon('check', 13)}应用自动换人</button>
        </div>
      </div>
    </div>`, { className: 'coach-panel', aside: `<span class="muted small">换人 ${team.subsUsed} / ${MAX_SUBS} 次（含自动）</span>` })
}

function matchScoreMainInner(engine: GameEngine): string {
  const state = engine.state
  const active = game.activeMatch!
  const matchClock = (active.context.isLeague || active.preplayed) && !isPesEngine(engine) ? leagueDisplayClock(active) : displayClock(state.clock, state.durationSeconds)
  const phaseLabel = state.finished ? '全场结束' : state.shootout ? '点球大战' : state.extraTimePlayed ? (matchClock >= 105 * 60 ? '加时下半场' : '加时上半场') : state.half === 1 ? '上半场' : '下半场'
  const kickDots = (side: 'home' | 'away') => state.log.filter(entry => entry.team === side && entry.shootoutKick).map(entry => entry.shootoutKick!.goal ? '●' : '×').join(' ')
  return `
          <b>${state.score.home} : ${state.score.away}</b>
          ${state.shootout ? `<small aria-live="polite">点球 ${state.shootout.home} : ${state.shootout.away}${state.shootout.suddenDeath && !state.shootout.finished ? ' · 突然死亡' : ''}</small>${state.extraTimePlayed ? `<small>${kickDots('home') || '—'} ｜ ${kickDots('away') || '—'}</small>` : ''}` : ''}
          <span class="score-clock">${phaseLabel} · <span ${isPesEngine(engine) ? 'data-pes-clock' : active.context.isLeague || active.preplayed ? 'data-league-clock' : ''}>${clockText(matchClock)}</span> / ${clockText(state.extraTimePlayed ? 120 * 60 : MATCH_DISPLAY_SECONDS)}</span>`
}

function matchStatsInner(engine: GameEngine, homeName: string, awayName: string): string {
  const state = engine.state
  const home = state.teams[0]
  const away = state.teams[1]
  const homeStats = state.stats.home
  const awayStats = state.stats.away
  const totalPoss = homeStats.possession + awayStats.possession
  const homePoss = totalPoss > 0 ? (homeStats.possession / totalPoss) * 100 : 50
  return `
              <div class="cmp-head"><span><i class="swatch cmp-swatch-home"></i>${homeName}</span><span>${awayName}<i class="swatch cmp-swatch-away"></i></span></div>
              ${compareRow('控球', homePoss, 100 - homePoss, `${homePoss.toFixed(0)}%`, `${(100 - homePoss).toFixed(0)}%`)}
              ${compareRow('射门', homeStats.shots, awayStats.shots)}
              ${compareRow('射正', homeStats.shotsOnTarget, awayStats.shotsOnTarget)}
              ${compareRow('xG', homeStats.xg, awayStats.xg, homeStats.xg.toFixed(2), awayStats.xg.toFixed(2))}
              ${compareRow('传球', homeStats.passesCompleted, awayStats.passesCompleted, `${homeStats.passesCompleted}/${homeStats.passes}`, `${awayStats.passesCompleted}/${awayStats.passes}`)}
              ${compareRow('平均体力', avgStamina(home), avgStamina(away), `${avgStamina(home)}%`, `${avgStamina(away)}%`)}`
}

function matchPlanTagText(mine: MatchTeamState): string {
  if (mine.matchPlanRules?.some((r) => r.enabled)) {
    return `FM预案：${mine.activeRuleName ? `${mine.activeRuleName} · ${mine.formationId}` : `主战术 · ${mine.formationId}`}`
  }
  if (mine.matchPlan && mine.matchPlan !== 'standard') {
    return `计划：${matchPlanLabel(mine.matchPlan)}${matchPlanPhaseName(mine.activePlanPhase) ? ` · ${matchPlanPhaseName(mine.activePlanPhase)}` : ''}`
  }
  return ''
}

function matchShellKey(engine: GameEngine): string {
  const active = game.activeMatch!
  const state = engine.state
  return `${active.startedAt}|${active.context.seed}|${active.preplayed ? 1 : 0}|${state.finished ? 1 : 0}`
}

/**
 * 联机 SSE 推送新存档时，保护正在客户端实时推进的本地比赛（挑战 / 巅峰 / 传奇 / 友谊 / 本地杯赛）与进行中的预模拟直播：
 * - 服务器不会推进客户端驱动的挑战赛时钟，若远端快照落后或持平于本地引擎，必须保留本地进度与运行中的引擎，
 *   防止后台 SSE / 节拍同步把播放中的动画倒回 0:00；
 * - 同一场联机预模拟直播（preplayed）保留现有开球引擎实例，由 pes-pitch.ts 直接读取新的 liveTraceRev / liveShouts。
 */
export function preserveLocalActiveMatch(
  previous: ActiveMatchSave | undefined,
  next: GameState,
  localEngine: GameEngine | null | undefined,
): { keepEngine: boolean } {
  const remote = next.activeMatch
  if (!previous || !remote) return { keepEngine: false }
  if (previous.startedAt !== remote.startedAt || previous.context.seed !== remote.context.seed) {
    return { keepEngine: false }
  }
  if (previous.preplayed && remote.preplayed) {
    return { keepEngine: !!localEngine }
  }
  if (!previous.context.isLeague && !previous.preplayed && !remote.context.isLeague && !remote.preplayed) {
    const localClock = localEngine?.state.clock ?? (previous.engineState as { clock?: number } | undefined)?.clock ?? 0
    const localStep = localEngine?.state.step ?? (previous.engineState as { step?: number } | undefined)?.step ?? 0
    const remoteClock = (remote.engineState as { clock?: number } | undefined)?.clock ?? 0
    const remoteStep = (remote.engineState as { step?: number } | undefined)?.step ?? 0
    if (localClock > remoteClock + 1e-4 || (Math.abs(localClock - remoteClock) <= 1e-4 && localStep >= remoteStep)) {
      if (localEngine) {
        previous.engineState = localEngine.serialize()
        previous.instructions = [...localEngine.state.instructions]
      }
      next.activeMatch = previous
      return { keepEngine: !!localEngine }
    }
  }
  return { keepEngine: false }
}

const matchLiveNodeCache = new WeakMap<HTMLElement, string>()
const matchStatusSyncMeta = new WeakMap<HTMLElement, { at: number; sig: string }>()

function morphIfChanged(node: HTMLElement | null, html: string, keyOverride?: string): void {
  if (!node) return
  const token = keyOverride ?? html
  if (matchLiveNodeCache.get(node) === token) return
  matchLiveNodeCache.set(node, token)
  morph(node, html)
}

/**
 * 比赛进行中的轻量原地 DOM 同步：
 * 只更新记分牌、数据统计、场上球员状态、场边喊话栏与增量新增的文字解说，
 * 避免每秒/每两秒触发全站 render()+morph() 重算侧栏成就、全表移位解说 DOM 或重复绘制 1200×768 球场。
 * 返回 false 表示页面尚未挂载或已切换状态（如终场），调用方回退到完整 render()。
 */
export function syncMatchLiveDom(root: ParentNode): boolean {
  if (ui.screen !== 'match' || !game.activeMatch || !ui.matchEngine) return false
  const engine = pesViewEngine(ui.matchEngine)
  if (!engine) return false
  const shell = root.querySelector<HTMLElement>('[data-match-shell]')
  if (!shell) return false
  const nextShellKey = matchShellKey(engine)
  if (shell.dataset.matchShell !== nextShellKey) return false

  const state = engine.state
  const active = game.activeMatch
  const home = state.teams[0]
  const away = state.teams[1]
  const names = matchCommentaryNames(home, away)
  const kits = matchKits(engine)
  const mine = active.context.homeAway === 'home' ? home : away
  const theirs = active.context.homeAway === 'home' ? away : home
  const homeName = styledClubName(active.context.homeAway === 'home' ? PLAYER_TEAM_ID : active.context.opponentId, home.name, active.context.homeAway === 'home')
  const awayName = styledClubName(active.context.homeAway === 'away' ? PLAYER_TEAM_ID : active.context.opponentId, away.name, active.context.homeAway === 'away')
  const matchMinute = matchMinuteOf(state.clock, state.durationSeconds)
  const mineKit = active.context.homeAway === 'home' ? kits.home : kits.away
  const theirKit = active.context.homeAway === 'home' ? kits.away : kits.home

  const scoreMain = shell.querySelector<HTMLElement>('[data-match-score-main]')
  if (scoreMain) {
    const scoreSig = `${state.score.home}:${state.score.away}:${state.half}:${state.extraTimePlayed ? 1 : 0}:${state.clock >= state.durationSeconds * 7 / 6 ? 1 : 0}:${state.shootout ? `${state.shootout.home}:${state.shootout.away}:${state.shootout.attemptsHome}:${state.shootout.attemptsAway}:${state.shootout.suddenDeath ? 1 : 0}:${state.shootout.finished ? 1 : 0}` : ''}:${state.finished ? 1 : 0}`
    morphIfChanged(scoreMain, matchScoreMainInner(engine), scoreSig)
  }

  const stepsEl = shell.querySelector<HTMLElement>('[data-match-steps]')
  if (stepsEl) {
    const stepsText = `${state.step} ${isPesEngine(engine) ? '次判定' : '步'} · 种子 ${active.context.seed}`
    if (stepsEl.textContent !== stepsText) stepsEl.textContent = stepsText
  }

  const planTag = shell.querySelector<HTMLElement>('[data-match-plan-tag]')
  if (planTag) {
    const nextPlanText = matchPlanTagText(mine)
    if (planTag.textContent !== nextPlanText) planTag.textContent = nextPlanText
  }

  const shoutWrap = shell.querySelector<HTMLElement>('[data-match-shout-wrap]')
  if (shoutWrap) {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null
    if (!activeEl || activeEl.id !== 'match-shout-target') {
      const shoutSig = `${mine.shoutsUsed ?? 0}|${mine.shoutCooldownUntil ?? 0}|${mine.shoutHistory?.length ?? 0}|${(active.liveShouts ?? []).map((s) => s.id).join(',')}|${ui.matchShoutPending ? 1 : 0}|${ui.matchShoutTarget}|${mine.subsUsed}|${Math.floor(matchMinute)}|${state.finished ? 1 : 0}`
      if (matchLiveNodeCache.get(shoutWrap) !== shoutSig) {
        matchLiveNodeCache.set(shoutWrap, shoutSig)
        morph(shoutWrap, dugoutShoutPanel(engine))
      }
    }
  }

  morphIfChanged(shell.querySelector<HTMLElement>('[data-match-stats]'), matchStatsInner(engine, homeName, awayName))
  const statusEl = shell.querySelector<HTMLElement>('[data-match-status]')
  if (statusEl) {
    const eventSig = `${state.score.home}:${state.score.away}|${mine.subsUsed}:${theirs.subsUsed}|${mine.shoutHistory?.length ?? 0}:${theirs.shoutHistory?.length ?? 0}|${state.half}|${state.finished ? 1 : 0}`
    const prevMeta = matchStatusSyncMeta.get(statusEl)
    const nowMs = Date.now()
    if (!prevMeta || prevMeta.sig !== eventSig || nowMs - prevMeta.at >= 2500) {
      matchStatusSyncMeta.set(statusEl, { at: nowMs, sig: eventSig })
      morphIfChanged(
        statusEl,
        `${playerStatusTable(mine, active.context.homeAway === 'home' ? homeName : awayName, mineKit, state.clock, matchMinute)}${playerStatusTable(theirs, active.context.homeAway === 'home' ? awayName : homeName, theirKit, state.clock, matchMinute)}`,
      )
    }
  }

  const logEl = shell.querySelector<HTMLElement>('[data-match-commentary]')
  if (logEl) {
    const mode = state.commentary ? 'c' : 'l'
    const list = state.commentary ?? state.log
    const prevCount = Number(logEl.dataset.count ?? '-1')
    const prevMode = logEl.dataset.mode ?? ''
    if (mode === prevMode && list.length === prevCount) {
      // 无新增解说：零 DOM 操作
    } else if (mode === prevMode && prevCount >= 0 && list.length > prevCount) {
      const added = list.slice(prevCount).reverse()
      const html = mode === 'c'
        ? (added as NonNullable<typeof state.commentary>).map((entry) => renderCommentary(entry, state.durationSeconds, names)).join('')
        : (added as typeof state.log).map((entry) => renderEvent(entry, state.durationSeconds, names)).join('')
      logEl.insertAdjacentHTML('afterbegin', html)
      logEl.dataset.count = String(list.length)
    } else {
      const fullHtml = mode === 'c'
        ? state.commentary!.slice().reverse().map((entry) => renderCommentary(entry, state.durationSeconds, names)).join('')
        : state.log.slice().reverse().map((entry) => renderEvent(entry, state.durationSeconds, names)).join('')
      logEl.innerHTML = fullHtml
      logEl.dataset.mode = mode
      logEl.dataset.count = String(list.length)
    }
  }
  announceSuperAiShouts(shell, engine)
  return true
}

/** 文字直播着色名单：双方队名 + 场上与替补球员名。 */
function matchCommentaryNames(home: { name: string; players: { name: string }[]; bench?: { name: string }[] }, away: typeof home): CommentaryNames {
  return { homeName: home.name, awayName: away.name, people: [home, away].flatMap(t => [...t.players, ...(t.bench ?? [])].map(p => p.name)) }
}

/** 记分牌队名：超级AI 一侧在队名旁挂大号发光 🤖。 */
function scoreTeamName(nameHtml: string, superAi: boolean, clubId: string): string {
  return superAi
    ? `<b class="super-ai-score-name"><span class="super-ai-score-text">${nameHtml}</span>${superAiMark('lg', clubId)}</b>`
    : `<b>${nameHtml}</b>`
}

function superAiScoreSub(): string {
  return `<span class="super-ai-score-sub">${SUPER_AI_NAME} 执教 · </span>`
}

/** 每场比赛每一侧已经看过的喊话条数；首次看到只记数不播放，避免刷新/拖动进度时把旧指令全部重放。 */
const superAiShoutSeen = new Map<string, number>()
/** 超过这么多比赛逻辑秒才被看到的指令视为历史记录，不再飞弹幕。 */
const SUPER_AI_SHOUT_FX_STALE_SECONDS = 30
const SUPER_AI_SHOUT_FX_MAX_NODES = 3
const SUPER_AI_SHOUT_FX_MS = 4600

/** 超级AI 指令弹幕的文字：「🤖 超级AI 指令 · 点燃斗志 → 球员名」。 */
export function superAiShoutText(record: Pick<MatchShoutRecord, 'kind' | 'targetName'>): string {
  const label = SHOUT_META[record.kind]?.label ?? '喊话'
  return `${SUPER_AI_MARK} ${SUPER_AI_NAME} 指令 · ${label} → ${record.targetName || '全队'}`
}

/** 渲染一条超级AI 指令弹幕（纯 HTML，便于测试与复用）。 */
export function superAiShoutBannerHtml(record: Pick<MatchShoutRecord, 'kind' | 'targetName' | 'minute'>): string {
  const label = SHOUT_META[record.kind]?.label ?? '喊话'
  return `<span class="super-ai-shout-fx-bot" aria-hidden="true">${SUPER_AI_MARK}</span><span class="super-ai-shout-fx-title">${SUPER_AI_NAME} 指令</span><span class="super-ai-shout-fx-kind">${esc(label)}</span><span class="super-ai-shout-fx-arrow" aria-hidden="true">→</span><span class="super-ai-shout-fx-target">${esc(record.targetName || '全队')}</span><span class="super-ai-shout-fx-min num-text">${Math.max(1, Math.round(record.minute))}'</span>`
}

function spawnSuperAiShoutBanner(layer: HTMLElement, record: MatchShoutRecord, lane: number): void {
  if (typeof document === 'undefined') return
  while (layer.childElementCount >= SUPER_AI_SHOUT_FX_MAX_NODES) layer.firstElementChild?.remove()
  const node = document.createElement('div')
  node.className = 'super-ai-shout-fx'
  node.style.setProperty('--sai-lane', String(lane % 3))
  node.setAttribute('role', 'status')
  node.setAttribute('aria-label', superAiShoutText(record))
  node.innerHTML = superAiShoutBannerHtml(record)
  layer.appendChild(node)
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    node.remove()
  }
  node.addEventListener('animationend', (event) => { if (event.target === node) remove() })
  setTimeout(remove, SUPER_AI_SHOUT_FX_MS + 400)
}

/** 直播/回放中超级AI 一侧刚执行的喊话：在球场上飞过一条霓虹「超级AI 指令」弹幕。 */
function announceSuperAiShouts(shell: HTMLElement, engine: GameEngine): void {
  const active = game.activeMatch
  const layer = shell.querySelector<HTMLElement>('[data-super-ai-fx]')
  if (!active || !layer) return
  const state = engine.state
  const shellKey = matchShellKey(engine)
  if (superAiShoutSeen.size > 16) {
    for (const key of superAiShoutSeen.keys()) if (!key.startsWith(`${shellKey}:`)) superAiShoutSeen.delete(key)
  }
  let lane = layer.childElementCount
  for (const [index, side] of (['home', 'away'] as const).entries()) {
    const history = state.teams[index]?.shoutHistory ?? []
    const seenKey = `${shellKey}:${side}`
    const seen = superAiShoutSeen.get(seenKey)
    superAiShoutSeen.set(seenKey, history.length)
    if (seen === undefined || history.length <= seen) continue
    const clubId = side === active.context.homeAway ? PLAYER_TEAM_ID : active.context.opponentId
    const sideSuperAi = isSuperAiClub(clubId)
    for (const record of history.slice(seen)) {
      if (!sideSuperAi && !isSuperAiShoutId(record.scheduledId)) continue
      if (state.clock - record.clock > SUPER_AI_SHOUT_FX_STALE_SECONDS) continue
      spawnSuperAiShoutBanner(layer, record, lane++)
    }
  }
}

export function renderMatch(): string {
  if (!game.activeMatch) return emptyState('没有进行中的比赛。')
  if (!ui.matchEngine) ui.matchEngine = restoreActiveEngine(game)
  // 新引擎的联赛：比分、数据和文字直播读画面引擎，不会比球场上的动作早到
  const engine = ui.matchEngine ? pesViewEngine(ui.matchEngine) : null
  if (!engine) return emptyState('比赛状态读取失败。')
  const state = engine.state
  const home = state.teams[0]
  const away = state.teams[1]
  const names = matchCommentaryNames(home, away)
  const active = game.activeMatch
  const kits = matchKits(engine)
  const mine = active.context.homeAway === 'home' ? home : away
  const theirs = active.context.homeAway === 'home' ? away : home
  const homeName = styledClubName(active.context.homeAway === 'home' ? PLAYER_TEAM_ID : active.context.opponentId, home.name, active.context.homeAway === 'home')
  const awayName = styledClubName(active.context.homeAway === 'away' ? PLAYER_TEAM_ID : active.context.opponentId, away.name, active.context.homeAway === 'away')
  const opponentSuperAi = isSuperAiClub(active.context.opponentId)
  const homeSuperAi = opponentSuperAi && active.context.homeAway === 'away'
  const awaySuperAi = opponentSuperAi && active.context.homeAway === 'home'
  const matchMinute = matchMinuteOf(state.clock, state.durationSeconds)
  const opponentCoach = active.context.mode === 'legend' ? legendCoachCommandBadge(theirs.legendCoachClubId) : ''
  const mineKit = active.context.homeAway === 'home' ? kits.home : kits.away
  const theirKit = active.context.homeAway === 'home' ? kits.away : kits.home
  const planText = matchPlanTagText(mine)
  const commentaryMode = state.commentary ? 'c' : 'l'
  const commentaryCount = state.commentary ? state.commentary.length : state.log.length
  return `
    <div class="match-shell" data-match-shell="${esc(matchShellKey(engine))}" style="--home:${esc(kits.home)};--away:${esc(kits.away)}">
      <div class="match-controls">
        ${active.context.environment ? `<span class="tag env-tag" title="${esc(environmentTooltip(active.context.environment))}">${esc(officialEnvironmentSummary(active.context.environment))}</span>` : ''}
        <div class="seg" role="group" aria-label="球场视图"><button class="${ui.pitchView === 'match' ? 'active' : ''}" data-pitch-view="match">比赛</button><button class="${ui.pitchView === 'tracking' ? 'active' : ''}" data-pitch-view="tracking">战术轨迹</button></div>
        ${planText ? `<span class="tag gold" data-match-plan-tag>${esc(planText)}</span>` : ''}
        ${active.preplayed
          ? `<span class="muted small">${active.context.mode === 'cup' ? '杯赛' : '联赛'}直播：阵容已在开赛前 30 分钟锁定，常规时间约 10 分钟${active.extendedLive ? '，加时及点球会延长直播' : ''}；${active.context.cupId === 'season-event-classic-national' ? '' : `${SHOUT_LIVE_CUTOFF_MINUTE} 分钟前可在下方场边喊话实时影响战局，`}结束后统一公布比分和战报。</span>${onlineState.updateAvailable ? `<button type="button" class="btn small primary" data-action="reload-page">服务器已更新，点此刷新对齐直播</button>` : ''}`
          : active.context.isLeague
          ? `<span class="muted small">联赛按现实时间进行，不可暂停、加速或跳过。</span><button class="btn small ${ui.coachPanel ? 'active' : ''}" data-action="match-coach">${icon('coach', 13)}教练调整</button>`
          : `<span class="muted small steps" data-match-steps>${state.step} ${isPesEngine(engine) ? '次判定' : '步'} · 种子 ${active.context.seed}</span>
            <button class="btn ${ui.matchPlaying ? '' : 'primary'}" data-action="match-toggle">${ui.matchPlaying ? `${icon('pause', 14)}暂停` : state.finished ? '已结束' : `${icon('play', 14)}开始 / 继续`}</button>
            <div class="seg" role="group" aria-label="比赛速度"><button class="${ui.matchSpeed === 4000 ? 'active' : ''}" data-speed="4000">慢</button><button class="${ui.matchSpeed === 2700 ? 'active' : ''}" data-speed="2700">正常</button><button class="${ui.matchSpeed === 1350 ? 'active' : ''}" data-speed="1350">快</button></div>
            <button class="btn small" data-action="match-skip">${icon('skip', 13)}跳过到终场</button>
            <button class="btn small ${ui.coachPanel ? 'active' : ''}" data-action="match-coach" ${ui.coachPanel || active.coachPausesLeft > 0 ? '' : 'disabled'}>${icon('coach', 13)}${ui.coachPanel ? '收起调整' : `教练暂停（${active.coachPausesLeft}）`}</button>`}
        ${active.context.isLeague ? `<span class="muted small steps" data-match-steps>${state.step} ${isPesEngine(engine) ? '次判定' : '步'} · 种子 ${active.context.seed}</span>` : ''}
      </div>
      <div data-match-shout-wrap>${dugoutShoutPanel(engine)}</div>
      ${ui.coachPanel && !active.preplayed ? coachPanel(engine) : ''}
      <div class="match-grid">
        <div class="match-main">
          ${state.brawlMeta ? `<div class="banner info compact split brawl-match-hud" style="margin-bottom:8px">
            <div>
              <b>⚡ 绿茵变异大乱斗${active.context.round ? ` · 第 ${active.context.round} 轮` : ''}</b>
              <span>${state.brawlMeta.modifiers.map((id) => {
                const def = BRAWL_MODIFIERS[id as MutationModifierId]
                return def ? `「${esc(def.name)}」${esc(def.badge)}` : esc(id)
              }).join('  ·  ')}${state.brawlMeta.pitchDims ? `（球场 ${state.brawlMeta.pitchDims.length}×${state.brawlMeta.pitchDims.width}m · 门宽 ${(state.brawlMeta.pitchDims.goalHalf * 2).toFixed(1)}m）` : ''}</span>
            </div>
            ${state.brawlMeta.doubleClutchAfterClock !== undefined ? tag('80\'+ 绝杀进球 ×2', 'gold') : tag('对称变异规则', 'info')}
          </div>` : ''}
          <div class="pitch-stage">
            <div class="scoreboard pitch-scoreboard">
              <div class="score-team home${homeSuperAi ? ' is-super-ai' : ''}">${crestWithKit(crest({ ...kits.homeCosmetics, name: home.name, color: kits.home }, 42), { color: kits.home, kit: kits.homeCosmetics, name: home.name }, 'score-home')}<div class="score-team-text">${scoreTeamName(homeName, homeSuperAi, home.id)}<small>${active.context.homeAway === 'home' ? '你' : '对手'}${homeSuperAi ? superAiScoreSub() : ''}</small>${active.context.homeAway === 'away' ? opponentCoach : ''}</div></div>
              <div class="score-main" data-match-score-main>${matchScoreMainInner(engine)}
              </div>
              <div class="score-team away${awaySuperAi ? ' is-super-ai' : ''}"><div class="score-team-text">${scoreTeamName(awayName, awaySuperAi, away.id)}<small>${awaySuperAi ? superAiScoreSub() : ''}${active.context.homeAway === 'away' ? '你 · ' : ''}${active.context.isLeague ? `联赛第 ${active.context.round} 轮` : active.context.mode === 'cup' ? '杯赛' : active.context.mode === 'peak' ? `巅峰之路 · 第 ${active.context.stage} 关` : active.context.mode === 'legend' ? '传奇挑战' : '友谊赛'}</small>${active.context.homeAway === 'home' ? opponentCoach : ''}</div>${crestWithKit(crest({ ...kits.awayCosmetics, name: away.name, color: kits.away }, 42), { color: kits.away, kit: kits.awayCosmetics, name: away.name }, 'score-away')}</div>
            </div>
            <div class="pitch-wrap pitch-wrap--fx"><canvas id="pitch" width="1200" height="768"></canvas><div class="super-ai-fx-layer" data-super-ai-fx data-morph-skip aria-live="polite"></div></div>
          </div>
          <div class="match-sub-grid">
            ${panel('比赛态势', `<div data-match-stats>${matchStatsInner(engine, homeName, awayName)}</div>`)}
            ${panel('场上球员', `<div class="status-grid" data-match-status>${playerStatusTable(mine, active.context.homeAway === 'home' ? homeName : awayName, mineKit, state.clock, matchMinute)}${playerStatusTable(theirs, active.context.homeAway === 'home' ? awayName : homeName, theirKit, state.clock, matchMinute)}</div>`)}
          </div>
        </div>
        ${panel('文字直播', `<div class="event-log live commentary-log" data-match-commentary data-mode="${commentaryMode}" data-count="${commentaryCount}">${state.commentary ? state.commentary.slice().reverse().map((entry) => renderCommentary(entry, state.durationSeconds, names)).join('') : state.log.slice().reverse().map((entry) => renderEvent(entry, state.durationSeconds, names)).join('')}</div>`, { flush: true, className: 'live-panel', aside: `<span class="muted small">${state.commentary ? '全部已发生事件' : '旧存档 · 仅日志'}</span>` })}
      </div>
    </div>
  `
}
