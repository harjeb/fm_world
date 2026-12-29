/**
 * 超级AI 赛日决策增强与本地确定性护栏（参考 fm_bot 智能主帅架构）：
 *
 * 1. 精确推算开球时刻预计体能 + 未来 8 小时密集赛程体能预算；
 * 2. 收集对本轮对手的历史交手战绩（供 LLM 吸取教训、主动变阵针对）；
 * 3. 对手特征标签识别 + FFP 预算内赛前自动挑选克制库存卡（纯用自有库存卡，同权不作弊）；
 * 4. 阵容防蠢本地护栏（踢出伤停/停赛首发、拦截严重跨位、按预计体能轮换、全位置平衡替补席）；
 * 5. 自动挂载临场比分换挡规则（MatchPlanRule）与赛中结构化自动换人计划（AutoSubPlan）。
 */
import { caOf, PLAYABLE_PROFICIENCY } from './ca.ts'
import { BENCH_SIZE } from './squad.ts'
import { settleCondition } from './condition.ts'
import { FORMATIONS } from './data/formations.ts'
import { isRoleValidForPitchPosition, rolesForSlot } from './data/roles.ts'
import { detailedPositionForSlot, slotPositionValue } from './detailed-positions.ts'
import { isTycoonActive } from './ai-tycoon.ts'
import { aiFfpBudgetCap, evaluateClubFfp, FFP_START_SEASON } from './ffp.ts'
import type { MatchPlanRule } from './pes/tactical-plan.ts'
import type {
  AICard,
  AIClubState,
  AITeam,
  AutoSubPlan,
  Fixture,
  Lineup,
  Player,
  Position,
  RoleId,
  SkillTier,
  TierId,
  WorldState,
} from './types.ts'

export type OpponentThreatTag =
  | 'fast_wings'
  | 'aerial_twin_towers'
  | 'high_press_or_strong'
  | 'park_bus_or_weaker'

export type SuperAiScheduleContext = {
  conserveStamina: boolean
  hoursToNextMatch: number | null
  nextMatchIsCup: boolean
  recommendedRestBelow: number
}

export type SuperAiHeadToHead = {
  played: number
  wins: number
  draws: number
  losses: number
  gf: number
  ga: number
  recent: string[]
}

/** 推算球员在目标开球时刻的预计体能（不修改原球员对象）。 */
export function projectKickoffCondition(
  player: Pick<Player, 'condition' | 'recoveryAt'>,
  kickoffAt: number,
  gameDayMs: number,
  lastConditionAt?: number,
): number {
  const probe = { condition: player.condition ?? 100, recoveryAt: player.recoveryAt }
  settleCondition(probe, kickoffAt, gameDayMs, lastConditionAt)
  return Math.round(probe.condition)
}

/**
 * 扫描未来密集赛程（杯赛 ≤ 6 小时或背靠背比赛 < 3.5 小时），判断本场是否需要提前控体保体。
 * 常规联赛每 4 小时一轮属于正常节奏，不再常驻开启 conserveStamina，避免超级 AI 全季保守轮休导致战力下滑。
 */
export function analyzeScheduleCongestion(input: {
  world: WorldState
  division: WorldState['divisions'][number]
  clubId: string
  kickoffAt: number
  baseRestBelow: number
}): SuperAiScheduleContext {
  const { world, division, clubId, kickoffAt, baseRestBelow } = input
  const leagueTightHorizonMs = 3.5 * 3_600_000
  const cupHorizonMs = 6 * 3_600_000
  let bestDeltaMs = Infinity
  let nextIsCup = false

  for (const fx of division.fixtures) {
    if (fx.played || (fx.homeId !== clubId && fx.awayId !== clubId)) continue
    const ko = fx.kickoffAt
    if (typeof ko !== 'number' || ko <= kickoffAt + 600_000) continue
    const delta = ko - kickoffAt
    if (delta < bestDeltaMs) {
      bestDeltaMs = delta
      nextIsCup = false
    }
  }

  for (const cup of world.seasonCups?.cups ?? []) {
    if (cup.championId) continue
    for (const r of cup.rounds) {
      for (const fx of r.fixtures) {
        if (fx.played || (fx.homeId !== clubId && fx.awayId !== clubId)) continue
        const ko = r.kickoffAt
        if (typeof ko !== 'number' || ko <= kickoffAt + 600_000) continue
        const delta = ko - kickoffAt
        if (delta < bestDeltaMs) {
          bestDeltaMs = delta
          nextIsCup = true
        }
      }
    }
  }

  const hoursToNextMatch = Number.isFinite(bestDeltaMs) ? Math.round((bestDeltaMs / 3_600_000) * 10) / 10 : null
  const conserveStamina = Number.isFinite(bestDeltaMs) && (nextIsCup ? bestDeltaMs <= cupHorizonMs : bestDeltaMs <= leagueTightHorizonMs)
  const recommendedRestBelow = conserveStamina
    ? Math.min(80, Math.max(baseRestBelow, nextIsCup ? 74 : 70))
    : baseRestBelow
  return { conserveStamina, hoursToNextMatch, nextMatchIsCup: nextIsCup, recommendedRestBelow }
}

