import type { AIClubState, TierId, WorldState } from './types.ts'

export const TYCOON_MIN_SEASON = 7
export const TYCOON_TRIGGER_MIN_ROUND = 2
export const TYCOON_TRIGGER_MAX_ROUND = 12
export const TYCOON_MAX_GLOBAL_PER_SEASON = 2
export const TYCOON_MAX_PER_TIER = 1
export const TYCOON_DURATION_SEASONS = 2
export const TYCOON_WILLINGNESS_MULTIPLIER = 1.12
export const TYCOON_EXTRA_SIGNING_QUOTA = 2

export const TYCOON_GRANT_BY_TIER: Readonly<Record<TierId, number>> = {
  division2: 15_000_000,
  division1: 35_000_000,
  champions: 65_000_000,
}

export const TYCOON_SPONSOR_NAMES = [
  '阿布扎比绿茵投资集团',
  '星海主权体育基金',
  '北美巅峰资本联盟',
  '北欧皇冠体育财团',
  '远东新星控股集团',
  '地中海蓝筹体育基金',
  '新纪元能源资本',
  '翡翠湾投资财团',
] as const

export type AITycoonTakeover = {
  startedSeason: number
  expiresSeason: number
  sponsorName: string
  grantAmount: number
  round: number
}

export type TycoonTakeoverEvent = {
  clubId: string
  clubName: string
  tier: TierId
  divisionId: string
  takeover: AITycoonTakeover
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

export function isTycoonUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= TYCOON_MIN_SEASON
}

export function isTycoonActive(
  state: Pick<AIClubState, 'tycoon'> | undefined,
  seasonIndex: number,
): boolean {
  const t = state?.tycoon
  if (!t) return false
  return seasonIndex >= t.startedSeason && seasonIndex <= t.expiresSeason
}

export function tycoonWillingnessMultiplier(
  state: Pick<AIClubState, 'tycoon'> | undefined,
  seasonIndex: number,
): number {
  return isTycoonActive(state, seasonIndex) ? TYCOON_WILLINGNESS_MULTIPLIER : 1
}

export function tycoonExtraSigningQuota(
  state: Pick<AIClubState, 'tycoon'> | undefined,
  seasonIndex: number,
): number {
  return isTycoonActive(state, seasonIndex) ? TYCOON_EXTRA_SIGNING_QUOTA : 0
}

/** 清理已到期的财团蜜月期标记。 */
export function pruneExpiredTycoons(
  aiClubs: Record<string, AIClubState> | undefined,
  seasonIndex: number,
): number {
  if (!aiClubs) return 0
  let pruned = 0
  for (const state of Object.values(aiClubs)) {
    if (state?.tycoon && seasonIndex > state.tycoon.expiresSeason) {
      delete state.tycoon
      pruned += 1
    }
  }
  return pruned
}

/**
 * 在 S7+ 的第 2–12 轮之间按确定性种子触发 1–2 次「顶级财团入驻 AI 俱乐部」事件。
 * 严格约束：
 * - 仅挑选无主普通 AI 俱乐部（排除人类俱乐部、超级 AI、已有财团的俱乐部）
 * - 优先挑选积分榜第 7–16 名（中游/保级区）
 * - 每个联赛级别每季最多 1 家，全服每季最多 2 家
 * - 一次性注资并持续 2 个完整赛季，仍严格受 FFP 约束
 */
