import { displayClock, LOGIC_MATCH_SECONDS } from '../game/match/time.ts'
import { SPECTATE_DANMAKU_MAX, SPECTATE_STATE_DANMAKU_LIMIT, type SpectateBroadcast, type SpectateStatus, type SpectateTeam } from '../game/spectate.ts'
import { SUPER_AI_MARK, SUPER_AI_NAME } from '../game/super-ai.ts'
import {
  fetchSpectateList,
  fetchSpectateState,
  isOnlineMode,
  sendSpectateDanmaku,
  serverNow,
  subscribeSpectate,
  unsubscribeSpectate,
  onlineState,
} from '../online.ts'
import { emptyState, icon, isSuperAiClub, panel, superAiMark, tag } from './components.ts'
import { clockText, esc, kickoffTimeLabel, seasonCupRoundLabel } from './format.ts'
import { renderCommentary, renderEvent } from './screens/review.ts'
import { morph } from './morph.ts'
import { pesTraceStatus, spectatePlaybackSnapshot, type SpectatePlaybackSnapshot } from './pes-pitch.ts'
import { game, ui } from './state.ts'
import { applySpectateState, mergeSpectateDanmaku, resetSpectateStore, spectateStore } from './spectate-store.ts'

export type SpectateHooks = {
  refresh(): void
  notice(text: string): void
  enter(): void
  exit(): void
}

let hooks: SpectateHooks | null = null
export function setSpectateHooks(next: SpectateHooks | null): void {
  hooks = next
}

const SESSION_KEY = 'fm-spectate-match'
let pollTimer: number | null = null
let pollGeneration = 0
let sending = false

function readSessionMatch(): string | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(SESSION_KEY) } catch { return null }
}
function writeSessionMatch(matchId: string | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    if (matchId) sessionStorage.setItem(SESSION_KEY, matchId)
    else sessionStorage.removeItem(SESSION_KEY)
  } catch { /* 隐私模式禁用存储时仅影响刷新恢复。 */ }
}

function clearPoll(): void {
  if (pollTimer !== null) window.clearTimeout(pollTimer)
  pollTimer = null
}

function schedulePoll(delay: number): void {
  clearPoll()
  const generation = pollGeneration
  pollTimer = window.setTimeout(() => {
    pollTimer = null
    if (generation === pollGeneration) void pollSpectate(false)
  }, delay)
}

function statusOf(): SpectateStatus | 'idle' {
  return spectateStore.broadcast?.status ?? spectateStore.status
}

function refresh(): void { hooks?.refresh() }

/** 签表页只需要轻量状态，进入观战页后才拉轨迹帧。 */
export async function pollSpectate(force = false): Promise<void> {
  if (!spectateStore.active || !spectateStore.matchId || !isOnlineMode()) return
  const matchId = spectateStore.matchId
  const generation = pollGeneration
  try {
    const state = await fetchSpectateState(matchId, {
      sinceRev: spectateStore.lastStateRev || undefined,
      sinceLog: spectateStore.lastStateRev ? spectateStore.logIndex : undefined,
      sinceCommentary: spectateStore.lastStateRev ? spectateStore.commentaryIndex : undefined,
      sinceFrame: spectateStore.lastStateRev ? spectateStore.timelineFrame : undefined,
    })
    if (generation !== pollGeneration || !spectateStore.active || spectateStore.matchId !== matchId) return
    const before = {
      status: statusOf(),
      rev: spectateStore.broadcast?.traceRev,
      score: spectateStore.state?.score,
      shootout: spectateStore.state?.shootout,
      commentary: spectateStore.commentary.length,
      log: spectateStore.log.length,
      messages: spectateStore.messages,
      timelineFrame: spectateStore.timelineFrame,
      recomputing: !!spectateStore.state?.recomputing,
      error: spectateStore.error,
    }
    applySpectateState(state)
    spectateStore.loading = false
    const shellChanged = force || before.status !== state.broadcast.status ||
      before.rev !== state.traceRev ||
      before.messages !== spectateStore.messages ||
      before.recomputing !== !!spectateStore.state?.recomputing ||
      before.error !== ''
    // 2D 轨迹播放中，仅未来时间线/解说增长无需触发全页重绘（画面循环到对应帧时自动局部同步）。
    const playbackDriven = pesTraceStatus().active
    const changed = shellChanged || (!playbackDriven && (
      before.score?.home !== state.score.home || before.score?.away !== state.score.away ||
      before.shootout?.home !== state.shootout?.home || before.shootout?.away !== state.shootout?.away ||
      before.commentary !== spectateStore.commentary.length || before.log !== spectateStore.log.length ||
      before.timelineFrame !== spectateStore.timelineFrame
    ))
    if (changed) refresh()
    if (state.broadcast.status === 'scheduled') schedulePoll(8_000)
    else if (state.broadcast.status === 'preparing') schedulePoll(1_500)
    // 终场数据（含逐球点球）已收齐后不再轮询；画面循环会把最后一帧和比分播完。
    else if (state.broadcast.status === 'finished' && state.complete) clearPoll()
    else schedulePoll(state.shootout || state.recomputing ? 1_000 : 1_500)
  } catch (error) {
    if (generation !== pollGeneration || !spectateStore.active || spectateStore.matchId !== matchId) return
    spectateStore.error = error instanceof Error ? error.message : '观战状态读取失败'
    spectateStore.loading = false
    refresh()
    schedulePoll(3_000)
  }
}

