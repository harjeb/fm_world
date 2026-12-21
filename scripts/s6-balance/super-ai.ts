/**
 * S6 双引擎平衡性测试 · §八 超级AI 赛日决策专项。
 *
 * 目标：证明「超级AI 的收益只来自真实的选择 / 战术 / 决策」，而不是引擎里的隐藏加成。
 * 全部输入都来自固定预录决策快照（本文件的常量与 `src/game/super-ai-matchday.ts` 的纯函数），
 * 不调用任何外部 LLM，不依赖网络，同一 `--seed` 重跑逐字节一致。
 *
 * 三个层次：
 *   A. 决策层（无引擎）：把预录的比赛剧本（分钟 → 净胜球 → 体能 → 人数）喂给
 *      `evaluateCustomMatchPlanRules(buildSuperAiMatchPlanRules(conserve))`，记录**实际触发分钟**、
 *      **发出的动作**（心态 / 指令补丁 / 变阵）以及**比分变化后恢复主战术**的时刻。
 *      覆盖：领先2球降速保体、领先1球终盘控场、60'后落后反扑、72'后全力强攻、
 *      两回合总比分判断（effectiveDiff = 净胜球 + shootoutOffset）。
 *   B. 赛前层（无引擎）：`hardenSuperAiLineup` 的伤停替换 / 跨位修正 / 体能轮换，
 *      `buildSuperAiAutoSubs` 的定时换人与体力阈值规则，`superAiShoutSchedule` 的喊话时刻。
 *   C. 引擎层（真实模拟）：普通vs普通、超级vs普通、超级vs超级三组对照 + 同名单 on/off 配对，
 *      两套引擎各跑一遍，记录战报里实际出现的 tactic/sub/shout 事件（真实分钟 + 真实结果）。
 *
 * 隐藏加成对照（hidden-bonus control）：把同一份决策（同样的 MatchPlanRule / AutoSubPlan）
 *   分别以「超级AI 生成」与「手工原样挂载」两种方式传入，同种子同输入跑两套引擎，
 *   比分/射门/xG 必须逐位一致；再对引擎源码做 `super-?ai` 静态扫描，命中必须为 0。
 *   两者同时成立才能说「超级AI 没有任何引擎侧隐藏加成」。
 *
 * 输出：`scripts/s6-balance/out/super-ai/`（`scripts/s6-balance/out/` 已被 .gitignore 忽略，大文件不入库）
 *   super-ai.json / super-ai.csv
 *
 * 复现：
 *   npx tsx scripts/s6-balance/super-ai.ts --pairs 4 --seed 20261218
 *   npx tsx scripts/s6-balance/super-ai.ts --pairs 8 --seed 20261218 --only decisions
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildFixture, loadBaseSquad } from './fixtures.ts'
import type { Fixture as BalanceFixture } from './fixtures.ts'
import { runFast, runPes, type PlayedMatch } from './core.ts'
import { meanCI, type CI } from './stats.ts'
import {
  analyzeScheduleCongestion,
  buildSuperAiAutoSubs,
  buildSuperAiMatchPlanRules,
  classifyOpponentTags,
  collectOpponentHeadToHead,
  hardenSuperAiLineup,
  projectKickoffCondition,
} from '../../src/game/super-ai-matchday.ts'
import { superAiShoutSchedule, type SuperAiShout } from '../../src/game/super-ai.ts'
import { PesEngine } from '../../src/game/pes/engine.ts'
import { PesGame } from '../../src/game/pes/game.ts'
import { MatchEngine } from '../../src/game/match/engine.ts'
import type { ScheduledMatchShout } from '../../src/game/types.ts'
import { evaluateCustomMatchPlanRules, type MatchPlanRule, type MatchPlanRuleRuntimeState } from '../../src/game/pes/tactical-plan.ts'
import { LOGIC_MATCH_SECONDS } from '../../src/game/match/time.ts'
import { FORMATIONS } from '../../src/game/data/formations.ts'
import type { AutoSubPlan, Lineup, Player } from '../../src/game/types.ts'
import type { MatchState } from '../../src/game/match/types.ts'

/* ============================== CLI ============================== */

const argv = process.argv.slice(2)
function arg(name: string, fallback?: string): string | undefined {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return fallback
  const eq = hit.indexOf('=')
  if (eq >= 0) return hit.slice(eq + 1)
  const next = argv[argv.indexOf(hit) + 1]
  return next && !next.startsWith('--') ? next : 'true'
}

const SEED_BASE = Number(arg('seed', '20261218'))
const PAIRS = Number(arg('pairs', '4'))
const ENGINES = (arg('engines', 'pes,fast')!.split(',') as ('pes' | 'fast')[])
const ONLY = arg('only')
const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = arg('out', join(HERE, 'out', 'super-ai'))!
const SEED = SEED_BASE >>> 0

const shouldRun = (section: string) => !ONLY || ONLY.split(',').includes(section)
/** 分节跑时另存一份，避免把全量结果覆盖成局部结果。 */
const OUT_NAME = ONLY ? `super-ai-${ONLY.replace(/,/g, '-')}` : 'super-ai'

