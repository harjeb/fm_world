import { GK_ATTRIBUTES, type AttrKey, type Attributes, type Player } from './types.ts'
import type { TalentDelta, TalentGrant, TalentReward } from './talent-types.ts'
import { caCeilingOf, caOf, costAttrs } from './ca.ts'
import {
  attrHardLimit,
  basePeakHiddenAttr,
  CA_MAX,
  HIDDEN_ATTR_HARD_MAX,
  hiddenCeilingBonusFromMain,
  isMainAttr,
  MAIN_ATTR_HARD_MAX,
  MAIN_ATTR_MAX,
  mainAttrsFor,
  playerEmbeddedCeilingBonus,
} from './scale.ts'
import { personalHiddenCeilingsOf } from './hidden-ceilings.ts'
import { PLAYER_SEEDS, createPlayerFromSeed } from './data/players.ts'

/** Hard peak-CA lines from the section 5.1 reference comparison. */
export const TALENT_BASE_CA_LIMIT = 1310
export const TALENT_PERSONAL_CA_LIMIT = 1490
/** Unified external main-bonus tiers used for relative reference checks. */
export const TALENT_BONUS_TIERS = [0, 100, 300, 500] as const

/** Per-attribute cumulative caps within one player's assigned talents. */
export const TALENT_MAIN_PER_ATTR_LIMIT = 300
export const TALENT_HIDDEN_PER_ATTR_LIMIT = 5

/** Section 4 per-person budgets by number of assigned talents. */
export const TALENT_MAIN_BUDGETS: Readonly<Record<number, number>> = {
  1: 300,
  2: 420,
  3: 500,
  4: 600,
}
export const TALENT_HIDDEN_BUDGETS: Readonly<Record<number, number>> = {
  1: 5,
  2: 7,
  3: 9,
  4: 10,
}

const GK_ATTR_SET = new Set<string>(GK_ATTRIBUTES)
const OUTFIELD_COST_KEYS = costAttrs(false)
const OUTFIELD_MAIN_KEYS = mainAttrsFor(false)
const OUTFIELD_MAIN_KEY_SET = new Set<string>(OUTFIELD_MAIN_KEYS)
const OUTFIELD_HIDDEN_KEYS = OUTFIELD_COST_KEYS.filter((key) => !isMainAttr(key, false))
const OUTFIELD_HIDDEN_KEY_SET = new Set<string>(OUTFIELD_HIDDEN_KEYS)

type StarReference = { keeper: boolean; personalCaps: Attributes }
let cachedStarFloors: Record<number, number> | undefined

function isKeeper(player: Pick<Player, 'positions'>): boolean {
  return (player.positions?.GK ?? 0) > 0
}

function emptyReward(): TalentReward {
  return { main: {}, hidden: {} }
}

function isRewardEmpty(reward: TalentReward): boolean {
  return Object.keys(reward.main).length === 0 && Object.keys(reward.hidden).length === 0
}

function floorMain(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value + 1e-6)
}

function floorHidden(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value * 10 + 1e-6) / 10
}

function addDeltas(base: TalentDelta, extra: TalentDelta): TalentDelta {
  const out: TalentDelta = { ...base }
  for (const [key, value] of Object.entries(extra) as [AttrKey, number][]) {
    if (!(value > 0)) continue
    out[key] = (out[key] ?? 0) + value
  }
  return out
}

function scaleReward(reward: TalentReward, scale: number): TalentReward {
  const main: TalentDelta = {}
  const hidden: TalentDelta = {}
  for (const [key, value] of Object.entries(reward.main) as [AttrKey, number][]) {
    const amount = floorMain(value * scale)
    if (amount > 0) main[key] = amount
  }
  for (const [key, value] of Object.entries(reward.hidden) as [AttrKey, number][]) {
    const amount = floorHidden(value * scale)
    if (amount > 0) hidden[key] = amount
  }
  return { main, hidden }
}

function budgetForCount(count: number): { main: number; hidden: number } {
  if (!(count > 0)) return { main: 0, hidden: 0 }
  const tier = Math.min(4, Math.max(1, Math.floor(count)))
  return {
    main: TALENT_MAIN_BUDGETS[tier] ?? 0,
    hidden: TALENT_HIDDEN_BUDGETS[tier] ?? 0,
  }
}

