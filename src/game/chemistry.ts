import type { Chemistry, PairChemistry, PairChemistryBond, PlayerMatchStats, RoleId } from './types.ts'
import { DAY_MS, GAME_DAY_MS } from './calendar.ts'
import {
  CHEMISTRY_BOND_PCT_RANGES,
  CHEMISTRY_BOND_THRESHOLDS,
  CHEMISTRY_EFFECT_META,
  CHEMISTRY_MAX_ACTIVE_BONDS,
  CHEMISTRY_SINGLE_TRIGGER_MAX_PCT,
  chemistryBondTierFor,
  evolvePairChemistryBond,
  inferPlayerPrimaryRole,
  rolePairVariants,
  rollChemistryBondPct,
  sanitizeChemistryLocks,
  seededUnitRng,
  selectActiveChemistryBonds,
  sumMatchingBondPct,
  toggleChemistryLock,
  type ActivePlayerBond,
  type ChemistryEffectMeta,
  type RolePairBondVariant,
} from './chemistry-bonds.ts'

export {
  CHEMISTRY_BOND_PCT_RANGES,
  CHEMISTRY_BOND_THRESHOLDS,
  CHEMISTRY_EFFECT_META,
  CHEMISTRY_MAX_ACTIVE_BONDS,
  CHEMISTRY_SINGLE_TRIGGER_MAX_PCT,
  chemistryBondTierFor,
  evolvePairChemistryBond,
  inferPlayerPrimaryRole,
  rolePairVariants,
  rollChemistryBondPct,
  sanitizeChemistryLocks,
  seededUnitRng,
  selectActiveChemistryBonds,
  sumMatchingBondPct,
  toggleChemistryLock,
  type ActivePlayerBond,
  type ChemistryEffectMeta,
  type RolePairBondVariant,
}

/** 超过 21 个现实天（3 个赛季）未合作会移除默契。 */
export const CHEMISTRY_EXPIRY_REAL_DAYS = 21
export const CHEMISTRY_EXPIRY_DAYS = (CHEMISTRY_EXPIRY_REAL_DAYS * DAY_MS) / GAME_DAY_MS
export const CHEMISTRY_TRAINING_DAILY_CAP = 2
/** 旧版比赛回放兼容：满 100 场上平均默契时的全有效属性加成（新比赛已由职责小类百分比羁绊替代）。 */
export const CHEMISTRY_ATTR_MAX_BONUS = 0.04
/** 满 100 双人默契时的短传/直塞配合评分加成（传中 ×0.85，长传 ×0.6）。 */
export const CHEMISTRY_PASS_MAX_BONUS = 5
export const CHEMISTRY_PASS_CROSS_FACTOR = 0.85
export const CHEMISTRY_PASS_LONG_FACTOR = 0.6

export function chemistryTierLabel(value: number): '灵魂搭档' | '黄金搭档' | '默契搭档' | undefined {
  if (value >= 100) return '灵魂搭档'
  if (value >= 80) return '黄金搭档'
  if (value >= 50) return '默契搭档'
  return undefined
}

export function chemistryAttrMultiplier(avgChem: number): number {
  if (!(avgChem > 0)) return 1
  return 1 + (CHEMISTRY_ATTR_MAX_BONUS * Math.min(100, avgChem)) / 100
}

export function playerTeamChemistryAverage(
  store: Chemistry | undefined,
  playerId: string,
  teammateIds: readonly string[],
  now = Date.now(),
  gameDayMs = GAME_DAY_MS,
): number {
  let sum = 0
  let count = 0
  for (const otherId of teammateIds) {
    if (!otherId || otherId === playerId) continue
    sum += chemistryOf(store, playerId, otherId, now, gameDayMs)
    count++
  }
  return count > 0 ? sum / count : 0
}

export function chemistryKey(a: string, b: string): string {
  return JSON.stringify(a < b ? [a, b] : [b, a])
}