export function evaluateSeasonTycoonTakeovers(input: {
  world: WorldState
  aiClubs: Record<string, AIClubState>
  round: number
  seed: number
  ownedClubIds?: ReadonlySet<string>
  superAiClubIds?: ReadonlySet<string>
}): TycoonTakeoverEvent[] {
  const { world, aiClubs, round, seed, ownedClubIds, superAiClubIds } = input
  const seasonIndex = world.seasonIndex
  pruneExpiredTycoons(aiClubs, seasonIndex)

  if (!isTycoonUnlocked(seasonIndex)) return []
  if (round < TYCOON_TRIGGER_MIN_ROUND || round > TYCOON_TRIGGER_MAX_ROUND) return []

  const seasonSeed = hashSeed(`${seed}:tycoon:s${seasonIndex}`)
  const targetCount = 1 + (seasonSeed % 2) // 1 or 2 per season
  const triggerRound1 = TYCOON_TRIGGER_MIN_ROUND + (seasonSeed % 5) // rounds 2..6
  const triggerRound2 = Math.min(TYCOON_TRIGGER_MAX_ROUND, triggerRound1 + 3 + ((seasonSeed >>> 4) % 4)) // rounds 5..12
  const schedule = targetCount === 1 ? [triggerRound1] : [triggerRound1, triggerRound2]

  const startedThisSeason = Object.entries(aiClubs).filter(
    ([, st]) => st?.tycoon?.startedSeason === seasonIndex,
  )
  const tiersTaken = new Set<TierId>()
  for (const [clubId] of startedThisSeason) {
    const club = world.clubs.find((c) => c.id === clubId)
    if (club?.tier) tiersTaken.add(club.tier)
  }

  const dueCount = schedule.filter((r) => round >= r).length
  const remainingToTrigger = Math.min(TYCOON_MAX_GLOBAL_PER_SEASON, dueCount) - startedThisSeason.length
  if (remainingToTrigger <= 0) return []

  const events: TycoonTakeoverEvent[] = []
  for (let slot = 0; slot < remainingToTrigger; slot += 1) {
    const slotIdx = startedThisSeason.length + slot
    // 收集所有合资格候选（优先第 7–16 名，若不足则回退到第 5–18 名）
    const collectCandidates = (minRank: number, maxRank: number) => {
      const out: Array<{ clubId: string; clubName: string; tier: TierId; divisionId: string; rank: number }> = []
      for (const div of world.divisions) {
        const tier = div.tier ?? 'division2'
        if (tiersTaken.has(tier)) continue
        const table = div.table ?? []
        for (let i = 0; i < table.length; i += 1) {
          const rank = i + 1
          if (rank < minRank || rank > maxRank) continue
          const clubId = table[i].teamId
          if (clubId === 'player' || ownedClubIds?.has(clubId) || superAiClubIds?.has(clubId)) continue
          const club = world.clubs.find((c) => c.id === clubId)
          if (!club || club.isPlayer) continue
          const st = aiClubs[clubId]
          if (!st || st.superAi || isTycoonActive(st, seasonIndex)) continue
          out.push({ clubId, clubName: club.name, tier, divisionId: div.divisionId ?? tier, rank })
        }
      }
      return out
    }

    let candidates = collectCandidates(7, 16)
    if (!candidates.length) candidates = collectCandidates(5, 18)
    if (!candidates.length) break

    const pickSeed = hashSeed(`${seasonSeed}:slot:${slotIdx}`)
    candidates.sort((a, b) => hashSeed(`${pickSeed}:${a.clubId}`) - hashSeed(`${pickSeed}:${b.clubId}`))
    const chosen = candidates[0]
    const state = aiClubs[chosen.clubId]
    if (!state) continue

    const grantAmount = TYCOON_GRANT_BY_TIER[chosen.tier] ?? TYCOON_GRANT_BY_TIER.division2
    const sponsorName = TYCOON_SPONSOR_NAMES[(pickSeed >>> 3) % TYCOON_SPONSOR_NAMES.length]
    const takeover: AITycoonTakeover = {
      startedSeason: seasonIndex,
      expiresSeason: seasonIndex + TYCOON_DURATION_SEASONS - 1,
      sponsorName,
      grantAmount,
      round,
    }
    state.tycoon = takeover
    if (Number.isSafeInteger(state.economy.balance + grantAmount)) {
      state.economy.balance += grantAmount
    }
    tiersTaken.add(chosen.tier)
    events.push({
      clubId: chosen.clubId,
      clubName: chosen.clubName,
      tier: chosen.tier,
      divisionId: chosen.divisionId,
      takeover,
    })
  }
  return events
}