/** 汇总本赛季及近期对阵该对手的历史交手记录，供 LLM 吸取教训、主动变阵。 */
export function collectOpponentHeadToHead(
  fixtures: readonly Fixture[],
  clubId: string,
  oppId: string,
  beforeRound: number,
): SuperAiHeadToHead | undefined {
  const matched = fixtures
    .filter((f) => f.played && f.score && f.round < beforeRound && ((f.homeId === clubId && f.awayId === oppId) || (f.homeId === oppId && f.awayId === clubId)))
    .sort((a, b) => a.round - b.round)
  if (!matched.length) return undefined
  let wins = 0, draws = 0, losses = 0, gf = 0, ga = 0
  const recent: string[] = []
  for (const f of matched.slice(-6)) {
    const isHome = f.homeId === clubId
    const my = isHome ? f.score!.home : f.score!.away
    const opp = isHome ? f.score!.away : f.score!.home
    gf += my
    ga += opp
    const res = my > opp ? 'W' : my < opp ? 'L' : 'D'
    if (res === 'W') wins++
    else if (res === 'L') losses++
    else draws++
    recent.push(`R${f.round}(${isHome ? '主' : '客'})${my}:${opp}${res}`)
  }
  return { played: matched.length, wins, draws, losses, gf, ga, recent }
}

/** 根据对手公开阵型、风格与实力差，识别对手战术特征标签（参考 fm_bot tactical_cards）。 */
export function classifyOpponentTags(input: {
  ownRank: number
  oppRank?: number
  oppFormationId?: string
  oppStyle?: string
}): OpponentThreatTag[] {
  const tags: OpponentThreatTag[] = []
  const { ownRank, oppRank, oppFormationId, oppStyle } = input
  if (oppFormationId === '4-3-3' || oppFormationId === '3-4-3' || oppStyle === 'wingPlay') {
    tags.push('fast_wings')
  }
  if (oppFormationId === '4-4-2' || oppFormationId === '3-5-2' || oppFormationId === '5-3-2' || oppStyle === 'longBall') {
    tags.push('aerial_twin_towers')
  }
  if (oppStyle === 'highPress' || oppStyle === 'control' || oppStyle === 'tikiTaka' || (oppRank !== undefined && oppRank >= ownRank + 35)) {
    tags.push('high_press_or_strong')
  }
  if (oppStyle === 'parkBus' || oppStyle === 'catenaccio' || (oppRank !== undefined && oppRank <= ownRank - 45)) {
    tags.push('park_bus_or_weaker')
  }
  return tags
}

const CARD_SKILL_TIER_BONUS: Record<SkillTier, number> = { silver: 2, gold: 4, rainbow: 6 }

