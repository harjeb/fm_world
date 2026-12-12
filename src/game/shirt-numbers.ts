import type { GameState, Player } from './types.ts'

export type ShirtNumberChange = { playerId: string; number: number }

export function isShirtNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99
}

/** Preserve already valid allocations first; fill duplicates/invalid/retired slots without taking another player's number. */
export function ensureUniqueShirtNumbers(
  roster: readonly Pick<Player, 'number'>[],
  options: { allowZero?: boolean; retiredNumbers?: ReadonlySet<number> } = {},
): boolean {
  const allowZero = options.allowZero ?? true
  const retired = options.retiredNumbers
  const valid = (value: unknown): value is number =>
    isShirtNumber(value) && (allowZero || value !== 0) && !retired?.has(value)
  const used = new Set<number>()
  const needsNumber: Pick<Player, 'number'>[] = []
  for (const player of roster) {
    if (!valid(player.number) || used.has(player.number)) needsNumber.push(player)
    else used.add(player.number)
  }
  let changed = false
  let next = 1
  for (const player of needsNumber) {
    while (next <= 99 && (used.has(next) || retired?.has(next))) next++
    const available = next <= 99 ? next : (allowZero && !used.has(0) && !retired?.has(0)) ? 0 : undefined
    if (available === undefined) break // Normal first-team roster cap is smaller than the number pool.
    player.number = available
    used.add(available)
    changed = true
  }
  return changed
}

/** 俱乐部一线队号码自动去重，并跳过已退役封存的球衣号码。 */
export function ensureClubShirtNumbers(
  game: Pick<GameState, 'roster' | 'hallOfFame'>,
  options: { allowZero?: boolean } = {},
): boolean {
  const retiredNumbers = game.hallOfFame?.retiredNumbers?.length
    ? new Set(game.hallOfFame.retiredNumbers.map((item) => item.number))
    : undefined
  return ensureUniqueShirtNumbers(game.roster, { ...options, retiredNumbers })
}

/**
 * 比赛内整队号码去重（首发 + 替补）：
 * - 若全队至多 1 人穿 0 号（如真人教练主动分配的 0 号），予以保留；
 * - 若有 2 人及以上为 0 号（历史 NaN→0 遗留数据），全部重排为 1–99 不重复号码，并同步 stats.number。
 */
export function ensureUniqueMatchNumbers(
  players: readonly { number: number; stats?: { number?: number } }[],
): boolean {
  let zeroCount = 0
  for (const player of players) {
    if (player.number === 0) zeroCount++
  }
  let changed = ensureUniqueShirtNumbers(players, { allowZero: zeroCount <= 1 })
  for (const player of players) {
    if (player.stats && player.stats.number !== player.number) {
      player.stats.number = player.number
      changed = true
    }
  }
  return changed
}

/**
 * 观战 / 轨迹回放名册按队（ti = 0 / 1）去重号码，兼容已预计算旧轨迹中多个 AI 球员显示 0 号的情况。
 * 保持输入不变，返回每名球员保证同队唯一的号码副本。
 */
export function normalizeTraceRosterNumbers<T extends { ti: 0 | 1; num: number }>(roster: readonly T[]): T[] {
  const next = roster.map((item) => ({ ...item }))
  for (const ti of [0, 1] as const) {
    const team = next.filter((item) => item.ti === ti)
    let zeroCount = 0
    for (const item of team) {
      if (item.num === 0) zeroCount++
    }
    const adapters = team.map((item) => ({ number: item.num }))
    ensureUniqueShirtNumbers(adapters, { allowZero: zeroCount <= 1 })
    for (let i = 0; i < team.length; i++) {
      team[i].num = adapters[i].number
    }
  }
  return next
}

/** Check the final squad as a unit, so 2 players can swap numbers in a single save. */
export function setShirtNumbers(
  game: Pick<GameState, 'roster' | 'hallOfFame'> & Partial<Pick<GameState, 'season'>>,
  raw: unknown,
): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length > game.roster.length) return { ok: false, error: '球衣号码分配无效' }
  const players = new Map(game.roster.map((player) => [player.id, player]))
  const changes = new Map<string, number>()
  const retiredByNumber = new Map<number, string>()
  for (const item of game.hallOfFame?.retiredNumbers ?? []) {
    if (isShirtNumber(item.number)) retiredByNumber.set(item.number, item.playerName)
  }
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
    const legendName = retiredByNumber.get(number)
    if (legendName !== undefined) {
      return { ok: false, error: `球衣号码 #${number} 已为俱乐部名宿 ${legendName} 退役封存，如需重新启用请先在「名人堂」解封传承` }
    }
    const other = assigned.get(number)
    if (other !== undefined) return { ok: false, error: `球衣号码 ${number} 重复：${other}、${player.name}` }
    assigned.set(number, player.name)
  }
  for (const [id, number] of changes) players.get(id)!.number = number
  const history = game.hallOfFame
  if (game.season && history?.succession?.length) {
    game.hallOfFame = { ...history, succession: history.succession.map(row => {
      const successor = assigned.get(row.number)
      return !row.successor && successor ? { ...row, successor } : row
    }) }
  }
  return { ok: true }
}

/** Ordinary saves may bring in signings, but cannot overwrite the server's manual assignments or take retired numbers. */
export function preserveShirtNumbers(
  previous: readonly Player[],
  incoming: readonly Player[],
  retiredNumbers?: ReadonlySet<number>,
): boolean {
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
  return ensureUniqueShirtNumbers([...stayed, ...arrived], { retiredNumbers }) || changed
}