/** Native (external-bonus-free) main personal ceiling used by the talent model. */
function nativeMainBaseOf(player: Player, key: AttrKey): number {
  const hard = attrHardLimit(key, false)
  const raw = player.ceilings?.[key]
  const personal = Number.isFinite(raw) && (raw as number) > 0
    ? Math.min(raw as number, hard)
    : hard
  const embedded = playerEmbeddedCeilingBonus(player, key, personal)
  return Math.min(MAIN_ATTR_MAX, Math.max(0, personal - embedded))
}

function personalHiddenBaseOf(player: Player): Partial<Record<AttrKey, number>> {
  const map = personalHiddenCeilingsOf(player)
  const out: Partial<Record<AttrKey, number>> = {}
  for (const key of OUTFIELD_HIDDEN_KEYS) {
    const value = map[key]
    out[key] = typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(HIDDEN_ATTR_HARD_MAX, value))
      : HIDDEN_ATTR_HARD_MAX
  }
  return out
}

function effectivePeakWithBonus(ceilings: Attributes, keeper: boolean, bonus: number): number {
  const attrs: Attributes = { ...ceilings }
  for (const key of costAttrs(keeper)) {
    const main = isMainAttr(key, keeper)
    const raised = attrs[key] + (main ? bonus : hiddenCeilingBonusFromMain(bonus))
    attrs[key] = Math.min(attrHardLimit(key, keeper), main ? raised : Math.round(raised * 10) / 10)
  }
  return Math.min(CA_MAX, caCeilingOf(attrs, keeper))
}

/** Reference-group lowest effective peaks for the 280+ preset star group. */
function starReferenceFloors(): Record<number, number> {
  if (cachedStarFloors) return cachedStarFloors
  const stars: StarReference[] = []
  for (const seed of PLAYER_SEEDS) {
    const player = createPlayerFromSeed(seed)
    const keeper = isKeeper(player)
    if (caOf(player.baseAttrs, keeper) < 280) continue
    const reference: Attributes = { ...player.ceilings }
    for (const key of costAttrs(keeper)) {
      if (!isMainAttr(key, keeper)) reference[key] = basePeakHiddenAttr(player, key)
    }
    const personalCaps = { ...reference, ...personalHiddenCeilingsOf(player) } as Attributes
    stars.push({ keeper, personalCaps })
  }
  const floors: Record<number, number> = {}
  for (const bonus of TALENT_BONUS_TIERS) {
    let lowest = Infinity
    for (const star of stars) {
      const peak = effectivePeakWithBonus(star.personalCaps, star.keeper, bonus)
      if (peak < lowest) lowest = peak
    }
    floors[bonus] = Number.isFinite(lowest) ? lowest : Number.POSITIVE_INFINITY
  }
  cachedStarFloors = floors
  return floors
}

function normalizeRewardEntry(entry: TalentReward | undefined): TalentReward {
  const main: TalentDelta = {}
  const hidden: TalentDelta = {}
  if (entry?.main) {
    for (const [key, value] of Object.entries(entry.main) as [AttrKey, number][]) {
      if (!OUTFIELD_MAIN_KEY_SET.has(key)) continue
      const amount = floorMain(value)
      if (amount > 0) main[key] = amount
    }
  }
  if (entry?.hidden) {
    for (const [key, value] of Object.entries(entry.hidden) as [AttrKey, number][]) {
      if (!OUTFIELD_HIDDEN_KEY_SET.has(key) || GK_ATTR_SET.has(key)) continue
      const amount = floorHidden(value)
      if (amount > 0) hidden[key] = amount
    }
  }
  return { main, hidden }
}

/**
 * Sequential pre-allocation of a player's assigned talent rewards:
 * applies per-count budgets, per-attribute cumulative caps, native main and
 * personal hidden ceilings, then clips each entry (both columns by one ratio)
 * so no peak crosses the reference lines, including bonus-tier comparisons.
 *
 * Always returns an array of the same length and order; entries with no
 * remaining room are returned with empty deltas. Goalkeepers are disabled.
 */