export function chemistryExpired(pair: PairChemistry, now: number, gameDayMs = GAME_DAY_MS): boolean {
  return now - pair.lastAt > CHEMISTRY_EXPIRY_DAYS * gameDayMs
}

const LEGACY_MATCH_BASE = 0.96
const LEGACY_TRAINING_BASE = 0.99
const V2_MATCH_BASE = 0.986
const V2_TRAINING_BASE = 0.9965

function curveTail(raw: number): number {
  return raw + 0.28 * raw * raw * raw
}

function invertCurveTail(target: number): number {
  if (target <= 0) return 0
  if (target >= 1) return 0.847
  let lo = 0
  let hi = 0.85
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (curveTail(mid) < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** 将单条旧曲线默契无损折算到新 5 赛季曲线（保留原默契百分比与真实上场分钟数，幂等执行）。 */
export function migratePairChemistryCurve(pair: PairChemistry): boolean {
  if (pair.curveV === 2) return false
  const oldRaw = 1 - Math.pow(LEGACY_MATCH_BASE, pair.minutes / 90) * Math.pow(LEGACY_TRAINING_BASE, pair.training)
  if (oldRaw > 0) {
    const targetR = invertCurveTail(oldRaw)
    const neededMatches90 = (Math.log(1 - targetR) - pair.training * Math.log(V2_TRAINING_BASE)) / Math.log(V2_MATCH_BASE)
    const offset = Math.max(0, Math.round((neededMatches90 * 90 - pair.minutes) * 100) / 100)
    if (offset > 0) pair.minutesOffset = offset
  }
  pair.curveV = 2
  return true
}

/** 批量将旧存档中的所有默契对无损折算到新 5 赛季曲线。 */
export function migrateChemistryCurve(store: Chemistry | undefined): boolean {
  if (!store) return false
  let changed = false
  for (const key in store) {
    if (!Object.hasOwn(store, key)) continue
    const raw = store[key]
    if (!raw || raw.curveV === 2) continue
    const pair = Object.isFrozen(raw) ? clonePair(raw) : raw
    if (migratePairChemistryCurve(pair)) {
      store[key] = pair
      changed = true
    }
  }
  return changed
}

/** 累计同场与配合训练呈边际递减成长，按每场 60 分钟、每赛季 38 轮计算约 5 个赛季打满 100。 */
export function chemistryValue(pair: PairChemistry | undefined): number {
  if (!pair) return 0
  if (pair.curveV !== 2) {
    const oldRaw = 1 - Math.pow(LEGACY_MATCH_BASE, pair.minutes / 90) * Math.pow(LEGACY_TRAINING_BASE, pair.training)
    return oldRaw > 0 ? Math.min(100, 100 * oldRaw) : 0
  }
  const effMinutes = pair.minutes + (pair.minutesOffset ?? 0)
  const raw = 1 - Math.pow(V2_MATCH_BASE, effMinutes / 90) * Math.pow(V2_TRAINING_BASE, pair.training)
  if (raw <= 0) return 0
  return Math.min(100, 100 * curveTail(raw))
}

export function chemistryOf(store: Chemistry | undefined, a: string, b: string, now = Date.now(), gameDayMs = GAME_DAY_MS): number {
  const pair = store?.[chemistryKey(a, b)]
  return pair && !chemistryExpired(pair, now, gameDayMs) ? chemistryValue(pair) : 0
}

function cloneBond(bond: PairChemistryBond | undefined): PairChemistryBond | undefined {
  if (!bond) return undefined
  return {
    ...bond,
    roles: [bond.roles[0], bond.roles[1]],
  }
}

function freezePair(pair: PairChemistry): void {
  if (Object.isFrozen(pair)) return
  Object.freeze(pair.players)
  if (pair.bond) {
    Object.freeze(pair.bond.roles)
    Object.freeze(pair.bond)
  }
  Object.freeze(pair)
}

function clonePair(pair: PairChemistry): PairChemistry {
  return {
    ...pair,
    players: [pair.players[0], pair.players[1]],
    ...(pair.bond ? { bond: cloneBond(pair.bond) } : {}),
  }
}

export function pruneChemistry(store: Chemistry | undefined, now: number, gameDayMs = GAME_DAY_MS): boolean {
  if (!store) return false
  let changed = false
  for (const key in store) {
    if (!Object.hasOwn(store, key)) continue
    if (chemistryExpired(store[key], now, gameDayMs)) { delete store[key]; changed = true }
  }
  return changed
}

export function hasExpiredChemistry(store: Chemistry | undefined, now: number, gameDayMs = GAME_DAY_MS): boolean {
  if (!store) return false
  for (const key in store) {
    if (Object.hasOwn(store, key) && chemistryExpired(store[key], now, gameDayMs)) return true
  }
  return false
}

export function buildChemistryPlayerIndex(store: Chemistry | undefined): Map<string, [string, PairChemistry][]> {
  const index = new Map<string, [string, PairChemistry][]>()
  if (!store) return index
  for (const key in store) {
    if (!Object.hasOwn(store, key)) continue
    const pair = store[key]
    if (!pair || !Array.isArray(pair.players) || pair.players.length !== 2) continue
    const [a, b] = pair.players
    let listA = index.get(a)
    if (!listA) { listA = []; index.set(a, listA) }
    listA.push([key, pair])
    if (b !== a) {
      let listB = index.get(b)
      if (!listB) { listB = []; index.set(b, listB) }
      listB.push([key, pair])
    }
  }
  return index
}

export function chemistryForPlayersFromIndex(
  index: Map<string, [string, PairChemistry][]>,
  ids: Set<string>,
  now: number,
  gameDayMs = GAME_DAY_MS,
  options?: { shareValues?: boolean },
): Chemistry {
  const result: Chemistry = {}
  const shareValues = options?.shareValues === true
  for (const id of ids) {
    const entries = index.get(id)
    if (!entries) continue
    for (const [key, pair] of entries) {
      if (Object.hasOwn(result, key) || chemistryExpired(pair, now, gameDayMs)) continue
      if (shareValues) {
        freezePair(pair)
        result[key] = pair
      } else {
        result[key] = clonePair(pair)
      }
    }
  }
  return result
}

function pairFor(store: Chemistry, a: string, b: string, now: number, gameDayMs: number): PairChemistry {
  const key = chemistryKey(a, b)
  let pair = store[key]
  if (!pair || chemistryExpired(pair, now, gameDayMs)) {
    pair = { players: a < b ? [a, b] : [b, a], minutes: 0, training: 0, lastAt: now, curveV: 2 }
    store[key] = pair
  } else {
    if (Object.isFrozen(pair)) {
      pair = clonePair(pair)
      store[key] = pair
    }
    migratePairChemistryCurve(pair)
  }
  return pair
}

function rolesForOrderedPair(
  pair: PairChemistry,
  rolesByPlayer?: Readonly<Record<string, RoleId>>,
): [RoleId, RoleId] {
  const [first, second] = pair.players
  return [
    rolesByPlayer?.[first] ?? pair.bond?.roles[0] ?? 'cm_organizer',
    rolesByPlayer?.[second] ?? pair.bond?.roles[1] ?? 'cm_organizer',
  ]
}

/** Legacy records without entry/exit times cannot reliably identify overlap. */
export function recordMatchChemistry(
  owner: { chemistry?: Chemistry },
  stats: PlayerMatchStats[],
  now: number,
  gameDayMs = GAME_DAY_MS,
  options?: { prune?: boolean; rolesByPlayer?: Readonly<Record<string, RoleId>>; rng?: () => number },
): void {
  if (options?.prune !== false) pruneChemistry(owner.chemistry, now, gameDayMs)
  const played = stats.filter(p => p.sourceId && p.onMinute !== undefined && p.offMinute !== undefined && p.offMinute > p.onMinute)
  const roleMap: Record<string, RoleId> = { ...(options?.rolesByPlayer ?? {}) }
  for (const s of played) {
    if (s.sourceId && s.role && !roleMap[s.sourceId]) roleMap[s.sourceId] = s.role
  }
  for (let i = 0; i < played.length; i++) for (let j = i + 1; j < played.length; j++) {
    const a = played[i], b = played[j]
    if (a.side !== b.side || a.sourceId === b.sourceId) continue
    const overlap = Math.max(0, Math.min(90, a.offMinute!, b.offMinute!) - Math.max(0, a.onMinute!, b.onMinute!))
    if (!overlap) continue
    const pair = pairFor(owner.chemistry ??= {}, a.sourceId!, b.sourceId!, now, gameDayMs)
    pair.minutes += overlap
    pair.lastAt = Math.max(pair.lastAt, now)
    evolvePairChemistryBond(pair, chemistryValue(pair), rolesForOrderedPair(pair, roleMap), options?.rng)
  }
}

/** Only actual training partners are supplied; each pair has a daily growth budget. */
export function recordTrainingChemistry(
  owner: { chemistry?: Chemistry },
  pairs: [string, string][],
  now: number,
  gameDayMs = GAME_DAY_MS,
  options?: { rolesByPlayer?: Readonly<Record<string, RoleId>>; rng?: () => number },
): void {
  pruneChemistry(owner.chemistry, now, gameDayMs)
  const seen = new Set<string>()
  for (const [a, b] of pairs) {
    const key = chemistryKey(a, b)
    if (a === b || seen.has(key)) continue
    seen.add(key)
    const pair = pairFor(owner.chemistry ??= {}, a, b, now, gameDayMs)
    if (Math.floor((pair.trainingAt ?? -gameDayMs) / gameDayMs) !== Math.floor(now / gameDayMs)) pair.trainingToday = 0
    const gain = Math.max(0, Math.min(0.5, CHEMISTRY_TRAINING_DAILY_CAP - (pair.trainingToday ?? 0)))
    pair.training += gain
    pair.trainingToday = (pair.trainingToday ?? 0) + gain
    pair.trainingAt = now
    pair.lastAt = Math.max(pair.lastAt, now)
    evolvePairChemistryBond(pair, chemistryValue(pair), rolesForOrderedPair(pair, options?.rolesByPlayer), options?.rng)
  }
}

/** Match snapshots contain scores only for the selected squad, including substitutes. */
export function chemistrySnapshot(store: Chemistry | undefined, ids: string[], now: number, gameDayMs = GAME_DAY_MS): Record<string, number> {
  const result: Record<string, number> = {}
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const value = chemistryOf(store, ids[i], ids[j], now, gameDayMs)
    if (value > 0) result[chemistryKey(ids[i], ids[j])] = value
  }
  return result
}

/**
 * 为本场大名单（首发 + 替补）生成已觉醒的羁绊快照（仅包含 >= 50% 的对子）。
 * 若旧存档里已有 >= 50% 默契但尚未写入 `bond`，按配对键确定性补发并同步升级到对应档位，保证老玩家无缝衔接。
 */
export function chemistryBondSnapshot(
  store: Chemistry | undefined,
  ids: string[],
  now: number,
  gameDayMs = GAME_DAY_MS,
  rolesByPlayer?: Readonly<Record<string, RoleId>>,
): Record<string, PairChemistryBond> {
  const result: Record<string, PairChemistryBond> = {}
  if (!store) return result
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const key = chemistryKey(ids[i], ids[j])
    const pair = store[key]
    if (!pair || chemistryExpired(pair, now, gameDayMs)) continue
    const value = chemistryValue(pair)
    const targetTier = chemistryBondTierFor(value)
    if (targetTier === 0) continue
    if (pair.bond && pair.bond.tier >= targetTier) {
      result[key] = cloneBond(pair.bond)!
    } else {
      const scratch = clonePair(pair)
      evolvePairChemistryBond(scratch, value, rolesForOrderedPair(scratch, rolesByPlayer), seededUnitRng(`bond:${key}`))
      if (scratch.bond) result[key] = scratch.bond
    }
  }
  return result
}