/** 按位置 + 对手特征标签给单张库存卡打分（纯用该球员已有库存卡，不修改任何属性）。 */
function scoreCardAgainstTags(
  card: Pick<AICard, 'attrs' | 'skills' | 'skillTiers'>,
  position: Position,
  isGk: boolean,
  tags: readonly OpponentThreatTag[],
): number {
  let score = caOf(card.attrs, isGk)
  const a = card.attrs
  const has = (tag: OpponentThreatTag) => tags.includes(tag)
  if (isGk) {
    if (has('fast_wings') || has('high_press_or_strong')) score += (a.rushing ?? 0) * 0.12 + (a.oneOnOne ?? 0) * 0.10
    else score += (a.reflexes ?? 0) * 0.12 + (a.handling ?? 0) * 0.10
  } else if (position === 'CB') {
    if (has('fast_wings') || has('high_press_or_strong')) score += (a.speed ?? 0) * 0.10 + (a.acceleration ?? 0) * 0.10 + (a.tackling ?? 0) * 0.06
    if (has('aerial_twin_towers')) score += (a.strength ?? 0) * 0.10 + (a.heading ?? 0) * 0.10 + (a.tackling ?? 0) * 0.08
    if (has('park_bus_or_weaker')) score += (a.passing ?? 0) * 0.08 + (a.composure ?? 0) * 0.06
  } else if (position === 'W') {
    if (has('fast_wings') || has('high_press_or_strong')) score += (a.tackling ?? 0) * 0.08 + (a.speed ?? 0) * 0.08
    if (has('park_bus_or_weaker')) score += (a.dribbling ?? 0) * 0.10 + (a.passing ?? 0) * 0.08 + (a.acceleration ?? 0) * 0.08
  } else if (position === 'CM') {
    if (has('high_press_or_strong')) score += (a.tackling ?? 0) * 0.08 + (a.composure ?? 0) * 0.08 + (a.passing ?? 0) * 0.06
    if (has('park_bus_or_weaker')) score += (a.vision ?? 0) * 0.10 + (a.passing ?? 0) * 0.10 + (a.dribbling ?? 0) * 0.06
  } else if (position === 'ST') {
    if (has('park_bus_or_weaker') || has('aerial_twin_towers')) score += (a.heading ?? 0) * 0.08 + (a.strength ?? 0) * 0.08 + (a.shooting ?? 0) * 0.10
    if (has('high_press_or_strong')) score += (a.speed ?? 0) * 0.10 + (a.offBall ?? 0) * 0.08 + (a.shooting ?? 0) * 0.08
  }
  for (const sk of card.skills ?? []) {
    score += CARD_SKILL_TIER_BONUS[card.skillTiers?.[sk] ?? 'silver'] * 0.5
  }
  return score
}

/**
 * 赛前克制换卡：在严格遵守 FFP 预算上限的前提下，为超级 AI 首发从其已有培养卡/候选卡池中挑选最克制对手特征的卡。
 * 返回实际切换张数（同权不作弊，绝不越过 FFP 红线或修改卡面）。
 */
export function pickCounterCardsForSuperAi(input: {
  team: AITeam
  aiClub: AIClubState
  tier: TierId
  seasonIndex: number
  round: number
  oppTags: readonly OpponentThreatTag[]
  /** 可选多卡候选池（按 playerId 索引）；未提供时比较球员当前卡、基础卡与 `aiClub.cards[slot]`。 */
  candidateCards?: Readonly<Record<string, readonly AICard[]>>
}): number {
  const { team, aiClub, tier, seasonIndex, round, oppTags, candidateCards } = input
  if (!oppTags.length) return 0
  const formation = FORMATIONS[team.lineup.formationId]
  if (!formation) return 0
  const ffpActive = seasonIndex >= FFP_START_SEASON
  const budgetCap = ffpActive
    ? aiFfpBudgetCap(tier, aiClub.economy.balance, aiClub.ffp, { tycoonActive: isTycoonActive(aiClub, seasonIndex) })
    : Infinity
  const playerMap = new Map(team.players.map((p, idx) => [p.id, { player: p, slotIndex: idx }]))
  let switched = 0

  for (const starter of team.lineup.starters) {
    const entry = playerMap.get(starter.playerId)
    if (!entry) continue
    const { player, slotIndex } = entry
    const ownerTag = `${player.id}:${player.name}`
    const pool: AICard[] = []
    if (candidateCards?.[player.id]?.length) {
      pool.push(...candidateCards[player.id])
    } else {
      const slotCard = aiClub.cards?.[String(slotIndex)]
      if (slotCard && (slotCard.owner === undefined || slotCard.owner === ownerTag || slotCard.owner.startsWith(`${player.id}:`))) {
        pool.push(slotCard)
      }
      if (player.baseAttrs) {
        pool.push({
          rating: caOf(player.baseAttrs, player.positions.GK > 0),
          attrs: player.baseAttrs,
          skills: player.baseSkills,
          skillTiers: player.baseSkillTiers,
          owner: ownerTag,
        })
      }
    }
    if (!pool.length) continue
    const slot = formation.slots.find((s) => s.id === starter.slotId)
    const isGk = slot?.position === 'GK' || player.positions.GK > 0
    const pos: Position = slot?.position ?? (isGk ? 'GK' : 'CM')
    const currentCard: Pick<AICard, 'attrs' | 'skills' | 'skillTiers'> = {
      attrs: player.attrs,
      skills: player.skills,
      skillTiers: player.skillTiers,
    }
    const currentScore = scoreCardAgainstTags(currentCard, pos, isGk, oppTags)
    const ranked = pool
      .map((card) => ({ card, score: scoreCardAgainstTags(card, pos, isGk, oppTags) }))
      .sort((a, b) => b.score - a.score)
    const best = ranked[0]
    if (!best || best.score <= currentScore + 5) continue

    // FFP 预算守门：试装后总计帽不得突破该 AI 当前允许的 FFP 预算上限
    const prevAttrs = player.attrs
    const prevSkills = player.skills
    const prevTiers = player.skillTiers
    player.attrs = { ...best.card.attrs }
    if (best.card.skills) player.skills = [...best.card.skills]
    if (best.card.skillTiers) player.skillTiers = { ...best.card.skillTiers }
    if (ffpActive) {
      const check = evaluateClubFfp({
        players: team.players,
        tier,
        seasonIndex,
        round,
        clubId: team.id,
        isAI: true,
        ffp: aiClub.ffp,
        lineup: team.lineup,
      })
      if (check.totalCapHit > budgetCap) {
        player.attrs = prevAttrs
        player.skills = prevSkills
        player.skillTiers = prevTiers
        continue
      }
    }
    switched++
  }
  return switched
}