export function fitTalentRewards(player: Player, proposed: TalentReward[]): TalentReward[] {
  if (!Array.isArray(proposed) || proposed.length === 0) return []
  if (isKeeper(player)) return proposed.map(() => emptyReward())

  const budgets = budgetForCount(proposed.length)
  const mainBase: Partial<Record<AttrKey, number>> = {}
  const currentMainCeilings: Partial<Record<AttrKey, number>> = {}
  for (const key of OUTFIELD_MAIN_KEYS) {
    mainBase[key] = nativeMainBaseOf(player, key)
    const raw = player.ceilings?.[key]
    currentMainCeilings[key] = Number.isFinite(raw) && (raw as number) > 0
      ? Math.min(raw as number, MAIN_ATTR_HARD_MAX)
      : 0
  }
  const hiddenBase = personalHiddenBaseOf(player)
  const baseHiddenPeak: Partial<Record<AttrKey, number>> = {}
  for (const key of OUTFIELD_HIDDEN_KEYS) {
    baseHiddenPeak[key] = basePeakHiddenAttr(player, key)
  }
  const starFloors = starReferenceFloors()

  const isCompliant = (totalMain: TalentDelta, totalHidden: TalentDelta): boolean => {
    const baseCaps = {} as Attributes
    const personalCaps = {} as Attributes
    for (const key of OUTFIELD_COST_KEYS) {
      if (isMainAttr(key, false)) {
        const mainValue = (mainBase[key] ?? 0) + (totalMain[key] ?? 0)
        baseCaps[key] = mainValue
        personalCaps[key] = mainValue
      } else {
        baseCaps[key] = baseHiddenPeak[key] ?? 20
        const hiddenValue = Math.min(
          HIDDEN_ATTR_HARD_MAX,
          (hiddenBase[key] ?? HIDDEN_ATTR_HARD_MAX) + (totalHidden[key] ?? 0),
        )
        personalCaps[key] = hiddenValue
      }
    }
    if (caCeilingOf(baseCaps, false) > TALENT_BASE_CA_LIMIT + 1e-9) return false
    if (caCeilingOf(personalCaps, false) > TALENT_PERSONAL_CA_LIMIT + 1e-9) return false

    for (const bonus of TALENT_BONUS_TIERS) {
      const floor = starFloors[bonus]
      if (!Number.isFinite(floor)) continue
      const effective = {} as Attributes
      const hiddenBonus = hiddenCeilingBonusFromMain(bonus)
      for (const key of OUTFIELD_COST_KEYS) {
        if (isMainAttr(key, false)) {
          effective[key] = Math.min(attrHardLimit(key, false), personalCaps[key] + bonus)
        } else {
          const raised = Math.round((personalCaps[key] + hiddenBonus) * 10) / 10
          effective[key] = Math.min(attrHardLimit(key, false), raised)
        }
      }
      const peak = Math.min(CA_MAX, caCeilingOf(effective, false))
      if (peak > floor + 1e-9) return false
    }
    return true
  }

  if (!isCompliant({}, {})) return proposed.map(() => emptyReward())

  const usedMainAttr: TalentDelta = {}
  const usedHiddenAttr: TalentDelta = {}
  let usedMainTotal = 0
  let usedHiddenTotal = 0
  const results: TalentReward[] = []

  for (const rawEntry of proposed) {
    const desired = normalizeRewardEntry(rawEntry)
    if (isRewardEmpty(desired)) {
      results.push(emptyReward())
      continue
    }

    const entryMain: TalentDelta = {}
    let entryMainTotal = 0
    for (const [key, rawAmount] of Object.entries(desired.main) as [AttrKey, number][]) {
      const usedAttr = usedMainAttr[key] ?? 0
      const attrCapRoom = TALENT_MAIN_PER_ATTR_LIMIT - usedAttr
      const nativeRoom = MAIN_ATTR_MAX - (mainBase[key] ?? 0) - usedAttr
      const hardRoom = MAIN_ATTR_HARD_MAX - (currentMainCeilings[key] ?? 0) - usedAttr
      const totalRoom = budgets.main - usedMainTotal - entryMainTotal
      const room = Math.max(0, Math.min(attrCapRoom, nativeRoom, hardRoom, totalRoom))
      const amount = Math.min(rawAmount, floorMain(room))
      if (amount > 0) {
        entryMain[key] = amount
        entryMainTotal += amount
      }
    }

    const entryHidden: TalentDelta = {}
    let entryHiddenTotal = 0
    for (const [key, rawAmount] of Object.entries(desired.hidden) as [AttrKey, number][]) {
      const usedAttr = usedHiddenAttr[key] ?? 0
      const attrCapRoom = TALENT_HIDDEN_PER_ATTR_LIMIT - usedAttr
      const personalRoom = HIDDEN_ATTR_HARD_MAX - (hiddenBase[key] ?? HIDDEN_ATTR_HARD_MAX) - usedAttr
      const totalRoom = budgets.hidden - usedHiddenTotal - entryHiddenTotal
      const room = Math.max(0, Math.min(attrCapRoom, personalRoom, totalRoom))
      const amount = Math.min(rawAmount, floorHidden(room))
      if (amount > 0) {
        entryHidden[key] = amount
        entryHiddenTotal += amount
      }
    }

    const candidate: TalentReward = { main: entryMain, hidden: entryHidden }
    if (isRewardEmpty(candidate)) {
      results.push(emptyReward())
      continue
    }

    const candidateCompliant = (reward: TalentReward): boolean => isCompliant(
      addDeltas(usedMainAttr, reward.main),
      addDeltas(usedHiddenAttr, reward.hidden),
    )

    let accepted = candidate
    if (!candidateCompliant(candidate)) {
      let lo = 0
      let hi = 1
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2
        const trial = scaleReward(candidate, mid)
        if (isRewardEmpty(trial) || candidateCompliant(trial)) lo = mid
        else hi = mid
      }
      accepted = scaleReward(candidate, lo)
      if (!isRewardEmpty(accepted) && !candidateCompliant(accepted)) accepted = emptyReward()
    }

    if (!isRewardEmpty(accepted)) {
      for (const [key, value] of Object.entries(accepted.main) as [AttrKey, number][]) {
        usedMainAttr[key] = (usedMainAttr[key] ?? 0) + value
        usedMainTotal += value
      }
      for (const [key, value] of Object.entries(accepted.hidden) as [AttrKey, number][]) {
        usedHiddenAttr[key] = (usedHiddenAttr[key] ?? 0) + value
        usedHiddenTotal += value
      }
      results.push(accepted)
    } else {
      results.push(emptyReward())
    }
  }

  return results
}