/** 现场就地为旧存档里已达到 >= 50% 的默契补发羁绊（仅在未冻结且缺失/待升级时写入）。 */
export function ensureChemistryBonds(
  store: Chemistry | undefined,
  rolesByPlayer: Readonly<Record<string, RoleId>> | undefined,
  now: number,
  gameDayMs = GAME_DAY_MS,
): boolean {
  if (!store) return false
  let changed = migrateChemistryCurve(store)
  for (const key in store) {
    if (!Object.hasOwn(store, key)) continue
    const raw = store[key]
    if (!raw || chemistryExpired(raw, now, gameDayMs)) continue
    const value = chemistryValue(raw)
    const targetTier = chemistryBondTierFor(value)
    if (targetTier === 0) continue
    if (raw.bond && raw.bond.tier >= targetTier) continue
    const pair = Object.isFrozen(raw) ? clonePair(raw) : raw
    if (evolvePairChemistryBond(pair, value, rolesForOrderedPair(pair, rolesByPlayer), seededUnitRng(`bond:${key}`))) {
      store[key] = pair
      changed = true
    }
  }
  return changed
}

/** Accounts receive current and former partners of their own players only. */
export function chemistryForPlayers(store: Chemistry | undefined, ids: Set<string>, now: number, gameDayMs = GAME_DAY_MS): Chemistry {
  return Object.fromEntries(Object.entries(store ?? {}).filter(([, pair]) => !chemistryExpired(pair, now, gameDayMs) && pair.players.some(id => ids.has(id))).map(([key, pair]) => [key, clonePair(pair)]))
}

