import { caOf } from './ca.ts'
import type { AIClubState, Player, Position, TierId, WorldState } from './types.ts'

export const TYCOON_MIN_SEASON = 7
export const TYCOON_TRIGGER_MIN_ROUND = 2
export const TYCOON_TRIGGER_MAX_ROUND = 12
export const TYCOON_MAX_GLOBAL_PER_SEASON = 2
export const TYCOON_MAX_PER_TIER = 1
export const TYCOON_DURATION_SEASONS = 2
export const TYCOON_WILLINGNESS_MULTIPLIER = 1.12
export const TYCOON_EXTRA_SIGNING_QUOTA = 2
export const TYCOON_FOCUS_POSITION_COUNT = 2
export const TYCOON_EXTRA_UPGRADES_PER_ROUND = 1

const TYCOON_POSITION_ORDER: readonly Position[] = ['GK', 'CB', 'W', 'CM', 'ST']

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
  /** Legacy takeovers already received their first payment at signing. */
  lastGrantSeason?: number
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

/** Rank positions by mean base CA. Missing positions rank first. */
export function tycoonWeakestPositions(
  players: readonly Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions'>[],
  count = TYCOON_FOCUS_POSITION_COUNT,
): Position[] {
  const limit = Math.max(0, Math.min(TYCOON_POSITION_ORDER.length, Math.floor(count)))
  const totals = new Map<Position, { sum: number; count: number }>()
  for (const player of players) {
    const positions = player.basePositions ?? player.positions
    const gk = positions.GK > 0
    let pos: Position = 'CM'
    let bestScore = -1
    for (const candidate of TYCOON_POSITION_ORDER) {
      const score = positions[candidate] ?? 0
      if (score > bestScore) {
        bestScore = score
        pos = candidate
      }
    }
    const baseCa = caOf(player.baseAttrs ?? player.attrs, gk)
    const entry = totals.get(pos) ?? { sum: 0, count: 0 }
    entry.sum += baseCa
    entry.count += 1
    totals.set(pos, entry)
  }
  return TYCOON_POSITION_ORDER
    .map((pos, order) => {
      const entry = totals.get(pos)
      return { pos, order, quality: entry && entry.count > 0 ? entry.sum / entry.count : -1 }
    })
    .sort((a, b) => a.quality - b.quality || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.pos)
}

function payTycoonGrant(state: AIClubState, takeover: AITycoonTakeover, season: number): boolean {
  if ((takeover.lastGrantSeason ?? takeover.startedSeason) >= season) return false
  const balance = state.economy.balance + takeover.grantAmount
  if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(takeover.grantAmount) || takeover.grantAmount <= 0) return false
  state.economy.balance = balance
  takeover.lastGrantSeason = season
  return true
}

/** Settle the contracted amount once per active season, independent of promotion or relegation. */
export function settleTycoonGrants(
  aiClubs: Record<string, AIClubState>,
  season: number,
  ownedClubIds?: ReadonlySet<string>,
): number {
  if (!isTycoonUnlocked(season)) return 0
  let paid = 0
  for (const [clubId, state] of Object.entries(aiClubs)) {
    if (clubId === 'player' || ownedClubIds?.has(clubId) || !state.tycoon || !isTycoonActive(state, season)) continue
    if (payTycoonGrant(state, state.tycoon, season)) paid++
  }
  return paid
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

/** 将当前有效且无主的 AI 财团状态同步到公开世界快照 `world.tycoons`（联机与单机共用展示数据源）。 */
export function syncWorldTycoons(
  world: WorldState,
  aiClubs: Record<string, AIClubState> | undefined,
  ownedClubIds?: ReadonlySet<string>,
): boolean {
  const seasonIndex = world.seasonIndex
  const next: Record<string, AITycoonTakeover> = {}
  if (aiClubs && isTycoonUnlocked(seasonIndex)) {
    for (const [clubId, state] of Object.entries(aiClubs)) {
      if (ownedClubIds?.has(clubId)) continue
      if (state?.tycoon && isTycoonActive(state, seasonIndex)) {
        next[clubId] = { ...state.tycoon }
      }
    }
  }
  const prev = world.tycoons ?? {}
  const prevKeys = Object.keys(prev)
  const nextKeys = Object.keys(next)
  const changed = prevKeys.length !== nextKeys.length
    || nextKeys.some((k) => {
      const a = prev[k]
      const b = next[k]
      return !a || a.startedSeason !== b.startedSeason || a.expiresSeason !== b.expiresSeason || a.sponsorName !== b.sponsorName || a.grantAmount !== b.grantAmount || a.lastGrantSeason !== b.lastGrantSeason
    })
  if (nextKeys.length > 0) world.tycoons = next
  else delete world.tycoons
  return changed
}

/**
 * 在 S7+ 的第 2–12 轮之间按确定性种子触发 1–2 次「顶级财团入驻 AI 俱乐部」事件。
 * 严格约束：
 * - 仅挑选无主普通 AI 俱乐部（排除人类俱乐部、超级 AI、已有财团的俱乐部）
 * - 优先挑选积分榜第 7–16 名（中游/保级区）
 * - 每个联赛级别每季最多 1 家，全服每季最多 2 家
 * - One payment per active season; normal FFP rules still apply.
 */
export function evaluateSeasonTycoonTakeovers(input: {
  world: WorldState
  aiClubs: Record<string, AIClubState>
  round: number
  seed: number
  ownedClubIds?: ReadonlySet<string>
  superAiClubIds?: ReadonlySet<string>
  relegatedClubIds?: ReadonlySet<string>
}): TycoonTakeoverEvent[] {
  const { world, aiClubs, round, seed, ownedClubIds, superAiClubIds, relegatedClubIds } = input
  const seasonIndex = world.seasonIndex
  const excludedRelegatedIds = new Set<string>(world.relegatedClubIds ?? [])
  for (const id of relegatedClubIds ?? []) excludedRelegatedIds.add(id)
  pruneExpiredTycoons(aiClubs, seasonIndex)
  settleTycoonGrants(aiClubs, seasonIndex, ownedClubIds)

  if (!isTycoonUnlocked(seasonIndex)) {
    syncWorldTycoons(world, aiClubs, ownedClubIds)
    return []
  }
  if (round < TYCOON_TRIGGER_MIN_ROUND || round > TYCOON_TRIGGER_MAX_ROUND) {
    syncWorldTycoons(world, aiClubs, ownedClubIds)
    return []
  }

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
  if (remainingToTrigger <= 0) {
    syncWorldTycoons(world, aiClubs, ownedClubIds)
    return []
  }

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
          if (clubId === 'player' || ownedClubIds?.has(clubId) || superAiClubIds?.has(clubId) || excludedRelegatedIds.has(clubId)) continue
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
      lastGrantSeason: seasonIndex - 1,
      round,
    }
    if (!payTycoonGrant(state, takeover, seasonIndex)) continue
    state.tycoon = takeover
    tiersTaken.add(chosen.tier)
    events.push({
      clubId: chosen.clubId,
      clubName: chosen.clubName,
      tier: chosen.tier,
      divisionId: chosen.divisionId,
      takeover,
    })
  }
  syncWorldTycoons(world, aiClubs, ownedClubIds)
  return events
}