export function openSpectate(matchId: string, options: { resume?: boolean } = {}): void {
  if (!isOnlineMode()) {
    hooks?.notice('观看杯赛直播需要登录联机账号。')
    return
  }
  if (spectateStore.active && spectateStore.matchId === matchId && !options.resume) {
    refresh()
    return
  }
  if (spectateStore.active) leaveSpectate({ refresh: false })
  resetSpectateStore()
  pollGeneration++
  spectateStore.active = true
  spectateStore.matchId = matchId
  spectateStore.loading = true
  spectateStore.status = 'scheduled'
  writeSessionMatch(matchId)
  hooks?.enter()
  refresh()
  void subscribeSpectate(matchId).then((res) => {
    if (!spectateStore.active || spectateStore.matchId !== matchId) return
    mergeSpectateDanmaku(res.messages)
    refresh()
  }).catch(() => { /* 终场/未开球时订阅失败仍可读取只读状态。 */ })
  void pollSpectate(true)
}

export function leaveSpectate(options: { refresh?: boolean } = {}): void {
  const matchId = spectateStore.matchId
  pollGeneration++
  clearPoll()
  if (matchId && isOnlineMode()) void unsubscribeSpectate(matchId)
  writeSessionMatch(null)
  resetSpectateStore()
  sending = false
  if (options.refresh !== false) hooks?.exit()
}

/** 页面刷新后从 sessionStorage 接回当前观战进度。 */
export function resumeSpectate(): void {
  const matchId = readSessionMatch()
  if (!matchId || spectateStore.active || !isOnlineMode() || ui.bootGate) return
  openSpectate(matchId, { resume: true })
}

export async function submitSpectateDanmaku(): Promise<void> {
  if (!spectateStore.active || !spectateStore.matchId || sending) return
  const input = document.getElementById('spectate-danmaku-input') as HTMLInputElement | null
  const raw = input?.value ?? ''
  if (!raw.trim()) return
  if (spectateStore.broadcast?.status !== 'live') {
    hooks?.notice(spectateStore.broadcast?.status === 'finished' ? '直播已结束，不能再发送弹幕。' : '开球后才能发送弹幕。')
    return
  }
  sending = true
  try {
    const result = await sendSpectateDanmaku(spectateStore.matchId, raw)
    mergeSpectateDanmaku(result.messages)
    if (input) input.value = ''
    refresh()
  } catch (error) {
    hooks?.notice(error instanceof Error ? error.message : '弹幕发送失败')
  } finally {
    sending = false
  }
}

export function toggleSpectateDanmaku(): void {
  spectateStore.danmakuHidden = !spectateStore.danmakuHidden
  refresh()
}

export function spectateBackToCups(): void {
  const cupId = spectateStore.broadcast?.cupId
  leaveSpectate({ refresh: false })
  ui.screen = 'cups'
  if (cupId) ui.seasonCupTab = cupId
  if (hooks) hooks.exit()
  else refresh()
}

// ── 签表入口 ───────────────────────────────────────────────────────────────
type ListCache = { at: number; loading: boolean; seasonIndex: number; broadcasts: SpectateBroadcast[] }
const listCache: ListCache = { at: 0, loading: false, seasonIndex: 0, broadcasts: [] }