/** Merge client training exposure without rolling back authoritative match minutes. */
export function mergeChemistryTraining(
  owner: { chemistry?: Chemistry },
  incoming: Chemistry | undefined,
  roster: Set<string>,
  now: number,
  gameDayMs = GAME_DAY_MS,
  options?: { prune?: boolean; rolesByPlayer?: Readonly<Record<string, RoleId>> },
): boolean {
  let changed = options?.prune === false ? false : pruneChemistry(owner.chemistry, now, gameDayMs)
  for (const [key, candidate] of Object.entries(incoming ?? {})) {
    if (!candidate || !Array.isArray(candidate.players) || candidate.players.length !== 2) continue
    const [a, b] = candidate.players
    if (typeof a !== 'string' || typeof b !== 'string' || a === b || !roster.has(a) || !roster.has(b) || key !== chemistryKey(a, b)) continue
    if (!Number.isFinite(candidate.training) || candidate.training <= 0 || !Number.isFinite(candidate.trainingAt) || candidate.trainingAt! > now || chemistryExpired({ ...candidate, lastAt: candidate.trainingAt! }, now, gameDayMs)) continue
    const pair = pairFor(owner.chemistry ??= {}, a, b, candidate.trainingAt!, gameDayMs)
    if (candidate.training <= pair.training) continue
    changed = true
    pair.training = candidate.training
    if (candidate.trainingAt! >= (pair.trainingAt ?? 0)) pair.trainingToday = Number.isFinite(candidate.trainingToday) ? Math.max(0, Math.min(CHEMISTRY_TRAINING_DAILY_CAP, candidate.trainingToday!)) : 0
    pair.trainingAt = Math.max(pair.trainingAt ?? 0, candidate.trainingAt!)
    pair.lastAt = Math.max(pair.lastAt, candidate.trainingAt!)
    evolvePairChemistryBond(pair, chemistryValue(pair), rolesForOrderedPair(pair, options?.rolesByPlayer))
  }
  return changed
}
