/**
 * 定位球战术（角球 / 任意球 / 点球）纯逻辑模块。
 *
 * 设计目标（见 docs/set-piece-tactics-design.md）：
 * 1. 服务器后台预模拟（server/match-job.ts）、单机自动结算（season.ts）与 2D 直播（PesGame）共用同一份纯逻辑，
 *    保证「点开看直播」与「后台自动结算」的定位球行为完全一致；
 * 2. 只做**路径选择**（谁主罚、球往哪儿发、任意球打门还是传中、点球大战顺位），不加减任何成功率：
 *    主罚质量永远由主罚人自己的属性与技能决定；
 * 3. 全部字段可缺省，缺省即「旧自动逻辑」，因此旧存档、旧锁定快照、旧回放逐帧不变，不需要迁移；
 * 4. 人阵解耦：只存球员 id，卖人/停赛/红牌后自动回退自动逻辑，永不抛错。
 */

export type CornerDelivery = 'auto' | 'near_post' | 'far_post' | 'penalty_spot' | 'short'
export type FreeKickPreference = 'auto' | 'shoot' | 'cross' | 'pass'
export type FreeKickTarget = 'auto' | 'near_post' | 'far_post' | 'penalty_spot'

export type CornerPlan = {
  /** 指定的角球主罚人；不在场上时自动回退。 */
  takerId?: string
  delivery: CornerDelivery
}

export type FreeKickPlan = {
  /** 直接任意球主罚人。 */
  directTakerId?: string
  /** 任意球传中 / 快发短传主罚人。 */
  deliveryTakerId?: string
  preference: FreeKickPreference
  /** preference 为传中（或自动判定为传中）时的落点偏好。 */
  crossTarget: FreeKickTarget
}

export type PenaltyPlan = {
  /** 常规点球主罚人。 */
  takerId?: string
  /** 点球大战顺位（最多 5 人，按顺序；不足的轮次由自动排序补全）。 */
  shootoutOrder: string[]
}

export type SetPiecePlan = {
  corners?: CornerPlan
  freeKicks?: FreeKickPlan
  penalties?: PenaltyPlan
}

/* ---------- 选项文案（UI 与校验共用一套，避免两处枚举漂移） ---------- */

export const CORNER_DELIVERY_CHOICES: readonly { value: CornerDelivery; label: string }[] = [
  { value: 'auto', label: '自动（罚点区域）' },
  { value: 'penalty_spot', label: '罚点区域' },
  { value: 'near_post', label: '近门柱' },
  { value: 'far_post', label: '远门柱' },
  { value: 'short', label: '短角配合' },
]

export const FREE_KICK_PREFERENCE_CHOICES: readonly { value: FreeKickPreference; label: string }[] = [
  { value: 'auto', label: '自动（按距离判定）' },
  { value: 'shoot', label: '偏直接打门' },
  { value: 'cross', label: '偏传中' },
  { value: 'pass', label: '偏快发短传' },
]

export const FREE_KICK_TARGET_CHOICES: readonly { value: FreeKickTarget; label: string }[] = [
  { value: 'auto', label: '自动（罚点区域）' },
  { value: 'penalty_spot', label: '罚点区域' },
  { value: 'near_post', label: '近门柱' },
  { value: 'far_post', label: '远门柱' },
]

const CORNER_DELIVERIES = new Set<string>(CORNER_DELIVERY_CHOICES.map((o) => o.value))
const FREE_KICK_PREFERENCES = new Set<string>(FREE_KICK_PREFERENCE_CHOICES.map((o) => o.value))
const FREE_KICK_TARGETS = new Set<string>(FREE_KICK_TARGET_CHOICES.map((o) => o.value))

/** 点球大战最多手工指定 5 个顺位。 */
export const MAX_SHOOTOUT_ORDER = 5

/* ---------- 缺省值（缺省即旧自动逻辑，不参与存档） ---------- */

export const DEFAULT_CORNER_PLAN: CornerPlan = { delivery: 'auto' }
export const DEFAULT_FREE_KICK_PLAN: FreeKickPlan = { preference: 'auto', crossTarget: 'auto' }
export const DEFAULT_PENALTY_PLAN: PenaltyPlan = { shootoutOrder: [] }

/* ---------- 校验与回退 ---------- */

function playerIdOf(value: unknown, valid: ReadonlySet<string> | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  if (!id) return undefined
  // 没有名单时（例如服务端旧任务）只做形状校验，交给引擎的开球瞬间复核兜底。
  if (valid && !valid.has(id)) return undefined
  return id
}

function enumOf<T extends string>(value: unknown, allowed: ReadonlySet<string>, fallback: T): T {
  return typeof value === 'string' && allowed.has(value) ? (value as T) : fallback
}

/**
 * 清洗任意来源（存档、聊天导入、联机锁定快照）的定位球配置：
 * 剔除非名单球员、去重顺位、非法枚举回退默认值。幂等纯函数，空配置返回 undefined。
 */
