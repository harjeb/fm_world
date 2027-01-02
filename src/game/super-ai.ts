/**
 * 超级AI：由大模型（LLM）通过与玩家同权的游戏动作执教的电脑球队。
 *
 * 这里只放纯函数与共享类型（服务器与界面共用）：
 * - 每赛季开始时挑选接管的球队（每个会降级的赛区 RANK 最低的 1 队，全服最多 N 队）；
 * - 解析、清洗模型返回的决策 JSON（阵容、喊话计划、转会目标、培养重点、设施顺序、赛前宣言与赛后总结）；
 * - 把赛前喊话计划转换成比赛引擎的预约喊话；
 * - 转会/竞拍/报价时按模型给的目标顺序挑人，资金上限与普通 AI 完全同规则。
 */
import { BENCH_SIZE } from './squad.ts'
import type { AutoSubPlan, FacilityId, Lineup, Player, ScheduledMatchShout, ShoutKind, TierId } from './types.ts'
import type { managerDefaults } from './super-ai-personality.ts'

export const SUPER_AI_NAME = '超级AI'
export const SUPER_AI_MARK = '🤖'
/** 超级AI 在全服聊天里的发言账号前缀（后接俱乐部 ID），不对应任何真实账号。 */
export const SUPER_AI_CHAT_PREFIX = 'super-ai:'
export const SUPER_AI_DEFAULT_COUNT = 3
export const SUPER_AI_MAX_COUNT = 12
/** 超级AI 连续执教周期（每 3 个赛季整批轮换一次）。 */
export const SUPER_AI_TENURE_SEASONS = 3
export const SUPER_AI_MAX_SHOUTS = 6
export const SUPER_AI_MAX_TARGETS = 5
export const SUPER_AI_MAX_SELL = 3
export const SUPER_AI_MAX_FOCUS = 5
export const SUPER_AI_LOG_LIMIT = 8
export const SUPER_AI_TAUNT_LIMIT = 80
export const SUPER_AI_SUMMARY_LIMIT = 100
export const SUPER_AI_ANALYSIS_LIMIT = 240
export const SUPER_AI_REPLY_LIMIT = 120
export const SUPER_AI_MEMORY_LIMIT = 140
export const SUPER_AI_DEFAULT_REST_BELOW = 65
/** 预约喊话的最晚分钟（与直播喊话截止一致，留出结算时间）。 */
export const SUPER_AI_LAST_SHOUT_MINUTE = 85

const SUPER_AI_SHOUT_KINDS: readonly ShoutKind[] = ['encourage', 'praise', 'demand_more', 'fire_up', 'focus', 'calm_down', 'no_pressure', 'berate']
const RELEGATION_TIERS: ReadonlySet<TierId> = new Set<TierId>(['champions', 'division1'])

export type SuperAiTarget = { playerId: string; maxFee: number }
export type SuperAiShout = { minute: number; kind: ShoutKind; targetPlayerId?: string }
export type SuperAiLogEntry = {
  at: number
  season: number
  round: number
  opponent?: string
  analysis: string
  actions: string[]
}
export type SuperAiPendingPost = {
  kind: 'taunt' | 'summary'
  text: string
  postAt: number
  mention?: { accountId: string; clubName: string }
}
/** 一支超级AI 球队的运行时记录（存在共享世界 meta 里，保持精简）。 */
export type SuperAiClubRuntime = {
  /** 已经为哪一场（`赛季-轮次`）做过赛前决策。 */
  decisionKey?: string
  /** 本场锁阵时生效的赛前计划；过了开球时间自动失效。 */
  plan?: {
    kickoffAt: number
    restBelow: number
    shouts: SuperAiShout[]
    lineup?: Lineup
    autoSubs?: AutoSubPlan
    conserveStamina?: boolean
  }
  /** 转会窗口里按顺序追逐的目标（下一次决策前一直有效）。 */
  targets?: SuperAiTarget[]
  failures?: number
  failedKey?: string
  retryAt?: number
  log: SuperAiLogEntry[]
  posts?: SuperAiPendingPost[]
}
export type SuperAiWorldState = {
  version: 1
  seasonIndex: number
  /** 本届超级AI 开始执教的赛季（缺省兼容旧数据等于 seasonIndex）。 */
  startSeason?: number
  /** 本届超级AI 执教截止赛季（含，默认 startSeason + SUPER_AI_TENURE_SEASONS - 1）。 */
  untilSeason?: number
  selectedAt: number
  clubIds: string[]
  clubs: Record<string, SuperAiClubRuntime>
}

