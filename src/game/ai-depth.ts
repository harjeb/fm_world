import { PLAYABLE_PROFICIENCY, caOf } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { detailedPositionValue, effectiveSlotPosition, mainDetailedPosition } from './detailed-positions.ts'
import { isRetiringThisSeason } from './retirement.ts'
import type { AITeam, DetailedPosition, Player } from './types.ts'

/** 判定球员在某细分位置具备「自然位置」胜任力的熟练度阈值（区别于 60 分客串）。 */
export const NATURAL_PROFICIENCY = 80

export type PositionBucket = 'GK' | 'CB' | 'FB' | 'CM' | 'W' | 'ST'

const ALL_BUCKETS: readonly PositionBucket[] = ['GK', 'CB', 'FB', 'CM', 'W', 'ST']

export function detailedPositionToBucket(pos: DetailedPosition): PositionBucket {
  if (pos === 'GK') return 'GK'
  if (pos === 'CB') return 'CB'
  if (pos === 'LB' || pos === 'RB') return 'FB'
  if (pos === 'DMF' || pos === 'CMF' || pos === 'AMF') return 'CM'
  if (pos === 'CF' || pos === 'SS') return 'ST'
  return 'W'
}

export function playerPrimaryBucket(player: Pick<Player, 'positions' | 'detailedPositions'>): PositionBucket {
  const main = mainDetailedPosition(player)
  if (main) return detailedPositionToBucket(main)
  if (player.positions.GK > 0) return 'GK'
  const entries: readonly [PositionBucket, number][] = [
    ['CB', player.positions.CB ?? 0],
    ['CM', player.positions.CM ?? 0],
    ['W', player.positions.W ?? 0],
    ['ST', player.positions.ST ?? 0],
  ]
  return [...entries].sort((a, b) => b[1] - a[1])[0][0]
}

