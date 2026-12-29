/**
 * 普通 AI 俱乐部主教练 LLM 战术复盘系统。
 *
 * 与「超级 AI」的定位严格区分：
 * - 不发全服聊天、不与玩家对话、不发起 LLM 转会谈判；
 * - 仅在后台单线程静默复盘本队阵容结构、近期战绩与主教练固有风格（club.style），
 *   在不丢弃教练执教偏好的前提下，于开季、每 6 轮或遭遇连败/低迷时微调阵型与 5 项战术；
 * - 全程带严格 JSON 校验与确定性阵容重排护栏，任何异常或超时均原样保留现有战术。
 */
import { caOf } from '../src/game/ca.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { applyEliteAICoaching, applyStaminaBudgetGuardrail, countStarterStaminaSkills } from '../src/game/ai-tactics.ts'
import { inferStyleForInstructions, instructionsFromLegacyTactics } from '../src/game/pes/tactics.ts'
import { autoFillLineup, validateLineup } from '../src/game/squad.ts'
import { attrRating } from '../src/game/scale.ts'
import type {
  AIClubState,
  AITeam,
  FormationId,
  Player,
  Position,
  Tactics,
  TierId,
  WorldState,
} from '../src/game/types.ts'
import type { SuperAiCompleter } from './super-ai-llm.ts'

export type AiCoachReviewTrigger = 'season_open' | 'periodic' | 'slump'

export type AiCoachParsedPlan = {
  formationId: FormationId
  tactics: Tactics
  reason: string
}

export type AiCoachDirectorDeps = {
  sharedWorld: {
    world: WorldState
    teams?: Record<string, AITeam>
    aiClubs?: Record<string, AIClubState>
  }
  now: () => number
  completer?: SuperAiCompleter
  /** 默认仅覆盖冠军联赛 + 甲级联赛普通 AI（共约 42 支，成本可控）。 */
  tiers?: readonly TierId[]
  isOwned: (clubId: string) => boolean
  isSuperAi: (clubId: string) => boolean
  persistWorld: () => void
  /** 是否开启普通 AI 主教练 LLM 复盘（默认启用，测试可关闭）。 */
  enabled?: boolean
}

export type AiCoachDirector = {
  tick: () => Promise<number>
  close: () => void
}

const DEFAULT_TIERS: readonly TierId[] = ['champions', 'division1']
const PERIODIC_REVIEW_INTERVAL_ROUNDS = 6
const SLUMP_COOLDOWN_ROUNDS = 3
const VALID_FORMATIONS = new Set<FormationId>(Object.keys(FORMATIONS) as FormationId[])
const VALID_ATTACK = new Set<Tactics['attack']>(['balanced', 'wing', 'middle'])
const VALID_PASSING = new Set<Tactics['passing']>(['short', 'mixed', 'direct'])
const VALID_TEMPO = new Set<Tactics['tempo']>(['slow', 'normal', 'fast'])
const VALID_LINE = new Set<Tactics['line']>(['low', 'mid', 'high'])
const VALID_PRESS = new Set<Tactics['press']>(['low', 'mid', 'high'])