export function superAiTenureWindow(state: Pick<SuperAiWorldState, 'seasonIndex' | 'startSeason' | 'untilSeason'>): {
  startSeason: number
  untilSeason: number
} {
  const startSeason = Number.isFinite(state.startSeason) ? Math.floor(state.startSeason!) : state.seasonIndex
  const untilSeason = Number.isFinite(state.untilSeason)
    ? Math.max(startSeason, Math.floor(state.untilSeason!))
    : startSeason + SUPER_AI_TENURE_SEASONS - 1
  return { startSeason, untilSeason }
}

export function isSuperAiInTenure(
  state: Pick<SuperAiWorldState, 'seasonIndex' | 'startSeason' | 'untilSeason'> | undefined,
  seasonIndex: number,
): boolean {
  if (!state) return false
  const { startSeason, untilSeason } = superAiTenureWindow(state)
  return seasonIndex >= startSeason && seasonIndex <= untilSeason
}

export type SuperAiChatAction =
  | { type: 'send_offer'; playerId: string; amount: number }
  | { type: 'withdraw_offer'; offerId: string }
  | { type: 'bid_listing'; playerId: string; amount: number }
  | { type: 'mark_for_sale'; playerId: string }
  | { type: 'remove_from_sale'; playerId: string }
  | { type: 'watch_target'; playerId: string; maxFee: number }

export type SuperAiChatReply = {
  reply: string
  action?: SuperAiChatAction
  memory?: string
  memoryImportance?: 1 | 2 | 3
}
/** 写在电脑球队账本里的长期指令：培养重点、设施升级顺序、挂牌出售名单。 */
export type SuperAiDirectives = {
  trainingFocus?: string[]
  facilityPriority?: FacilityId[]
  sellIds?: string[]
}

export function superAiChatAccountId(clubId: string): string {
  return `${SUPER_AI_CHAT_PREFIX}${clubId}`
}

export function isSuperAiChatAccount(accountId: string | undefined | null): boolean {
  return typeof accountId === 'string' && accountId.startsWith(SUPER_AI_CHAT_PREFIX)
}

export function clampSuperAiCount(value: unknown, fallback = SUPER_AI_DEFAULT_COUNT): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(SUPER_AI_MAX_COUNT, Math.floor(n)))
}

/**
 * 赛季开始时挑选超级AI：每个会降级的赛区（冠军联赛与各甲级赛区）取 RANK 最低的 1 支纯电脑球队，
 * 再按 RANK 从低到高最多取 count 支。RANK 相同按俱乐部 ID 排序，保证结果稳定。
 */
export function selectSuperAiClubs(input: {
  divisions: readonly { tier?: TierId; clubIds?: readonly string[] }[]
  eligible: (clubId: string) => boolean
  rating: (clubId: string) => number
  count: number
}): string[] {
  const count = clampSuperAiCount(input.count, 0)
  if (count <= 0) return []
  const picks: { id: string; rating: number }[] = []
  const seen = new Set<string>()
  for (const division of input.divisions) {
    if (!division.tier || !RELEGATION_TIERS.has(division.tier)) continue
    let best: { id: string; rating: number } | undefined
    for (const id of division.clubIds ?? []) {
      if (seen.has(id) || !input.eligible(id)) continue
      const raw = input.rating(id)
      const rating = Number.isFinite(raw) ? raw : Number.POSITIVE_INFINITY
      if (!best || rating < best.rating || (rating === best.rating && id.localeCompare(best.id) < 0)) best = { id, rating }
    }
    if (best) {
      seen.add(best.id)
      picks.push(best)
    }
  }
  return picks
    .sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id))
    .slice(0, count)
    .map((pick) => pick.id)
}