function analyzeAIDepthWithThreshold(
  team: Pick<AITeam, 'players' | 'lineup'>,
  copies: 1 | 2,
  minProficiency: number,
) {
  const eleven = FORMATIONS[team.lineup.formationId].slots.map(slot => effectiveSlotPosition(team.lineup, slot))
  const seats = copies === 1 ? eleven : [...eleven, ...eleven]
  const seatCount = seats.length
  const players = [...new Map(team.players.map(player => [player.id, player])).values()]
  const qualifies = (p: Player, pos: typeof seats[number]) => (p.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(p, pos) >= minProficiency
  // 同一阵型两套席位存在大量重复细分位置，每个球员按去重后的位置只算一次熟练度，再按原席位升序建边。
  const uniquePositions: (typeof seats[number])[] = []
  const posIdxMap = new Map<typeof seats[number], number>()
  const seatPosIdx = new Int32Array(seatCount)
  for (let i = 0; i < seatCount; i++) {
    const pos = seats[i]
    let idx = posIdxMap.get(pos)
    if (idx === undefined) {
      idx = uniquePositions.length
      posIdxMap.set(pos, idx)
      uniquePositions.push(pos)
    }
    seatPosIdx[i] = idx
  }
  const useBitmask = seatCount <= 30
  const posOk = new Uint8Array(uniquePositions.length)
  const edges: number[][] = new Array(players.length)
  const edgeMask = useBitmask ? new Int32Array(players.length) : null
  for (let pIdx = 0; pIdx < players.length; pIdx++) {
    const p = players[pIdx]
    const isGk = p.positions.GK > 0
    for (let u = 0; u < uniquePositions.length; u++) {
      const pos = uniquePositions[u]
      posOk[u] = isGk === (pos === 'GK') && detailedPositionValue(p, pos) >= minProficiency ? 1 : 0
    }
    const list: number[] = []
    let mask = 0
    for (let s = 0; s < seatCount; s++) {
      if (posOk[seatPosIdx[s]]) {
        list.push(s)
        if (useBitmask) mask |= 1 << s
      }
    }
    edges[pIdx] = list
    if (edgeMask) edgeMask[pIdx] = mask
  }
  const owner: number[] = new Array(seatCount).fill(-1)
  const seenStamp = new Int32Array(seatCount)
  let stamp = 0
  function assign(player: number): boolean {
    const list = edges[player]
    for (let k = 0; k < list.length; k++) {
      const seat = list[k]
      if (seenStamp[seat] === stamp) continue
      seenStamp[seat] = stamp
      if (owner[seat] === -1 || assign(owner[seat])) { owner[seat] = player; return true }
    }
    return false
  }
  for (let i = 0; i < players.length; i++) {
    stamp++
    assign(i)
  }
  const assigned = new Uint8Array(players.length)
  for (let s = 0; s < seatCount; s++) if (owner[s] >= 0) assigned[owner[s]] = 1
  const spare = new Uint8Array(players.length)
  const openings = new Uint8Array(seatCount)
  // 交替路径：从空席位反查，签下能直接补位、或能解除多面手占用的人，都能增加覆盖。
  function findOpening(seat: number) {
    if (openings[seat]) return
    openings[seat] = 1
    if (edgeMask) {
      const bit = 1 << seat
      for (let j = 0; j < seatCount; j++) if (owner[j] >= 0 && (edgeMask[owner[j]] & bit) !== 0) findOpening(j)
    } else {
      for (let j = 0; j < seatCount; j++) if (owner[j] >= 0 && edges[owner[j]].includes(seat)) findOpening(j)
    }
  }
  for (let i = 0; i < seatCount; i++) if (owner[i] < 0) findOpening(i)
  // 从未占席球员正向走，路径上的任意一人离开都不会减少最大覆盖。
  function findSpare(i: number) {
    if (spare[i]) return
    spare[i] = 1
    const list = edges[i]
    for (let k = 0; k < list.length; k++) {
      const seat = list[k]
      if (owner[seat] >= 0) findSpare(owner[seat])
    }
  }
  for (let i = 0; i < players.length; i++) if (!assigned[i]) findSpare(i)
  const needsSet = new Set<typeof seats[number]>()
  const shortPositions: (typeof seats[number])[] = []
  let missing = 0
  for (let i = 0; i < seatCount; i++) {
    if (openings[i]) needsSet.add(seats[i])
    if (owner[i] < 0) {
      missing++
      shortPositions.push(seats[i])
    }
  }
  const needs = [...needsSet]
  const expendable = new Set<string>()
  for (let i = 0; i < players.length; i++) if (spare[i]) expendable.add(players[i].id)
  return {
    missing,
    shortPositions,
    improves: (p: Player) => needs.some(pos => qualifies(p, pos)),
    expendable,
  }
}

/** 按实际战术位置匹配首发或两套阵容（60 分可出战门槛）。多面手可以连锁换位，每个人只占一个槽。 */
export function analyzeAIDepth(team: Pick<AITeam, 'players' | 'lineup'>, copies: 1 | 2 = 2) {
  return analyzeAIDepthWithThreshold(team, copies, PLAYABLE_PROFICIENCY)
}

/** 按 80 分「自然位置」门槛检查两套阵容缺口，避免用 60 分客串边锋掩盖中场/中锋/边卫结构短板。 */
export function analyzeAINaturalDepth(team: Pick<AITeam, 'players' | 'lineup'>, copies: 1 | 2 = 2) {
  return analyzeAIDepthWithThreshold(team, copies, NATURAL_PROFICIENCY)
}

export type AIPositionBalance = {
  counts: Record<PositionBucket, number>
  targets: Record<PositionBucket, number>
  hoardThresholds: Record<PositionBucket, number>
  shortBuckets: PositionBucket[]
  hoardedBuckets: PositionBucket[]
  isHoarded: (player: Pick<Player, 'positions' | 'detailedPositions'>) => boolean
  /** 处于明显溢出位置（如囤积 7+ 边锋）且优先释放的最弱非首发冗余球员。 */
  surplusPlayers: Player[]
  /** 处于明显溢出位置的全部非首发可交易筹码（用于 AI 互换与找玩家球员+现金交易，可选高价值替补筹码）。 */
  tradeableSurplusPlayers: Player[]
  surplusIds: ReadonlySet<string>
}

/** 分析 AI 俱乐部各位置大类的自然人数、阵型需求目标与明显冗余（囤积）球员。 */
export function analyzeAIPositionBalance(
  team: Pick<AITeam, 'players' | 'lineup'>,
  season?: number,
): AIPositionBalance {
  const seats: Record<PositionBucket, number> = { GK: 0, CB: 0, FB: 0, CM: 0, W: 0, ST: 0 }
  for (const slot of FORMATIONS[team.lineup.formationId].slots) {
    seats[detailedPositionToBucket(effectiveSlotPosition(team.lineup, slot))]++
  }
  const targets: Record<PositionBucket, number> = {
    GK: 2,
    CB: Math.max(4, seats.CB * 2),
    FB: seats.FB * 2,
    CM: Math.max(4, seats.CM * 2),
    W: Math.min(6, seats.W * 2),
    ST: Math.max(2, seats.ST * 2),
  }
  const hoardThresholds: Record<PositionBucket, number> = {
    GK: 4,
    CB: Math.max(7, seats.CB * 2 + 2),
    FB: Math.max(6, seats.FB * 2 + 2),
    CM: Math.max(7, seats.CM * 2 + 2),
    W: Math.min(8, Math.max(6, seats.W * 2 + 2)),
    ST: Math.max(6, seats.ST * 2 + 2),
  }

  const players = [...new Map(team.players.map(player => [player.id, player])).values()]
  const counts: Record<PositionBucket, number> = { GK: 0, CB: 0, FB: 0, CM: 0, W: 0, ST: 0 }
  const byBucket: Record<PositionBucket, Player[]> = { GK: [], CB: [], FB: [], CM: [], W: [], ST: [] }
  for (const player of players) {
    const bucket = playerPrimaryBucket(player)
    counts[bucket]++
    byBucket[bucket].push(player)
  }

  const shortBuckets = ALL_BUCKETS.filter(b => counts[b] < targets[b])
  const hoardedBuckets = ALL_BUCKETS.filter(b => counts[b] >= hoardThresholds[b])
  const starterIds = new Set(team.lineup.starters.map(s => s.playerId))
  const surplusPlayers: Player[] = []
  const tradeableSurplusPlayers: Player[] = []
  for (const bucket of hoardedBuckets) {
    const keepFloor = Math.max(targets[bucket], 2)
    const excessCount = Math.max(0, counts[bucket] - keepFloor)
    if (excessCount <= 0) continue
    const candidates = byBucket[bucket]
      .filter(p =>
        !starterIds.has(p.id)
        && !p.loan
        && !isTsubasaPlayer(p)
        && !(season !== undefined && isRetiringThisSeason(season, p)),
      )
      .sort((a, b) =>
        caOf(a.baseAttrs ?? a.attrs, a.positions.GK > 0) - caOf(b.baseAttrs ?? b.attrs, b.positions.GK > 0)
        || a.id.localeCompare(b.id),
      )
    surplusPlayers.push(...candidates.slice(0, excessCount))
    tradeableSurplusPlayers.push(...candidates)
  }
  const surplusIds = new Set(surplusPlayers.map(p => p.id))
  return {
    counts,
    targets,
    hoardThresholds,
    shortBuckets,
    hoardedBuckets,
    isHoarded: (player) => {
      const bucket = playerPrimaryBucket(player)
      return counts[bucket] >= hoardThresholds[bucket]
    },
    surplusPlayers,
    tradeableSurplusPlayers,
    surplusIds,
  }
}

export type AIDepth = ReturnType<typeof analyzeAIDepth>