export function ensureSpectateList(force = false): void {
  if (!isOnlineMode() || onlineState.status !== 'online' || !onlineState.user) return
  const now = Date.now()
  const staleSeason = listCache.seasonIndex !== game.season.index
  if (listCache.loading) return
  if (!force && !staleSeason && now - listCache.at < 10_000) return
  listCache.loading = true
  void fetchSpectateList().then((data) => {
    listCache.at = Date.now()
    listCache.seasonIndex = game.season.index
    listCache.broadcasts = data.broadcasts
    if (ui.screen === 'cups') refresh()
  }).catch(() => {
    listCache.at = Date.now()
  }).finally(() => {
    listCache.loading = false
  })
}

export function spectateBroadcastFor(cupId: string, fixtureId: string): SpectateBroadcast | undefined {
  return listCache.broadcasts.find((item) => item.cupId === cupId && item.fixtureId === fixtureId)
}

export function spectateEntryHtml(broadcast: SpectateBroadcast | undefined): string {
  if (!broadcast) return ''
  if (broadcast.status === 'scheduled') {
    return `<button type="button" class="btn small ghost" disabled title="开球前不能观看直播">开球 ${esc(kickoffTimeLabel(broadcast.kickoffAt))}</button>`
  }
  if (broadcast.status === 'preparing') {
    return `<span class="tag gold">直播准备中</span>`
  }
  if (broadcast.status === 'live') {
    return `<button type="button" class="btn small primary" data-action="watch-live" data-match="${esc(broadcast.matchId)}">${icon('play', 13)}观看直播</button>`
  }
  return `<span class="tag">已结束</span>`
}

// ── 观战页 ─────────────────────────────────────────────────────────────────
function phaseLabel(broadcast: SpectateBroadcast, state: typeof spectateStore.state, playback: SpectatePlaybackSnapshot | null): string {
  if (playback) {
    if (playback.finished) return '全场结束'
    if (playback.phase === 'shootout') return '点球大战'
    if (playback.phase === 'extra') return '加时赛'
    return playback.half === 2 ? '下半场' : '上半场'
  }
  if (state?.finished || broadcast.status === 'finished') return '全场结束'
  if (state?.phase === 'shootout') return '点球大战'
  if (state?.phase === 'extra') return '加时赛'
  if (state?.half === 2) return '下半场'
  return '上半场'
}

const DANMAKU_ROLL_MS = 9_000
const DANMAKU_FRESH_MS = 2_500
const DANMAKU_TRACK_LIMIT = 36
const historyTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Keep existing nodes and their animations intact when score/clock renders run. */
export function syncSpectateDanmaku(root: ParentNode): void {
  const layer = root.querySelector<HTMLElement>('[data-spectate-danmaku-layer]')
  if (!layer) return
  if (spectateStore.danmakuHidden || spectateStore.broadcast?.status !== 'live') {
    if (layer.childElementCount) layer.replaceChildren()
    return
  }
  const now = serverNow()
  const activeMessages = spectateStore.messages.filter(message => now - message.at < DANMAKU_ROLL_MS + DANMAKU_FRESH_MS)
  const activeIds = new Set(activeMessages.map(message => message.id))
  const shown = new Set<string>()
  for (const child of layer.querySelectorAll<HTMLElement>('[data-message-id]')) {
    const id = child.dataset.messageId!
    if (activeIds.has(id)) shown.add(id)
    else child.remove()
  }
  for (const message of activeMessages.slice(-DANMAKU_TRACK_LIMIT)) {
    const age = now - message.at
    if (shown.has(message.id) || age >= DANMAKU_FRESH_MS || age < -2_000 || shown.size >= DANMAKU_TRACK_LIMIT) continue
    const item = layer.ownerDocument.createElement('span')
    item.className = 'spectate-danmaku-item'
    item.dataset.messageId = message.id
    const lane = [...message.id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 8, 0)
    item.style.top = `${8 + lane * 9}%`
    item.style.animationDuration = `${DANMAKU_ROLL_MS}ms`
    item.textContent = `${message.clubName}：${message.text}`
    item.addEventListener('animationend', () => item.remove(), { once: true })
    layer.append(item)
    shown.add(message.id)
  }
}