/** 与 fixtures.ts `seedFor` 同口径的确定性种子（fnv1a）。 */
function seedFor(base: number, scenario: string, pair: number): number {
  const text = `${base}:${scenario}:${pair}`
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash % 0x7fffffff
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r3 = (v: number) => Math.round(v * 1000) / 1000

/* ==================== A. 固定预录决策快照 ==================== */

/**
 * 一条剧本 = 若干「从第 N 分钟起，净胜球为 X」的段落。
 * 全部是常量，不由任何引擎或随机数生成 —— 这就是「固定预录决策快照」。
 */
type StoryPhase = { fromMinute: number; scoreDiff: number }

type DecisionStory = {
  id: string
  label: string
  /** 该剧本里哪一方是超级AI（只有己方会评估规则）。 */
  scenario: '普通vs普通' | '超级vs普通' | '超级vs超级'
  phases: StoryPhase[]
  /** 淘汰赛次回合：上一回合比分（换算成本场主客方向后的 offset）。0 表示单场。 */
  shootoutOffsetDiff: number
  /** 逐分钟体能曲线（%），用于 avgStaminaBelow 条件与体能轮换。 */
  avgStamina: (minute: number) => number
  expectRules: string[]
}

const drain = (from: number, to: number) => (minute: number) =>
  minute <= 0 ? from : from + ((to - from) * Math.min(90, minute)) / 90

export const DECISION_STORIES: DecisionStory[] = [
  {
    id: 'lead2-protect',
    label: '领先2球降速保体',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: 0 }, { fromMinute: 22, scoreDiff: 2 }],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 88),
    expectRules: ['super_ai_lead2_protect'],
  },
  {
    id: 'lead1-closeout',
    label: '领先1球终盘控场',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: 1 }],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 84),
    expectRules: ['super_ai_lead1_closeout'],
  },
  {
    id: 'trail-push-then-allout',
    label: "60'后落后反扑 + 72'后全力强攻",
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: 0 }, { fromMinute: 35, scoreDiff: -1 }, { fromMinute: 58, scoreDiff: -2 }],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 76),
    expectRules: ['super_ai_trail_push', 'super_ai_trail2_allout'],
  },
  {
    id: 'lead2-then-collapse-recover',
    label: '领先2球 → 被追平 → 恢复主战术',
    scenario: '超级vs超级',
    phases: [
      { fromMinute: 0, scoreDiff: 0 },
      { fromMinute: 15, scoreDiff: 2 },
      { fromMinute: 63, scoreDiff: 1 },
      { fromMinute: 78, scoreDiff: 0 },
    ],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 80),
    expectRules: ['super_ai_lead2_protect', 'super_ai_lead1_closeout', '<base>'],
  },
  {
    // 判别性用例：本场净胜 1 球，但首回合 0-1 → 总比分 +2。
    // 若不读 offset（effectiveDiff = 1），只能等到 70' 触发「领先1球控场」；
    // 读了 offset（effectiveDiff = 2）则在开球即触发「领先两球降速」。
    id: 'aggregate-leading',
    label: '两回合总比分 +2（本场 1-0 / 首回合 1-0）',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: 1 }],
    shootoutOffsetDiff: 1,
    avgStamina: drain(100, 86),
    expectRules: ['super_ai_lead2_protect'],
  },
  {
    id: 'aggregate-leading-no-offset',
    label: '对照：同样的本场 1-0，但没有首回合分数（单场口径）',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: 1 }],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 86),
    expectRules: ['super_ai_lead1_closeout'],
  },
  {
    // 判别性用例：本场落后 1 球 + 首回合落后 1 球 → 总比分落后 2，72' 应切「全力强攻」。
    id: 'aggregate-trailing',
    label: '两回合总比分 −2（本场 0-1 / 首回合 0-1）',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: -1 }],
    shootoutOffsetDiff: -1,
    avgStamina: drain(100, 78),
    expectRules: ['super_ai_trail_push', 'super_ai_trail2_allout'],
  },
  {
    id: 'aggregate-trailing-no-offset',
    label: '对照：同样的本场 0-1，但总比分只有 1 球差距',
    scenario: '超级vs普通',
    phases: [{ fromMinute: 0, scoreDiff: -1 }],
    shootoutOffsetDiff: 0,
    avgStamina: drain(100, 78),
    expectRules: ['super_ai_trail_push'],
  },
]

type Firing = {
  minute: number
  ruleId: string | null
  ruleName: string | null
  mentality: string | null
  actionKeys: string[]
  recoveredToBase: boolean
}

type DecisionRun = {
  storyId: string
  label: string
  scenario: string
  conserveStamina: boolean
  shootoutOffsetDiff: number
  firings: Firing[]
  firstTriggerMinute: Record<string, number | null>
  recoveredAtMinute: number | null
  expectedRules: string[]
  missingRules: string[]
}

function scoreDiffAt(story: DecisionStory, minute: number): number {
  let diff = 0
  for (const phase of story.phases) if (minute >= phase.fromMinute) diff = phase.scoreDiff
  return diff
}

export function runDecisionStory(story: DecisionStory, conserveStamina: boolean): DecisionRun {
  const rules: MatchPlanRule[] = buildSuperAiMatchPlanRules(conserveStamina)
  let state: MatchPlanRuleRuntimeState | undefined
  const firings: Firing[] = []
  let recoveredAtMinute: number | null = null
  let prevKey = 'base'
  for (let minute = 0; minute <= 90; minute++) {
    const scoreDiff = scoreDiffAt(story, minute)
    const res = evaluateCustomMatchPlanRules(
      rules,
      {
        minute,
        scoreDiff,
        effectiveDiff: scoreDiff + story.shootoutOffsetDiff,
        ownOnPitch: 11,
        oppOnPitch: 11,
        avgStaminaPct: story.avgStamina(minute),
        isKickoff: minute === 0,
      },
      state,
    )
    state = res.nextState
    if (!res.changed) continue
    const key = res.targetKey
    if (key === prevKey) continue
    prevKey = key
    const patch = (res.rule?.action.instructionPatch ?? {}) as Record<string, unknown>
    firings.push({
      minute,
      ruleId: res.rule?.id ?? null,
      ruleName: res.rule?.name ?? null,
      mentality: res.rule?.action.mentality ?? null,
      actionKeys: Object.entries(patch).map(([k, v]) => `${k}=${String(v)}`),
      recoveredToBase: key === 'base',
    })
    if (key === 'base' && recoveredAtMinute === null) recoveredAtMinute = minute
  }
  const firstTriggerMinute: Record<string, number | null> = {}
  for (const id of story.expectRules) {
    if (id === '<base>') {
      firstTriggerMinute[id] = recoveredAtMinute
      continue
    }
    const hit = firings.find((f) => f.ruleId === id)
    firstTriggerMinute[id] = hit ? hit.minute : null
  }
  const missingRules = story.expectRules.filter((id) => firstTriggerMinute[id] === null)
  return {
    storyId: story.id,
    label: story.label,
    scenario: story.scenario,
    conserveStamina,
    shootoutOffsetDiff: story.shootoutOffsetDiff,
    firings,
    firstTriggerMinute,
    recoveredAtMinute,
    expectedRules: story.expectRules,
    missingRules,
  }
}

/* ==================== B. 赛前层固定快照 ==================== */

/** 固定体能快照：把「锁定阵容时」每个人的体能写成常量，不随引擎变化。 */
const CONDITION_SNAPSHOT: Record<number, number> = {
  0: 68, 1: 66, 2: 90, 3: 72, 4: 95, 5: 64, 6: 98, 7: 70, 8: 96, 9: 52, 10: 47,
}

type HardeningRun = {
  label: string
  conserveStamina: boolean
  restBelow: number
  fixes: string[]
  fixCounts: Record<string, number>
  startersAfter: { slotId: string; position: string; playerId: string }[]
  benchCount: number
  benchPositions: Record<string, number>
}