/**
 * 阵容防蠢本地护栏（参考 fm_bot coach.py + matchday.py）：
 * 1. 自动剔除伤停/停赛首发并按「预计开球体能 × 熟练度 × CA」补上最佳对位替补；
 * 2. 拦截严重跨位（熟练度 < 65 且存在 ≥ 75 熟练度的健康替代者）；
 * 3. 按 restBelow 轮换疲劳首发；
 * 4. 校验并补齐合法职责（支持 S6 全部 21 种职责）；
 * 5. 构建全位置覆盖的平衡替补席（GK + CB + W + CM + ST）。
 */
export function hardenSuperAiLineup(input: {
  players: readonly Player[]
  lineup: Lineup
  kickoffAt: number
  gameDayMs: number
  injuredIds: ReadonlySet<string>
  suspendedIds: ReadonlySet<string>
  restBelow: number
  conditionAt?: Readonly<Record<string, number>>
  eligibleIds?: ReadonlySet<string>
}): { lineup: Lineup; fixes: string[] } {
  const { players, lineup, kickoffAt, gameDayMs, injuredIds, suspendedIds, restBelow, conditionAt, eligibleIds } = input
  const formation = FORMATIONS[lineup.formationId]
  if (!formation) return { lineup, fixes: [] }
  const fixes: string[] = []
  const byId = new Map(players.map((p) => [p.id, p]))
  const condMap = new Map<string, number>()
  for (const p of players) {
    condMap.set(p.id, projectKickoffCondition(p, kickoffAt, gameDayMs, conditionAt?.[p.id]))
  }
  const isAvailable = (p: Player) => !injuredIds.has(p.id) && !suspendedIds.has(p.id) && (!eligibleIds || eligibleIds.has(p.id))
  const nextStarters = lineup.starters.map((s) => ({ ...s }))
  const used = new Set(nextStarters.map((s) => s.playerId))

  const slotCandidateScore = (p: Player, slot: typeof formation.slots[number]): number => {
    const isGk = slot.position === 'GK'
    if (isGk && p.positions.GK <= 0) return -1e9
    if (!isGk && p.positions.GK > 0 && p.positions[slot.position] < 50) return -1e9
    const prof = slotPositionValue(p, slot)
    const cond = condMap.get(p.id) ?? 100
    const ca = caOf(p.attrs, isGk)
    return ca * (0.45 + 0.55 * Math.min(100, prof) / 100) * (0.45 + 0.55 * Math.min(100, cond) / 100)
  }

  for (let i = 0; i < nextStarters.length; i++) {
    const st = nextStarters[i]
    const slot = formation.slots.find((s) => s.id === st.slotId)
    if (!slot) continue
    // 校验职责合法性，允许 LLM 指定 S6 新职责，非法时回退阵型默认职责
    const allowedRoles = rolesForSlot(slot)
    if (!allowedRoles.includes(st.role) && !isRoleValidForPitchPosition(st.role, detailedPositionForSlot(slot))) {
      st.role = slot.defaultRole
    }

    const cur = byId.get(st.playerId)
    const curUnavailable = !cur || !isAvailable(cur)
    const curProf = cur ? slotPositionValue(cur, slot) : 0
    const curCond = cur ? (condMap.get(cur.id) ?? 100) : 0
    const badOutOfPos = Boolean(cur && slot.position !== 'GK' && curProf < 65)
    const tooTired = Boolean(cur && slot.position !== 'GK' && curCond < restBelow)

    if (!curUnavailable && !badOutOfPos && !tooTired) continue

    const pool = players.filter((p) => !used.has(p.id) && isAvailable(p))
    const qualified = pool.filter((p) => {
      if (slot.position === 'GK') return p.positions.GK > 0
      const prof = slotPositionValue(p, slot)
      const cond = condMap.get(p.id) ?? 100
      if (curUnavailable) return prof >= 50
      if (badOutOfPos) return prof >= 75 && cond >= 60
      return prof >= PLAYABLE_PROFICIENCY && cond >= Math.min(95, curCond + 10)
    })
    if (!qualified.length) continue
    qualified.sort((a, b) => slotCandidateScore(b, slot) - slotCandidateScore(a, slot))
    const pick = qualified[0]
    if (!pick) continue
    used.delete(st.playerId)
    used.add(pick.id)
    st.playerId = pick.id
    fixes.push(curUnavailable ? `替换伤停:${slot.id}` : badOutOfPos ? `修正跨位:${slot.id}` : `体能轮换:${slot.id}`)
  }

  // 构建全位置平衡替补席（最多 BENCH_SIZE=7 人：GK×1 + CB×1 + W×1 + CM×1 + ST×1 + 其余高战力健康球员）
  const benchPool = players
    .filter((p) => !used.has(p.id) && (!eligibleIds || eligibleIds.has(p.id)))
    .sort((a, b) => {
      const aAvail = isAvailable(a) ? 1 : 0
      const bAvail = isAvailable(b) ? 1 : 0
      if (aAvail !== bAvail) return bAvail - aAvail
      const aScore = caOf(a.attrs, a.positions.GK > 0) * ((condMap.get(a.id) ?? 100) / 100)
      const bScore = caOf(b.attrs, b.positions.GK > 0) * ((condMap.get(b.id) ?? 100) / 100)
      return bScore - aScore
    })
  const bench: string[] = []
  const pickedBench = new Set<string>()
  const takeForPos = (pos: Position, count: number) => {
    let taken = 0
    for (const p of benchPool) {
      if (bench.length >= BENCH_SIZE || taken >= count || pickedBench.has(p.id) || !isAvailable(p)) continue
      const fit = pos === 'GK' ? p.positions.GK > 0 : p.positions[pos] >= 70
      if (!fit) continue
      bench.push(p.id)
      pickedBench.add(p.id)
      taken++
    }
  }
  takeForPos('GK', 1)
  takeForPos('CB', 1)
  takeForPos('W', 1)
  takeForPos('CM', 1)
  takeForPos('ST', 1)
  for (const p of benchPool) {
    if (bench.length >= BENCH_SIZE) break
    if (pickedBench.has(p.id) || !isAvailable(p)) continue
    bench.push(p.id)
    pickedBench.add(p.id)
  }

  return {
    lineup: {
      ...lineup,
      starters: nextStarters,
      bench,
    },
    fixes,
  }
}