const SYSTEM_PROMPT = [
  '你是足球经理世界（FM World）的职业俱乐部主教练战术顾问。',
  '你的职责是为普通 AI 俱乐部定期复盘阵容与战绩，给出最合理的阵型（formationId）与 5 项战术指令（tactics）。',
  '',
  '【核心铁律 — 尽量保留主教练的执教喜好与俱乐部 DNA】',
  '1. 必须优先尊重输入中的 coachPhilosophy（主教练风格/偏好）与俱乐部原有基因：不要把所有球队都千篇一律改成 5-3-2 或低位防反！',
  '2. 只有在以下情况才建议调整阵型或战术：',
  '   - 阵型与当前主力位置结构明显不匹配（例如没有足够自然边锋/边前卫却硬打 4-3-3，或中卫不足 3 人却打三中卫）；',
  '   - 战术组合自相矛盾导致严重低效（例如低位防线 low 配短传 short 容易脱节，或慢速中卫硬压高位防线 high 被长传打穿）；',
  '   - 球队战绩明显低于阵容实力预期或近期遭遇连败/连续不胜。',
  '3. 若现有阵型与战术已经契合教练风格且战绩良好，可保持原阵型/战术或仅做 1 项小幅微调。',
  '',
  '【11 人制阵型与战术互克知识】',
  `- 可选阵型：${[...VALID_FORMATIONS].join(', ')}`,
  '- 战术五项枚举：',
  '  attack: balanced | wing | middle',
  '  passing: short | mixed | direct',
  '  tempo: slow | normal | fast',
  '  line: low | mid | high',
  '  press: low | mid | high',
  '- 战术搭配常识：',
  '  * 低位防反（line=low）适合配 passing=direct/mixed 与 tempo=fast/normal，避免配 passing=short；',
  '  * 传控渗透（passing=short）适合配 line=mid/high、attack=middle/balanced、tempo=slow/normal，并需要中场传球/视野好；',
  '  * 两翼拉宽（attack=wing）适合 4-3-3 / 4-4-2 / 4-2-3-1 / 3-4-3 等有边锋或边翼卫的阵型；',
  '  * 高位压迫（line=high + press=high）需要后防回追速度足够，否则易被对手直塞/长传打身后；',
  '  * 体能预算约束：若输入中 starterStaminaSkillCount（首发续航类技能书总数）不足 6 本，严禁同时开启 tempo=fast 与 press=high，优先将节奏回调至 normal 或压迫回调至 mid，避免下半场体能归零崩盘。',
  '',
  '【输出格式】只输出合法 JSON 对象，不要任何解释文字或代码块：',
  '{"formationId":"4-3-3","tactics":{"attack":"wing","passing":"mixed","tempo":"fast","line":"mid","press":"high"},"reason":"30字以内中文复盘理由"}',
].join('\n')

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const text = (fenced ? fenced[1] : trimmed).trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  return text.slice(start, end + 1)
}

export function parseAiCoachPlan(raw: string): AiCoachParsedPlan | null {
  const snippet = extractJsonObject(raw)
  if (!snippet) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(snippet)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  const formationId = obj.formationId as FormationId
  if (!VALID_FORMATIONS.has(formationId)) return null
  const t = obj.tactics as Record<string, unknown> | undefined
  if (!t || typeof t !== 'object') return null
  const attack = t.attack as Tactics['attack']
  const passing = t.passing as Tactics['passing']
  const tempo = t.tempo as Tactics['tempo']
  const line = t.line as Tactics['line']
  const press = t.press as Tactics['press']
  if (
    !VALID_ATTACK.has(attack)
    || !VALID_PASSING.has(passing)
    || !VALID_TEMPO.has(tempo)
    || !VALID_LINE.has(line)
    || !VALID_PRESS.has(press)
  ) {
    return null
  }
  const reason = typeof obj.reason === 'string' && obj.reason.trim()
    ? obj.reason.trim().slice(0, 80)
    : '按阵容与战绩微调阵型战术'
  return {
    formationId,
    tactics: { attack, passing, tempo, line, press },
    reason,
  }
}

type ClubStandingSummary = {
  rank: number
  totalClubs: number
  played: number
  points: number
  gd: number
  recentForm: ('W' | 'D' | 'L')[]
}