function applyConditionSnapshot(lineup: Lineup, players: Player[]): void {
  const byId = new Map(players.map((p) => [p.id, p]))
  lineup.starters.forEach((starter, idx) => {
    const player = byId.get(starter.playerId)
    if (!player) return
    const cond = CONDITION_SNAPSHOT[idx]
    if (cond !== undefined) player.condition = cond
    delete (player as { recoveryAt?: number }).recoveryAt
  })
}

function runHardeningSnapshots(): HardeningRun[] {
  const out: HardeningRun[] = []
  for (const conserveStamina of [false, true]) {
    const squad = loadBaseSquad('mirror65')
    const players = squad.roster
    const lineup: Lineup = structuredClone(squad.lineup)
    applyConditionSnapshot(lineup, players)
    const restBelow = conserveStamina ? 74 : 70
    // 伤停快照：把首发里的第 6 人标记为伤停，验证「替换伤停」护栏真的换人。
    const injured = new Set<string>()
    const victim = lineup.starters[5]
    if (victim) injured.add(victim.playerId)
    const res = hardenSuperAiLineup({
      players,
      lineup,
      kickoffAt: 0,
      gameDayMs: 86_400_000,
      injuredIds: injured,
      suspendedIds: new Set<string>(),
      restBelow,
    })
    const fixCounts: Record<string, number> = {}
    for (const fix of res.fixes) {
      const key = fix.split(':')[0]
      fixCounts[key] = (fixCounts[key] ?? 0) + 1
    }
    const slotPos = slotPositionLookup()
    const benchPositions: Record<string, number> = {}
    for (const id of res.lineup.bench) {
      const player = players.find((p) => p.id === id)
      if (!player) continue
      const pos = player.positions.GK > 0 ? 'GK' : topPosition(player)
      benchPositions[pos] = (benchPositions[pos] ?? 0) + 1
    }
    out.push({
      label: conserveStamina ? '密集赛程（conserveStamina=true, restBelow=74）' : '常规赛程（restBelow=70）',
      conserveStamina,
      restBelow,
      fixes: res.fixes,
      fixCounts,
      startersAfter: res.lineup.starters.map((s) => ({ slotId: s.slotId, position: slotPos[s.slotId] ?? '?', playerId: s.playerId })),
      benchCount: res.lineup.bench.length,
      benchPositions,
    })
  }
  return out
}

function slotPositionLookup(): Record<string, string> {
  // 阵型槽位 → 位置（只用于报表可读性，不参与任何决策）。
  const squad = loadBaseSquad('mirror65')
  const formation = FORMATIONS[squad.lineup.formationId]
  const out: Record<string, string> = {}
  for (const slot of formation?.slots ?? []) out[slot.id] = slot.position
  return out
}

function topPosition(player: Player): string {
  const entries = Object.entries(player.positions) as [string, number][]
  entries.sort((a, b) => b[1] - a[1])
  return entries[0]?.[0] ?? '?'
}

type AutoSubSnapshot = {
  label: string
  conserveStamina: boolean
  timed: { atMinute: number | undefined; outId: string; inId: string }[]
  staminaBelow: number | null | undefined
  staminaMinMinute: number | undefined
  conditionRules: { targetKind: string; targetValue: string; minMinute: number | undefined; staminaBelow: number | undefined }[]
  strictProficiency: boolean
}

function runAutoSubSnapshots(): AutoSubSnapshot[] {
  const out: AutoSubSnapshot[] = []
  for (const conserveStamina of [false, true]) {
    const squad = loadBaseSquad('mirror65')
    const plan = buildSuperAiAutoSubs({ players: squad.roster, lineup: squad.lineup, conserveStamina })
    out.push({
      label: conserveStamina ? '密集赛程自动换人（conserveStamina=true）' : '常规自动换人（conserveStamina=false）',
      conserveStamina,
      timed: plan.timed.map((t) => ({ atMinute: t.atMinute, outId: t.outId, inId: t.inId })),
      staminaBelow: plan.staminaBelow,
      staminaMinMinute: plan.staminaMinMinute,
      conditionRules: (plan.conditionRules ?? []).map((r) => ({
        targetKind: r.targetKind,
        targetValue: String(r.targetValue),
        minMinute: r.minMinute,
        staminaBelow: r.staminaBelow,
      })),
      strictProficiency: Boolean(plan.strictProficiency),
    })
  }
  return out
}

/** 固定喊话快照（对应超级AI 的赛前喊话计划，不含任何 LLM 输出）。 */
const SHOUT_SNAPSHOT: SuperAiShout[] = [
  { minute: 1, kind: 'encourage' },
  { minute: 45, kind: 'calm_down' },
  { minute: 75, kind: 'demand_more' },
  // 95' 超过超级AI 的最晚喊话分钟（85），用来验证夹紧而不是静默丢弃。
  { minute: 95, kind: 'encourage' },
]

function runScheduleSnapshots() {
  const squad = loadBaseSquad('mirror65')
  const players = squad.roster
  const lineup = structuredClone(squad.lineup)
  applyConditionSnapshot(lineup, players)
  // 赛程密度快照：下一场在本场开球 +5h / +30h，用来验证 8 小时窗口与 restBelow 抬升。
  const congestion = [5 * 3_600_000, 30 * 3_600_000].map((gap) => {
    const clubId = 'A'
    const world = {
      divisions: [{ fixtures: [{ played: false, homeId: clubId, awayId: 'B', kickoffAt: gap, round: 2 }] }],
      seasonCups: { cups: [] },
    } as unknown as Parameters<typeof analyzeScheduleCongestion>[0]['world']
    const division = world.divisions[0]
    const ctx = analyzeScheduleCongestion({ world, division, clubId, kickoffAt: 0, baseRestBelow: 70 })
    return { gapHours: gap / 3_600_000, ...ctx }
  })
  const headToHead = collectOpponentHeadToHead(
    [
      { played: true, homeId: 'A', awayId: 'B', round: 1, score: { home: 2, away: 1 } },
      { played: true, homeId: 'B', awayId: 'A', round: 2, score: { home: 0, away: 0 } },
      { played: true, homeId: 'A', awayId: 'B', round: 3, score: { home: 1, away: 3 } },
    ] as never,
    'A',
    'B',
    4,
  )
  const tags = [
    classifyOpponentTags({ ownRank: 5, oppRank: 2, oppFormationId: '4-3-3', oppStyle: 'wingPlay' }),
    classifyOpponentTags({ ownRank: 5, oppRank: 40, oppFormationId: '5-3-2', oppStyle: 'longBall' }),
    classifyOpponentTags({ ownRank: 5, oppRank: 30, oppFormationId: '4-4-2', oppStyle: 'parkBus' }),
  ]
  const projected = players.slice(0, 3).map((p) => ({
    playerId: p.id,
    condition: p.condition ?? 100,
    projected: projectKickoffCondition(p, 0, 86_400_000),
  }))
  return {
    congestion,
    headToHead,
    tags,
    projected,
    shoutSchedule: superAiShoutSchedule(SHOUT_SNAPSHOT, 'home', LOGIC_MATCH_SECONDS),
  }
}