function danmakuHistory(): string {
  const messages = spectateStore.messages.slice(-SPECTATE_STATE_DANMAKU_LIMIT).reverse()
  const list = messages.length ? `<ol class="spectate-history-list" aria-label="历史弹幕列表" tabindex="0">${messages.map(message => `<li>
    <time datetime="${new Date(message.at).toISOString()}">${historyTime.format(message.at)}</time><span class="spectate-history-club">${esc(message.clubName)}</span><span class="spectate-history-text">${esc(message.text)}</span>
  </li>`).join('')}</ol>` : '<p class="muted pad">本场还没有弹幕。</p>'
  return panel('历史弹幕', list, { flush: true, className: 'spectate-history', aside: messages.length ? `<span class="muted small">最近 ${messages.length} 条</span>` : undefined })
}

function spectateScoreMainInner(broadcast: SpectateBroadcast, state: typeof spectateStore.state, playback: SpectatePlaybackSnapshot | null): string {
  const score = playback?.score ?? state?.score ?? broadcast.score ?? { home: 0, away: 0 }
  const shootout = playback ? playback.shootout : state?.shootout ?? broadcast.shootout
  const clock = playback?.clock ?? state?.clock ?? broadcast.clock ?? 0
  const duration = broadcast.durationSeconds || LOGIC_MATCH_SECONDS
  const label = phaseLabel(broadcast, state, playback)
  return `
      <b>${score.home} : ${score.away}</b>
      ${shootout ? `<small aria-live="polite">点球 ${shootout.home} : ${shootout.away}</small>` : ''}
      <span class="score-clock">${esc(label)} · <span data-pes-clock>${clockText(displayClock(clock, duration))}</span></span>`
}

/** 观战记分牌：服务器显式标记的超级AI，或联机执教者表里登记为超级AI 的球队（真人教练优先）。 */
function spectateSuperAi(team: SpectateTeam): boolean {
  return !team.human && (team.superAi === true || isSuperAiClub(team.id))
}

function spectateTeamName(team: SpectateTeam): string {
  return spectateSuperAi(team)
    ? `<b class="super-ai-score-name"><span class="super-ai-score-text">${esc(team.name)}</span>${superAiMark('lg', team.id)}</b>`
    : `<b>${esc(team.name)}</b>`
}

export function spectateCoachLabel(team: SpectateTeam): string {
  if (team.human) return '真人教练'
  return spectateSuperAi(team) ? `<span class="super-ai-score-sub">${SUPER_AI_MARK} ${SUPER_AI_NAME}</span>` : 'AI 球队'
}

function scoreboard(broadcast: SpectateBroadcast, state: typeof spectateStore.state, playback: SpectatePlaybackSnapshot | null): string {
  return `<div class="scoreboard pitch-scoreboard spectate-scoreboard">
    <div class="score-team home${spectateSuperAi(broadcast.home) ? ' is-super-ai' : ''}"><span class="spectate-crest" style="background:${esc(broadcast.home.color)}"></span><div class="score-team-text">${spectateTeamName(broadcast.home)}<small>${spectateCoachLabel(broadcast.home)}</small></div></div>
    <div class="score-main" data-spectate-score-main>${spectateScoreMainInner(broadcast, state, playback)}
    </div>
    <div class="score-team away${spectateSuperAi(broadcast.away) ? ' is-super-ai' : ''}"><div class="score-team-text">${spectateTeamName(broadcast.away)}<small>${spectateCoachLabel(broadcast.away)}</small></div><span class="spectate-crest" style="background:${esc(broadcast.away.color)}"></span></div>
  </div>`
}

function spectateFeedSource(playback: SpectatePlaybackSnapshot | null): { mode: 'c' | 'l'; list: readonly unknown[] } {
  if (playback?.commentary.length) return { mode: 'c', list: playback.commentary }
  if (playback) return { mode: 'l', list: playback.log }
  if (spectateStore.commentary.length) return { mode: 'c', list: spectateStore.commentary }
  return { mode: 'l', list: spectateStore.log }
}

const spectateScoreSigCache = new WeakMap<HTMLElement, string>()