function summarizeClubStanding(division: WorldState['divisions'][number], clubId: string, deductions?: Readonly<Record<string, number>>): ClubStandingSummary {
  const table = new Map<string, { id: string; played: number; points: number; gf: number; ga: number }>()
  for (const id of division.clubIds ?? []) {
    table.set(id, { id, played: 0, points: -(deductions?.[id] ?? 0), gf: 0, ga: 0 })
  }
  const recent: ('W' | 'D' | 'L')[] = []
  for (const f of division.fixtures) {
    if (!f.played || !f.score) continue
    const h = table.get(f.homeId)
    const a = table.get(f.awayId)
    if (h && a) {
      h.played++
      a.played++
      h.gf += f.score.home
      h.ga += f.score.away
      a.gf += f.score.away
      a.ga += f.score.home
      if (f.score.home > f.score.away) h.points += 3
      else if (f.score.home < f.score.away) a.points += 3
      else { h.points++; a.points++ }
    }
    if (f.homeId === clubId || f.awayId === clubId) {
      const own = f.homeId === clubId ? f.score.home : f.score.away
      const opp = f.homeId === clubId ? f.score.away : f.score.home
      recent.push(own > opp ? 'W' : own < opp ? 'L' : 'D')
    }
  }
  const sorted = [...table.values()].sort((a, b) => (b.points - a.points) || ((b.gf - b.ga) - (a.gf - a.ga)) || (b.gf - a.gf))
  const idx = sorted.findIndex((row) => row.id === clubId)
  const own = table.get(clubId)
  return {
    rank: idx >= 0 ? idx + 1 : sorted.length,
    totalClubs: sorted.length,
    played: own?.played ?? 0,
    points: own?.points ?? 0,
    gd: (own?.gf ?? 0) - (own?.ga ?? 0),
    recentForm: recent.slice(-5),
  }
}

export function evaluateAiCoachReviewTrigger(
  review: AIClubState['llmTacticalReview'] | undefined,
  seasonIndex: number,
  standing: ClubStandingSummary,
): AiCoachReviewTrigger | null {
  if (!review || review.seasonIndex !== seasonIndex) {
    return 'season_open'
  }
  const roundsSince = standing.played - review.round
  if (roundsSince >= PERIODIC_REVIEW_INTERVAL_ROUNDS) {
    return 'periodic'
  }
  if (roundsSince >= SLUMP_COOLDOWN_ROUNDS) {
    const last2 = standing.recentForm.slice(-2)
    const last3 = standing.recentForm.slice(-3)
    const twoLosses = last2.length === 2 && last2.every((r) => r === 'L')
    const threeWinless = last3.length === 3 && last3.every((r) => r !== 'W')
    if (twoLosses || threeWinless) return 'slump'
  }
  return null
}

function summarizeSquadForPrompt(players: readonly Player[]) {
  const sorted = [...players].sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
  const top18 = sorted.slice(0, 18)
  const posCounts: Partial<Record<Position, number>> = {}
  const topSquad = top18.map((p) => {
    const gk = p.positions.GK > 0
    const naturalPositions = (Object.entries(p.positions) as [Position, number][])
      .filter(([, prof]) => prof >= 80)
      .sort((a, b) => b[1] - a[1])
      .map(([pos]) => pos)
    for (const pos of naturalPositions.slice(0, 2)) {
      posCounts[pos] = (posCounts[pos] ?? 0) + 1
    }
    return {
      name: p.name,
      pos: naturalPositions.slice(0, 3),
      ca: Math.round(caOf(p.attrs, gk)),
      accel: Math.round(attrRating('acceleration', p.attrs.acceleration ?? 0, gk)),
      pass: Math.round(attrRating('passing', p.attrs.passing ?? 0, gk)),
      shoot: Math.round(attrRating('shooting', p.attrs.shooting ?? 0, gk)),
      def: Math.round(attrRating('tackling', p.attrs.tackling ?? 0, gk)),
      head: Math.round(attrRating('heading', p.attrs.heading ?? 0, gk)),
    }
  })
  return { posCounts, topSquad }
}

/** 将复盘结果安全应用到 AI 球队的阵型、战术与风格指令（保留原有风格外其余字段不变）。 */
export function applyAiCoachPlanToTeam(
  team: AITeam,
  plan: AiCoachParsedPlan,
): boolean {
  const rebuilt = autoFillLineup(team.players, plan.formationId, plan.tactics, team.lineup)
  if (!validateLineup(team.players, rebuilt).valid) return false
  const staminaSkills = countStarterStaminaSkills(team.players, rebuilt)
  const guarded = applyStaminaBudgetGuardrail(plan.tactics, staminaSkills)
  const effectiveTactics = guarded.tactics
  const instructions = instructionsFromLegacyTactics(effectiveTactics)
  const inferred = inferStyleForInstructions(instructions)
  rebuilt.tactics = { ...effectiveTactics }
  rebuilt.tacticalInstructions = instructions
  rebuilt.tacticalStyle = inferred.styleId
  applyEliteAICoaching(rebuilt, {
    strength: team.strength,
    tier: team.tier,
  })
  team.formationId = plan.formationId
  team.tactics = { ...effectiveTactics }
  team.lineup = rebuilt
  return true
}