/* ==================== C. 引擎层真实模拟 ==================== */

type ObservedFiring = { minute: number; ruleName: string; text: string; mentality?: string; formationId?: string; scoreAfter?: string }
type ObservedSub = { minute: number; text: string; autoReason?: string }
type ObservedShout = { minute: number; text: string }

type MatchObservation = {
  scenario: string
  engine: 'pes' | 'fast'
  pair: number
  leg: 0 | 1
  seed: number
  superSide: 'home' | 'away' | 'both' | 'none'
  goalsHome: number
  goalsAway: number
  goalsFor: number
  goalsAgainst: number
  shotsFor: number
  shotsOnTargetFor: number
  xgFor: number
  possessionFor: number
  ruleFirings: ObservedFiring[]
  subs: ObservedSub[]
  shouts: ObservedShout[]
  firstTrigger: Record<string, number | null>
  recoveredAtMinute: number | null
  tacticNotes: number
}

const RULE_NAME = /「(.+?)」/

function observe(
  played: { engine: 'pes' | 'fast'; seed: number; state: MatchState },
  meta: { scenario: string; pair: number; leg: 0 | 1; seed: number; superSide: MatchObservation['superSide'] },
  side: 'home' | 'away',
): MatchObservation {
  const log = played.state.log ?? []
  const instructions = (played.state.instructions ?? []) as {
    kind: string
    side?: string
    autoReason?: string
    planRuleName?: string
    mentality?: string
    formationId?: string
    step?: number
    outId?: string
    inId?: string
  }[]
  const clockPerMinute = (played.state.durationSeconds ?? LOGIC_MATCH_SECONDS) / 90
  const ruleFirings: ObservedFiring[] = []
  let recoveredAtMinute: number | null = null
  for (const entry of log) {
    if (entry.type !== 'tactic' || entry.team !== side) continue
    const minute = r2((entry.clock ?? 0) / clockPerMinute)
    const name = RULE_NAME.exec(entry.text ?? '')?.[1] ?? ''
    const matched = instructions.find((i) => i.kind === 'tactic' && i.side === side && (i.planRuleName ?? '') === name)
    if (name) {
      ruleFirings.push({
        minute,
        ruleName: name,
        text: entry.text ?? '',
        mentality: matched?.mentality,
        formationId: matched?.formationId,
      })
    } else if ((entry.text ?? '').includes('恢复主战术')) {
      ruleFirings.push({ minute, ruleName: '<base>', text: entry.text ?? '', mentality: matched?.mentality })
      if (recoveredAtMinute === null) recoveredAtMinute = minute
    }
  }
  const subInstructions = instructions.filter((i) => i.kind === 'sub' && i.side === side)
  const subLogs = log.filter((e) => e.type === 'sub' && e.team === side)
  const subs: ObservedSub[] = subLogs.map((entry, idx) => ({
    minute: r2((entry.clock ?? 0) / clockPerMinute),
    text: entry.text ?? '',
    autoReason: subInstructions[idx]?.autoReason,
  }))
  const shouts: ObservedShout[] = log
    .filter((e) => e.type === 'shout' && e.team === side)
    .map((entry) => ({ minute: r2((entry.clock ?? 0) / clockPerMinute), text: entry.text ?? '' }))
  const score = played.state.score
  const stats = played.state.stats[side]
  // 触发那一刻的真实比分（进球日志按 clock 累计），作为该决策的 outcome 起点。
  const goalsAt = (clock: number) => {
    let home = 0
    let away = 0
    for (const entry of log) {
      if (entry.type !== 'goal' || (entry.clock ?? 0) > clock) continue
      if (entry.team === 'home') home++
      else if (entry.team === 'away') away++
    }
    return `${home}-${away}`
  }
  for (const firing of ruleFirings) {
    firing.scoreAfter = goalsAt(firing.minute * clockPerMinute)
  }
  const firstTrigger: Record<string, number | null> = {}
  for (const firing of ruleFirings) {
    if (!(firing.ruleName in firstTrigger) || firstTrigger[firing.ruleName] === null) firstTrigger[firing.ruleName] = firing.minute
  }
  return {
    ...meta,
    engine: played.engine,
    goalsHome: score.home,
    goalsAway: score.away,
    goalsFor: side === 'home' ? score.home : score.away,
    goalsAgainst: side === 'home' ? score.away : score.home,
    shotsFor: stats.shots,
    shotsOnTargetFor: stats.shotsOnTarget,
    xgFor: r3(stats.xg),
    possessionFor: stats.possession,
    ruleFirings,
    subs,
    shouts,
    firstTrigger,
    recoveredAtMinute,
    tacticNotes: log.filter((e) => e.type === 'tactic' && e.team === side).length,
  }
}


/**
 * 构造一组对照夹具：同一份名单、同一套战术，唯一差别是「决策是否挂上」以及「由谁挂上」。
 * 全部决策来自 `buildSuperAiMatchPlanRules` / `buildSuperAiAutoSubs`（纯函数，无 LLM）。
 */