/**
 * 生成超级 AI 临场比分动态战术规则（参考 fm_bot matchday.py `_score_rules`）：
 * - 领先 ≥2 球：立即降速稳守保体能；
 * - 70 分钟起领先 1 球：稳控节奏守胜果；
 * - 60 分钟起落后：切进攻提速反扑；
 * - 72 分钟起落后 ≥2 球：全力强攻搏命。
 */
export function buildSuperAiMatchPlanRules(conserveStamina: boolean): MatchPlanRule[] {
  return [
    {
      id: 'super_ai_lead2_protect',
      name: '领先两球降速保体',
      enabled: true,
      condition: { minMinute: 0, maxMinute: 90, score: 'leading2' },
      action: {
        mentality: 'defend',
        instructionPatch: { tempo: 'slow', onGain: 'hold', onLoss: 'regroup', line: 'low', intensity: 'low' },
      },
    },
    {
      id: 'super_ai_lead1_closeout',
      name: '终盘领先一球控场',
      enabled: true,
      condition: { minMinute: conserveStamina ? 65 : 70, maxMinute: 90, score: 'leading1' },
      action: {
        mentality: 'defend',
        instructionPatch: { tempo: 'slow', onGain: 'hold', onLoss: 'regroup' },
      },
    },
    {
      id: 'super_ai_trail2_allout',
      name: '落后两球前压快反',
      enabled: true,
      condition: { minMinute: 72, maxMinute: 90, score: 'trailing2' },
      action: {
        mentality: 'attack',
        instructionPatch: { tempo: 'fast', passing: 'direct', onGain: 'counter', line: 'high', intensity: 'mid' },
      },
    },
    {
      id: 'super_ai_trail_push',
      name: '六十分钟落后反扑',
      enabled: true,
      condition: { minMinute: 60, maxMinute: 90, score: 'trailing' },
      action: {
        mentality: 'attack',
        instructionPatch: { tempo: 'fast', onGain: 'counter' },
      },
    },
  ]
}