export function sanitizeSetPiecePlan(
  plan: unknown,
  validPlayerIds?: ReadonlySet<string>,
): SetPiecePlan | undefined {
  if (!plan || typeof plan !== 'object') return undefined
  const raw = plan as Record<string, unknown>
  const out: SetPiecePlan = {}

  const corners = raw.corners
  if (corners && typeof corners === 'object') {
    const c = corners as Record<string, unknown>
    const takerId = playerIdOf(c.takerId, validPlayerIds)
    const delivery = enumOf<CornerDelivery>(c.delivery, CORNER_DELIVERIES, 'auto')
    // 'auto' 与 'penalty_spot' 行为相同，保留玩家选的标签；只有非默认值才落库。
    if (takerId || delivery !== 'auto') {
      out.corners = { delivery, ...(takerId ? { takerId } : {}) }
    }
  }

  const freeKicks = raw.freeKicks
  if (freeKicks && typeof freeKicks === 'object') {
    const f = freeKicks as Record<string, unknown>
    const directTakerId = playerIdOf(f.directTakerId, validPlayerIds)
    const deliveryTakerId = playerIdOf(f.deliveryTakerId, validPlayerIds)
    const preference = enumOf<FreeKickPreference>(f.preference, FREE_KICK_PREFERENCES, 'auto')
    const crossTarget = enumOf<FreeKickTarget>(f.crossTarget, FREE_KICK_TARGETS, 'auto')
    if (directTakerId || deliveryTakerId || preference !== 'auto' || crossTarget !== 'auto') {
      out.freeKicks = {
        preference,
        crossTarget,
        ...(directTakerId ? { directTakerId } : {}),
        ...(deliveryTakerId ? { deliveryTakerId } : {}),
      }
    }
  }

  const penalties = raw.penalties
  if (penalties && typeof penalties === 'object') {
    const p = penalties as Record<string, unknown>
    const takerId = playerIdOf(p.takerId, validPlayerIds)
    const order: string[] = []
    if (Array.isArray(p.shootoutOrder)) {
      for (const entry of p.shootoutOrder) {
        const id = playerIdOf(entry, validPlayerIds)
        if (id && !order.includes(id)) order.push(id)
        if (order.length >= MAX_SHOOTOUT_ORDER) break
      }
    }
    if (takerId || order.length) {
      out.penalties = { shootoutOrder: order, ...(takerId ? { takerId } : {}) }
    }
  }

  return setPiecePlanIsEmpty(out) ? undefined : out
}

export function setPiecePlanIsEmpty(plan: SetPiecePlan | undefined | null): boolean {
  if (!plan) return true
  return !plan.corners && !plan.freeKicks && !plan.penalties
}

export function cloneSetPiecePlan(plan: SetPiecePlan | undefined): SetPiecePlan | undefined {
  return plan ? structuredClone(plan) : undefined
}

/* ---------- 主罚人与顺位（两套引擎共用） ---------- */

type PlayerLike = { id: string; sourceId?: string }

export function sourceIdOf(id: string): string {
  return id.includes(':') ? id.slice(id.indexOf(':') + 1) : id
}

export function matchesPlannedPlayerId(player: PlayerLike, targetId: string): boolean {
  if (player.id === targetId) return true
  const rawPlayer = player.sourceId ?? sourceIdOf(player.id)
  const rawTarget = sourceIdOf(targetId)
  return rawPlayer === targetId || rawPlayer === rawTarget
}

export function effectivePenaltyPlan(team: { setPiecePlan?: SetPiecePlan; setPieceRoutines?: { penalties?: PenaltyPlan } }): PenaltyPlan | undefined {
  const v2 = team.setPieceRoutines?.penalties
  if (v2 && (v2.takerId || v2.shootoutOrder.length)) return v2
  return team.setPiecePlan?.penalties
}

/**
 * 从在场球员里取指定的主罚人。指定人不在场上、是门将、或已被换下/罚下时返回 undefined，
 * 调用方据此回退到原有的自动选择逻辑（永不报错）。
 */
export function resolvePlannedTaker<T extends PlayerLike>(
  players: readonly T[],
  takerId: string | undefined,
  isGoalkeeper: (player: T) => boolean,
): T | undefined {
  if (!takerId) return undefined
  const found = players.find((player) => matchesPlannedPlayerId(player, takerId))
  if (!found || isGoalkeeper(found)) return undefined
  return found
}

/**
 * 把手工顺位并入自动顺位：手工指定且仍在场的球员按给定顺序排在前面，其余按自动顺序补全。
 * 点球大战进入突然死亡后继续按这条合并后的顺序循环。
 */
export function orderShootoutWithPlan<T extends PlayerLike>(
  automatic: readonly T[],
  order: readonly string[] | undefined,
): T[] {
  if (!order?.length) return [...automatic]
  const planned: T[] = []
  const used = new Set<string>()
  for (const id of order) {
    const player = automatic.find((item) => matchesPlannedPlayerId(item, id))
    if (!player || used.has(player.id)) continue
    planned.push(player)
    used.add(player.id)
  }
  for (const player of automatic) if (!used.has(player.id)) planned.push(player)
  return planned
}