/** 观战页的轻量原地 DOM 同步：只更新记分牌与增量新增的文字解说，不触碰弹幕层、球场或全站壳子。 */
export function syncSpectateLiveDom(root: ParentNode): boolean {
  if (ui.screen !== 'spectate' || !spectateStore.active) return false
  const broadcast = spectateStore.broadcast
  if (!broadcast || (broadcast.status !== 'live' && broadcast.status !== 'finished')) return false
  const shell = root.querySelector<HTMLElement>('[data-spectate-shell]')
  if (!shell) return false
  const playback = spectatePlaybackSnapshot()
  const state = spectateStore.state
  const displayedFinished = playback?.finished ?? state?.finished ?? (broadcast.status === 'finished')
  const shellKey = `${broadcast.matchId}|${broadcast.status}|${displayedFinished ? 1 : 0}`
  if (shell.dataset.spectateShell !== shellKey) return false

  const scoreMain = shell.querySelector<HTMLElement>('[data-spectate-score-main]')
  if (scoreMain) {
    const score = playback?.score ?? state?.score ?? broadcast.score ?? { home: 0, away: 0 }
    const shootout = playback ? playback.shootout : state?.shootout ?? broadcast.shootout
    const label = phaseLabel(broadcast, state, playback)
    const sig = `${score.home}:${score.away}:${label}:${shootout ? `${shootout.home}:${shootout.away}` : ''}`
    if (spectateScoreSigCache.get(scoreMain) !== sig) {
      spectateScoreSigCache.set(scoreMain, sig)
      morph(scoreMain, spectateScoreMainInner(broadcast, state, playback))
    }
  }

  const names = { homeName: broadcast.home.name, awayName: broadcast.away.name }
  const duration = broadcast.durationSeconds || LOGIC_MATCH_SECONDS
  const feed = spectateFeedSource(playback)
  const total = feed.list.length

  const aside = shell.querySelector<HTMLElement>('[data-spectate-commentary-aside]')
  if (aside) {
    const text = `已释放 ${total} 条`
    if (aside.textContent !== text) aside.textContent = text
  }

  const logEl = shell.querySelector<HTMLElement>('[data-spectate-commentary]')
  if (logEl) {
    const prevTotal = Number(logEl.dataset.total ?? '-1')
    const prevMode = logEl.dataset.mode ?? ''
    if (feed.mode === prevMode && total === prevTotal) {
      // 无新增解说：零 DOM 操作
    } else if (feed.mode === prevMode && prevTotal > 0 && total > prevTotal && total - prevTotal < 80) {
      const added = feed.list.slice(prevTotal).reverse()
      const html = feed.mode === 'c'
        ? (added as Parameters<typeof renderCommentary>[0][]).map((entry) => renderCommentary(entry, duration, names)).join('')
        : (added as Parameters<typeof renderEvent>[0][]).map((entry) => renderEvent(entry, duration, names)).join('')
      logEl.insertAdjacentHTML('afterbegin', html)
      while (logEl.childElementCount > 80) logEl.lastElementChild?.remove()
      logEl.dataset.total = String(total)
    } else {
      const recent = feed.list.slice(-80).reverse()
      const html = recent.length
        ? (feed.mode === 'c'
          ? (recent as Parameters<typeof renderCommentary>[0][]).map((entry) => renderCommentary(entry, duration, names)).join('')
          : (recent as Parameters<typeof renderEvent>[0][]).map((entry) => renderEvent(entry, duration, names)).join(''))
        : '<p class="muted pad">等待服务端释放第一条解说…</p>'
      logEl.innerHTML = html
      logEl.dataset.mode = feed.mode
      logEl.dataset.total = String(total)
    }
  }
  return true
}

function roundLabel(broadcast: SpectateBroadcast): string {
  const cup = game.world?.seasonCups?.cups.find((item) => item.id === broadcast.cupId)
  return cup ? seasonCupRoundLabel(cup, { round: broadcast.round, stage: broadcast.stage, leg: broadcast.leg }) : `第 ${broadcast.round} 轮`
}