/** 去掉控制字符、链接与 @ 提及，折叠空白并截断到 limit 个字符。 */
export function cleanSuperAiText(raw: unknown, limit: number): string {
  if (typeof raw !== 'string') return ''
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/https?:\/\/\S+|www\.\S+/giu, '')
    .replace(/[@＠]/gu, '')
    .replace(/[`*#<>]/gu, '')
    .replace(/\s{2,}/gu, ' ')
    .trim()
  const chars = [...cleaned]
  return chars.length > limit ? `${chars.slice(0, Math.max(1, limit - 1)).join('')}…` : cleaned
}

/** 从模型输出里取出第一个 JSON 对象（兼容 ```json 代码块与前后多余文字）。 */
export function extractJsonObject(raw: string): unknown {
  if (typeof raw !== 'string') return undefined
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/iu)
  const body = fenced ? fenced[1] : raw
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    return undefined
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const asString = (value: unknown): string => typeof value === 'string' ? value.trim() : ''

export type SuperAiDecision = {
  analysis: string
  /** 原样保留的阵容请求（formationId / starters / bench / tacticalStyle / matchPlan / autoShout），由服务器用 Agent 同款校验。 */
  lineup?: Record<string, unknown>
  restBelow: number
  shouts: SuperAiShout[]
  buy: SuperAiTarget[]
  sell: string[]
  trainingFocus: string[]
  facilityPriority: FacilityId[]
  bountyOfferId?: string
  taunt: string
  summary: string
}

/**
 * 解析并清洗模型决策：所有球员 ID 必须在本队名单（或本轮候选名单）里，喊话种类、分钟、数量、
 * 设施 ID 全部白名单校验；无法解析时返回 null（服务器退回普通 AI 逻辑）。
 */
export function parseSuperAiDecision(
  raw: string,
  ctx: {
    rosterIds: ReadonlySet<string>
    candidateIds: ReadonlySet<string>
    facilities: readonly FacilityId[]
    bountyOfferIds?: ReadonlySet<string>
    defaults?: ReturnType<typeof managerDefaults>
    suggestedTraining?: readonly string[]
  },
): SuperAiDecision | null {
  const data = extractJsonObject(raw)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const root = data as Record<string, unknown>

  const lineupRaw = asRecord(root.lineup)
  const lineup = typeof lineupRaw.formationId === 'string' && Array.isArray(lineupRaw.starters) ? lineupRaw : undefined
  if (lineup) {
    if (ctx.defaults) {
      lineup.tacticalStyle ??= ctx.defaults.tacticalStyle
      lineup.matchPlan ??= ctx.defaults.matchPlan
    }
    if (!Array.isArray(lineup.bench)) lineup.bench = []
    lineup.starters = (lineup.starters as unknown[]).slice(0, 11)
    lineup.bench = (lineup.bench as unknown[]).filter((id) => typeof id === 'string' && ctx.rosterIds.has(id)).slice(0, BENCH_SIZE)
    // 只允许阵型、首发、替补、风格、比赛计划与自动喊话；其它高级字段一律丢弃，交给服务器沿用当前值。
    for (const key of Object.keys(lineup)) {
      if (!['formationId', 'starters', 'bench', 'tacticalStyle', 'matchPlan', 'autoShout'].includes(key)) delete lineup[key]
    }
  }

  const fallbackRest = ctx.defaults?.restBelow ?? SUPER_AI_DEFAULT_REST_BELOW
  const restRaw = Number(root.restBelow ?? fallbackRest)
  const restBelow = Number.isFinite(restRaw) ? Math.max(40, Math.min(85, Math.round(restRaw))) : fallbackRest

  const shouts: SuperAiShout[] = []
  const usedMinutes = new Set<number>()
  for (const item of Array.isArray(root.shouts) ? root.shouts : []) {
    if (shouts.length >= SUPER_AI_MAX_SHOUTS) break
    const entry = asRecord(item)
    const kind = asString(entry.kind) as ShoutKind
    if (!SUPER_AI_SHOUT_KINDS.includes(kind)) continue
    const minute = Math.round(Number(entry.minute))
    if (!Number.isFinite(minute) || minute < 1 || minute > SUPER_AI_LAST_SHOUT_MINUTE) continue
    // 与直播喊话的 12 分钟冷却保持一致，避免预约了却全部被冷却吞掉。
    if ([...usedMinutes].some((used) => Math.abs(used - minute) < 12)) continue
    const target = asString(entry.targetPlayerId)
    usedMinutes.add(minute)
    shouts.push({ minute, kind, ...(target && ctx.rosterIds.has(target) ? { targetPlayerId: target } : {}) })
  }
  shouts.sort((a, b) => a.minute - b.minute)

  const transfers = asRecord(root.transfers)
  const buy: SuperAiTarget[] = []
  for (const item of Array.isArray(transfers.buy) ? transfers.buy : []) {
    if (buy.length >= SUPER_AI_MAX_TARGETS) break
    const entry = asRecord(item)
    const playerId = asString(entry.playerId)
    const maxFee = Math.floor(Number(entry.maxFee))
    if (!playerId || !ctx.candidateIds.has(playerId) || ctx.rosterIds.has(playerId)) continue
    if (!Number.isFinite(maxFee) || maxFee <= 0) continue
    if (buy.some((target) => target.playerId === playerId)) continue
    buy.push({ playerId, maxFee })
  }
  const sell = uniqueIds(transfers.sell, ctx.rosterIds, SUPER_AI_MAX_SELL)

  const training = asRecord(root.training)
  const trainingFocus = uniqueIds(training.focus ?? ctx.suggestedTraining?.filter(id => !sell.includes(id)), ctx.rosterIds, SUPER_AI_MAX_FOCUS)

  const facilityPriority: FacilityId[] = []
  for (const item of Array.isArray(root.facilities) ? root.facilities : []) {
    const id = asString(item) as FacilityId
    if (ctx.facilities.includes(id) && !facilityPriority.includes(id)) facilityPriority.push(id)
  }

  const rawBountyOfferId = asString(root.bountyOfferId)
  const bountyOfferId = rawBountyOfferId && ctx.bountyOfferIds?.has(rawBountyOfferId) ? rawBountyOfferId : undefined

  const analysis = cleanSuperAiText(root.analysis, SUPER_AI_ANALYSIS_LIMIT)
  const taunt = cleanSuperAiText(root.taunt, SUPER_AI_TAUNT_LIMIT)
  const summary = cleanSuperAiText(root.summary, SUPER_AI_SUMMARY_LIMIT)
  if (!lineup && !shouts.length && !buy.length && !analysis) return null
  return {
    analysis,
    ...(lineup ? { lineup } : {}),
    restBelow,
    shouts,
    buy,
    sell,
    trainingFocus,
    facilityPriority,
    ...(bountyOfferId ? { bountyOfferId } : {}),
    taunt,
    summary,
  }
}

function uniqueIds(value: unknown, allowed: ReadonlySet<string>, limit: number): string[] {
  const out: string[] = []
  for (const item of Array.isArray(value) ? value : []) {
    if (out.length >= limit) break
    const id = asString(item)
    if (id && allowed.has(id) && !out.includes(id)) out.push(id)
  }
  return out
}

/** 赛前喊话计划 → 引擎预约喊话（分钟按 90 分钟折算到引擎时钟）。 */
export function superAiShoutSchedule(
  shouts: readonly SuperAiShout[] | undefined,
  side: 'home' | 'away',
  durationSeconds: number,
  onPitchIds?: ReadonlySet<string>,
): ScheduledMatchShout[] {
  if (!shouts?.length || !(durationSeconds > 0)) return []
  return shouts.slice(0, SUPER_AI_MAX_SHOUTS).flatMap((shout, index) => {
    if (!SUPER_AI_SHOUT_KINDS.includes(shout.kind)) return []
    const minute = Math.max(1, Math.min(SUPER_AI_LAST_SHOUT_MINUTE, Math.round(shout.minute)))
    const target = shout.targetPlayerId && (!onPitchIds || onPitchIds.has(shout.targetPlayerId)) ? shout.targetPlayerId : undefined
    return [{
      id: `sai-${side}-${index + 1}-${minute}`,
      side,
      kind: shout.kind,
      atClock: Math.floor((minute / 90) * durationSeconds),
      ...(target ? { targetPlayerId: target } : {}),
    }]
  })
}

/** 超级AI 的预约喊话 ID 前缀（界面用来高亮「超级AI 指令」）。 */
export function isSuperAiShoutId(id: string | undefined): boolean {
  return typeof id === 'string' && id.startsWith('sai-')
}

/**
 * 解析并清洗超级AI 在聊天中返回的 JSON：
 * `{ reply, action?, memory?, memoryImportance? }`
 * 仅做语法和字段类型清洗；业务合法性（权限、预算、FFP、估值上限、非卖品等）由服务器严格把关。
 */
export function parseSuperAiChatReply(raw: string): SuperAiChatReply | null {
  const data = extractJsonObject(raw)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const root = data as Record<string, unknown>
  const reply = cleanSuperAiText(root.reply, SUPER_AI_REPLY_LIMIT)
  if (!reply) return null

  let action: SuperAiChatAction | undefined
  const rawAction = asRecord(root.action)
  const actionType = asString(rawAction.type)
  if (actionType === 'send_offer') {
    const playerId = asString(rawAction.playerId)
    const amount = Math.round(Number(rawAction.amount) / 1000) * 1000
    if (playerId && Number.isSafeInteger(amount) && amount > 0) {
      action = { type: 'send_offer', playerId, amount }
    }
  } else if (actionType === 'withdraw_offer') {
    const offerId = asString(rawAction.offerId)
    if (offerId) action = { type: 'withdraw_offer', offerId }
  } else if (actionType === 'bid_listing') {
    const playerId = asString(rawAction.playerId)
    const amount = Math.round(Number(rawAction.amount) / 1000) * 1000
    if (playerId && Number.isSafeInteger(amount) && amount > 0) {
      action = { type: 'bid_listing', playerId, amount }
    }
  } else if (actionType === 'mark_for_sale' || actionType === 'remove_from_sale') {
    const playerId = asString(rawAction.playerId)
    if (playerId) action = { type: actionType, playerId }
  } else if (actionType === 'watch_target') {
    const playerId = asString(rawAction.playerId)
    const maxFee = Math.round(Number(rawAction.maxFee) / 1000) * 1000
    if (playerId && Number.isSafeInteger(maxFee) && maxFee > 0) {
      action = { type: 'watch_target', playerId, maxFee }
    }
  }

  const memory = cleanSuperAiText(root.memory, SUPER_AI_MEMORY_LIMIT)
  const rawImp = Number(root.memoryImportance)
  const memoryImportance: 1 | 2 | 3 | undefined = rawImp === 3 ? 3 : rawImp === 2 ? 2 : rawImp === 1 ? 1 : undefined

  return {
    reply,
    ...(action ? { action } : {}),
    ...(memory ? { memory } : {}),
    ...(memory && memoryImportance ? { memoryImportance } : {}),
  }
}

/**
 * 转会/竞拍/报价：只在模型给出的目标里按顺序挑人，价格不得超过模型给的心理价位。
 * 返回结构与 rankAIRecruitmentCandidates 兼容（priority 固定为 starter，表示主动补强）。
 */
export function rankSuperAiCandidates<T extends { player: Pick<Player, 'id'>; price: number }>(
  targets: readonly SuperAiTarget[],
  candidates: readonly T[],
  excludeIds?: ReadonlySet<string>,
): { candidate: T; priority: 'starter'; maxFee: number }[] {
  const byId = new Map<string, T>()
  for (const candidate of candidates) if (!byId.has(candidate.player.id)) byId.set(candidate.player.id, candidate)
  return targets.flatMap((target) => {
    const candidate = byId.get(target.playerId)
    if (!candidate || excludeIds?.has(target.playerId)) return []
    if (!(candidate.price > 0) || candidate.price > target.maxFee) return []
    return [{ candidate, priority: 'starter' as const, maxFee: target.maxFee }]
  })
}