function buildSuperFixture(options: {
  seed: number
  conserveStamina: boolean
  homeSuper: boolean
  awaySuper: boolean
  /** 'super' = 由超级AI 决策函数生成后挂载；'manual' = 同一份决策 JSON 原样再挂一次。 */
  attach: 'none' | 'super' | 'manual'
}): BalanceFixture {
  const fixture = buildFixture({
    squad: 'mirror65',
    season: 6,
    home: { id: 'A', name: 'A' },
    away: { id: 'B', name: 'B' },
    // 双方都用同一份名单的不同副本 + 客队前缀（buildFixture 已处理），保证同实力对照。
  })
  const sides: ('home' | 'away')[] = []
  if (options.homeSuper) sides.push('home')
  if (options.awaySuper) sides.push('away')
  for (const side of sides) {
    const input = fixture[side]
    if (options.attach === 'none') continue
    const players = [...input.starters.map((s) => s.player), ...input.bench]
    const plainLineup: Lineup = {
      formationId: input.formationId,
      tactics: input.tactics,
      starters: input.starters.map(({ player, role, slotId }) => ({ playerId: player.id, role, slotId })),
      bench: input.bench.map((player) => player.id),
    }
    const rules = buildSuperAiMatchPlanRules(options.conserveStamina)
    const autoSubs = buildSuperAiAutoSubs({ players, lineup: plainLineup, conserveStamina: options.conserveStamina })
    if (options.attach === 'super') {
      input.matchPlanRules = rules
      input.autoSubs = autoSubs
    } else {
      // 同一份决策的序列化副本：证明收益只来自决策本身，而不是「谁」写进去的。
      input.matchPlanRules = JSON.parse(JSON.stringify(rules)) as MatchPlanRule[]
      input.autoSubs = JSON.parse(JSON.stringify(autoSubs)) as AutoSubPlan
    }
  }
  return fixture
}

type ScenarioSpec = {
  id: string
  label: string
  homeSuper: boolean
  awaySuper: boolean
  attach: 'none' | 'super' | 'manual'
  conserveStamina: boolean
  /** 预约喊话对照：同一颗种子跑「带 superAiShoutSchedule」与「不带」两场，验证喊话真的进了引擎。 */
  shoutControl?: boolean
  /** on/off 对照共用的种子键（缺省用 id）：配对必须同种子。 */
  seedKey?: string
}

const ENGINE_SCENARIOS: ScenarioSpec[] = [
  { id: 'plain-vs-plain', label: '普通vs普通（无超级AI 决策）', homeSuper: false, awaySuper: false, attach: 'none', conserveStamina: false },
  { id: 'super-home-vs-plain', label: '超级vs普通（主队超级AI）', homeSuper: true, awaySuper: false, attach: 'super', conserveStamina: false },
  { id: 'super-vs-super', label: '超级vs超级', homeSuper: true, awaySuper: true, attach: 'super', conserveStamina: false },
  { id: 'super-home-vs-plain-off', label: '超级vs普通 · 同名单决策剥离（on/off 对照，同种子）', homeSuper: true, awaySuper: false, attach: 'none', conserveStamina: false, seedKey: 'super-home-vs-plain' },
  { id: 'super-conserve-vs-plain', label: '超级vs普通 · 密集赛程保体', homeSuper: true, awaySuper: false, attach: 'super', conserveStamina: true, seedKey: 'super-home-vs-plain' },
  { id: 'shout-on', label: '临场喊话：超级AI 预约喊话（superAiShoutSchedule）', homeSuper: false, awaySuper: false, attach: 'none', conserveStamina: false, shoutControl: true },
]

function playWithShouts(fixture: BalanceFixture, seed: number, engine: 'pes' | 'fast', shouts: ScheduledMatchShout[]): { engine: 'pes' | 'fast'; seed: number; state: import('../../src/game/match/types.ts').MatchState } {
  // 与 core.ts / README §2 完全一致的引擎参数，唯一差别是额外调用生产路径上的 scheduleShouts
  // （server/match-job.ts:205 对两套引擎都会调用同名方法）。
  if (engine === 'pes') {
    const game = new PesGame({
      seed,
      home: structuredClone(fixture.home),
      away: structuredClone(fixture.away),
      knockout: false,
      durationSeconds: LOGIC_MATCH_SECONDS,
      offside: true,
      noInjuries: fixture.noInjuries,
      environment: structuredClone(fixture.environment),
    })
    const pes = new PesEngine(game)
    if (shouts.length) pes.scheduleShouts(shouts)
    return { engine, seed, state: pes.simulate() }
  }
  const match = new MatchEngine({
    seed,
    home: structuredClone(fixture.home),
    away: structuredClone(fixture.away),
    knockout: false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    environment: structuredClone(fixture.environment),
    noInjuries: fixture.noInjuries,
    recordPlayback: false,
    rulesVersion: 2,
    keeperOnTargetXg: true,
    homeAtmosphereScale: 0.5,
    rebalanceV2: true,
    normalShotGoalBase: 0.28,
  })
  if (shouts.length) match.scheduleShouts(shouts)
  return { engine, seed, state: match.simulate() }
}