/**
 * 为超级 AI 生成结构化赛中自动换人计划（参考 fm_bot `_build_matchday_auto_subs`）：
 * - 开启严格位置熟练保护（`strictProficiency: true`），避免把中卫跨线换到前锋；
 * - 伤病独立优先；
 * - 55'–75' 按位置分批按体力阈值换上新鲜对位替补；
 * - 密集赛程（`conserveStamina`）时为最多 2 名高耗体核心首发安排 62' / 68' 定时换下（至多 1 名前锋）。
 */
export function buildSuperAiAutoSubs(input: {
  players: readonly Player[]
  lineup: Lineup
  conserveStamina: boolean
}): AutoSubPlan {
  const { players, lineup, conserveStamina } = input
  const formation = FORMATIONS[lineup.formationId]
  const byId = new Map(players.map((p) => [p.id, p]))
  const timed: AutoSubPlan['timed'] = []

  if (conserveStamina && formation) {
    const usedBench = new Set<string>()
    let stScheduled = 0
    // 优先保护高 CA 边路/中场/前锋核心
    const candidates = lineup.starters
      .map((s) => ({ starter: s, slot: formation.slots.find((sl) => sl.id === s.slotId), player: byId.get(s.playerId) }))
      .filter((x): x is { starter: typeof lineup.starters[number]; slot: NonNullable<typeof x.slot>; player: Player } =>
        Boolean(x.slot && x.player && x.slot.position !== 'GK'),
      )
      .sort((a, b) => caOf(b.player.attrs, false) - caOf(a.player.attrs, false))

    for (const item of candidates) {
      if (timed.length >= 2) break
      if (item.slot.position === 'ST' && stScheduled >= 1) continue
      const subId = lineup.bench.find((bid) => {
        if (usedBench.has(bid)) return false
        const bp = byId.get(bid)
        return Boolean(bp && slotPositionValue(bp, item.slot) >= 75)
      })
      if (!subId) continue
      usedBench.add(subId)
      if (item.slot.position === 'ST') stScheduled++
      timed.push({ atMinute: timed.length === 0 ? 62 : 68, outId: item.player.id, inId: subId })
    }
  }

  return {
    timed,
    staminaBelow: conserveStamina ? 34 : 28,
    staminaMinMinute: 70,
    staminaPositions: ['W', 'CM', 'ST', 'CB'],
    preferBy: 'proficiency',
    strictProficiency: true,
    conditionRules: [
      { targetKind: 'position', targetValue: 'W', minMinute: 54, staminaBelow: conserveStamina ? 52 : 44, scoreState: 'any' },
      { targetKind: 'position', targetValue: 'CM', minMinute: 58, staminaBelow: conserveStamina ? 52 : 44, scoreState: 'any' },
      { targetKind: 'position', targetValue: 'ST', minMinute: 62, staminaBelow: conserveStamina ? 50 : 42, scoreState: 'any' },
      { targetKind: 'position', targetValue: 'CB', minMinute: 72, staminaBelow: conserveStamina ? 38 : 30, scoreState: 'any' },
    ],
    onInjury: true,
  }
}
