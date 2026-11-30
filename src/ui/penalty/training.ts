import './training.css'
import { createHud, renderPlayerAttrChips, shotHud } from './hud.ts'
import { lockSetPieceFrame } from './frame-lock.ts'
import { attachCameraControls } from './camera-controls.ts'
import { matchAttrRating } from '../../game/scale.ts'
import { PENALTY_EVENT_KEEPER } from '../../game/events/season-events.ts'
import type { Player } from '../../game/types.ts'
import {
  AIM_HALF,
  AIM_HEIGHT,
  ballAt,
  band,
  clamp,
  fromKeeperPad,
  GLOVE_Z,
  keeperAt,
  KICKS,
  makeShot,
  meter,
  planPenaltyKeeperDive,
  postKeeperPose,
  R,
  resolve,
  SPOT,
  STANDARD,
  type Ability,
  type Dive,
  type Kick,
  type Point,
  type Result,
  type Shot,
} from '../../game/penalty/practice.ts'
import {
  ENVIRONMENT_PRESETS,
  type PitchEnvironment,
} from '../../game/penalty/environment.ts'
import { bindEnvControls, ENV_SELECT_HTML } from './env-controls.ts'
import { createGround, type Inspection } from './scene.ts'
import { loadMatchday, type Team } from './matchday.ts'
import { finishBall, netImpact, POST_DURATION, SETTLE, settleNonGoalBall, type Impact } from '../../game/penalty/net.ts'

export interface PenaltyStageContext {
  stage: number
  totalStages: number
  title: string
  eyebrow: string
  env: PitchEnvironment
  prompt: string
  role: 'kick' | 'keep'
  keeperless?: boolean
  forcedKick?: Kick
  forcedOutside?: boolean
  keeperBias?: 'left' | 'right' | 'early' | 'mixed'
  initialPlayerId: string
  maxStagesPerPlayer: number
  playerStages: Record<string, number[]>
  onClear: () => Promise<void>
  nextStageIssue: (playerId: string) => string | undefined
  onNextStage: (playerId: string) => Promise<PenaltyStageContext>
  onAttempt(outcome: {
    result: Result
    defend: boolean
    kick: Kick
    outside: boolean
    aim: Point
    landing: Point
  }): { finished: boolean; passed?: boolean; nextRole?: 'kick' | 'keep'; nextKeeperless?: boolean; message: string; buttonLabel?: string }
}

function options(select: HTMLSelectElement, rows: [string, string][]) {
  select.replaceChildren(...rows.map(([value, label]) => new Option(label, value)))
}
export function playerPenaltyAbility(player?: Player): Ability {
  if (!player) return STANDARD
  const a = { ...STANDARD }
  for (const key of Object.keys(a) as (keyof Ability)[])
    a[key] = clamp(matchAttrRating(key, player.attrs[key], player.positions.GK > 0) / 100)
  return a
}