function runEngineScenarios(): { observations: MatchObservation[]; controls: IdentityControl[] } {
  const observations: MatchObservation[] = []
  const controls: IdentityControl[] = []
  for (const spec of ENGINE_SCENARIOS) {
    const seedKey = spec.seedKey ?? spec.id
    for (let pair = 0; pair < PAIRS; pair++) {
      for (const leg of [0, 1] as const) {
        // on/off 对照必须用同一颗种子：seedKey 相同的两个场景共享种子。
        const seed = seedFor(SEED, seedKey, pair)
        const build = () =>
          buildSuperFixture({ seed, conserveStamina: spec.conserveStamina, homeSuper: spec.homeSuper, awaySuper: spec.awaySuper, attach: spec.attach })
        const fixture = build()
        // leg 1 = 主客互换：翻过来之后 A 队变成客队，观察视角跟着换，种子不变。
        if (leg === 1) {
          const swap = fixture.home
          fixture.home = fixture.away
          fixture.away = swap
        }
        const superSide: MatchObservation['superSide'] =
          spec.homeSuper && spec.awaySuper ? 'both' : spec.homeSuper || spec.awaySuper ? 'home' : 'none'
        const superSideLeg: MatchObservation['superSide'] =
          leg === 0 ? superSide : superSide === 'both' ? 'both' : superSide === 'none' ? 'none' : 'away'
        // 观察视角永远跟着「A 队」：leg 0 时 A 是主队，leg 1 主客互换后 A 是客队。
        const side: 'home' | 'away' = leg === 0 ? 'home' : 'away'
        for (const engine of ENGINES) {
          if (spec.shoutControl) {
            const onPitch = new Set(fixture.home.starters.map((s) => s.player.id))
            const schedule = superAiShoutSchedule(SHOUT_SNAPSHOT, 'home', LOGIC_MATCH_SECONDS, onPitch)
            const withShouts = playWithShouts(fixture, seed, engine, schedule)
            const without = playWithShouts(fixture, seed, engine, [])
            observations.push(observe(withShouts, { scenario: spec.id, pair, leg, seed, superSide: superSideLeg }, 'home'))
            observations.push(observe(without, { scenario: `${spec.id}-control`, pair, leg, seed, superSide: superSideLeg }, 'home'))
            continue
          }
          const played = engine === 'pes' ? runPes(fixture, seed) : runFast(fixture, seed)
          observations.push(observe(played, { scenario: spec.id, pair, leg, seed, superSide: superSideLeg }, side))
        }
        // 隐藏加成对照：同一颗种子、同一份输入、同一份决策，只换「挂载方式」。
        if (spec.attach === 'super') {
          for (const engine of ENGINES) {
            const superFixture = build()
            const manualFixture = build()
            if (leg === 1) {
              for (const f of [superFixture, manualFixture]) {
                const swap = f.home
                f.home = f.away
                f.away = swap
              }
            }
            const a = engine === 'pes' ? runPes(superFixture, seed) : runFast(superFixture, seed)
            const b = engine === 'pes' ? runPes(manualFixture, seed) : runFast(manualFixture, seed)
            controls.push({
              scenario: spec.id,
              engine,
              seed,
              pair,
              leg,
              identical:
                a.state.score.home === b.state.score.home
                && a.state.score.away === b.state.score.away
                && a.state.stats.home.shots === b.state.stats.home.shots
                && a.state.stats.away.shots === b.state.stats.away.shots
                && Math.abs(a.state.stats.home.xg - b.state.stats.home.xg) < 1e-9
                && Math.abs(a.state.stats.away.xg - b.state.stats.away.xg) < 1e-9,
              scoreA: `${a.state.score.home}-${a.state.score.away}`,
              scoreB: `${b.state.score.home}-${b.state.score.away}`,
              shotsA: a.state.stats.home.shots + a.state.stats.away.shots,
              shotsB: b.state.stats.home.shots + b.state.stats.away.shots,
              xgA: r3(a.state.stats.home.xg + a.state.stats.away.xg),
              xgB: r3(b.state.stats.home.xg + b.state.stats.away.xg),
            })
          }
        }
      }
    }
  }
  return { observations, controls }
}

type IdentityControl = {
  scenario: string
  engine: 'pes' | 'fast'
  seed: number
  pair: number
  leg: 0 | 1
  identical: boolean
  scoreA: string
  scoreB: string
  shotsA: number
  shotsB: number
  xgA: number
  xgB: number
}

/* ==================== 引擎源码静态扫描 ==================== */

type SourceScan = { file: string; hits: { line: number; text: string }[] }

const ENGINE_SOURCES = [
  'src/game/match/engine.ts',
  'src/game/pes/game.ts',
  'src/game/pes/sim.ts',
  'src/game/match/resolution.ts',
  'src/game/match/management.ts',
  'src/game/pes/settle.ts',
]

function scanEngineSources(): SourceScan[] {
  const root = join(HERE, '..', '..')
  const patterns = [/super-?ai/i, /\bsuperAi\b/, /hiddenBonus/i, /aiBonus/i, /isSuperAi/i]
  return ENGINE_SOURCES.map((file) => {
    let text = ''
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch {
      return { file, hits: [{ line: 0, text: '<file missing>' }] }
    }
    const hits: { line: number; text: string }[] = []
    text.split(/\r?\n/).forEach((line, idx) => {
      if (patterns.some((p) => p.test(line))) hits.push({ line: idx + 1, text: line.trim().slice(0, 160) })
    })
    return { file, hits }
  })
}

/* ==================== D. 统计 vs 事件一致性 ==================== */

type ConsistencyRow = {
  engine: 'pes' | 'fast'
  seed: number
  goalsStatHome: number
  goalsStatAway: number
  goalsLogHome: number
  goalsLogAway: number
  shotsStatHome: number
  shotsLogHome: number
  shotsStatAway: number
  shotsLogAway: number
  possessionSum: number
  cardsStat: number
  cardsLog: number
  aiPlanTacticEntries: number
  aiCoachEntries: number
}

function runConsistency(seeds: number): ConsistencyRow[] {
  const rows: ConsistencyRow[] = []
  for (let i = 0; i < seeds; i++) {
    const seed = seedFor(SEED, 'consistency', i)
    const fixture = buildSuperFixture({ seed, conserveStamina: false, homeSuper: false, awaySuper: false, attach: 'none' })
    for (const engine of ENGINES) {
      const played = playWithShouts(fixture, seed, engine, [])
      const state = played.state
      const log = state.log ?? []
      const count = (type: string, team?: 'home' | 'away') =>
        log.filter((e) => e.type === type && (!team || e.team === team)).length
      const instructions = (state.instructions ?? []) as { autoReason?: string; kind?: string }[]
      const cardStat = state.stats.home.yellowCards + state.stats.home.redCards + state.stats.away.yellowCards + state.stats.away.redCards
      rows.push({
        engine,
        seed,
        goalsStatHome: state.stats.home.goals,
        goalsStatAway: state.stats.away.goals,
        goalsLogHome: count('goal', 'home'),
        goalsLogAway: count('goal', 'away'),
        shotsStatHome: state.stats.home.shots,
        shotsLogHome: count('shot', 'home'),
        shotsStatAway: state.stats.away.shots,
        shotsLogAway: count('shot', 'away'),
        possessionSum: state.stats.home.possession + state.stats.away.possession,
        cardsStat: cardStat,
        cardsLog: count('foul') === 0 ? 0 : log.filter((e) => e.card).length,
        aiPlanTacticEntries: instructions.filter((i) => i.kind === 'tactic' && i.autoReason === 'plan').length,
        aiCoachEntries: instructions.filter((i) => i.kind === 'tactic' && i.autoReason === 'ai').length,
      })
    }
  }
  return rows
}

/* ==================== E. 接线探针（规则 + AI 教练同时在场） ==================== */

/**
 * B1 接线探针：两队都开 aiCoach、都挂超级AI 规则与自动换人，同一颗种子跑两套引擎。
 * 期望（正式赛两套引擎口径一致）：plan tactic 与 aiCoach tactic 至少有一条生效。
 * 实际（§十 B1）：fast 两条链路都为 0 —— 规则没接线，aiCoach 又被 ai-tactics.ts:605 因「有规则」提前退出。
 */
type WiringProbe = {
  engine: 'pes' | 'fast'
  seed: number
  score: string
  planTactics: number
  aiCoachTactics: number
  subInstructions: number
  tacticLogEntries: number
}