/**
 * Applies an already-allocated talent grant to a player:
 * - main increments are added to the native main personal ceilings (never
 *   beyond 1500 native / 2000 hard and never swallowing embedded bonuses);
 * - hidden increments are recorded in talentGrants and materialised by
 *   personalHiddenCeilingsOf after the stable regional baseline;
 * - idempotent by grant id; goalkeepers are disabled.
 *
 * Returns true only when the grant was newly recorded.
 */
export function applyTalentGrant(player: Player, grant: TalentGrant): boolean {
  if (!player || !grant) return false
  if (isKeeper(player)) return false
  const existing = player.talentGrants ?? []
  if (typeof grant.id === 'string' && existing.some((item) => item.id === grant.id)) return false

  const appliedMain: TalentDelta = {}
  const recordedMain: TalentDelta = {}
  if (grant.main) {
    for (const [key, value] of Object.entries(grant.main) as [AttrKey, number][]) {
      if (!OUTFIELD_MAIN_KEY_SET.has(key)) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      const raw = player.ceilings?.[key]
      const current = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0
      const clampedCurrent = Math.min(current, MAIN_ATTR_HARD_MAX)
      const embedded = current > 0 ? playerEmbeddedCeilingBonus(player, key, clampedCurrent) : 0
      const nativeBase = current > 0 ? Math.min(MAIN_ATTR_MAX, Math.max(0, clampedCurrent - embedded)) : 0
      const nextNative = Math.min(MAIN_ATTR_MAX, nativeBase + value)
      const target = Math.min(MAIN_ATTR_HARD_MAX, nextNative + embedded)
      if (target > current) {
        player.ceilings[key] = target
        const actual = target - current
        if (actual > 0) {
          appliedMain[key] = actual
          recordedMain[key] = actual
        }
      }
    }
  }

  const recordedHidden: TalentDelta = {}
  if (grant.hidden) {
    for (const [key, value] of Object.entries(grant.hidden) as [AttrKey, number][]) {
      if (!OUTFIELD_HIDDEN_KEY_SET.has(key) || GK_ATTR_SET.has(key)) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      const amount = floorHidden(value)
      if (amount > 0) recordedHidden[key] = amount
    }
  }

  if (isRewardEmpty({ main: recordedMain, hidden: recordedHidden })) return false

  const stored: TalentGrant = {
    ...grant,
    main: recordedMain,
    hidden: recordedHidden,
  }
  player.talentGrants = [...existing, stored]
  return Object.keys(appliedMain).length > 0 || Object.keys(recordedHidden).length > 0
}