/** 只保留当前在场球员的顺位（供 UI 展示与埋点；引擎侧用 orderShootoutWithPlan 自动补全）。 */
export function activeShootoutOrder<T extends PlayerLike>(
  onPitch: readonly T[],
  order: readonly string[] | undefined,
): string[] {
  if (!order?.length) return []
  return order.filter((id) => onPitch.some((player) => matchesPlannedPlayerId(player, id)))
}

/* ---------- 落点几何（两套引擎共用同一套相对位置） ---------- */

export type DeliveryTarget = 'penalty_spot' | 'near_post' | 'far_post'

export type DeliveryGeometry = {
  /** 对方球门线 x。 */
  goalX: number
  /** 进攻方向：+1 向 +x，−1 向 −x。 */
  dir: 1 | -1
  /** 球门中心 y。 */
  goalY: number
  /** 开球点（角球/任意球）的 y，用于判定近端/远端。 */
  ballY: number
  /** 引擎现有的默认落点纵深（角球/任意球传中到罚点区域的 x 距离）。 */
  defaultDepth: number
  /** 横向 1 米对应的引擎坐标单位。 */
  unitY: number
  /** 场地宽度（引擎坐标）。 */
  width: number
  /** 落点距离边线的最小留白（引擎坐标）。 */
  margin: number
}

/**
 * 落点相对默认罚点区域的偏移量（米）。仅供两套引擎换算，不含任何概率加成：
 * 近门柱更靠近门线、更靠球侧；远门柱更远、越过球门中线到另一侧。
 */
export const DELIVERY_TUNING = {
  /** 近/远门柱横向偏离球门中线的距离（米），略小于门柱半宽 3.66 米。 */
  lateral: 3.2,
  /** 近门柱纵深占默认纵深的比例。 */
  nearDepth: 0.55,
  /** 远门柱纵深占默认纵深的比例。 */
  farDepth: 0.9,
} as const

function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/**
 * 把落点偏好换算成引擎坐标。`penalty_spot` 返回引擎原来的默认落点，
 * 因此「自动 / 罚点区域」与改动前逐位一致。
 */
export function deliverySpotByTarget(target: DeliveryTarget, g: DeliveryGeometry): { x: number; y: number } {
  const nearSign = g.ballY < g.goalY ? -1 : 1
  const depth = target === 'near_post'
    ? g.defaultDepth * DELIVERY_TUNING.nearDepth
    : target === 'far_post'
      ? g.defaultDepth * DELIVERY_TUNING.farDepth
      : g.defaultDepth
  const lateral = target === 'near_post'
    ? nearSign * DELIVERY_TUNING.lateral
    : target === 'far_post'
      ? -nearSign * DELIVERY_TUNING.lateral
      : 0
  const minY = g.goalY - g.width / 2 + g.margin
  const maxY = g.goalY + g.width / 2 - g.margin
  const y = clampNumber(g.goalY + lateral * g.unitY, minY, maxY)
  return { x: g.goalX - g.dir * depth, y }
}

/** 抽象引擎（105×68 米）的落点换算参数：默认传中落点固定发到距门线 8 米处。 */
export function abstractDeliveryGeometry(
  goalX: number,
  dir: 1 | -1,
  goalY: number,
  ballY: number,
  defaultDepth: number,
  width: number,
): DeliveryGeometry {
  return { goalX, dir, goalY, ballY, defaultDepth, unitY: 1, width, margin: 2 }
}

/* ---------- 战报文案 ---------- */

export const CORNER_DELIVERY_LABEL: Record<CornerDelivery, string> = {
  auto: '',
  penalty_spot: '罚点区域',
  near_post: '近门柱',
  far_post: '远门柱',
  short: '短角配合',
}

/** 战报里「按教练部署」的落点短语；自动路径返回空串，保证旧文案一字不变。 */
export function cornerDeliveryNote(delivery: CornerDelivery | undefined): string {
  if (!delivery || delivery === 'auto' || delivery === 'penalty_spot') return ''
  return CORNER_DELIVERY_LABEL[delivery]
}

/** 供 UI 摘要使用：把 plan 转成简短文字（无配置返回空串）。 */
export function setPiecePlanSummary(plan: SetPiecePlan | undefined): string {
  if (!plan) return ''
  const parts: string[] = []
  if (plan.corners) {
    const label = CORNER_DELIVERY_LABEL[plan.corners.delivery]
    parts.push(`角球${label ? `·${label}` : ''}`)
  }
  if (plan.freeKicks) parts.push('任意球')
  if (plan.penalties) parts.push(`点球${plan.penalties.shootoutOrder.length ? `·顺位 ${plan.penalties.shootoutOrder.length}` : ''}`)
  return parts.join(' / ')
}
