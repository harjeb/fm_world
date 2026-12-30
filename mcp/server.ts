import { readFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

export type FmMcpConfig = {
  server: string
  token: string
}

type Json = Record<string, unknown>

async function callJson(config: FmMcpConfig, path: string, init: RequestInit = {}): Promise<Json> {
  const response = await fetch(`${config.server}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${config.token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  })
  const payload = await response.json().catch(() => null) as Json | null
  if (!response.ok) {
    const message = typeof payload?.error === 'string' ? payload.error : `HTTP ${response.status}`
    throw new Error(message)
  }
  return payload ?? {}
}

async function callText(config: FmMcpConfig, path: string): Promise<string> {
  const response = await fetch(`${config.server}${path}`, { headers: { Authorization: `Bearer ${config.token}` } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

function toolResult(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return { content: [{ type: 'text' as const, text }], isError }
}

const tacticsSchema = z.object({
  attack: z.enum(['middle', 'wing', 'balanced']),
  passing: z.enum(['short', 'mixed', 'direct']),
  tempo: z.enum(['slow', 'normal', 'fast']),
  line: z.enum(['low', 'mid', 'high']),
  press: z.enum(['low', 'mid', 'high']),
})

const formationIdSchema = z.enum(['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-1-4-1', '3-4-3', '4-1-2-1-2', '4-4-1-1', '3-4-2-1'])

const pitchPositionSchema = z.enum(['GK', 'LB', 'CB', 'RB', 'DMF', 'LMF', 'CMF', 'RMF', 'AMF', 'LWF', 'SS', 'CF', 'RWF'])

const preferenceLevelSchema = z.number().int().min(-2).max(2)
// 行动偏好：职责决定默认档位与生效项（同位置组 5 项通用 + 1–2 项职责专属）；写入的是绝对档位覆盖，缺省=职责默认。
const slotPreferenceSchema = z.object({
  shoot: preferenceLevelSchema.optional().describe('射门欲望（-2 团队做球 ~ +2 见门就射，外场）'),
  dribble: preferenceLevelSchema.optional().describe('盘带突破（-2 快速出球 ~ +2 爱带球突，外场）'),
  passRisk: preferenceLevelSchema.optional().describe('传球冒险度（-2 稳健控球 ~ +2 向前直塞，外场）'),
  cross: preferenceLevelSchema.optional().describe('传中倾向（-2 少传中 ~ +2 多起球，外场）'),
  forwardRun: preferenceLevelSchema.optional().describe('前插进攻（-2 拖后保护 ~ +2 积极压上，外场）'),
  press: preferenceLevelSchema.optional().describe('逼抢积极度（-2 守住位置 ~ +2 主动上抢，外场）'),
  trackBack: preferenceLevelSchema.optional().describe('回防意愿（-2 留前场 ~ +2 全力回追，外场）'),
  markTight: preferenceLevelSchema.optional().describe('盯人贴身（-2 保持距离 ~ +2 贴身紧逼，外场）'),
  stepUp: preferenceLevelSchema.optional().describe('上抢截击（-2 留在线上 ~ +2 提前截击，外场，职责专属：cb_stopper）'),
  sweepCover: preferenceLevelSchema.optional().describe('拖后补位（-2 平行站位 ~ +2 深位扫荡，外场，职责专属：cb_cover）'),
  longSwitch: preferenceLevelSchema.optional().describe('长传转移（-2 短传推进 ~ +2 大范围转移，外场，职责专属：cb_ball）'),
  overlap: preferenceLevelSchema.optional().describe('套边插上（-2 不套边 ~ +2 频繁套边，外场，职责专属：w_back）'),
  invert: preferenceLevelSchema.optional().describe('内收组织（-2 留在边路 ~ +2 内收中场，外场，职责专属：w_back）'),
  tuckIn: preferenceLevelSchema.optional().describe('收中接应（-2 贴着边线 ~ +2 肋部接应，外场，职责专属：w_support）'),
  earlyCross: preferenceLevelSchema.optional().describe('提前传中（-2 推进再传 ~ +2 45° 早传，外场，职责专属：w_support）'),
  byline: preferenceLevelSchema.optional().describe('下底传中（-2 提前起球 ~ +2 突到底线，外场，职责专属：w_winger）'),
  hugLine: preferenceLevelSchema.optional().describe('贴边拉开（-2 靠内站位 ~ +2 贴住边线，外场，职责专属：w_winger）'),
  cutInside: preferenceLevelSchema.optional().describe('内切（-2 沿边推进 ~ +2 强行内切，外场，职责专属：w_inside）'),
  curlShot: preferenceLevelSchema.optional().describe('肋部兜射（-2 少远射 ~ +2 找机会兜远角，外场，职责专属：w_inside）'),
  dropDeep: preferenceLevelSchema.optional().describe('回撤要球（-2 留在前面 ~ +2 深度回撤，外场，职责专属：cm_organizer）'),
  killerPass: preferenceLevelSchema.optional().describe('致命直塞（-2 稳妥分球 ~ +2 找身后空当，外场，职责专属：cm_organizer）'),
  screen: preferenceLevelSchema.optional().describe('屏障防线（-2 自由游走 ~ +2 钉在防线前，外场，职责专属：cm_destroyer）'),
  tackleHard: preferenceLevelSchema.optional().describe('凶狠抢断（-2 谨慎出脚 ~ +2 果断下脚，外场，职责专属：cm_destroyer）'),
  lateRun: preferenceLevelSchema.optional().describe('后插上（-2 留在弧顶 ~ +2 后插禁区，外场，职责专属：cm_box2box）'),
  longShot: preferenceLevelSchema.optional().describe('远射（-2 不远射 ~ +2 禁区外开火，外场，职责专属：cm_box2box）'),
  poach: preferenceLevelSchema.optional().describe('抢点包抄（-2 回撤接应 ~ +2 盯住门前，外场，职责专属：st_finisher）'),
  firstTime: preferenceLevelSchema.optional().describe('一脚终结（-2 调整再射 ~ +2 停球就射，外场，职责专属：st_finisher）'),
  holdUp: preferenceLevelSchema.optional().describe('背身做球（-2 转身突破 ~ +2 护球回做，外场，职责专属：st_target）'),
  aerialTarget: preferenceLevelSchema.optional().describe('争顶支点（-2 少找头球 ~ +2 长传找他，外场，职责专属：st_target）'),
  runBehind: preferenceLevelSchema.optional().describe('冲击身后（-2 回撤接球 ~ +2 反复冲刺，外场，职责专属：st_runner）'),
  channelRun: preferenceLevelSchema.optional().describe('斜插肋部（-2 走中路 ~ +2 拉向肋部，外场，职责专属：st_runner）'),
  pocket: preferenceLevelSchema.optional().describe('游弋线间（-2 顶在前面 ~ +2 藏在线间，外场，职责专属：ss_shadow）'),
  secondBall: preferenceLevelSchema.optional().describe('二点前插（-2 不跟进 ~ +2 弧顶补射，外场，职责专属：ss_shadow）'),
  gkDistribution: preferenceLevelSchema.optional().describe('出球倾向（-2 短传组织 ~ +2 大脚反击，门将）'),
  gkRush: preferenceLevelSchema.optional().describe('出击积极度（-2 稳守门线 ~ +2 积极出击，门将）'),
  gkQuickRelease: preferenceLevelSchema.optional().describe('快速发动（-2 稳住节奏 ~ +2 抢断即发，门将，职责专属：gk_line）'),
  gkSweepHigh: preferenceLevelSchema.optional().describe('高位站位（-2 贴近门线 ~ +2 禁区前沿，门将，职责专属：gk_sweeper）'),
})

const setPiecePenaltyPlanSchema = z.object({
  takerId: z.string().min(1).optional().describe('常规点球主罚人球员 ID；省略由系统自动选定'),
  shootoutOrder: z.array(z.string().min(1)).max(5).describe('点球大战顺位球员 ID 数组（最多 5 人，其余轮次自动补全）'),
})

const setPiecePlanSchema = z.object({
  corners: z.object({
    takerId: z.string().min(1).optional().describe('角球主罚人球员 ID'),
    delivery: z.enum(['auto', 'near_post', 'far_post', 'penalty_spot', 'short']).describe('角球落点/配合偏好'),
  }).optional(),
  freeKicks: z.object({
    directTakerId: z.string().min(1).optional().describe('直接任意球主罚人球员 ID'),
    deliveryTakerId: z.string().min(1).optional().describe('任意球传中/快发主罚人球员 ID'),
    preference: z.enum(['auto', 'shoot', 'cross', 'pass']).describe('任意球处理倾向'),
    crossTarget: z.enum(['auto', 'near_post', 'far_post', 'penalty_spot']).describe('任意球传中落点偏好'),
  }).optional(),
  penalties: setPiecePenaltyPlanSchema.optional(),
})

const routineSlotSchema = z.object({
  slotId: z.string().min(1).max(64),
  group: z.enum(['aerial', 'finisher', 'creator', 'cover', 'zone', 'man', 'post', 'wall', 'outlet', 'counter']),
  instruction: z.string().min(1),
  fallbackInstruction: z.string().min(1).optional(),
  candidateIds: z.array(z.string().min(1)).max(12),
  priority: z.number().int(),
})

const routineDeploymentSchema = z.object({
  takerOrder: z.array(z.string().min(1)).max(12).describe('主罚人顺位列表（按优先级从高到低）'),
  delivery: z.enum(['auto', 'inswing', 'outswing', 'short', 'shot']).describe('传球/主罚方式（shot 仅射门范围任意球 shooting_fk 可用）'),
  target: z.enum(['auto', 'near', 'far', 'central']).describe('落点区域（near 近门柱 / far 远门柱 / central 中路罚点）'),
  slots: z.array(routineSlotSchema).max(12).describe('逐人职责槽位列表（见 get_state.setPieceCatalog）'),
})

const setPieceRoutinesSchema = z.object({
  version: z.literal(2),
  routines: z.array(z.object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(32),
    kind: z.enum(['corner', 'wide_fk', 'deep_fk', 'shooting_fk']),
    phase: z.enum(['attack', 'defend']),
    sides: z.object({
      left: routineDeploymentSchema,
      right: routineDeploymentSchema,
    }),
  })).min(1).max(40),
  active: z.record(z.string(), z.string()).describe('`${kind}:${phase}:${side}` → 启用方案 id 映射'),
  penalties: setPiecePenaltyPlanSchema.optional(),
})

const styleImprintIdSchema = z.enum([
  'seal-angle', 'claim-cross', 'quick-release',
  'box-wall', 'chase-behind', 'clear-the-air',
  'touchline-lock', 'overlap-outside', 'byline-cutback',
  'half-turn', 'one-touch-link', 'second-contact',
  'final-through', 'blindside-arrival', 'drop-and-release',
  'inside-strong-foot', 'touchline-carry', 'early-far-cross',
  'box-rebound', 'near-post-run', 'layoff-wall',
])

const nationalTemplateIdSchema = z.enum(['bra', 'ita', 'chn', 'esp', 'por', 'arg', 'eng', 'ger'])

const lineupInputSchema = z.object({
  formationId: formationIdSchema,
  starters: z.array(z.object({ slotId: z.string(), playerId: z.string(), role: z.string().optional() })).describe('11 名首发；role 可省略，服务器会选该位置默认职责'),
  bench: z.array(z.string()).max(9),
  tactics: tacticsSchema.optional(),
  tacticalStyle: z.string().nullable().optional().describe('可选战术风格模板 ID，见 state.tacticalStyles；null 清空'),
  tacticalInstructions: z.record(z.string(), z.unknown()).nullable().optional().describe('可选十二项战术指令对象；null 清空'),
  matchPlan: z.string().nullable().optional().describe('可选下场比赛计划 ID，见 state.matchPlans；standard 或 null 恢复常规'),
  backupTactics: z.array(z.record(z.string(), z.unknown())).max(3).nullable().optional().describe('可选 FM 备选战术槽数组（最多 3 套：{id,name,formationId,mentality,tacticalStyle?,tacticalInstructions,slotRoles?,customPositions?,slotPositions?,slotPreferences?,preferredPlayers?}）；null 清空'),
  matchPlanRules: z.array(z.record(z.string(), z.unknown())).max(8).nullable().optional().describe('可选 FM 自定义条件比赛计划规则数组（最多 8 条：{id,name,enabled,once?,condition:{minMinute?,maxMinute?,score?,redCard?,avgStaminaBelow?},action:{tacticSlotId?,mentality?,tacticalStyle?,instructionPatch?,linkedSub?}}）；null 清空'),
  customPositions: z.record(z.string(), z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })).nullable().optional().describe('可选槽位自定义坐标映射；null 清空'),
  slotPositions: z.record(z.string(), pitchPositionSchema).nullable().optional().describe('可选槽位边界手动切换的实况位置映射（须在对应坐标的合法过渡带内）；null 清空'),
  slotPreferences: z.record(z.string(), slotPreferenceSchema).nullable().optional().describe('可选首发槽位 5 档行动偏好映射（-2 ~ +2 绝对档位；省略的项按该槽位职责的默认习惯，0 表示普通）。只有该职责生效的项会影响比赛：通用 5 项按位置组（中卫/边后卫/边路/中场/前锋/门将），另有 1–2 项职责专属；职责有硬约束时会被裁剪（如拖后中卫不能前插）。null 清空'),
  setPiecePlan: setPiecePlanSchema.nullable().optional().describe('可选简化定位球配置（角球/任意球/点球主罚与落点偏好；未同时传 setPieceRoutines 时自动同步到 v2 定位球方案）；null 清空'),
  setPieceRoutines: setPieceRoutinesSchema.nullable().optional().describe('可选定位球战术 v2 完整方案（角球/边路/深位/射门范围任意球攻防左右侧、主罚顺位、逐人职责与点球顺位，详见 state.setPieceCatalog）；null 恢复默认'),
  autoShout: z.boolean().optional().describe('可选：是否开启赛前自动情绪喊话兜底（离线或未观赛时由助教按局势自动喊话）'),
})

const positionSchema = z.enum(['GK', 'CB', 'W', 'CM', 'ST'])

const autoSubConditionRuleSchema = z.object({
  targetKind: z.enum(['any', 'position', 'slot', 'player']).describe('目标类型：any 任意首发 / position 指定位置 / slot 指定槽位 / player 指定首发球员'),
  targetValue: z.string().optional().describe('targetKind 为 position/slot/player 时填写对应位置、槽位 ID 或球员 ID'),
  staminaBelow: z.number().min(1).max(99).describe('体力低于此百分比时触发（1-99）'),
  minMinute: z.number().min(0).lt(90).optional().describe('最早触发分钟（0-89）'),
  scoreState: z.enum(['any', 'leading', 'drawing', 'trailing', 'not_leading']).optional().describe('比分条件：any/leading/drawing/trailing/not_leading'),
  inId: z.string().optional().describe('可选指定替补球员 ID'),
})

const preMatchSlotRuleSchema = z.object({
  slotId: z.string().min(1).describe('首发阵型槽位 ID（如 gk / lb / lcb / rcb / rb / cm1 / st）'),
  staminaBelow: z.number().min(1).max(99).nullable().optional().describe('该槽位独立赛前体能阈值（1-99）；null 为锁定不因体能轮换；省略则沿用全局赛前阈值'),
  priority: z.number().int().min(1).max(5).optional().describe('多位置同时轮换抢替补时的优先级：1（最高）到 5（最低），默认 3'),
  candidateIds: z.array(z.string().min(1)).max(5).optional().describe('该槽位按顺序优先顶替的替补/大名单球员 ID 列表（最多 5 人）'),
  allowFallback: z.boolean().optional().describe('优先候选人均不可用时是否自动回退同位置挑人（默认 true）'),
})

const autoSubsSchema = z.object({
  timed: z.array(z.object({ atMinute: z.number().gt(0).lt(90), outId: z.string(), inId: z.string() })).max(5)
    .describe('指定首发换下和替补换上的比赛分钟数（0-90），达到后在事件边界执行'),
  staminaBelow: z.number().min(1).max(99).nullable().describe('比赛中体力百分比低于此值时换人；null 为关闭'),
  preMatchStaminaBelow: z.number().min(1).max(99).nullable().optional().describe('赛前按预计开球体能轮换低于此值的首发；null 或省略为关闭全局阈值，不消耗比赛换人次数'),
  preMatchReplaceInjured: z.boolean().optional().describe('可选：赛前锁阵时自动用健康替补顶替带伤首发（默认 false）'),
  preMatchPool: z.enum(['bench', 'selected', 'squad']).optional().describe('可选：赛前轮换兜底挑人池（bench 仅 9 人替补席[默认] / selected 替补席 + preMatchReserveIds 指定未入选白名单 / squad 全队合资格注册大名单）'),
  preMatchReserveIds: z.array(z.string().min(1)).max(30).optional().describe('可选：当 preMatchPool 为 selected 时，允许在赛前低体能/伤停轮换中顶替首发或补入替补席的未入选大名单球员 ID 白名单'),
  preMatchPreferBy: z.enum(['proficiency', 'stamina', 'ca']).optional().describe('可选：赛前轮换兜底挑人偏好（proficiency 位置熟练优先 / stamina 充沛体力优先 / ca 综合能力优先）'),
  preMatchSlotRules: z.array(preMatchSlotRuleSchema).max(11).optional().describe('可选：按首发槽位独立配置赛前体力阈值/锁定、抢人优先级（1-5）与 1→5 替补顺位'),
  staminaPositions: z.array(positionSchema).optional().describe('可选：限制全局体力换人只替换指定位置（如 ["W","CM","ST"]）'),
  staminaMinMinute: z.number().min(0).lt(90).optional().describe('可选：全局体力换人最早触发分钟（0-89）'),
  preferBy: z.enum(['proficiency', 'stamina', 'ca']).optional().describe('可选：自动替补挑选策略（proficiency 位置熟练优先 / stamina 充沛体力优先 / ca 综合能力优先）'),
  strictProficiency: z.boolean().optional().describe('可选：严格位置熟练（默认 true，不跨线使用不熟练替补）'),
  conditionRules: z.array(autoSubConditionRuleSchema).max(5).optional().describe('可选：最多 5 条按位置/槽位/球员/比分触发的条件换人规则'),
  delegation: z.object({
    enabled: z.boolean(),
    mode: z.enum(['half', 'main', 'stamina']).describe('换人托管模式：half 部分轮换 / main 主力优先 / stamina 体力优先'),
    remainingMatches: z.number().int().min(1).max(99).nullable().describe('剩余托管正式赛场次（1–99），null 表示一直托管'),
  }).optional().describe('可选：顶部换人托管设置，开启后自动接管赛前轮换与赛中换人'),
  onInjury: z.boolean().describe('发生比赛内伤病时自动换人'),
})

const shoutKindSchema = z.enum([
  'encourage',
  'praise',
  'demand_more',
  'fire_up',
  'focus',
  'calm_down',
  'no_pressure',
  'berate',
])

const trainingPositionSchema = z.enum(['GK', 'CB', 'W', 'CM', 'ST', 'LB', 'RB', 'DMF', 'LMF', 'CMF', 'RMF', 'AMF', 'LWF', 'SS', 'CF', 'RWF'])
const trainingRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('activity'), activityId: z.string().min(1), teammateIds: z.array(z.string().min(1)).optional(), position: trainingPositionSchema.optional(), detailed: z.boolean().optional(), mentorId: z.string().min(1).optional(), skill: z.string().min(1).optional() }).strict(),
  z.object({ kind: z.literal('drill'), attr: z.string().describe('主属性英文名，如 passing / shooting / tackling / speed'), teammateIds: z.array(z.string().min(1)).optional() }).strict(),
  z.object({ kind: z.literal('combo'), focus: z.enum(['attack', 'defense']), teammateIds: z.array(z.string().min(1)).optional() }).strict(),
  z.object({ kind: z.literal('match'), teammateIds: z.array(z.string().min(1)).optional() }).strict(),
  z.object({ kind: z.literal('position'), position: trainingPositionSchema, detailed: z.boolean().optional() }),
  z.object({ kind: z.literal('rest') }),
  z.object({ kind: z.literal('mentor') }),
  z.object({ kind: z.literal('protection'), focus: z.enum(['prevention', 'resilience']) }),
])

export function createFmMcpServer(config: FmMcpConfig): McpServer {
  const server = new McpServer({ name: 'fm-mcp', version: '0.1.0' })

  const read = (path: string) => callJson(config, path)
  const action = async (name: string, args: Json = {}) => callJson(config, '/api/agent/action', {
    method: 'POST',
    body: JSON.stringify({ action: name, ...args }),
  })

  const register = (
    name: string,
    title: string,
    description: string,
    inputSchema: z.ZodRawShape,
    run: (args: Record<string, unknown>) => Promise<unknown>,
  ) => {
    server.registerTool(name, { title, description, inputSchema }, async (args) => {
      try {
        return toolResult(await run((args ?? {}) as Record<string, unknown>))
      } catch (error) {
        return toolResult(error instanceof Error ? error.message : String(error), true)
      }
    })
  }

  register('get_state', '读取游戏状态', '读取当前俱乐部、阵容、球员属性/风格烙印/满意度摘要、定位球目录与当前方案（setPieceCatalog / lineupAnalysis.setPieceRoutines）、训练与技能书方案、赛程与 S5 球场环境排期（season.environmentPlan）、积分榜与进行中比赛。每次决策前先调用。', {}, () => read('/api/agent/state'))

  register('get_player', '查看球员详情', '按 playerId 读取一名本队球员的可见属性、位置、风格烙印与可选路线（styleImprint / eligibleStyleImprints）、满意度与可沟通信件（satisfactionDetail）、培养历史、体力、精力，以及运动科学实验室按当前等级解锁的主/隐藏属性上限评估（analyticsCeilings）。', {
    playerId: z.string().describe('球员 ID，来自 get_state 的 roster'),
  }, (args) => action('get_player', args))

  register('select_style_imprint', '选择或更换球员风格烙印（S5）', '第 5 赛季起为本队正式球员选定 21 条实战风格烙印之一（对应位置熟练度须 ≥ 85，可用列表见 get_state.roster[].eligibleStyleImprints 与 get_state.styleImprints）。通过正式联赛/杯赛累积 XP（80 升金、240 满级彩）。注意：更换路线会将原烙印经验与金/彩进度清 0；赛前锁阵、比赛进行中或联机存在未结算正式赛时不可更换。', {
    playerId: z.string().min(1).describe('本队正式球员 ID'),
    imprintId: styleImprintIdSchema.describe('21 条风格烙印 ID 之一，见 get_state.styleImprints'),
  }, (args) => action('select_style_imprint', args))

  register('set_set_pieces', '配置定位球战术与套路（v2 方案 / 简化配置 / 点球顺位）', '单独保存定位球配置（不改首发/替补/阵型；开赛前 30 分钟锁阵后不可改）。支持传入完整 v2 方案 setPieceRoutines（含角球/边路/深位/射门范围任意球攻防左右侧、主罚顺位与逐人职责，见 get_state.setPieceCatalog）、简化配置 setPiecePlan（自动同步到 v2）、仅调整 penalties 点球主罚与点球大战 5 人顺位，或传 reset=true 恢复默认。', {
    setPieceRoutines: setPieceRoutinesSchema.nullable().optional().describe('定位球战术 v2 完整配置；null 按 setPiecePlan 重置'),
    setPiecePlan: setPiecePlanSchema.nullable().optional().describe('简化定位球配置（未传 setPieceRoutines 时自动迁移生效）；null 清空'),
    penalties: setPiecePenaltyPlanSchema.nullable().optional().describe('快捷设置常规点球主罚人与点球大战顺位（最多 5 人）；null 清空'),
    reset: z.boolean().optional().describe('传 true 一键恢复全部默认定位球方案'),
  }, (args) => action('set_set_pieces', args))

  register('get_player_satisfaction', '查看球员满意度详情与可沟通选项', '读取一名本队球员完整的满意度状态（分数/档位/四维因子/承诺/转会申请）及每个未解决关切（concerns）当前可用的对话选项（optionsByConcern）。', {
    playerId: z.string().min(1).describe('本队球员 ID'),
  }, (args) => action('get_player_satisfaction', args))

  register('resolve_satisfaction_dialogue', '与球员进行满意度对话沟通', '针对球员当前关切（先调用 get_player_satisfaction 查看 optionsByConcern）提交沟通回应：explain 耐心解释 / promise-playing-time 承诺出场时间 / promise-release 承诺合理标价放人（需 askingPrice） / renew 立即续约安抚 / lower-role 协商下调队内定位（需 newRole） / hard-reject 强硬拒绝。', {
    playerId: z.string().min(1).describe('本队球员 ID'),
    choice: z.enum(['explain', 'promise-playing-time', 'promise-release', 'renew', 'lower-role', 'hard-reject']),
    concernId: z.string().min(1).optional().describe('指定关切 ID，来自 get_player_satisfaction.state.concerns[].id；省略默认当前首要关切'),
    askingPrice: z.number().int().positive().safe().optional().describe('choice=promise-release 时的放人标价'),
    newRole: z.enum(['star', 'first-team', 'rotation', 'prospect']).optional().describe('choice=lower-role 时的目标队内定位'),
    membershipId: z.string().min(1).optional().describe('可选效力期校验键，防止跨效力期误操作'),
  }, (args) => action('resolve_satisfaction_dialogue', args))

  register('upgrade_facility', '升级设施', '可升级的设施以当前俱乐部状态中的 economy.facilities 为准。第 2 赛季起优先消耗董事会本季「独立设施预算」，不足或用完时自动使用俱乐部余额补足。', {
    facilityId: z.enum(['stadium', 'academy', 'medical', 'shop', 'sponsor', 'psychology', 'tactics', 'analytics', 'weather']),
  }, (args) => action('upgrade_facility', args))

  register('board_choose_ambition', '选择董事会赛季目标档位', '休赛期预选下赛季目标档位（safe 稳妥 / expected 基准 / ambitious 野心；升级杯未决时可传 tier 分别为 division1 与 division2 各预选一套），或在开季第 1–6 轮切换/确认本赛季目标档位（按新旧档位差额调整转会预算、设施预算、工资帽与余额；第 7 轮起自动锁定）。也可同时传 focus 设定联赛/杯赛考核重心。', {
    ambition: z.enum(['safe', 'expected', 'ambitious']),
    focus: z.enum(['balanced', 'league', 'cup']).optional().describe('可选：同时设置考核重心（balanced 均衡 70/30、league 联赛优先 85/15、cup 杯赛优先 50/50）'),
    scope: z.enum(['offseason', 'current']).optional().describe('可选：休赛期预选传 offseason，开季第 1–6 轮调整传 current；省略时按赛季是否结束自动判断'),
    tier: z.enum(['division2', 'division1', 'champions']).optional().describe('可选：升级杯进行中级别未确定时，指定为 division1（若升级）或 division2（若留级）分别预选'),
    lock: z.boolean().optional().describe('开季第 1–6 轮时传 true 可提前锁定当前档位'),
  }, (args) => action('board_choose_ambition', args))

  register('board_choose_focus', '选择董事会考核重心（联赛优先/均衡/杯赛优先）', '在休赛期或开季第 1–6 轮设置本赛季/下赛季董事会考核比重：balanced 均衡（联赛 70% / 本级杯赛 30% / 星联杯 ×1.00）、league 联赛优先（联赛 85% / 本级杯赛 15% / 星联杯 ×0.80）、cup 杯赛优先（联赛 50% / 本级杯赛 50% / 星联杯 ×1.25）。第 7 轮起或手动锁档后自动锁定，不改变预算额度。', {
    focus: z.enum(['balanced', 'league', 'cup']),
    scope: z.enum(['offseason', 'current']).optional().describe('可选：休赛期预选传 offseason，开季第 1–6 轮调整传 current；省略时按赛季是否结束自动判断'),
    tier: z.enum(['division2', 'division1', 'champions']).optional().describe('可选：升级杯进行中级别未确定时，指定对应情景的级别'),
  }, (args) => action('board_choose_focus', args))

  register('board_adjust_budget', '调节转会预算与工资帽滑块', '在转会预算与每轮基础工资帽之间按 38:1（每赛季 38 轮）双向调拨额度；严禁触碰独立设施预算。第 5 赛季起全级别联赛薪资帽已统一由 FFP 接管，该滑块停用（S2–S4 仍可用）。transferDelta 为正表示把多余工资帽转为转会预算，为负表示把转会预算转为工资帽。', {
    transferDelta: z.number().int().safe().describe('转会预算变动量（正=工资帽转转会，负=转会转工资帽），需为 38 的整数倍或至少 ±38'),
  }, (args) => action('board_adjust_budget', args))

  register('pay_wage_arrears', '补发欠薪', '发薪时余额不够会欠薪（state.economy.wageArrears）；欠薪期间球员在比赛里所有属性减半（只发挥 50%），联机按开球前 30 分钟锁定时的状态算。余额够时一次补清全部欠薪；下次发薪时余额够也会先自动补发。', {}, () => action('pay_wage_arrears', {}))

  register('bid_free_agent', '竞拍自由球员', '自由市场全服共用：第一个出价开始 60 分钟倒计时，最后 10 分钟内有人跟价，倒计时重新回到 10 分钟；跟价每次至少加 5%，全服竞拍免手续费（0%）。时间到时最高价者得。amount 是出价总额。', {
    playerId: z.string().min(1), amount: z.number().int().positive().safe(),
  }, (args) => action('bid_free_agent', args))

  register('proxy_bid_free_agent', '自由球员代理自动竞拍', '设置心理最高出价（maxBid）：系统仅用当前所需最低领先价出价并冻结 maxBid 资金；有人超过时自动为您跟价直到达到上限，0% 手续费。', {
    playerId: z.string().min(1), maxBid: z.number().int().positive().safe().describe('心理最高出价上限（正整数）'),
  }, (args) => action('proxy_bid_free_agent', args))

  register('direct_sign_free_agent', '普通自由球员 0% 手续费直签', '针对无竞拍压力的普通自由球员，直接按 1.0x 基准身价与合理薪资直签入队，无需走 60 分钟竞拍。', {
    playerId: z.string().min(1),
  }, (args) => action('direct_sign_free_agent', args))

  register('list_player', '挂牌球员', '在本地 NPC 市场挂牌，价格为正整数。', {
    playerId: z.string().min(1), price: z.number().int().positive().safe(),
  }, (args) => action('list_player', args))

  register('cancel_listing', '取消挂牌', '取消本地挂牌并将球员放回阵容。', {
    playerId: z.string().min(1),
  }, (args) => action('cancel_listing', args))

  const goalSchema = z.enum(['title', 'promotion', 'top-half', 'survival']).optional().describe('承诺的赛季目标：title 争冠/升级、promotion 冲击上游（默认）、top-half 稳居中游、survival 保级为主')
  const roleSchema = z.enum(['star', 'first-team', 'rotation']).optional().describe('承诺的队内定位：star 绝对主力、first-team 常规首发（默认）、rotation 轮换替补')

  register('preview_signing', '预览谈判', '向世界各赛区 AI 球队买人前预览，不写入存档：俱乐部这关（主力/轮换/冷板凳、年龄、最近 20 场出场、要求的溢价、点头概率）和球员这关（想听的目标/定位、想去的球队、最低联赛级别、点头概率），chance 是两关相乘。年轻主力是非卖品（asking 为 null）。', {
    teamId: z.string().min(1), playerId: z.string().min(1),
    offer: z.number().int().positive().safe().optional().describe('报价总额；不填按底价'),
    goal: goalSchema, role: roleSchema,
  }, (args) => action('preview_signing', args))

  register('sign_club_player', '谈判买人', '向世界各赛区 AI 球队报价买人（转会窗口开放时，不含其他玩家执教的球队）：俱乐部按放人规则、球员按个人诉求，两关都过才成交；报价不能低于俱乐部要价。同一份报价和承诺的结果固定，换报价或承诺才重新判定。', {
    teamId: z.string().min(1), playerId: z.string().min(1),
    offer: z.number().int().positive().safe().describe('报价总额，不能低于底价'),
    goal: goalSchema, role: roleSchema,
  }, (args) => action('sign_club_player', args))

  register('transfer_intel', 'FM 转会探价与意愿询问', '向目标俱乐部与球员经纪人探查心理要价、俱乐部底线、FPP压力降价情况以及球员合同诉求（期望周薪/签字费/违约金意愿）。', {
    teamId: z.string().min(1), playerId: z.string().min(1),
  }, (args) => action('transfer_intel', args))

  const structuredOfferSchema = z.object({
    upfront: z.number().int().min(0).safe(),
    installments: z.object({ total: z.number().int().min(0).safe(), seasons: z.union([z.literal(1), z.literal(2)]) }).optional(),
    addOns: z.array(z.object({
      kind: z.enum(['appearances', 'trophy']),
      threshold: z.number().int().optional(),
      amount: z.number().int().min(0).safe(),
      dueSeason: z.number().int().optional(),
    })).max(2).optional(),
    sellOnProfitPct: z.number().int().min(0).max(25).optional(),
    swapPlayerIds: z.array(z.string().min(1)).max(2).optional(),
  })

  register('transfer_negotiate', 'FM 两阶段结构化转会谈判', '阶段 1（stage=club）与卖家多轮协商现金首付+2季分期+浮动奖金+二次分成+球员互换（带耐心槽与还盘）；达成后进入阶段 2（stage=player）协商个人周薪/签字费/违约金/年限，满足即 100% 确定性成交。', {
    stage: z.enum(['club', 'player']),
    teamId: z.string().min(1),
    playerId: z.string().min(1),
    sessionId: z.string().min(1).optional(),
    structured: structuredOfferSchema.optional(),
    offer: z.number().int().positive().safe().optional().describe('简易纯现金出价（无 structured 时使用）'),
    lockedFields: z.array(z.enum(['upfront', 'installments', 'addOns', 'sellOnProfitPct', 'swap'])).optional(),
    answers: z.object({
      goal: z.enum(['title', 'promotion', 'top-half', 'survival']),
      role: z.enum(['star', 'first-team', 'rotation']),
      wage: z.number().int().positive().safe().optional(),
      signingFee: z.number().int().min(0).safe().optional(),
      releaseClause: z.number().int().min(0).safe().optional(),
      years: z.number().int().min(1).max(5).optional(),
    }).optional(),
  }, (args) => action('transfer_negotiate', args))

  register('trigger_release_clause', '直接触发解约金条款', '若目标球员合同含有效解约金（或降级后激活的降级解约金），直接支付全额跳过俱乐部谈判阶段，进入阶段 2 个人条款。', {
    teamId: z.string().min(1), playerId: z.string().min(1),
  }, (args) => action('trigger_release_clause', args))

  register('sign_bosman', 'R20+ 博斯曼 0 转会费预签', '第 20 轮起，对年满 23 岁且合同将于本赛季末到期的 AI 球员免转会费预签个人协议，下赛季免费加盟。', {
    teamId: z.string().min(1), playerId: z.string().min(1),
  }, (args) => action('sign_bosman', args))

  register('offer_player_out', '主动向全服俱乐部推销球员', 'FM「推荐给俱乐部」：在 48h/12h 规则内向需求匹配的 AI 球队推销本队球员（可选设定心理要价或 quickClear）。触发 0-3 份带微型竞价战潜力的报价。成交扣除 8% 团结税并永久销毁卡片与青训忠臣资格。', {
    playerId: z.string().min(1),
    askingPrice: z.number().int().positive().safe().optional(),
    quickClear: z.boolean().optional(),
  }, (args) => action('offer_player_out', args))

  register('list_player_market', '联机全服俱乐部市场挂牌', '将本队球员公开挂牌至全服转会市场展示 24 小时，全服玩家与 AI 俱乐部均可出价或代理封顶；首次出价后锁定不可撤回并收窄至 2 小时成交（卖方扣 8% 团结税；通过市场买入的球员 48 小时内不可再次挂牌）。', {
    playerId: z.string().min(1),
    askingPrice: z.number().int().positive().safe().optional().describe('起拍价（须在动态身价 80%–150% 区间内，省略默认 100% 身价）'),
  }, (args) => action('list_player_market', args))

  register('cancel_player_market_listing', '撤回全服俱乐部市场挂牌', '在尚无任何球队出价前撤回本队在全服转会市场的挂牌。', {
    playerId: z.string().min(1),
  }, (args) => action('cancel_player_market_listing', args))

  register('offer_bidwar', '同价加推引爆竞争竞价战', '已有 AI 对本队球员给出 1 份 pending 报价时，按相同要价推荐给其他竞逐 AI 俱乐部触发 3%-8% 微型竞价战。', {
    offerId: z.string().min(1),
  }, (args) => action('offer_bidwar', args))

  register('counter_offer', '对 AI 进价发起反报价还盘', '对收到的 AI 纯现金 pending 报价还盘（最多 2 轮，可附带分期与二次利润分成；含 swapPlayer 的「球员互换 + 现金」报价不可还盘，请直接接受或拒绝）。AI 在其心理上限（真球星 ≤1.20x / 非球星 ≤1.00x，财团入驻期可略高）内即时决定成交、折中还盘或撤回报价。', {
    offerId: z.string().min(1),
    structured: structuredOfferSchema,
  }, (args) => action('counter_offer', args))

  register('set_transfer_status', '设置球员 4 档转会状态与自动底线', '将本队球员设为 open（可接受报价）/ listed（挂牌兜售）/ loan-listed（挂牌外租）/ not-for-sale（非卖品）；可设 askingPrice 与 autoRejectBelow。球员留在阵容可照常出场培养。', {
    playerId: z.string().min(1),
    status: z.enum(['open', 'not-for-sale', 'listed', 'loan-listed']),
    askingPrice: z.number().int().positive().safe().optional(),
    autoRejectBelow: z.number().int().min(0).safe().optional(),
  }, (args) => action('set_transfer_status', args))

  register('resolve_office_dialog', '处理办公室留人对话', '当拒绝高价 AI 报价触发短暂不满风险时，在办公室对话中选择：renew（立即加薪续约平息并开启 20 轮免打扰）、set-asking（安抚设定明确心理标价）或 hard-reject（强硬挽留并进入 4 小时 50% 恢复不满期）。', {
    choice: z.enum(['renew', 'set-asking', 'hard-reject']),
    askingPrice: z.number().int().positive().safe().optional().describe('choice=set-asking 时必填的心理标价'),
  }, (args) => action('resolve_office_dialog', args))

  register('loan_action', '租借系统全操作（租入/租出/买断/召回）', '执行租借动作：loan-in（向AI租入轮换/非首发球员，可选工资承担 0.5/0.75/1.0、买断/强制买断条款与角色承诺）、loan-out（将本队青年或冗员挂牌/推荐租出至多 3 人，青训回归保持 50% FFP 忠臣减免）、buy-option（买断租入球员）、recall（召回外租球员）。', {
    loanAction: z.enum(['loan-in', 'loan-out', 'buy-option', 'recall']),
    teamId: z.string().min(1).optional(),
    playerId: z.string().min(1).optional(),
    agreementId: z.string().min(1).optional(),
    wageShare: z.union([z.literal(0.5), z.literal(0.75), z.literal(1)]).optional(),
    promisedRole: z.enum(['star', 'first-team', 'rotation']).optional(),
    futureFee: z.number().int().min(0).safe().optional(),
    mandatoryBuy: z.boolean().optional(),
  }, (args) => action('loan_action', args))

  register('ffp_set_registration', '提交 S5 FFP 成年注册名单', 'S5 起全级别联赛（冠联 / 甲级 / 先锋）统一启用。成年非本队青训最多 25 人；本队青训自动注册且仍计帽，正式提拔的连续忠臣最多 4 人享 50% 减免。须覆盖当前比赛大名单。首轮前、半程冬窗及欠税应急期可自由调整，平时仅可补录或替换伤停至少 4 轮的球员。', {
    registeredIds: z.array(z.string().min(1)).max(25),
  }, (args) => action('ffp_set_registration', args))

  register('ffp_auto_cards', '一键配卡降低 FFP 计帽', 'S5 起全级别联赛统一启用。优先为替补和轮换换穿低 CA 卡或退回初始属性，不销毁卡片，不清除近 4 轮联赛峰值。', {
    targetLimit: z.number().int().positive().safe().optional().describe('目标 FFP 薪资帽，默认使用当前所属联赛 FFP 上限'),
  }, (args) => action('ffp_auto_cards', args))

  register('ffp_compliance_reset', '执行 FFP 降帽整改', 'S5 起全级别联赛统一启用。先换低 CA 卡，再清除相关球员近 4 轮的联赛 CA 峰值，随后 6 轮禁止升卡。每季最多两次，不撤销已有欠税或扣分。', {
    playerIds: z.array(z.string().min(1)).optional().describe('清峰值并锁定升卡的球员 ID；省略时自动选择受历史峰值影响的球员'),
  }, (args) => action('ffp_compliance_reset', args))

  register('ffp_pay_arrears', '补缴 S5 FFP 奢侈税欠款', '当余额充足时一次性结清 state.economy.ffpTaxArrears（拖欠 FFP 奢侈税会在欠税期间阻止转会签人，并每连续滞欠 3 轮额外触发违规扣分）。', {}, () => action('ffp_pay_arrears', {}))

  register('board_extra_budget', '向董事会申请临时转会追加预算', '第 2 赛季起若董事会信任度达标（≥70）、无 FFP/转会分期欠款且余额满足健康门槛，每赛季可申请 1 次额外转会预算。', {}, () => action('board_extra_budget', {}))

  register('respond_offer', '回复报价', '回复 AI 俱乐部给你球员的报价（state.transferOffers 里 status 为 pending 的，含纯现金报价与含 swapPlayer 的「冗余球员 + 现金补差」互换报价）：accept=true 接受（纯现金为球员转走、钱到账；互换报价为双方原子互换并结算现金差额），false 拒绝（可传 markNotForSale=true 顺手设为非卖品）。拒绝或过期后该球员 48 小时内不再收到任何 AI 报价、同家 AI 本赛季不再重复询价；仅超高价报价（high=true，合计估值轮换/替补 ≥ 1.6 倍、主力 ≥ 1.8 倍身价）被拒球员会短暂不满 4 小时，期间精力恢复降至 50%。', {
    offerId: z.string().min(1),
    accept: z.boolean(),
    markNotForSale: z.boolean().optional().describe('拒绝时顺手将该球员设为非卖品（AI 不再对其报价）'),
  }, (args) => action('respond_offer', args))

  register('set_not_for_sale', '设置球员非卖品标记', '将阵中指定球员标记为「非卖品」（notForSale=true）或取消标记（false）。标记为非卖品后，AI 俱乐部不会对该球员发起转会报价。', {
    playerId: z.string().min(1),
    notForSale: z.boolean(),
  }, (args) => action('set_not_for_sale', args))

  register('set_auto_renew', '设置球员到期自动续约开关', '为阵中已签合同球员开启（autoRenew=true，默认开启）或关闭（false）到期自动续约。开启时赛季末合同到期将按常规续约条件（3–5 年）自动续约并避免被 AI 博斯曼免签挖角；关闭后到期进入自由市场。', {
    playerId: z.string().min(1),
    autoRenew: z.boolean(),
  }, (args) => action('set_auto_renew', args))

  register('renew_contract', '续约 / 提前续约', '给自己的球员续约或提前续约（3-5 年新合同，从当前赛季起算且须晚于原到期赛季）。每次续约均按当前工资、能力成长与年限要求加薪；可先查看 get_state 中球员的 renewal 字段了解要求的年限、薪资与涨幅。', {
    playerId: z.string().min(1),
    years: z.number().int().min(3).max(5).optional().describe('新合同年限（3-5 年，须晚于当前到期赛季）；省略时按球员要求年限续约'),
  }, (args) => action('renew_contract', args))

  register('release_player', '一线队解约', '解约后球员进入自由市场。青训球员正式提拔后无需等 7 天即可解约；尚在青训营（含临时征召）请用 youth_action。比赛中不可解约，解约后须保留至少 18 人及合法阵容。', {
    playerId: z.string().min(1),
  }, (args) => action('release_player', args))

  register('auto_lineup', '自动排阵容', '按指定阵型自动选择首发、替补和默认战术。', {
    formationId: formationIdSchema.optional().describe('不填则沿用当前阵型'),
  }, (args) => action('auto_lineup', args))

  register('set_lineup', '提交阵容', '提交完整首发、替补、战术与可选定位球配置（setPieceRoutines / setPiecePlan）。首发必须 11 人并占满阵型的位置，替补最多 9 人；任何球员都能踢任何位置，没学过的位置属性按 60% 发挥。', {
    lineup: lineupInputSchema,
    autoSubs: autoSubsSchema.optional().describe('可同时提交与新阵容匹配的自动换人计划'),
  }, (args) => action('set_lineup', args))

  register('save_lineup_preset', '保存或覆盖阵容预设', '将当前阵容（或指定的 lineup）保存为命名预设，或通过 presetId / name+overwrite=true 覆盖已有预设；不会修改当前生效阵容，锁阵期间也可维护预设。', {
    presetId: z.string().min(1).optional().describe('要覆盖的已有预设 ID（来自 get_state.lineup.presets[].id）；传入时覆盖该预设，name 可选'),
    name: z.string().min(1).max(20).optional().describe('预设名称（1-20 字）；新建预设时必填，按 presetId 覆盖时传入可顺便改名'),
    overwrite: z.boolean().optional().describe('未传 presetId 且存在同名预设时，传 true 原地覆盖（不存在则新建）；默认 false 拒绝重名'),
    lineup: lineupInputSchema.optional().describe('可选要保存的完整阵容；省略则保存当前生效阵容'),
  }, (args) => action('save_lineup_preset', args))

  register('apply_lineup_preset', '应用阵容预设', '将已保存的阵容预设应用为当前阵容（来自 get_state.lineup.presets[].id）；赛前 30 分钟锁阵期间不可用。若原自动换人与新阵容冲突且未传 autoSubs，会自动清空冲突规则。', {
    presetId: z.string().min(1),
    autoSubs: autoSubsSchema.optional().describe('可选与该预设匹配的自动换人计划'),
  }, (args) => action('apply_lineup_preset', args))

  register('rename_lineup_preset', '重命名阵容预设', '修改已有阵容预设的名称（1-20 字，不可与其他预设重名）。', {
    presetId: z.string().min(1),
    name: z.string().min(1).max(20),
  }, (args) => action('rename_lineup_preset', args))

  register('delete_lineup_preset', '删除阵容预设', '删除指定 ID 的阵容预设（来自 get_state.lineup.presets[].id）。', {
    presetId: z.string().min(1),
  }, (args) => action('delete_lineup_preset', args))

  register('set_auto_subs', '设置自动换人', '可选赛前低体能轮换，以及比赛内定时、体力和受伤自动换人；场内自动与手动共用 5 次额度。', {
    plan: autoSubsSchema,
  }, (args) => action('set_auto_subs', args))

  register('set_match_auto_subs', '比赛中设置自动换人', '进行中的比赛实时更新本场自动换人计划；可选 syncDefault 同步保存为默认设置。', {
    plan: autoSubsSchema,
    syncDefault: z.boolean().optional(),
  }, (args) => action('set_match_auto_subs', args))

  register('set_training_books', '保存培养技能卡配置', '按球员保存技能书配置（第 1–2 赛季最多 4 本，第 3 赛季起最多 5 本，见 get_state.trainingBookLimit），key 来自 get_state 的 legendBooks。交流赛后从技能书、随机最多 5 名共同培养的队友和基础技能按 50:30:20 权重抽取三选一；已学技能不出现。', {
    playerId: z.string(),
    bookKeys: z.array(z.string()).max(5),
  }, (args) => action('set_training_books', args))

  register('save_training_book_preset', '保存或修改技能书方案', '将 1–5 本库存技能书保存为命名方案（最多 100 套，见 get_state.trainingBookPresets），供单人或批量培养一键套用；传入 id 时覆盖该方案，省略 id 时新建。', {
    id: z.number().int().min(1).max(100).nullable().optional().describe('已有方案 ID；省略或 null 表示新建'),
    name: z.string().min(1).max(30).describe('方案名称（1–30 字，不重名）'),
    bookIds: z.array(z.string().min(1)).min(1).max(5).describe('技能书 skillId 数组（如 ["lg_drill_master", "lg_vision_master"]）'),
  }, (args) => action('save_training_book_preset', args))

  register('delete_training_book_preset', '删除技能书方案', '删除指定 ID 的技能书方案（来自 get_state.trainingBookPresets[].id）。', {
    id: z.number().int().min(1).max(100),
  }, (args) => action('delete_training_book_preset', args))

  register('apply_training_book_preset', '为单名球员套用技能书方案', '将指定技能书方案整套应用到一名正式球员（要求方案内全部技能书对该球员位置与基础池均合法）。', {
    playerId: z.string().min(1),
    presetId: z.number().int().min(1).max(100),
  }, (args) => action('apply_training_book_preset', args))

  register('set_batch_training_books', '一键批量配置或清空多名球员技能书', '为指定 playerIds（省略则为全队可培养正式球员）统一装备一组技能书（bookKeys，传空数组 [] 清空）或一键套用技能书方案（presetId）；按每名球员的门将/外场位置与基础池自动跳过不适用的技能书，不阻断整批配置。', {
    playerIds: z.array(z.string().min(1)).optional().describe('目标球员 ID 数组；省略则作用于全队可培养正式球员'),
    bookKeys: z.array(z.string()).max(5).optional().describe('统一装备的技能书 key 数组（来自 get_state.legendBooks[].key），[] 表示清空'),
    presetId: z.number().int().min(1).max(100).optional().describe('可选：直接按已有技能书方案 ID 批量套用（与 bookKeys 二选一）'),
  }, (args) => action('set_batch_training_books', args))

  register('buy_shop_book', '商店兑换金色技能书', '消耗商店点数购买当季上架的一本金色技能书（8 外场 + 2 门将 + 2 辅助共 12 本，每赛季轮换；skillId 来自 get_state.shop.catalog）。买后永久进入 legendBooks。', {
    skillId: z.string().min(1),
  }, (args) => action('buy_shop_book', args))

  register('buy_shop_item', '商店兑换道具券、属性突破书或球衣模板', '消耗商店点数兑换青训招募刷新券（youth_refresh_ticket）、轻伤快速理疗券（minor_injury_heal_ticket）、专业医疗团队（pro_medical_team，300 点，每赛季 1 份）、按主属性分项的属性突破书（attr_breakthrough_*，每赛季各限兑 1 本、500 点）或球衣工坊模板（kit_*）；商品列表与余量见 get_state.shop.tickets、breakthroughBooks 和 kitTemplates。', {
    itemId: z.string().min(1).describe('商品 ID，来自 get_state.shop.tickets[].id、breakthroughBooks[].id 或 kitTemplates[].id'),
  }, (args) => action('buy_shop_item', args))

  register('heal_minor_injury', '使用轻伤理疗券', '消耗 1 张轻伤快速理疗券（get_state.tickets.minorInjuryHealTickets），在赛前锁阵窗口外让剩余伤停不超过 6 游戏日且未停赛的一线队球员立即复出。', {
    playerId: z.string().min(1).describe('要复出的轻伤一线队球员 ID'),
  }, (args) => action('heal_minor_injury', args))

  register('use_pro_medical_team', '使用专业医疗团队', '消耗 1 份专业医疗团队（get_state.tickets.proMedicalTeamTickets），在赛前锁阵窗口外把一名剩余伤停超过 24 小时的一线队球员缩短为从当前时刻起 24 小时。健康、剩余不超过 24 小时、比赛进行中或阵容锁定时会拒绝并保留库存。', {
    playerId: z.string().min(1).describe('要缩短伤停的一线队球员 ID'),
  }, (args) => action('use_pro_medical_team', args))

  register('set_shirt_numbers', '分配一线队球衣号码', '批量保存或局部互换一线队球员的球衣号码（0–99，全队最终不能重复）。支持对象映射 { playerId: number } 或数组 [{ playerId, number }]。', {
    numbers: z.union([
      z.record(z.string(), z.number().int().min(0).max(99)),
      z.array(z.object({ playerId: z.string().min(1), number: z.number().int().min(0).max(99) })),
    ]).describe('球员 ID 到号码（0–99）的映射，或 [{ playerId, number }] 数组；支持仅传需修改/互换的球员'),
  }, (args) => action('set_shirt_numbers', args))

  register('equip_club_cosmetics', '配置俱乐部外观与球衣工坊', '装备已解锁的俱乐部称号、队名流光、球衣模板、花纹、贴花，并自由调整贴花位置与花纹/贴花/滚边配色（#rrggbb）；传 null 恢复默认。可选目录与已解锁项见 get_state.cosmetics。', {
    equippedTitle: z.string().nullable().optional().describe('已解锁的称号 ID，null 卸下'),
    equippedNameStyle: z.enum(['gold', 'rainbow']).nullable().optional().describe('已解锁的队名流光（gold/rainbow），null 恢复默认'),
    equippedKitTemplate: z.string().nullable().optional().describe('已解锁的球衣模板 ID，null 恢复默认'),
    equippedKitPattern: z.string().nullable().optional().describe('已解锁的球衣花纹 ID，null 恢复默认'),
    equippedKitDecal: z.string().nullable().optional().describe('已解锁的球衣贴花 ID，null 恢复默认'),
    kitDecalPlacement: z.enum(['chest', 'badge', 'watermark', 'hem']).nullable().optional().describe('贴花摆放位置，null 恢复默认'),
    kitPatternColor: z.string().regex(/^#[\da-f]{6}$/i).nullable().optional().describe('花纹配色 #rrggbb，null 恢复默认'),
    kitDecalColor: z.string().regex(/^#[\da-f]{6}$/i).nullable().optional().describe('贴花配色 #rrggbb，null 恢复默认'),
    kitTrimColor: z.string().regex(/^#[\da-f]{6}$/i).nullable().optional().describe('领口袖口滚边配色 #rrggbb，null 恢复默认'),
  }, (args) => action('equip_club_cosmetics', args))

  register('set_player_display_position', '设置球员自定义显示位置', '为本队球员设置仅影响展示的自定义细分位置（须当前卡熟练度 ≥ 70，不影响属性或比赛结算）；position 传 null 恢复自动位置。', {
    playerId: z.string().min(1),
    position: pitchPositionSchema.nullable().describe('13 实况细分位置之一，传 null 恢复自动位置'),
  }, (args) => action('set_player_display_position', args))

  const pitchCardMoveSchema = z.discriminatedUnion('type', [
    z.object({
      type: z.literal('play_card'),
      handIndex: z.number().int().min(0),
      zone: z.union([z.literal(0), z.literal(1), z.literal(2)]).describe('放置路数：0 左路 / 1 中路 / 2 右路'),
      matchId: z.string().min(1),
      round: z.number().int().min(1),
      pendingCount: z.number().int().min(0),
    }),
    z.object({
      type: z.literal('undo'),
      matchId: z.string().min(1),
      round: z.number().int().min(1),
      pendingCount: z.number().int().min(0),
    }),
    z.object({
      type: z.literal('end_turn'),
      matchId: z.string().min(1),
      round: z.number().int().min(1),
      pendingCount: z.number().int().min(0),
    }),
  ])

  const seasonEventSchema = z.discriminatedUnion('action', [
    z.object({
      action: z.literal('pitch_cards_save_deck'),
      deckName: z.string().min(1).optional(),
      coachStyle: z.enum(['high_press', 'park_bus', 'balanced']).optional(),
      cards: z.array(z.string().min(1)).length(20),
    }),
    z.object({ action: z.literal('pitch_cards_open_pack'), count: z.number().int().min(1).max(10).optional() }),
    z.object({ action: z.literal('pitch_cards_claim_daily_packs') }),
    z.object({ action: z.literal('pitch_cards_craft_card'), cardId: z.string().min(1) }),
    z.object({
      action: z.literal('pitch_cards_start'),
      mode: z.enum(['ranked', 'practice']).optional(),
      preferredOpponentId: z.string().min(1).optional(),
    }),
    z.object({ action: z.literal('pitch_cards_move'), move: pitchCardMoveSchema }),
    z.object({ action: z.literal('pitch_cards_forfeit') }),
    z.object({ action: z.literal('pitch_cards_dismiss_match') }),
    z.object({ action: z.literal('pitch_cards_claim_book'), bookId: z.string().min(1).optional() }),
    z.object({ action: z.literal('draft_start'), themeId: z.enum(['all_star', 'u20_storm', 'veteran_masters', 'specialists']).optional() }),
    z.object({ action: z.literal('draft_pick'), cardId: z.string().min(1) }),
    z.object({
      action: z.literal('draft_lineup'),
      formationId: formationIdSchema.optional(),
      mentality: z.enum(['attack', 'balanced', 'defend']).optional(),
      autoBest: z.boolean().optional(),
      swapPlayerIds: z.tuple([z.string().min(1), z.string().min(1)]).optional(),
    }),
    z.object({ action: z.literal('draft_sim_round') }),
    z.object({ action: z.literal('draft_live_start') }),
    z.object({ action: z.literal('draft_claim_reward'), bookId: z.string().min(1).optional() }),
    z.object({ action: z.literal('classic_claim_reward'), seasonIndex: z.number().int().min(5).optional().describe('要领奖的经典国家队杯赛季号；省略默认当前赛季') }),
    z.object({ action: z.literal('brawl_start_period') }),
    z.object({ action: z.literal('brawl_choose_archetype'), archetypeId: z.enum(['sky_fortress', 'artillery', 'lightning', 'iron_press', 'tiki_scalpel']) }),
    z.object({
      action: z.literal('brawl_set_lineup'),
      formationId: z.enum(['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-1-4-1', '3-4-3', '4-1-2-1-2', '4-4-1-1', '3-4-2-1']).optional(),
      tacticalStyle: z.enum(['control', 'highPress', 'tikiTaka', 'verticalTiki', 'wingPlay', 'longBall', 'fluidCounter', 'directCounter', 'catenaccio', 'parkBus', 'blank']).optional(),
      autoRecommend: z.boolean().optional(),
      swapPlayerIds: z.tuple([z.string().min(1), z.string().min(1)]).optional(),
    }),
    z.object({ action: z.literal('brawl_sim_round') }),
    z.object({ action: z.literal('brawl_live_start') }),
    z.object({ action: z.literal('brawl_pick_ringer'), templateId: z.string().min(1), dropPlayerId: z.string().min(1).optional() }),
    z.object({ action: z.literal('brawl_abandon_period') }),
    z.object({ action: z.literal('brawl_claim_book'), bookId: z.enum(['lg_super_long_shot', 'lg_bicycle']).optional() }),
    z.object({ action: z.literal('start_stage'), mode: z.literal('penalty'), stage: z.number().int().min(1).max(9), playerId: z.string().min(1) }),
    z.object({ action: z.literal('clear_stage'), mode: z.literal('penalty'), stage: z.number().int().min(1).max(9), playerId: z.string().min(1) }),
    z.object({ action: z.literal('claim_book'), mode: z.literal('penalty'), bookId: z.string().min(1).optional() }),
  ])

  register('season_event_action', '参与赛季活动（S8 绿茵变异大乱斗 / S6 绿茵牌局 / S5 经典杯领奖 / S4 星秀轮抽杯 / S3 十二码之夜）', '读取 get_state.seasonEvents 后操作赛季活动。S8 开放「绿茵变异大乱斗」（brawl_start_period / brawl_choose_archetype / brawl_set_lineup / brawl_sim_round / brawl_live_start / brawl_pick_ringer / brawl_abandon_period / brawl_claim_book）；S7「每日赛事预测」在 S8 起关闭；S6 开放「绿茵牌局」；S5 经典国家队杯请使用 get_classic_cup / classic_cup_action 与 classic_claim_reward；S4 开放「星秀轮抽杯」。', {
    event: seasonEventSchema,
  }, (args) => action('season_event_action', args))

  register('get_pitch_cards_leaderboard', '查看 S6 绿茵牌局全服天梯排行榜', '只读。返回当前赛季全服所有真实玩家的绿茵牌局天梯排名（含总人数、已参战人数、己方排名 myRank 与全员 entries）。', {}, () => action('get_pitch_cards_leaderboard'))

  register('get_pitch_cards_catalog', '查看 S6 绿茵牌局全卡牌图鉴与规则', '只读。返回全部卡牌的费用、基础战力、效果标签、稀有度、携带上限、合成/分解牌尘与抽卡概率，便于构筑卡组与决策出牌。', {}, () => action('get_pitch_cards_catalog'))

  register('get_match_predictions', '查看 S7 每日赛事预测盘口与全服神预测榜', '只读。S7 起开放每日两期（白昼 14:00 / 夜场 22:00）纯 AI 焦点战竞猜。返回近期盘口 slates（含场次、排名、近期战绩、赔率、封盘时间 lockAt、赛前简报与已结算赛果）、己方历史预测单 tickets、统计 stats、是否因欠款仅限免费档 freeOnlyReason 及联机全服榜单 leaderboard。', {}, () => action('get_match_predictions'))

  register('submit_match_prediction', '提交或修改 S7 每日赛事预测单', '在封盘前（now < slate.lockAt）为指定期次 slateId 提交或修改 1–3 场预测。每场必选胜平负 outcome（home/draw/away）、可选总进球区间 goalsBand（0-1/2-3/4+）及单场注码 stake（0 免费档 / 50000 轻注 / 150000 重注；存在欠薪/FFP 欠税/转会分期欠款时仅可使用 0 免费档）。不占 FFP 收入预扣，联机会校验市场竞拍占用资金。', {
    slateId: z.string().min(1).describe('来自 get_match_predictions.slates[].slateId'),
    picks: z.array(z.object({
      matchId: z.string().min(1).describe('来自 slate.fixtures[].matchId'),
      outcome: z.enum(['home', 'draw', 'away']).describe('胜平负预测：home 主胜 / draw 平局 / away 客胜'),
      goalsBand: z.enum(['0-1', '2-3', '4+']).optional().describe('可选总进球区间：0-1 / 2-3 / 4+'),
      stake: z.number().int().min(0).describe('单场金币注码：0（免费档）/ 50000（轻注）/ 150000（重注）'),
    })).min(1).max(3),
  }, (args) => action('submit_match_prediction', args))

  register('club_staff_action', '管理 S7 俱乐部教练组（签约/续约/解约）', 'S7 起开放四大幕后教练席位（assistant_coach 首席助教 / chief_scout 球探总监 / physio_director 体能与医疗主管 / negotiation_director 谈判总监），费用直接走俱乐部现金且不占用 FFP 球员薪资帽。市场候选与在任详情见 get_state.staff。', {
    staffAction: z.enum(['hire', 'renew', 'dismiss']).describe('hire 签约候选 / renew 续约 1 赛季 / dismiss 支付 30% 剩余年薪违约金解约'),
    candidateId: z.string().min(1).optional().describe('staffAction=hire 时必填，来自 get_state.staff.market[].id'),
    role: z.enum(['assistant_coach', 'chief_scout', 'physio_director', 'negotiation_director']).optional().describe('staffAction=renew 或 dismiss 时必填的席位 ID'),
  }, (args) => action('club_staff_action', args))

  register('sponsor_bounty_action', '接取或婉拒 S7 赞助商短期悬赏合约', 'S7 起在指定联赛触发轮次（第 3/9/15/21/27/33 轮）生成 2 选 1 短期赞助悬赏，达成目标赢取金币与球迷，未达标不扣现金。当前邀约与进度见 get_state.sponsorBounty。', {
    bountyAction: z.enum(['accept', 'decline']).describe('accept 接取一份悬赏 / decline 婉拒本期邀约'),
    offerId: z.string().min(1).optional().describe('bountyAction=accept 时必填，来自 get_state.sponsorBounty.offers[].id'),
  }, (args) => action('sponsor_bounty_action', args))

  register('set_youth_scout_region', '切换 S7 全球青训球探大区', 'S7 起可切换青训球探派驻大区（每季首次免费，同季再次切换消耗 200,000 金币），按地区球风定向影响新苗报告位置与属性/特质分布。大区目录与当前费用见 get_state.youth.scouting。', {
    region: z.enum(['balanced', 'south_america', 'west_europe', 'north_east_europe', 'africa', 'gk_cradle']).describe('目标大区 ID：balanced / south_america / west_europe / north_east_europe / africa / gk_cradle'),
  }, (args) => action('set_youth_scout_region', args))

  register('upgrade_position_complex', '扩建绿茵专项训练综合体', 'S6 起开启一座位置专项馆（st 锋线 / cb 防线 / cm 中场 / w 两翼 / gk 门将），S8 起新增体能与恢复科学馆（conditioning），最高 20 级。并发上限取决于已解锁施工队数（默认 1 支，最多 3 支），直接消耗俱乐部现金（不占普通设施预算与 FFP 工资帽），进度与费用见 get_state.economy.positionComplex。', {
    wing: z.enum(['st', 'cb', 'cm', 'w', 'gk', 'conditioning']).describe('专项馆 ID：st 锋线 / cb 防线 / cm 中场 / w 两翼 / gk 门将 / conditioning 体能与恢复（S8 起）'),
  }, (args) => action('upgrade_position_complex', args))

  register('unlock_position_builder', '解锁额外综合体施工队', '消耗俱乐部现金永久解锁第 2 支（300 万）或第 3 支（500 万）绿茵专项训练综合体施工队，可同时扩建多座专项馆。', {}, () => action('unlock_position_builder'))

  register('pay_transfer_debt_arrears', '立即结清转会分期逾期欠款', '使用当前俱乐部余额立即结清已产生的转会分期逾期欠款（解除引援限制）。', {}, () => action('pay_transfer_debt_arrears'))

  register('set_chemistry_locks', '手动锁定或解锁球员默契搭档', 'S6 默契重做：为指定球员手动锁定最多 3 位核心默契搭档，使其同场时优先激活对应职责实战配合技。支持传 partnerIds 整组覆盖，或传 partnerId (+ 可选 locked) 单独切换。', {
    playerId: z.string().min(1).describe('本队球员 ID'),
    partnerIds: z.array(z.string().min(1)).max(3).optional().describe('整组覆盖要锁定的搭档球员 ID 数组（0–3 人）'),
    partnerId: z.string().min(1).optional().describe('单独切换锁定状态的搭档球员 ID'),
    locked: z.boolean().optional().describe('传 partnerId 时可选：true 锁定 / false 解锁，省略则切换'),
  }, (args) => action('set_chemistry_locks', args))

  register('hall_of_fame_action', '管理俱乐部名人堂与退役球衣', '执行名人堂授勋（induct）、退役球衣封存（retire_number，上限 5 个）或解封球衣传承（unretire_number），当前资格与已封存号码见 get_state.hallOfFame。', {
    hofAction: z.enum(['induct', 'retire_number', 'unretire_number']).describe('induct 授勋 / retire_number 封存号码 / unretire_number 解封传承'),
    playerId: z.string().min(1).optional().describe('induct / retire_number 时必填的球员 ID'),
    number: z.number().int().min(0).max(99).optional().describe('retire_number 可选指定号码，unretire_number 必填要解封的号码'),
    tribute: z.string().max(40).optional().describe('induct 可选致敬词（≤40 字）'),
    note: z.string().max(32).optional().describe('retire_number 可选封存寄语（≤32 字）'),
  }, (args) => action('hall_of_fame_action', args))

  register('tour_action', '操作 S6 传奇超级联赛与单场演练', '操作 S6 单人挑战「传奇超级联赛」（mode="superLeague"）或「单场演练」（mode="sparring"），含报名/开练（begin）、调阵（lineup）、推演/节点换人与心态（play）、提前结束（quit）。当前状态、可用俱乐部槽位与版本见 get_state.pve.tours。', {
    tour: z.object({
      mode: z.enum(['superLeague', 'sparring']).describe('superLeague 传奇超级联赛正式赛 / sparring 单场演练'),
      type: z.enum(['begin', 'lineup', 'play', 'quit']).describe('begin 报名开练 / lineup 调阵 / play 踢比赛或节点微调 / quit 结束本次挑战'),
      season: z.number().int().min(1).optional().describe('可选赛季号（省略时服务端自动使用当前 tours.season）'),
      revision: z.number().int().min(0).optional().describe('可选乐观版本号（省略时服务端自动使用当前 tours.revision）'),
      slot: z.number().int().min(0).max(10).optional().describe('sparring begin 时选择的传奇豪门槽位（来自 get_state.pve.tours.clubs[].slot）'),
      players: z.array(z.string().min(1)).optional().describe('begin 时报名的 23 人大名单球员 ID（至少 2 名门将）'),
      formation: formationIdSchema.optional(),
      style: z.string().min(1).optional(),
      plan: z.string().min(1).optional(),
      lineup: z.array(z.string().min(1)).optional().describe('首发 11 人球员 ID 列表'),
      corner: z.string().min(1).optional(),
      penalty: z.string().min(1).optional(),
      freeKick: z.string().min(1).optional(),
      segment: z.boolean().optional().describe('play 时是否按 30/60 分钟节点分段停顿'),
      mentality: z.enum(['attack', 'balanced', 'defend']).optional(),
      out: z.string().min(1).optional().describe('节点换下球员 ID'),
      sub: z.string().min(1).optional().describe('节点换上球员 ID'),
    }),
  }, (args) => action('tour_action', args))

  register('get_classic_cup', '查看 S5 02 经典国家队杯状态', '读取当前赛季 02 经典国家队杯的报名窗口、每轮开球时间与固定球场环境（environments）、己方已选国家队阵容/体能/伤停（own）、分桌小组积分榜（standings）、淘汰赛赛程（table）及下场对手公开阵容（opponent）。', {}, () => action('get_classic_cup'))

  register('classic_cup_action', '报名或调整 S5 02 经典国家队杯阵容', '参与 S5+ 02 经典国家队杯：cupAction="enroll" 选择 8 支国家队之一（bra/ita/chn/esp/por/arg/eng/ger）报名或截止前换队；cupAction="lineup" 在开赛前 30 分钟锁阵前提交该国家队的独立阵容与自动换人（支持战术风格、十二项指令、比赛计划、备选战术、行动偏好与自动喊话；仅单机可传 play_round 推进已到期轮次）。', {
    cupAction: z.enum(['enroll', 'lineup', 'play_round']).describe('enroll 报名/换队；lineup 提交活动独立阵容与自动换人；play_round 仅单机推进已到期轮次'),
    templateId: nationalTemplateIdSchema.optional().describe('cupAction=enroll 时必填的国家队模板 ID'),
    expected: z.number().int().min(0).optional().describe('可选乐观并发版本号（来自 get_classic_cup.own.entry.lineage）；省略自动沿用当前版本'),
    lineup: lineupInputSchema.optional().describe('cupAction=lineup 时必填的活动独立阵容（球员 ID 来自 get_classic_cup.own.team.players[].id）'),
    autoSubs: autoSubsSchema.optional().describe('cupAction=lineup 时可选的活动自动换人计划'),
  }, (args) => action('classic_cup_action', args))

  register('claim_achievement', '领取成就奖励', '领取已达成且未领取的成就奖励（含商店点数、金币福利及联赛 5 连胜 +50 / 10 连胜 +100 独立主属性上限加成等；领取上限加成后同步刷新进行中培养上限）。省略 id 或传 all=true 时一键领取全部可领成就。', {
    id: z.string().min(1).optional().describe('成就 ID，来自 get_state.achievements.items[].id；省略时领取全部可领成就'),
    all: z.boolean().optional().describe('传 true 一键领取当前所有已达成且有奖励的未领成就'),
  }, (args) => action('claim_achievement', args))

  register('youth_action', '管理青训', '读取 get_state.youth 后操作青训。sign 可免费签入本期候选或 S4 补偿 5 星球员（补偿不占普通签约名额）；refresh_intake 消耗 1 张青训招募刷新券刷新未签候选（保留补偿候选）；rename 可在营（含临时征召）修改球员显示名（最多 8 字）；buy_guidance 消耗商店碎片（或 ticketOnly=true 仅用免费特级指导券）为指定在营球员兑换指导。正式提拔后仍按原定青训基础 CA 目标继续成长至满额（不再占用青训营名额）；release 仅用于仍在营（含临时征召）的学员，不返资源。已正式提拔的一线队球员请用 release_player。', {
    youth: z.object({
      action: z.enum(['plan', 'recruit_position', 'refresh_intake', 'investigate', 'end_investigation', 'sign', 'call_up', 'return', 'promote', 'release', 'rename', 'buy_guidance'])
        .describe('investigate 对当期报告中的一人进行 36 小时详细调查，换期保留；end_investigation 放弃调查；sign 免费签入。'),
      playerId: z.string().optional(),
      name: z.string().optional().describe('rename 时必填、promote 时可选：自定义青训球员显示名（最多 8 字，不可使用已有球员姓名）'),
      guidanceId: z.enum(['advanced', 'elite']).optional().describe('buy_guidance 时必填：高级或特级指导'),
      ticketOnly: z.boolean().optional().describe('buy_guidance 时可选：传 true 仅使用免费青训特级指导券，不扣商店点数'),
      position: pitchPositionSchema.optional(),
      plan: z.object({
        position: pitchPositionSchema,
        focus: z.enum(['balanced', 'pace', 'strength', 'endurance', 'dribbling', 'passing', 'finishing', 'defending', 'saves', 'handling', 'distribution']),
      }).optional(),
    }),
  }, (args) => action('youth_action', args))

  register('start_training', '开始培养', '每轮从原始属性开始，产出球员卡（第 1 赛季 30 时段、第 2 赛季 40 时段、第 3 赛季起 50 时段且第 3 周非比赛日为国外特训 ×3；技能卡装备上限第 1–2 赛季 4 张、第 3 赛季起 5 张）；省略 bookKeys 时使用保存的技能卡配置，传入时同时保存。可投入共享培养点提高品质。', {
    playerId: z.string(),
    bookKeys: z.array(z.string()).max(5).optional(),
    points: z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)]).optional().describe('本轮投入的共享培养点；余额不足会失败'),
  }, (args) => action('start_training', args))

  register('start_scouting', '委托球探', '考察其他球队或自由市场球员；转会/自由市场考察原始版本，球队目标考察装备版本。1–2级看峰值CA区间，3级看主属性上限区间，4级看较准上限估值，5级（15分钟）看主属性精确基础上限。完成前不返回估计属性或上限。', {
    playerId: z.string().min(1),
    source: z.enum(['club', 'transfer', 'market']),
    level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    clubId: z.string().optional().describe('source=club 或 transfer 时必填，来自 get_world 的 clubs[].id'),
  }, (args) => action('start_scouting', args))

  register('get_scout_reports', '读取球探报告与外派结果', '读取进行中和已完成的球探报告与市场外球探外派结果；已完成报告含主属性上限评估、无形天花板评语及相对当前联赛的明细位置星级。', {}, () => action('get_scout_reports', {}))

  register('delete_scout_report', '删除球探报告', '删除已完成的球探报告，不退费。', {
    reportId: z.string().min(1),
  }, (args) => action('delete_scout_report', args))

  register('start_scout_expedition', '球探外派寻人', '派球探主动发掘不在当前自由市场的候选球员（每日限2次，同时最多1个进行中）；返回后12小时内仅你可见完整主属性上限报告，可择优发起公开首拍。', {
    position: z.enum(['ALL', 'GK', 'DF', 'MF', 'FW']).optional().describe('目标位置线，默认 ALL（不限）'),
    level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  }, (args) => action('start_scout_expedition', args))

  register('launch_scout_expedition_auction', '将外派发掘球员引爆上市场并首拍', '方案A：将球探外派发现的市场外球员引入全服自由市场并由你发起免手续费首拍（1小时公开竞拍）；单机模式按底价直接签约。', {
    expeditionId: z.string().min(1),
    playerId: z.string().min(1),
    amount: z.number().int().positive().optional().describe('可选首拍金额（默认起拍价）'),
  }, (args) => action('launch_scout_expedition_auction', args))

  register('delete_scout_expedition', '删除球探外派记录', '删除已完成或过期的球探外派记录，不退费。', {
    expeditionId: z.string().min(1),
  }, (args) => action('delete_scout_expedition', args))

  register('preview_training', '预览训练行动', '验证训练并预览成长等信息，不写入存档；交流赛结果在执行时产生，预览不保证比赛结果。', {
    playerId: z.string(),
    request: trainingRequestSchema,
  }, (args) => action('preview_training', args))

  register('training_action', '执行训练', '新日历从 get_state 的 options 选择 activityId（按选项提供参数）；周一上午交流赛、周五上午队内赛及下午恢复为强制时段。旧培养使用旧请求。遇到 pendingEvent 时先处理事件。', {
    playerId: z.string(),
    request: trainingRequestSchema,
  }, (args) => action('training_action', args))

  register('training_event_choice', '处理训练事件', '选择一个训练事件选项。optionId 来自 get_state 的 pendingEvent.options。', {
    playerId: z.string(),
    optionId: z.string(),
    replaceSkill: z.string().optional().describe('同类别技能槽已满时，选择要替换的已学技能 ID；失败不替换'),
  }, (args) => action('training_event_choice', args))

  register('confirm_training', '装备刚练出的卡', '培养结束后新卡已自动进入库存；这个操作把它装备到球员身上并收起培养结果。', {
    playerId: z.string(),
  }, (args) => action('confirm_training', args))

  register('keep_training', '新卡留在库存', '培养结束后不换卡，新卡留在库存，球员继续用原来的卡。', {
    playerId: z.string(),
  }, (args) => action('keep_training', args))

  register('discard_training', '丢弃刚练出的卡', '从库存删除刚练出的新卡，球员继续用原来的卡。', {
    playerId: z.string(),
  }, (args) => action('discard_training', args))

  register('set_auto_training', '设置自动培养', '设置这名球员的自动培养策略（和培养页“自动策略”一致）：mode=priority 按优先级依次练满、targets 把主属性补到目标值、max 每次选成长最多的一项。', {
    playerId: z.string().min(1),
    mode: z.enum(['priority', 'targets', 'max']).optional(),
    priority: z.array(z.string()).optional().describe('属性英文名的优先顺序'),
    resetPriority: z.boolean().optional().describe('true 时恢复默认优先级（先练这名球员的 2 个主要属性）'),
    targets: z.record(z.string(), z.number().min(0).max(2000)).optional().describe('targets 模式的目标值（0–2000），如 { "passing": 1500 }'),
  }, (args) => action('set_auto_training', args))

  register('run_auto_training', '自动培养', '按自动培养策略连续推进进行中的一轮培养（自动挑训练、自动处理事件），直到本轮结束或用完 maxSteps。不会自己开始新一轮。', {
    playerId: z.string().min(1),
    maxSteps: z.number().int().min(1).max(200).optional().describe('最多推进几步，默认 120（足够跑完第 3 赛季 50 时段及事件）'),
  }, (args) => action('run_auto_training', args))

  register('run_batch_training', '批量培养', '按列表顺序执行，每次请求最多 3 轮。接续已有培养，不够精力时跳过；新一轮点数不足会降档。抽到已装备的技能书时默认优先尝试；生成的新卡保留在库存，不自动装备。', {
    players: z.array(z.object({
      playerId: z.string().min(1),
      rounds: z.number().int().min(1).max(3).optional().describe('该球员最多培养多少轮，默认 1；所有球员合计最多 3 轮'),
      points: z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)]).optional().describe('新开一轮投入的培养点，默认 0'),
      bookKeys: z.array(z.string()).max(5).optional().describe('新开一轮使用并保存的装备书 key；省略则沿用已保存的配置'),
    })).min(1).max(3).refine(players => players.reduce((sum, player) => sum + (player.rounds ?? 1), 0) <= 3, '每次请求合计最多 3 轮'),
    recycleBelowCa: z.number().int().min(100).max(2000).optional().describe('仅回收本次新卡中 CA 严格低于此值的卡，不可逆；省略则不自动回收'),
  }, (args) => action('run_batch_training', args))

  register('equip_card', '给球员换卡', '把球员自己的一张球员卡装备到他身上；cardId 为 null 换回原始属性。换卡同步激活该卡携带的培养路线球风烙印（routeId，共 12 条路线、不占 4+2 技能槽、直通 2D 引擎）；比赛进行中不能换，体能、精力、伤病和停赛不受换卡影响。', {
    playerId: z.string(),
    cardId: z.string().nullable().describe('来自 get_state 的 cards[].id；null 表示原始属性'),
  }, (args) => action('equip_card', args))

  register('delete_card', '删除球员卡', '从库存删除一张没有装备的球员卡。', {
    cardId: z.string(),
  }, (args) => action('delete_card', args))

  register('recycle_cards', '回收球员卡', '回收未装备、未锁定且已处理完培养结果的球员卡，获得共享培养点；不可逆。', {
    cardIds: z.array(z.string().min(1)).min(1).describe('来自 get_state 的 cards[].id'),
  }, (args) => action('recycle_cards', args))

  register('lock_card', '锁定球员卡', '锁定或解锁库存卡的回收状态；锁定卡不能回收，挂牌成交仍会销毁。', {
    cardId: z.string().min(1),
    locked: z.boolean(),
  }, (args) => action('lock_card', args))

  register('rename_card', '重命名球员卡', '修改库存或已装备球员卡的自定义显示名；name 传空字符串恢复默认名，同一名球员名下不能重名。', {
    cardId: z.string().min(1),
    name: z.string(),
  }, (args) => action('rename_card', args))

  register('start_next_season', '开始新赛季', '赛季结束后开始下一赛季，保留球员和俱乐部数据。', {}, () => action('start_next_season'))

  register('start_league', '开始联赛比赛', '单机：开始本轮联赛。联机联赛到开赛时间由服务器用保存的阵容自动结算，不能手动开赛；开赛前 30 分钟锁定阵容。', {}, () => action('start_league'))

  register('start_friendly', '开始友谊赛', '与本分区一支 AI 球队开始一场友谊赛；约全服其他球队用 start_world_friendly。', {
    teamId: z.string().describe('来自 get_state 的 teams[].id'),
  }, (args) => action('start_friendly', args))

  register('start_world_friendly', '约战全服球队', '和世界页一样，与全服任意一支球队（含其他教练执教的球队）开始友谊赛，对手名单由服务器给出。', {
    clubId: z.string().describe('来自 get_world 的 clubs[].id'),
  }, (args) => action('start_world_friendly', args))

  register('get_pve', '查看巅峰之路与传奇挑战', '读取巅峰之路可预览目录（含无尽之路 101+ 关球场环境、天气风速、对手战术与教练加成）、今日剩余次数、已解锁的全明星奖励候选及传奇强队（含 SS/SSS 档位与首胜外观）。可选传 stage 或 legendId 预览对手名单；巅峰关卡最多预览到下一章。', {
    stage: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    legendId: z.string().min(1).optional(),
  }, (args) => action('get_pve', args))

  register('start_peak_challenge', '开启巅峰之路挑战', '开启一场巅峰之路关卡比赛（含第 101 关起的无尽之路；满体能、不消耗联赛体能、支持平局点球决胜）；省略 stage 时默认挑战下一未通关关卡。开赛后可用 advance_match / play_match 完成结算。', {
    stage: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().describe('关卡号（1–100 为固定关，101 起为无尽之路），仅可挑战已通关或当前下一关；省略默认下一关'),
  }, (args) => action('start_peak_challenge', args))

  register('start_legend_challenge', '开启传奇挑战', '与历史传奇强队开启一场挑战赛（满体能、允许平局、赢球可掉落该队传奇技能书）；开赛后可用 advance_match / play_match 完成结算。', {
    legendId: z.string().min(1).describe('来自 get_pve 的 legends.teams[].id'),
  }, (args) => action('start_legend_challenge', args))

  register('use_peak_breakthrough', '使用巅峰属性突破卡', '消耗 1 张巅峰之路属性突破卡，将指定球员一项主属性个人上限 +100（不超过 2000 硬上限；每名球员每项主属性最多突破 2 次，与商店属性突破书共享上限）。', {
    playerId: z.string().min(1),
    attr: z.string().min(1).describe('主属性英文名，如 shooting / passing / speed / reflexes'),
  }, (args) => action('use_peak_breakthrough', args))

  register('use_attr_breakthrough_book', '使用商店属性突破书', '消耗 1 本商店兑换的指定主属性突破书，将指定球员对应主属性个人上限 +100（不超过 2000 硬上限；每名球员每项主属性最多突破 2 次，与巅峰属性突破卡共享上限）。库存见 get_state.shop.breakthroughBooks。', {
    playerId: z.string().min(1),
    attr: z.string().min(1).describe('主属性英文名，如 passing / shooting / dribbling / tackling / strength / speed / acceleration / reflexes / handling / rushing / oneOnOne / composure'),
  }, (args) => action('use_attr_breakthrough_book', args))

  register('claim_peak_reward', '领取巅峰 50 关全明星奖励', '通关巅峰之路第 50 关后，从第 50 关全明星阵容中任选 1 人加入一线队。', {
    templateId: z.string().min(1).describe('来自 get_pve 的 peak.reward50Candidates[].templateId'),
  }, (args) => action('claim_peak_reward', args))

  register('get_world', '查看全服世界', '读取全服所有球队（名单、RANK、是否有教练执教、电脑球队设施）以及各分区的积分榜和赛程，和世界页 / 球队详情一致。', {}, () => action('get_world'))

  register('get_world_club', '查看单支全服球队公开详情', '按 clubId 单独读取全服任意一支球队（含其他教练或 AI 球队）的完整公开名单、风格烙印进度、阵型、RANK、AI 设施与成就，比拉取整个 get_world 更轻量。', {
    clubId: z.string().min(1).describe('球队 ID，来自 get_world 的 clubs[].id 或赛程中的 homeId/awayId'),
  }, (args) => action('get_world_club', args))

  register('get_chat', '读取全服聊天', '读取最新最多 50 条全服聊天，含教练、俱乐部、文字、时间及可选的分享卡片、@ 提及和小助手跳转链接。', {}, () => action('get_chat'))

  const chatShareSchema = z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('card'),
      cardId: z.string().min(1).describe('要晒出的角色卡 ID，来自 get_state.cards[].id'),
    }),
    z.object({
      kind: z.literal('match'),
      recordId: z.string().min(1).describe('要晒出的比赛战报 ID，来自 get_state.matchHistory[].id 或 challengeHistory[].id'),
    }),
    z.object({
      kind: z.literal('goal'),
      recordId: z.string().min(1).describe('要分享单粒进球的比赛战报 ID，来自 get_state.matchHistory[].id 或 challengeHistory[].id'),
      goalIndex: z.number().int().min(0).max(29).describe('该场战报第几粒进球（从 0 开始，对应 get_match.record.goalDetails 数组下标）'),
    }),
    z.object({ kind: z.literal('facilities') }),
    z.object({ kind: z.literal('book'), bookId: z.string().min(1).max(80), tier: z.enum(['silver', 'gold', 'rainbow']) }),
    z.object({ kind: z.literal('books') }),
    z.object({ kind: z.literal('tactics'), presetId: z.string().max(80).nullable().optional() }),
    z.object({ kind: z.literal('lineup') }),
    z.object({ kind: z.literal('honors') }),
    z.object({ kind: z.literal('peak') }),
    z.object({ kind: z.literal('achievement'), achievementId: z.string().min(1).max(80) }),
    z.object({ kind: z.literal('youth'), playerId: z.string().min(1).max(80) }),
    z.object({ kind: z.literal('performance'), playerId: z.string().min(1).max(80), period: z.enum(['season', 'career']), competition: z.enum(['all', 'league', 'cup']) }),
    z.object({ kind: z.literal('best-xi'), tier: z.enum(['division2', 'division1', 'champions']) }),
  ])

  register('send_chat', '发送全服聊天或分享卡片', '支持 @球队名 和 @小助手；可附战报、首发或战术卡请小助手分析，回复异步进入聊天记录。分享内容从账号存档提取公开数据，受发言间隔限制。', {
    text: z.string().max(200).optional().describe('聊天文字（最多 200 字）；不传 share 时必填非空，传 share 时可省略自动配默认文案'),
    share: chatShareSchema.optional().describe('可分享角色卡、球员数据、战报、进球、设施、单本技能书、书库、战术、首发、荣誉、巅峰进度、每日最佳阵容、单项成就或在营青训球员'),
  }, (args) => action('send_chat', args))

  register('get_spectate_list', '查看可观战的杯赛直播列表', '列出当前正在直播或即将开球的含真人参赛正式杯赛（纯 AI 对阵不开放观战）。', {}, () => action('get_spectate_list'))

  register('get_spectate_state', '读取杯赛直播观战状态', '按服务端当前时间读取指定杯赛直播的防剧透比分、解说、统计与近期弹幕；支持 sinceRev / sinceLog / sinceCommentary 增量拉取。', {
    matchId: z.string().min(1).describe('来自 get_spectate_list 的比赛 ID'),
    sinceRev: z.string().optional(),
    sinceLog: z.number().int().min(0).optional(),
    sinceCommentary: z.number().int().min(0).optional(),
    sinceFrame: z.number().int().min(0).optional(),
  }, (args) => action('get_spectate_state', args))

  register('send_spectate_danmaku', '发送杯赛直播弹幕', '向正在直播中的含真人参赛杯赛观战房间发送纯文本弹幕（1–40 字，受频率限制）。', {
    matchId: z.string().min(1).describe('来自 get_spectate_list 的比赛 ID'),
    text: z.string().min(1).max(40).describe('弹幕正文'),
  }, (args) => action('send_spectate_danmaku', args))

  register('rename_club', '俱乐部改名', '联机时修改俱乐部名字：最多 8 个字，不能和全服已有球队（AI 球队或其他教练的球队）重名；比赛进行中不能改。', {
    name: z.string().min(1).max(8),
  }, (args) => action('rename_club', args))

  register('get_match', '查看比赛', '不传 matchId 时读取当前进行中比赛（含联机 10 分钟直播中的联赛与杯赛）的比分、时钟、统计、场上球员情绪 mood、喊话状态 shouts、替补、战术和最近事件；传 matchId 时读取完整比赛记录 record、复盘建议 review、首席助教三句话诊断 assistantDiagnosis 与关键高光镜头锚点 highlights。', {
    matchId: z.string().optional().describe('比赛记录 ID；不填则读取当前比赛'),
  }, (args) => action('get_match', args))

  register('advance_match', '推进挑战赛 / 友谊赛', '适用于友谊赛、巅峰之路与传奇挑战：按步推进，默认 1 步；联赛只能等待现实时间。返回当前比赛或终场记录。', {
    steps: z.number().int().min(1).max(20000).optional(),
  }, (args) => action('advance_match', args))

  register('set_auto_shout', '开关自动情绪喊话', '开关赛前「自动喊话」兜底（赛前 30 分钟锁阵容后不可改）。开启后，离线或未观赛的联赛/杯赛会在关键节点自动按局势触发最稳妥的情绪喊话。', {
    enabled: z.boolean().describe('true 开启自动喊话，false 关闭'),
  }, (args) => action('set_auto_shout', args))

  register('match_shout', '场边情绪喊话', 'FM27 8 种场边情绪喊话（全模式可用：友谊赛/巅峰/传奇/离线联赛，及联机 10 分钟直播第 85 分钟前的联赛与赛季杯赛，联机直播会触发服务器实时重算后半场）。每场最多 6 次、12 分钟冷却、持续 15 分钟、不耗暂停；按性格/比分/评分/黄牌产生正负反馈。', {
    kind: shoutKindSchema.describe('喊话类型：encourage 鼓励 / praise 表扬 / demand_more 要求更多 / fire_up 点燃斗志 / focus 保持专注 / calm_down 冷静下来 / no_pressure 卸下包袱 / berate 严厉斥责'),
    targetPlayerId: z.string().min(1).nullable().optional().describe('可选单人点名目标（球员 ID 或 onPitch[].id）；省略或 null 为全队喊话'),
  }, (args) => action('match_shout', args))

  register('set_match_tactics', '比赛中调整战术', '比赛中可选择全体进攻、均衡或全体防守；赛前仍可设置完整战术。', {
    mentality: z.enum(['attack', 'balanced', 'defend']).describe('attack=全体进攻，balanced=均衡，defend=全体防守'),
  }, (args) => action('set_match_tactics', args))

  register('substitute', '比赛中换人', '在比赛进行中换人；被换下球员不能再次上场，自动和手动换人共用最多 5 次。', {
    outId: z.string().describe('场上球员 ID，来自 get_match 的 onPitch'),
    inId: z.string().describe('可用替补 ID，来自 get_match 的 availableBench'),
  }, (args) => action('substitute', args))

  register('coach_pause', '教练暂停', '适用于友谊赛、巅峰之路与传奇挑战：使用一次教练暂停（最多 3 次）。联赛不停表，可以直接调整战术或换人。', {}, () => action('coach_pause'))

  register('play_match', '结束挑战赛 / 友谊赛', '将已开始的友谊赛、巅峰之路或传奇挑战模拟至终场并结算；联赛不能跳过。返回比分、球员数据、复盘 review、首席助教诊断 assistantDiagnosis 与高光镜头 highlights。', {}, () => action('play_match'))

  register('simulate_round', '模拟本轮 AI 比赛', '只模拟本轮其他 AI 球队的比赛；玩家本轮比赛未完成时会报错。', {}, () => action('simulate_round'))

  register('get_docs', '读取 Agent 规则', '读取完整 Agent API 文档与推荐流程。', {}, () => callText(config, '/api/agent/docs'))

  server.registerResource('agent-api', 'fm://agent-api.md', {
    mimeType: 'text/markdown',
    description: 'FM 世界（11 人制足球经理）Agent API：令牌、HTTP 动作、训练/阵容/比赛流程与 MCP 配置。',
  }, async (uri) => ({
    contents: [{ uri: uri.href, text: readFileSync(new URL('../docs/agent-api.md', import.meta.url), 'utf8'), mimeType: 'text/markdown' }],
  }))

  return server
}