function runWiringProbe(): WiringProbe[] {
  const out: WiringProbe[] = []
  for (const seed of [SEED, seedFor(SEED, 'wiring', 1)]) {
    const fixture = buildFixture({ squad: 'mirror65', home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' } })
    for (const side of ['home', 'away'] as const) {
      const input = fixture[side]
      input.aiCoach = true
      const players = [...input.starters.map((s) => s.player), ...input.bench]
      const lineup: Lineup = {
        formationId: input.formationId,
        tactics: input.tactics,
        starters: input.starters.map(({ player, role, slotId }) => ({ playerId: player.id, role, slotId })),
        bench: input.bench.map((p) => p.id),
      }
      input.matchPlanRules = buildSuperAiMatchPlanRules(true)
      input.autoSubs = buildSuperAiAutoSubs({ players, lineup, conserveStamina: true })
    }
    for (const engine of ENGINES) {
      const played = playWithShouts(fixture, seed, engine, [])
      const instructions = (played.state.instructions ?? []) as { kind: string; autoReason?: string }[]
      out.push({
        engine,
        seed,
        score: `${played.state.score.home}-${played.state.score.away}`,
        planTactics: instructions.filter((i) => i.kind === 'tactic' && i.autoReason === 'plan').length,
        aiCoachTactics: instructions.filter((i) => i.kind === 'tactic' && i.autoReason === 'ai').length,
        subInstructions: instructions.filter((i) => i.kind === 'sub').length,
        tacticLogEntries: (played.state.log ?? []).filter((e) => e.type === 'tactic').length,
      })
    }
  }
  return out
}

/* ==================== 聚合 ==================== */

type Aggregate = {
  scenario: string
  engine: 'pes' | 'fast'
  n: number
  goalsFor: CI
  goalsAgainst: CI
  xgFor: CI
  shotsFor: CI
  shotsOnTargetFor: CI
  ruleFiringsPerMatch: CI
  subsPerMatch: CI
  shoutsPerMatch: CI
  firstTriggerMean: Record<string, number | null>
  recoveryRate: number | null
}

function aggregate(rows: MatchObservation[]): Aggregate[] {
  const out: Aggregate[] = []
  const keys = new Map<string, MatchObservation[]>()
  for (const row of rows) {
    const key = `${row.scenario}|${row.engine}`
    const bucket = keys.get(key) ?? []
    bucket.push(row)
    keys.set(key, bucket)
  }
  for (const [key, bucket] of keys) {
    const [scenario, engine] = key.split('|') as [string, 'pes' | 'fast']
    const firstTriggerMean: Record<string, number | null> = {}
    const names = new Set<string>()
    for (const row of bucket) for (const name of Object.keys(row.firstTrigger)) names.add(name)
    for (const name of names) {
      const minutes = bucket.map((r) => r.firstTrigger[name]).filter((v): v is number => typeof v === 'number')
      firstTriggerMean[name] = minutes.length ? r2(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null
    }
    const withRecovery = bucket.filter((r) => r.recoveredAtMinute !== null).length
    out.push({
      scenario,
      engine,
      n: bucket.length,
      goalsFor: meanCI(bucket.map((r) => r.goalsFor)),
      goalsAgainst: meanCI(bucket.map((r) => r.goalsAgainst)),
      xgFor: meanCI(bucket.map((r) => r.xgFor)),
      shotsFor: meanCI(bucket.map((r) => r.shotsFor)),
      shotsOnTargetFor: meanCI(bucket.map((r) => r.shotsOnTargetFor)),
      ruleFiringsPerMatch: meanCI(bucket.map((r) => r.ruleFirings.length)),
      subsPerMatch: meanCI(bucket.map((r) => r.subs.length)),
      shoutsPerMatch: meanCI(bucket.map((r) => r.shouts.length)),
      firstTriggerMean,
      recoveryRate: bucket.length ? r2((withRecovery / bucket.length) * 100) : null,
    })
  }
  out.sort((a, b) => (a.scenario === b.scenario ? a.engine.localeCompare(b.engine) : a.scenario.localeCompare(b.scenario)))
  return out
}

/** 同种子配对差：超级决策挂载 vs 剥离（只在同一 scenario 的 on/off 对之间比）。 */
type PairedDelta = { pair: string; engine: 'pes' | 'fast'; metric: string; n: number; ci: CI }

function pairedDeltas(rows: MatchObservation[]): PairedDelta[] {
  const out: PairedDelta[] = []
  const pairs: [string, string][] = [
    ['super-home-vs-plain', 'super-home-vs-plain-off'],
    ['super-conserve-vs-plain', 'super-home-vs-plain-off'],
  ]
  const metrics: { id: string; pick: (r: MatchObservation) => number }[] = [
    { id: 'goalsFor', pick: (r) => r.goalsFor },
    { id: 'xgFor', pick: (r) => r.xgFor },
    { id: 'shotsFor', pick: (r) => r.shotsFor },
    { id: 'shotsOnTargetFor', pick: (r) => r.shotsOnTargetFor },
    { id: 'ruleFirings', pick: (r) => r.ruleFirings.length },
    { id: 'subs', pick: (r) => r.subs.length },
  ]
  for (const [onId, offId] of pairs) {
    for (const engine of ENGINES) {
      for (const metric of metrics) {
        const off = rows.filter((r) => r.scenario === offId && r.engine === engine && r.pair >= 0)
        const values: number[] = []
        for (const row of rows.filter((r) => r.scenario === onId && r.engine === engine)) {
          // leg 1 的主客互换会让 A 队成为客队：按 (pair, leg) 对齐后取 A 队视角的同一侧。
          const counterpart = off.find((o) => o.pair === row.pair && o.leg === row.leg)
          if (!counterpart) continue
          values.push(metric.pick(row) - metric.pick(counterpart))
        }
        if (!values.length) continue
        out.push({ pair: `${onId} − ${offId}`, engine, metric: metric.id, n: values.length, ci: meanCI(values) })
      }
    }
  }
  return out
}

/* ==================== 落盘 ==================== */

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const headers = Object.keys(rows[0])
  const escape = (value: unknown) => {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return [headers.join(','), ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))].join('\n') + '\n'
}

function writeOut(name: string, content: string): void {
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, name), content, 'utf8')
}

/* ==================== main ==================== */

/* ==================== 入口（被测试 import 时不执行） ==================== */