export async function openPenaltyTraining(
  roster: readonly Player[],
  club: Team,
  stageCtx?: PenaltyStageContext,
  onStart?: () => Promise<void>,
) {
  if (document.querySelector('.penalty-lab')) return
  const d = document.createElement('dialog')
  d.className = 'penalty-lab'
  d.setAttribute('aria-labelledby', 'penalty-title')
  d.innerHTML = `<header class="lab-head">
      <div class="lab-title">
        <span class="lab-eyebrow">${stageCtx ? stageCtx.eyebrow : 'S3 · 自由训练'}</span>
        <h2 id="penalty-title">${stageCtx ? stageCtx.title : '十二码之夜'}</h2>
        <span class="lab-club"><i class="lab-club-dot"></i><span class="lab-club-name"></span></span>
      </div>
      <button class="leave" type="button">${stageCtx ? '返回活动页' : '退出训练'}</button>
    </header>
    <div class="pitch3">
      <div class="ground"></div>${shotHud}
      <div class="pad" tabindex="0" role="group" aria-label="扑救方向盘">
        <svg class="pad-dial" viewBox="-50 -50 100 100" aria-hidden="true">
          <circle class="pad-outer" r="46"/>
          <circle class="pad-deadzone" r="24" stroke-dasharray="3 3"/>
          <g class="pad-ticks">
            <path d="M0 -42v6 M0 42v-6 M-42 0h6 M42 0h-6"/>
            <path d="M-29 -29l5 5 M29 -29l-5 5 M-29 29l5 -5 M29 29l-5 -5" class="pad-diag"/>
          </g>
        </svg>
        <span class="pad-knob">扑</span>
      </div>
    </div>
    <p class="call" role="status" data-tone="info"></p>
    <div class="ratings" aria-live="polite"></div>
    <div class="settings">
      <label><span>视角</span><select class="role"><option value="kick">我来主罚</option><option value="open">无门将练习</option></select></label>
      <label><span class="striker-label">主罚手</span><select class="striker"></select></label>
      ${stageCtx ? '<div class="event-keeper"></div>' : '<label><span>门将</span><select class="keeper"></select></label>'}
      <label><span>踢法</span><select class="kick"></select></label>
      <label><span>触球脚面</span><select class="foot"></select></label>
      <label><span>装备特写</span><select class="inspect"><option value="play">返回训练镜头</option><option value="player">主罚手球衣</option><option value="keeper">门将球衣</option><option value="ball">比赛用球</option></select></label>
      ${ENV_SELECT_HTML}
    </div>
    <footer class="lab-foot">
      <div class="lab-actions">
        <button class="go" type="button" data-phase="ready"></button>
        <button class="next-stage" type="button" hidden></button>
        <button class="replay" type="button" hidden>重放动画</button>
        <label class="trail-toggle" hidden><input type="checkbox" class="show-trail" /><span>显示轨迹线</span></label>
        <button class="repeat" type="button" hidden>重扑同一球</button>
      </div>
      <small class="lab-note">${stageCtx ? '活动关卡 · 不耗联赛体能' : '支持回放与自由视角 · 不影响联赛'}</small>
    </footer>`
  document.body.append(d)
  const el = <E extends HTMLElement = HTMLElement>(s: string) => d.querySelector<E>(s)!
  el('.lab-club-name').textContent = club.name
  el('.lab-club-dot').style.backgroundColor = club.color
  const ctrl = new AbortController(),
    opts = { signal: ctrl.signal }
  let frame = 0,
    ground: ReturnType<typeof createGround> | undefined,
    unlockFrame: (() => void) | undefined
  const end = () => {
    ctrl.abort()
    cancelAnimationFrame(frame)
    unlockFrame?.()
    ground?.dispose()
    d.remove()
  }
  const leave = el<HTMLButtonElement>('.leave')
  leave.addEventListener('click', () => d.close(), opts)
  d.addEventListener('cancel', (e) => { if (leave.disabled) e.preventDefault() }, opts)
  d.addEventListener('close', end, { once: true })
  d.addEventListener('keydown', (e) => e.stopPropagation(), opts)
  d.showModal()
  const stage = el('.ground'),
    status = el('.call'),
    pitch = el('.pitch3'),
    pad = el('.pad'),
    padKnob = el('.pad-knob'),
    hud = createHud(pitch),
    go = el<HTMLButtonElement>('.go')
  unlockFrame = lockSetPieceFrame(d, pitch, ctrl.signal)
  const setStatus = (text: string, tone: 'info' | 'charge' | 'good' | 'warn' | 'bad' = 'info') => {
    status.textContent = text
    status.dataset.tone = tone
  }
  const failed = () => {
    cancelAnimationFrame(frame)
    el('.next-stage').hidden = true
    pitch.hidden = true
    el('.settings').hidden = true
    el('.ratings').hidden = true
    go.hidden = true
    el('.repeat').hidden = true
    setStatus('无法显示 3D 球场：请使用支持 WebGL 2 的浏览器并开启硬件加速。', 'bad')
  }
  pitch.hidden = true
  el('.settings').hidden = true
  el('.ratings').hidden = true
  go.hidden = true
  setStatus('正在加载球员、队服和比赛用球…', 'info')
  let art: Awaited<ReturnType<typeof loadMatchday>>
  try {
    art = await loadMatchday(club)
  } catch (error) {
    console.error('无法加载点球训练场资源', error)
    setStatus('美术资源加载失败，请退出后重试。未消耗次数。', 'bad')
    return
  }
  if (!d.open) {
    art.dispose()
    return
  }
  pitch.hidden = false
  try {
    ground = createGround(stage, art, '十二码之夜')
  } catch (error) {
    console.error('无法创建点球训练场', error)
    art.dispose()
    failed()
    return
  }
  const view = ground
  view.setVaneHost(hud.vaneEl)
  view.canvas.addEventListener('webglcontextlost', failed, opts)
  if (onStart) {
    leave.disabled = true
    setStatus('正在开启关卡…')
    try {
      await onStart()
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '无法开启关卡', 'bad')
      return
    } finally {
      leave.disabled = false
    }
    if (!d.open || pitch.hidden) return
  }
  el('.settings').hidden = false
  el('.ratings').hidden = false
  go.hidden = false
  const inspection = el<HTMLSelectElement>('.inspect')
  const role = el<HTMLSelectElement>('.role'),
    ss = el<HTMLSelectElement>('.striker'),
    gs = d.querySelector<HTMLSelectElement>('.keeper'),
    ks = el<HTMLSelectElement>('.kick'),
    fs = el<HTMLSelectElement>('.foot')
  let activeStageCtx = stageCtx
  const strikers = roster.filter((p) => !p.positions.GK)
  const keepers = gs ? roster.filter((p) => p.positions.GK > 0) : []
  const selectedStriker = () => ss.selectedIndex >= 0 ? strikers[Number(ss.value)] : undefined
  options(ss, strikers.length ? strikers.map((p, i) => [String(i), p.name]) : [['0', '训练前锋']])
  if (gs) options(gs, keepers.length ? keepers.map((p, i) => [String(i), p.name]) : [['0', '训练门将']])
  options(
    ks,
    (Object.keys(KICKS) as Kick[]).map((k) => [k, KICKS[k].label]),
  )
  const feet = () =>
    options(
      fs,
      KICKS[ks.value as Kick].feet.map((f) => [f, f]),
    )
  feet()

  function syncStrikerOptions(forStage: number, lockSelect: boolean, preferPlayerId?: string) {
    if (!activeStageCtx) return
    const maxP = activeStageCtx.maxStagesPerPlayer
    const pStages = activeStageCtx.playerStages
    const targetId = preferPlayerId ?? selectedStriker()?.id
    el('.striker-label').textContent = lockSelect ? '主罚手' : '下一关主罚手'
    ss.replaceChildren(
      ...(strikers.length
        ? strikers.map((p, i) => {
            const used = pStages[p.id] ?? []
            const full = !used.includes(forStage) && used.length >= maxP
            const opt = new Option(`${p.name} (${used.length}/${maxP}关${full ? '·满' : ''})`, String(i))
            if (full) opt.disabled = true
            return opt
          })
        : [new Option('训练前锋', '0')]),
    )
    let nextIdx = targetId ? strikers.findIndex((p) => p.id === targetId) : -1
    if (nextIdx >= 0 && ss.options[nextIdx]?.disabled) nextIdx = -1
    if (nextIdx < 0) nextIdx = [...ss.options].findIndex((o) => !o.disabled)
    if (nextIdx >= 0) ss.value = String(nextIdx)
    else ss.selectedIndex = -1
    ss.disabled = lockSelect || nextIdx < 0
  }

  function applyStageCtxControls() {
    if (!activeStageCtx) return
    el('.lab-eyebrow').textContent = activeStageCtx.eyebrow
    el('#penalty-title').textContent = activeStageCtx.title
    role.value = activeStageCtx.keeperless ? 'open' : 'kick'
    role.disabled = true
    el('.event-keeper').textContent = activeStageCtx.keeperless ? '本关无门将' : PENALTY_EVENT_KEEPER.name
    inspection.disabled = true
    if (activeStageCtx.forcedKick) {
      ks.value = activeStageCtx.forcedKick
      feet()
      ks.disabled = true
      if (activeStageCtx.forcedOutside !== undefined) {
        fs.value = activeStageCtx.forcedOutside ? '外脚背' : KICKS[activeStageCtx.forcedKick].feet[0]
        fs.disabled = true
      } else {
        fs.disabled = false
      }
    } else {
      ks.disabled = false
      fs.disabled = false
    }
    syncStrikerOptions(activeStageCtx.stage, true, activeStageCtx.initialPlayerId)
  }
  applyStageCtxControls()

  type Phase = 'ready' | 'power' | 'flight' | 'done'
  let phase: Phase = 'ready',
    defend = false,
    keeperless = false,
    stageFinished = false,
    aim: Point = { x: 1.9, y: 1.15 },
    power = 0,
    shot: Shot | null = null,
    dive: Dive | null = null
  let elapsed = 0,
    origin = performance.now(),
    paused: number | null = null,
    stopAt = 0,
    activePointer: number | null = null
  let shooter = STANDARD,
    goalie = STANDARD,
    kick: Kick = 'push',
    currentEnv: PitchEnvironment = activeStageCtx?.env ?? ENVIRONMENT_PRESETS.standard,
    bounds = band(kick, shooter, currentEnv)
  function clock() {
    return ((paused ?? performance.now()) - origin) / 1000
  }
  function clearPad() {
    padKnob.removeAttribute('style')
    delete pad.dataset.active
    delete pad.dataset.dived
    activePointer = null
  }
  let impact: Impact | null = null
  let outResult: Result | null = null
  let outcomePlan: { result: Result; at: number } | null = null
  let replaying = false
  let replayOrigin = 0
  let pendingFlightOrigin = false
  let lastOpponentShot: Shot | null = null
  const camCtrl = attachCameraControls(d, pitch, stage, view, () => phase, ctrl.signal)
  const sightEl = pitch.querySelector<HTMLElement>('.pk-sight')
  const replayBtn = el<HTMLButtonElement>('.replay')
  const nextStageBtn = el<HTMLButtonElement>('.next-stage')
  const trailToggle = el<HTMLLabelElement>('.trail-toggle')
  const trailCheck = el<HTMLInputElement>('.show-trail')
  const repeat = el<HTMLButtonElement>('.repeat')
  let progressSaved = false
  let saveFailed = false
  let transitionPending = false
  const hasNextStage = () => !!activeStageCtx && activeStageCtx.stage < activeStageCtx.totalStages

  function refreshNextStageBtn() {
    const ctx = activeStageCtx
    const show = !!ctx && progressSaved && hasNextStage() && !pitch.hidden
    nextStageBtn.hidden = !show
    if (!show) return
    const issue = ctx.nextStageIssue(selectedStriker()?.id ?? '')
    nextStageBtn.disabled = transitionPending || !!issue
    nextStageBtn.title = issue ?? ''
    nextStageBtn.textContent = transitionPending ? '正在进入下一关…' : `下一关（第 ${ctx.stage + 1} 关）`
  }

  async function saveClear() {
    const ctx = activeStageCtx
    if (!ctx || transitionPending || progressSaved) return
    transitionPending = true
    saveFailed = false
    leave.disabled = go.disabled = true
    go.textContent = '正在保存通关…'
    setStatus(`${ctx.prompt} · 正在保存通关…`)
    try {
      await ctx.onClear()
      if (!d.open) return
      progressSaved = true
      if (hasNextStage()) syncStrikerOptions(ctx.stage + 1, false, ctx.initialPlayerId)
      go.textContent = hasNextStage() ? '返回活动页' : '通关 · 返回领奖'
      const issue = hasNextStage() ? ctx.nextStageIssue(selectedStriker()?.id ?? '') : undefined
      setStatus(issue ? `${ctx.prompt} · ${issue}` : ctx.prompt, issue ? 'warn' : 'good')
    } catch (err) {
      if (!d.open) return
      saveFailed = true
      go.textContent = '重试保存通关'
      setStatus(`通关尚未保存：${err instanceof Error ? err.message : '请重试'}`, 'bad')
    } finally {
      transitionPending = false
      leave.disabled = go.disabled = false
      refreshNextStageBtn()
    }
  }

  nextStageBtn.addEventListener('click', async () => {
    const ctx = activeStageCtx
    const pid = selectedStriker()?.id ?? ''
    if (!ctx || !progressSaved || transitionPending || !hasNextStage()) return
    const issue = ctx.nextStageIssue(pid)
    if (issue) {
      setStatus(issue, 'warn')
      refreshNextStageBtn()
      return
    }
    transitionPending = true
    leave.disabled = go.disabled = ss.disabled = true
    refreshNextStageBtn()
    try {
      const nextCtx = await ctx.onNextStage(pid)
      if (!d.open) return
      activeStageCtx = nextCtx
      stageFinished = progressSaved = false
      aim = { x: 1.9, y: 1.15 }
      applyStageCtxControls()
      reset()
    } catch (err) {
      if (!d.open) return
      syncStrikerOptions(ctx.stage + 1, false, pid)
      setStatus(err instanceof Error ? err.message : '无法进入下一关，请重试', 'bad')
    } finally {
      transitionPending = false
      leave.disabled = go.disabled = false
      refreshNextStageBtn()
    }
  }, opts)
  trailCheck.addEventListener(
    'change',
    () => {
      view.setPathVisible(trailCheck.checked)
    },
    opts,
  )
  replayBtn.addEventListener(
    'click',
    () => {
      if (!shot || phase !== 'done') return
      replaying = true
      replayOrigin = paused ?? performance.now()
      lastPhase = null
    },
    opts,
  )
  repeat.addEventListener(
    'click',
    () => {
      if (lastOpponentShot && defend && !activeStageCtx) {
        const previous = lastOpponentShot
        reset()
        start(previous)
      }
    },
    opts,
  )
  function reset() {
    phase = 'ready'
    impact = null
    outResult = null
    outcomePlan = null
    replaying = false
    pendingFlightOrigin = false
    origin = performance.now()
    shot = null
    dive = null
    clearPad()
    camCtrl.reset()
    replayBtn.hidden = true
    nextStageBtn.hidden = true
    trailToggle.hidden = true
    trailCheck.checked = false
    view.setPathVisible(false)
    currentEnv = envCtrl.read()
    defend = role.value === 'keep'
    keeperless = role.value === 'open'
    const currentStriker = selectedStriker()
    const currentKeeper = gs ? keepers[Number(gs.value)] : undefined
    shooter = playerPenaltyAbility(currentStriker)
    goalie = activeStageCtx ? PENALTY_EVENT_KEEPER.ability : playerPenaltyAbility(currentKeeper)
    kick = ks.value as Kick
    bounds = band(kick, shooter, currentEnv)
    renderPlayerAttrChips(
      el('.ratings'),
      currentStriker,
      keeperless ? undefined : currentKeeper,
      '球员属性',
    )
    view.dress(currentStriker, activeStageCtx ? PENALTY_EVENT_KEEPER : currentKeeper)
    view.setEnvironment(currentEnv)
    view.setKeeperless(keeperless)
    const inspecting = inspection.value !== 'play'
    const camBar = pitch.querySelector<HTMLElement>('.cam-bar')
    if (camBar) camBar.hidden = inspecting
    view.inspect(inspection.value as Inspection)
    view.mode(defend)
    view.path([])
    repeat.hidden = Boolean(activeStageCtx) || !defend || !lastOpponentShot
    pad.hidden = !defend || inspecting
    if (gs) gs.disabled = keeperless
    hud.reset(!inspecting, defend, bounds)
    hud.environment(currentEnv)
    hud.meta(
      activeStageCtx?.eyebrow ?? (defend ? '守门训练' : keeperless ? '自由练习' : '主罚训练'),
      defend
        ? currentKeeper?.name ?? '训练门将'
        : `${KICKS[kick].label} · ${fs.value}`,
    )
    if (!activeStageCtx?.forcedKick) ks.disabled = defend
    if (activeStageCtx?.forcedOutside === undefined) fs.disabled = defend
    go.disabled = false
    go.dataset.phase = 'ready'
    go.textContent = defend ? '让对手主罚' : activeStageCtx ? '蓄力射门' : '瞄准好了 · 开始蓄力'
    setStatus(
      activeStageCtx
        ? activeStageCtx.prompt
        : defend
          ? '观察助跑，推方向盘扑救'
          : keeperless
            ? '拖动准星瞄准 · 点击蓄力'
            : '拖动准星（可拖到门框外预判风偏）',
      'info',
    )
    if (inspecting) {
      pad.hidden = repeat.hidden = go.hidden = true
      setStatus(`${club.name} · 装备特写。切回训练镜头即可继续。`, 'info')
    } else go.hidden = false
  }
  const envCtrl = bindEnvControls(d, reset, ctrl.signal, activeStageCtx?.env)
  for (const select of [role, ss, gs, ks, fs, inspection])
    select?.addEventListener(
      'change',
      () => {
        if (select === ks) feet()
        if (select === role && role.value === 'open' && inspection.value === 'keeper') {
          inspection.value = 'play'
        }
        if (stageFinished && activeStageCtx) {
          if (select === ss) {
            const issue = activeStageCtx.nextStageIssue(selectedStriker()?.id ?? '')
            setStatus(issue ? `${activeStageCtx.prompt} · ${issue}` : activeStageCtx.prompt, issue ? 'warn' : 'good')
            refreshNextStageBtn()
          }
          return
        }
        reset()
      },
      opts,
    )
  function start(previous?: Shot) {
    if (stageFinished) {
      if (!transitionPending) {
        if (saveFailed) void saveClear()
        else d.close()
      }
      return
    }
    if (phase === 'done') {
      reset()
      return
    }
    if (phase === 'flight') return
    if (!defend && phase === 'ready') {
      phase = 'power'
      if (activeStageCtx) ks.disabled = fs.disabled = true
      hud.charge()
      origin = performance.now()
      go.dataset.phase = 'power'
      go.textContent = '锁定力度 · 起脚'
      setStatus('越高越有力，停在右侧上下限范围标记内为最佳力度。', 'charge')
      return
    }
    const seed = crypto.getRandomValues(new Uint32Array(1))[0],
      rnd = () => Math.random()
    if (defend) {
      const k = (Object.keys(KICKS) as Kick[])[Math.floor(rnd() * 4)],
        b = band(k, shooter, currentEnv)
      const x = k === 'chip' ? (rnd() - 0.5) * 1.4 : (rnd() < 0.5 ? -1 : 1) * (0.8 + rnd() * 2.5)
      shot =
        previous ??
        makeShot(
          k,
          k === 'snap' && rnd() < 0.5,
          { x, y: 0.3 + rnd() * 1.8 },
          b.center + (rnd() - 0.5) * 0.24,
          shooter,
          seed,
          currentEnv,
        )
      lastOpponentShot = shot
      dive = null
      pad.dataset.active = 'true'
    } else {
      power = meter(clock(), bounds.cycle)
      shot = makeShot(kick, fs.value === '外脚背', aim, power, shooter, seed, currentEnv)
      hud.lock(power, shot.zone)
      dive = keeperless ? null : planPenaltyKeeperDive(shot, kick, goalie, rnd, currentEnv, activeStageCtx?.keeperBias)
    }
    replayBtn.hidden = true
    nextStageBtn.hidden = true
    trailToggle.hidden = true
    trailCheck.checked = false
    view.setPathVisible(false)
    replaying = false
    outResult = null
    outcomePlan = resolve(shot, dive, goalie, { keeperless, env: currentEnv })
    camCtrl.setReplayReady(false)
    repeat.hidden = true
    origin = performance.now()
    pendingFlightOrigin = true
    phase = 'flight'
    go.disabled = true
    go.dataset.phase = 'flight'
    go.textContent = defend ? '观察出脚…' : '射门中…'
    setStatus(defend ? '对手开始助跑！看准球路，向那个方向推。' : '观察实际落点与球路变化。', 'info')
  }
  go.addEventListener('click', () => start(), opts)
  const lead = () => (defend ? 1.25 : 0.3)
  function commitDive(right: number, up: number) {
    if (!defend || phase !== 'flight' || dive) return
    const dir = fromKeeperPad(right, up)
    let maxReach: number | undefined
    if (shot && shot.time >= 0.7 && Math.sign(dir.x) === Math.sign(shot.target.x)) {
      maxReach = clamp(Math.hypot(shot.target.x, shot.target.y - 1.06), 0.35, 2.95)
    }
    dive = { at: clock() - lead(), dir, maxReach }
    if (shot) outcomePlan = resolve(shot, dive, goalie, { keeperless, env: currentEnv })
    const n = Math.hypot(right, up)
    padKnob.style.transform = `translate(${(right / n) * 26}px,${(-up / n) * 26}px)`
    pad.dataset.dived = 'true'
  }
  function pointer(e: PointerEvent) {
    if (activePointer !== e.pointerId) return
    if (defend) {
      const r = pad.getBoundingClientRect(),
        x = e.clientX - r.left - r.width / 2,
        y = r.top + r.height / 2 - e.clientY
      if (Math.hypot(x, y) > r.width * 0.18) commitDive(x, y)
    } else if (phase === 'ready') aim = view.aimAt(e.clientX, e.clientY) ?? aim
  }
  for (const node of [stage, pad]) {
    node.addEventListener(
      'pointerdown',
      (e) => {
        if (node === stage && camCtrl.shouldInterceptAim(e, phase)) return
        if (
          activePointer !== null ||
          (defend ? node !== pad || phase !== 'flight' : node !== stage || phase !== 'ready')
        )
          return
        node.setPointerCapture(e.pointerId)
        activePointer = e.pointerId
        if (!defend) hud.drag(true)
        pointer(e)
      },
      opts,
    )
    node.addEventListener('pointermove', pointer, opts)
    node.addEventListener(
      'lostpointercapture',
      (e) => {
        if (e.pointerId === activePointer) {
          activePointer = null
          hud.drag(false)
        }
      },
      opts,
    )
  }
  d.addEventListener(
    'keydown',
    (e) => {
      if (e.target instanceof HTMLSelectElement) return
      const ds: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, 1],
        ArrowDown: [0, -1],
        q: [-1, 1],
        e: [1, 1],
        z: [-1, -1],
        c: [1, -1],
      }
      const dir = ds[e.key]
      if (!dir) return
      e.preventDefault()
      if (defend) commitDive(...dir)
      else if (phase === 'ready')
        aim = { x: clamp(aim.x + 0.13 * dir[0], -AIM_HALF, AIM_HALF), y: clamp(aim.y + 0.13 * dir[1], R, AIM_HEIGHT) }
    },
    opts,
  )
  function pause() {
    if (paused === null) paused = performance.now()
    activePointer = null
  }
  function resume() {
    if (paused !== null && !document.hidden) {
      origin += performance.now() - paused
      paused = null
    }
  }
  window.addEventListener('blur', pause, opts)
  window.addEventListener('focus', resume, opts)
  document.addEventListener('visibilitychange', () => (document.hidden ? pause() : resume()), opts)
  let lastAim: Point | null = null,
    lastPhase: Phase | null = null,
    lastRevision = -1,
    lastIdleWeatherAt = 0
  function tick() {
    frame = requestAnimationFrame(tick)
    if (paused !== null) return
    const now = performance.now()
    if (pendingFlightOrigin) {
      pendingFlightOrigin = false
      if (!dive) origin = performance.now()
    }
    elapsed = clock()
    if (phase === 'power') hud.value(meter(elapsed, bounds.cycle))
    let animT = -2
    if (phase === 'flight') {
      animT = elapsed - lead()
    } else if (phase === 'done') {
      if (replaying) {
        const repElapsed = (((paused ?? performance.now()) - replayOrigin) / 1000) * (camCtrl.slowMo ? 0.5 : 1)
        animT = -lead() + repElapsed
        if (animT >= stopAt + POST_DURATION) {
          animT = stopAt + POST_DURATION
          replaying = false
        }
      } else {
        animT = Math.min(stopAt + POST_DURATION, elapsed - lead())
      }
    }

    if (phase === 'flight' && shot) {
      const out = outcomePlan ?? resolve(shot, dive, goalie, { keeperless, env: currentEnv })
      if (animT >= out.at) {
        phase = 'done'
        outResult = out.result
        delete pad.dataset.active
        impact = netImpact(shot, out.result)
        stopAt = out.at
        const n = 40
        view.path(Array.from({ length: n + 1 }, (_, i) => ballAt(shot!, (stopAt * i) / n)))
        hud.outcome(out.result, defend, `力度${shot.zone}`)
        const isGoal = out.result === '进球' || out.result === '碰到仍进'
        replayBtn.hidden = false
        replayBtn.textContent = isGoal ? '重放进球' : '重放动画'
        trailToggle.hidden = false
        trailCheck.checked = false
        view.setPathVisible(false)
        camCtrl.setReplayReady(true)
        const tone = isGoal
          ? defend
            ? 'bad'
            : 'good'
          : out.result === '抱住' || out.result === '挡出'
            ? defend
              ? 'good'
              : 'warn'
            : out.result === '击中门框'
              ? 'warn'
              : defend
                ? 'good'
                : 'bad'
        if (activeStageCtx) {
          const step = activeStageCtx.onAttempt({
            result: out.result,
            defend,
            kick,
            outside: fs.value === '外脚背',
            aim,
            landing: shot.target,
          })
          activeStageCtx.prompt = step.message
          setStatus(`${out.result} · ${shot.zone} · ${step.message}`, step.finished ? (step.passed ? 'good' : 'bad') : tone)
          if (step.nextRole) role.value = step.nextKeeperless ? 'open' : 'kick'
          if (step.finished) {
            stageFinished = true
            go.disabled = false
            go.dataset.phase = 'done'
            go.textContent = step.buttonLabel ?? '返回活动页'
            if (step.passed) void saveClear()
          } else {
            go.disabled = false
            go.dataset.phase = 'done'
            go.textContent = step.buttonLabel ?? '下一脚'
          }
        } else {
          setStatus(
            `${out.result} · 力度${shot.zone}。${defend ? (dive ? '可拖拽画面移动视角、点重放或勾选显示轨迹线。' : '本球选择留在中路。可拖拽画面移动视角或点重放。') : '可拖拽旋转视角、重放或勾选轨迹线。'}`,
            tone,
          )
          go.disabled = false
          go.dataset.phase = 'done'
          go.textContent = '再练一球'
          repeat.hidden = !defend
        }
      }
    }

    const afterLine = phase === 'done' ? Math.max(0, animT - stopAt) : 0
    const sinceImpact = impact && animT > stopAt ? afterLine - impact.delay : -1
    const netMoving = !!impact && sinceImpact >= -0.2 && sinceImpact < SETTLE
    const postMoving =
      phase === 'done' && (replaying || (elapsed - lead() - stopAt < POST_DURATION + 0.12))
    const weatherAnimating = currentEnv.weather !== 'clear' || currentEnv.windSpeed > 0.1
    const idleWeatherOnly =
      !netMoving &&
      !postMoving &&
      inspection.value === 'play' &&
      phase !== 'flight' &&
      phase !== 'power' &&
      lastPhase === phase &&
      lastAim === aim &&
      lastRevision === view.revision
    if (idleWeatherOnly && !weatherAnimating) return
    if (idleWeatherOnly && now - lastIdleWeatherAt < 22) return
    lastIdleWeatherAt = now
    lastPhase = netMoving || postMoving ? null : phase
    lastAim = aim
    lastRevision = view.revision

    const kPose =
      shot && animT > stopAt
        ? postKeeperPose(dive, goalie, stopAt, afterLine, outResult === '抱住', currentEnv)
        : { ...keeperAt(dive, goalie, animT, currentEnv), landed: 0 }

    let ballPos = { x: 0, y: R, z: SPOT }
    if (shot) {
      if (animT <= 0) {
        ballPos = { x: 0, y: R, z: SPOT }
      } else if (animT <= stopAt) {
        ballPos = ballAt(shot, animT)
      } else if (impact) {
        ballPos = finishBall(shot, impact, afterLine)
      } else {
        const p0 = ballAt(shot, stopAt)
        const u0 = clamp(stopAt / shot.time)
        const du = 1 / Math.max(0.15, shot.time)
        const vel = {
          x: (shot.target.x + shot.curve * 4 * (1 - 2 * u0)) * du,
          y: (shot.target.y - R + shot.arc * 4 * (1 - 2 * u0)) * du,
          z: -SPOT * du,
        }
        const kind =
          outResult === '抱住'
            ? 'catch'
            : outResult === '挡出'
              ? 'parry'
              : outResult === '击中门框'
                ? 'frame'
                : 'miss'
        const glovesMid = {
          x: (kPose.left.x + kPose.right.x) * 0.5,
          y: (kPose.left.y + kPose.right.y) * 0.5,
          z: GLOVE_Z + 0.04,
        }
        ballPos = settleNonGoalBall(p0, vel, kind, afterLine, glovesMid)
      }
    }

    view.draw(
      ballPos,
      kPose,
      phase === 'flight' || phase === 'done' ? clamp(1 + animT / lead()) : 0,
      sinceImpact >= 0 && sinceImpact < SETTLE ? impact : null,
      sinceImpact,
      elapsed * 0.55,
      performance.now() / 1000,
      shot && (phase === 'flight' || phase === 'done') ? Math.max(0, animT) : 0,
    )
    if (sightEl) {
      const hideSight = defend || inspection.value !== 'play' || replaying || view.isCustomCamera || camCtrl.freeLook
      sightEl.style.visibility = hideSight ? 'hidden' : 'visible'
      if (!hideSight) hud.locate(view.aimScreen(aim))
    }
  }
  reset()
  tick()
}
