import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { detailedPositionValue, effectiveSlotPosition } from './detailed-positions.ts'
import type { AITeam, Player } from './types.ts'

/** 按实际战术位置匹配首发或两套阵容。多面手可以连锁换位，每个人只占一个槽。 */
export function analyzeAIDepth(team: Pick<AITeam, 'players' | 'lineup'>, copies: 1 | 2 = 2) {
  const eleven = FORMATIONS[team.lineup.formationId].slots.map(slot => effectiveSlotPosition(team.lineup, slot))
  const seats = copies === 1 ? eleven : [...eleven, ...eleven]
  const seatCount = seats.length
  const players = [...new Map(team.players.map(player => [player.id, player])).values()]
  const qualifies = (p: Player, pos: typeof seats[number]) => (p.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(p, pos) >= PLAYABLE_PROFICIENCY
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
      posOk[u] = isGk === (pos === 'GK') && detailedPositionValue(p, pos) >= PLAYABLE_PROFICIENCY ? 1 : 0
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
export type AIDepth = ReturnType<typeof analyzeAIDepth>