export function createAiCoachDirector(deps: AiCoachDirectorDeps): AiCoachDirector {
  const tiers = new Set<TierId>(deps.tiers ?? DEFAULT_TIERS)
  const abort = new AbortController()
  let closed = false
  let running = false

  const tick = async (): Promise<number> => {
    if (closed || running || deps.enabled === false || !deps.completer) return 0
    running = true
    let reviewed = 0
    try {
      const world = deps.sharedWorld.world
      const seasonIndex = world.seasonIndex
      const aiClubs = (deps.sharedWorld.aiClubs ??= {})

      for (const division of world.divisions) {
        if (closed) break
        if (!division.tier || !tiers.has(division.tier)) continue
        for (const clubId of division.clubIds ?? []) {
          if (closed) break
          if (deps.isOwned(clubId) || deps.isSuperAi(clubId)) continue
          const club = world.clubs.find((c) => c.id === clubId)
          const team = deps.sharedWorld.teams?.[clubId]
          const aiClub = aiClubs[clubId]
          if (!club || !team || !aiClub || team.players.length < 11) continue

          const standing = summarizeClubStanding(division, clubId, world.ffpDeductionsByClub)
          const trigger = evaluateAiCoachReviewTrigger(aiClub.llmTacticalReview, seasonIndex, standing)
          if (!trigger) continue

          const { posCounts, topSquad } = summarizeSquadForPrompt(team.players)
          const starterStaminaSkillCount = countStarterStaminaSkills(team.players, team.lineup)
          const userPayload = JSON.stringify({
            seasonIndex,
            tier: division.tier,
            clubName: club.name,
            coachPhilosophy: club.style || team.style || '攻守平衡',
            trigger,
            currentFormation: team.lineup.formationId,
            currentTactics: team.lineup.tactics,
            starterStaminaSkillCount,
            standing,
            positionCounts: posCounts,
            topSquad,
          })

          let raw: string | undefined
          try {
            raw = await deps.completer(SYSTEM_PROMPT, userPayload, abort.signal)
          } catch (error) {
            if (closed) break
            console.warn(`[ai-coach-llm] ${club.name} 调用失败:`, error instanceof Error ? error.message : String(error))
            continue
          }
          if (closed || !raw) continue
          // 异步返回后再次校验：期间若被真人接管或切换为超级 AI，立即放弃写入。
          if (deps.isOwned(clubId) || deps.isSuperAi(clubId)) continue

          const plan = parseAiCoachPlan(raw)
          if (!plan) {
            console.warn(`[ai-coach-llm] ${club.name} 返回格式无效，跳过本次复盘`)
            continue
          }

          const applied = applyAiCoachPlanToTeam(team, plan)
          if (!applied) {
            console.warn(`[ai-coach-llm] ${club.name} 阵型 ${plan.formationId} 无法组成合法首发，跳过`)
            continue
          }
          aiClub.llmTacticalReview = {
            seasonIndex,
            round: standing.played,
            trigger,
            formationId: plan.formationId,
            tactics: { ...plan.tactics },
            reason: plan.reason,
            reviewedAt: deps.now(),
          }
          deps.persistWorld()
          reviewed++
          console.info(
            `[ai-coach-llm] ${club.name} (${trigger}, R${standing.played}) → ${plan.formationId} `
            + `[${plan.tactics.attack}/${plan.tactics.passing}/${plan.tactics.tempo}/${plan.tactics.line}/${plan.tactics.press}]：${plan.reason}`,
          )
        }
      }
    } finally {
      running = false
    }
    return reviewed
  }

  return {
    tick,
    close: () => {
      closed = true
      abort.abort()
    },
  }
}
