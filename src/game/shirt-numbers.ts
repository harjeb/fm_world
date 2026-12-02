import type { GameState, Player } from './types.ts'

export type ShirtNumberChange = { playerId: string; number: number }

export function isShirtNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99
}

/** Preserve already valid allocations first; fill duplicates/invalid slots without taking another player's number. */
export function ensureUniqueShirtNumbers(roster: readonly Pick<Player, 'number'>[]): boolean {
  const used = new Set<number>()
  const needsNumber: Pick<Player, 'number'>[] = []
  for (const player of roster) {
    if (!isShirtNumber(player.number) || used.has(player.number)) needsNumber.push(player)
    else used.add(player.number)
  }
  let changed = false
  let next = 1
  for (const player of needsNumber) {
    while (next <= 99 && used.has(next)) next++
    const available = next <= 99 ? next : used.has(0) ? undefined : 0
    if (available === undefined) break // Normal first-team roster cap is smaller than the number pool.
    player.number = available
    used.add(available)
    changed = true
  }
  return changed
}

/** Check the final squad as a unit, so 2 players can swap numbers in a single save. */
export function setShirtNumbers(game: Pick<GameState, 'roster'>, raw: unknown): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length > game.roster.length) return { ok: false, error: '球衣号码分配无效' }
  const players = new Map(game.roster.map((player) => [player.id, player]))
  const changes = new Map<string, number>()
  for (const entry of raw) {
    if (!entry || typeof entry.playerId !== 'string' || !players.has(entry.playerId) || changes.has(entry.playerId)) {
      return { ok: false, error: '球衣号码只能分配给本队一线队球员，同一球员不能提交两次' }
    }
    if (!isShirtNumber(entry.number)) return { ok: false, error: '球衣号码必须是 0–99 的整数' }
    changes.set(entry.playerId, entry.number)
  }
  const assigned = new Map<number, string>()
  for (const player of game.roster) {
    const number = changes.get(player.id) ?? player.number
    if (!isShirtNumber(number)) return { ok: false, error: `请给${player.name}分配 0–99 的球衣号码` }
    const other = assigned.get(number)
    if (other !== undefined) return { ok: false, error: `球衣号码 ${number} 重复：${other}、${player.name}` }
    assigned.set(number, player.name)
  }
  for (const [id, number] of changes) players.get(id)!.number = number
  return { ok: true }
}

/** Ordinary saves may bring in signings, but cannot overwrite the server's manual assignments. */
export function preserveShirtNumbers(previous: readonly Player[], incoming: readonly Player[]): boolean {
  const old = new Map(previous.map((player) => [player.id, player.number]))
  const stayed: Player[] = [], arrived: Player[] = []
  let changed = false
  for (const player of incoming) {
    const number = old.get(player.id)
    if (number !== undefined) {
      changed ||= player.number !== number
      player.number = number
      stayed.push(player)
    } else arrived.push(player)
  }
  return ensureUniqueShirtNumbers([...stayed, ...arrived]) || changed
}