function isMainModule(): boolean {
  const entry = process.argv[1]?.replace(/\\/g, '/')
  return Boolean(entry && entry.endsWith('/super-ai.ts'))
}

if (isMainModule()) {
  const started = Date.now()
  const decisions: DecisionRun[] = []
  const hardening: HardeningRun[] = []
  const autoSubs: AutoSubSnapshot[] = []
  const schedule = runScheduleSnapshots()

  if (shouldRun('decisions')) {
    for (const story of DECISION_STORIES) {
      for (const conserve of [false, true]) decisions.push(runDecisionStory(story, conserve))
    }
  }
  if (shouldRun('decisions')) {
    hardening.push(...runHardeningSnapshots())
    autoSubs.push(...runAutoSubSnapshots())
  }

  let observations: MatchObservation[] = []
  let controls: IdentityControl[] = []
  if (shouldRun('engine')) {
    const res = runEngineScenarios()
    observations = res.observations
    controls = res.controls
  }
  const consistency = shouldRun('consistency') ? runConsistency(Math.max(2, Math.min(PAIRS, 6))) : []
  const wiring = shouldRun('wiring') ? runWiringProbe() : []
  const aggregates = aggregate(observations)
  const deltas = pairedDeltas(observations)
  const sourceScan = shouldRun('audit') ? scanEngineSources() : []

  const decisionCsv = decisions.flatMap((run) => {
    const rows: Record<string, unknown>[] = []
    for (const firing of run.firings) {
      rows.push({
        storyId: run.storyId,
        scenario: run.scenario,
        conserveStamina: run.conserveStamina,
        shootoutOffsetDiff: run.shootoutOffsetDiff,
        minute: firing.minute,
        ruleId: firing.ruleId,
        ruleName: firing.ruleName,
        mentality: firing.mentality,
        action: firing.actionKeys.join(';'),
        recoveredToBase: firing.recoveredToBase,
      })
    }
    return rows
  })
  const observationCsv: Record<string, unknown>[] = observations.map((row) => ({
    scenario: row.scenario,
    engine: row.engine,
    pair: row.pair,
    leg: row.leg,
    seed: row.seed,
    superSide: row.superSide,
    goalsFor: row.goalsFor,
    goalsAgainst: row.goalsAgainst,
    shotsFor: row.shotsFor,
    shotsOnTargetFor: row.shotsOnTargetFor,
    xgFor: row.xgFor,
    possessionFor: row.possessionFor,
    ruleFirings: row.ruleFirings.length,
    rules: row.ruleFirings.map((f) => `${f.ruleName}@${f.minute}'`).join('|'),
    subs: row.subs.length,
    subMinutes: row.subs.map((s) => `${s.minute}${s.autoReason ? `(${s.autoReason})` : ''}`).join('|'),
    shouts: row.shouts.length,
    recoveredAt: row.recoveredAtMinute,
  }))

  const payload = {
    generatedAt: new Date().toISOString(),
    seedBase: SEED_BASE,
    pairs: PAIRS,
    engines: ENGINES,
    wallMs: Date.now() - started,
    decisions,
    hardening,
    autoSubs,
    schedule,
    observations,
    aggregates,
    deltas,
    controls,
    consistency,
    wiring,
    sourceScan,
    notes: [
      '决策层与赛前层都是纯函数 + 固定快照，不调用任何外部 LLM。',
      '引擎层两套引擎均按 scripts/s6-balance/README.md §2 的正式赛参数运行（PES 直播 / fast rulesVersion 2）。',
      'fast 引擎不读 matchPlanRules（src/game/match/engine.ts 的 applyMatchPlans 只处理 matchPlan 与 aiCoach），因此规则触发次数为 0 属于引擎差异，不是本脚本没跑。',
      'hidden-bonus control：同一份决策以 super / manual 两种方式挂载，同种子结果必须逐位一致。',
    ],
  }

  writeOut(`${OUT_NAME}.json`, JSON.stringify(payload, null, 2))
  writeOut(`${OUT_NAME}.csv`, toCsv([...decisionCsv, ...observationCsv]))

  /* ---- 控制台摘要 ---- */
  const line = (s: string) => process.stdout.write(`${s}\n`)
  line(`[s6 super-ai] seed=${SEED_BASE} pairs=${PAIRS} engines=${ENGINES.join(',')} wall=${r2((Date.now() - started) / 1000)}s`)
  line(`[s6 super-ai] decisions=${decisions.length} stories, engine rows=${observations.length}, controls=${controls.length}`)
  for (const run of decisions.filter((d) => !d.conserveStamina)) {
    const triggers = Object.entries(run.firstTriggerMinute)
      .map(([id, minute]) => `${id}=${minute === null ? '未触发' : `${minute}'`}`)
      .join(' ')
    line(`  ${run.storyId.padEnd(30)} ${triggers}`)
  }
  for (const agg of aggregates) {
    line(
      `  ${agg.scenario.padEnd(30)} ${agg.engine} n=${agg.n} 进球=${agg.goalsFor.mean} [${agg.goalsFor.ci95.join(',')}] ` +
      `规则触发/场=${agg.ruleFiringsPerMatch.mean} 换人/场=${agg.subsPerMatch.mean} 喊话/场=${agg.shoutsPerMatch.mean}`,
    )
  }
  line(`[s6 super-ai] 隐藏加成对照 identical=${controls.filter((c) => c.identical).length}/${controls.length}`)
  for (const row of consistency) {
    line(
      `  consistency ${row.engine} seed=${row.seed} 进球(stat/log)=${row.goalsStatHome + row.goalsStatAway}/${row.goalsLogHome + row.goalsLogAway} ` +
      `射门(stat/log)=${row.shotsStatHome + row.shotsStatAway}/${row.shotsLogHome + row.shotsLogAway} 控球和=${row.possessionSum} ` +
      `planEntries=${row.aiPlanTacticEntries} aiCoachEntries=${row.aiCoachEntries}`,
    )
  }
  for (const probe of wiring) {
    line(`  wiring ${probe.engine} seed=${probe.seed} ${probe.score} planTactic=${probe.planTactics} aiCoachTactic=${probe.aiCoachTactics} subs=${probe.subInstructions}`)
  }
  for (const scan of sourceScan) line(`  scan ${scan.file}: ${scan.hits.length} 命中`)
  line(`[s6 super-ai] out → ${OUT_DIR}`)

}

export { aggregate, runDecisionStory as evaluateDecisionStory, runHardeningSnapshots, runAutoSubSnapshots, runScheduleSnapshots }