export function renderSpectate(): string {
  if (!spectateStore.active) return emptyState('没有正在观看的直播。')
  const broadcast = spectateStore.broadcast
  const state = spectateStore.state
  const back = `<button type="button" class="btn small ghost" data-action="spectate-exit">${icon('left', 14)}返回杯赛</button>`
  if (spectateStore.error && !broadcast) {
    return panel('杯赛直播', `<p class="hint pad">${esc(spectateStore.error)}</p><p class="pad">${back}</p>`, { flush: true })
  }
  if (!broadcast && spectateStore.loading) {
    return panel('杯赛直播', '<p class="hint pad">正在进入直播…</p>', { flush: true })
  }
  if (!broadcast) return emptyState('没有正在观看的直播。')
  const playback = spectatePlaybackSnapshot()
  const head = `<div class="spectate-head"><div><span class="sc-kicker">${esc(broadcast.cupName)} · ${esc(roundLabel(broadcast))}</span><h2>${esc(broadcast.home.name)} vs ${esc(broadcast.away.name)}</h2></div><div class="spectate-head-actions">${back}</div></div>`
  if (broadcast.status === 'scheduled') {
    return panel('杯赛直播', `${head}<div class="sc-summary"><span>开球时间：<b>${esc(kickoffTimeLabel(broadcast.kickoffAt))}</b></span><span>状态：<b>开球前</b></span><span>入口：<b>任意登录玩家可观看</b></span></div><p class="hint pad">开球后自动进入 2D 直播；刷新或断线重连会接回当前进度。${spectateStore.error ? ` ${esc(spectateStore.error)}` : ''}</p>`, { flush: true })
  }
  if (broadcast.status === 'preparing') {
    return panel('杯赛直播', `${head}<div class="sc-summary"><span>状态：<b>直播准备中</b></span><span>开球时间：<b>${esc(kickoffTimeLabel(broadcast.kickoffAt))}</b></span></div><p class="hint pad">服务端正在生成权威 2D 轨迹，就绪后自动开始播放。${spectateStore.error ? ` ${esc(spectateStore.error)}` : ''}</p>`, { flush: true })
  }
  const names = { homeName: broadcast.home.name, awayName: broadcast.away.name }
  const duration = broadcast.durationSeconds || LOGIC_MATCH_SECONDS
  const feed = spectateFeedSource(playback)
  const commentEntries = feed.list
  const recentFeed = commentEntries.slice(-80).reverse()
  const renderedCommentary = feed.mode === 'c'
    ? (recentFeed as Parameters<typeof renderCommentary>[0][]).map((entry) => renderCommentary(entry, duration, names)).join('')
    : (recentFeed as Parameters<typeof renderEvent>[0][]).map((entry) => renderEvent(entry, duration, names)).join('')
  const canSend = broadcast.status === 'live' && !playback?.finished
  const displayedFinished = playback?.finished ?? state?.finished ?? (broadcast.status === 'finished')
  const composer = `<form class="spectate-composer" data-spectate-form>
      <input id="spectate-danmaku-input" data-keep-value type="text" maxlength="${SPECTATE_DANMAKU_MAX}" autocomplete="off" placeholder="${canSend ? '发一条弹幕…' : broadcast.status === 'finished' ? '直播已结束' : '开球后可发送弹幕'}" ${canSend ? '' : 'disabled'} aria-label="弹幕内容">
      <button class="btn primary small" type="submit" ${canSend ? '' : 'disabled'}>${icon('send', 13)}发送</button>
      <button class="btn small ghost" type="button" data-action="spectate-danmaku-toggle">${spectateStore.danmakuHidden ? '显示弹幕' : '隐藏弹幕'}</button>
    </form>`
  return `<div class="match-shell spectate-shell" data-spectate-shell="${esc(`${broadcast.matchId}|${broadcast.status}|${displayedFinished ? 1 : 0}`)}" style="--home:${esc(broadcast.home.color)};--away:${esc(broadcast.away.color)}">
    ${head}
    <div class="spectate-live-meta">
      <span class="tag ${displayedFinished ? '' : 'good'}">${displayedFinished ? '已终场' : '直播中'}</span>
      <span class="muted small">开球 ${esc(kickoffTimeLabel(broadcast.kickoffAt))} · 比分/解说跟随 2D 播放进度</span>
      ${state?.recomputing ? '<span class="tag gold">教练喊话后正在重算轨迹</span>' : ''}
      ${spectateStore.error ? `<span class="tag warn">${esc(spectateStore.error)}</span>` : ''}
    </div>
    <div class="match-grid spectate-grid">
      <div class="match-main">
        <div class="pitch-stage">
          ${scoreboard(broadcast, state, playback)}
          <div class="pitch-wrap spectate-pitch-wrap"><canvas id="pitch" width="1200" height="768"></canvas><div class="spectate-danmaku-layer" data-spectate-danmaku-layer data-morph-skip aria-hidden="true"></div></div>
        </div>
        ${composer}
        ${danmakuHistory()}
      </div>
      ${panel('文字直播', `<div class="event-log live commentary-log" data-spectate-commentary data-mode="${feed.mode}" data-total="${commentEntries.length}">${renderedCommentary || '<p class="muted pad">等待服务端释放第一条解说…</p>'}</div>`, { flush: true, className: 'live-panel', aside: `<span class="muted small" data-spectate-commentary-aside>已释放 ${commentEntries.length} 条</span>` })}
    </div>
  </div>`
}
