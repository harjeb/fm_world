import { describe, expect, it } from 'vitest'
import {
  CHEMISTRY_EXPIRY_DAYS,
  CHEMISTRY_MAX_ACTIVE_BONDS,
  CHEMISTRY_SINGLE_TRIGGER_MAX_PCT,
  buildChemistryPlayerIndex,
  chemistryForPlayers,
  chemistryForPlayersFromIndex,
  chemistryKey,
  chemistryOf,
  chemistrySnapshot,
  chemistryTierLabel,
  hasExpiredChemistry,
  mergeChemistryTraining,
  migrateChemistryCurve,
  pruneChemistry,
  recordMatchChemistry,
  recordTrainingChemistry,
  rolePairVariants,
  selectActiveChemistryBonds,
  sumMatchingBondPct,
  toggleChemistryLock,
} from '../src/game/chemistry.ts'
import { ROLES } from '../src/game/data/roles.ts'
import { GAME_DAY_MS } from '../src/game/calendar.ts'
import type { Chemistry, PlayerMatchStats, RoleId } from '../src/game/types.ts'

const now = Date.UTC(2026, 10, 10)
const stat = (id: string, side: 'home' | 'away', from: number, to: number) => ({ sourceId: id, side, onMinute: from, offMinute: to } as PlayerMatchStats)

describe('teammate chemistry', () => {
  it('grows only for actual overlapping teammates, with one symmetric record', () => {
    const owner: { chemistry?: Chemistry } = {}
    recordMatchChemistry(owner, [stat('a', 'home', 0, 45), stat('b', 'home', 45, 90), stat('c', 'home', 0, 90), stat('d', 'away', 0, 90)], now)
    expect(Object.keys(owner.chemistry!)).toHaveLength(2)
    expect(owner.chemistry![chemistryKey('a', 'c')].minutes).toBe(45)
    expect(owner.chemistry![chemistryKey('a', 'b')]).toBeUndefined()
    expect(chemistryOf(owner.chemistry, 'c', 'a', now)).toBeCloseTo(chemistryOf(owner.chemistry, 'a', 'c', now))
    expect(chemistryOf(owner.chemistry, 'a', 'c', now)).toBeGreaterThan(0)
  })

  it('starts around 1.4 points for a full match and has diminishing growth', () => {
    const owner: { chemistry?: Chemistry } = {}
    const stats = [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)]
    recordMatchChemistry(owner, stats, now)
    const first = chemistryOf(owner.chemistry, 'a', 'b', now)
    recordMatchChemistry(owner, stats, now + GAME_DAY_MS)
    expect(first).toBeCloseTo(1.4, 2)
    expect(chemistryOf(owner.chemistry, 'a', 'b', now + GAME_DAY_MS) - first).toBeLessThan(first)
  })

  it('expires strictly after 180 game days and starts fresh on reunion', () => {
    const owner: { chemistry?: Chemistry } = {}
    const stats = [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)]
    recordMatchChemistry(owner, stats, now)
    const cutoff = now + CHEMISTRY_EXPIRY_DAYS * GAME_DAY_MS
    expect(pruneChemistry(owner.chemistry, cutoff)).toBe(false)
    expect(chemistryOf(owner.chemistry, 'a', 'b', cutoff + 1)).toBe(0)
    expect(chemistrySnapshot(owner.chemistry, ['a', 'b'], cutoff + 1)).toEqual({})
    expect(pruneChemistry(owner.chemistry, cutoff + 1)).toBe(true)
    recordMatchChemistry(owner, stats, cutoff + 1)
    expect(owner.chemistry![chemistryKey('a', 'b')].minutes).toBe(90)
  })

  it('caps daily training, refreshes cooperation, and resumes growth the next day', () => {
    const owner: { chemistry?: Chemistry } = {}
    for (let i = 0; i < 20; i++) recordTrainingChemistry(owner, [['a', 'b'], ['b', 'a'], ['a', 'a']], now)
    const pair = owner.chemistry![chemistryKey('a', 'b')]
    expect(pair.training).toBe(2)
    expect(Object.keys(owner.chemistry!)).toHaveLength(1)
    recordTrainingChemistry(owner, [['a', 'b']], now + GAME_DAY_MS)
    expect(pair.training).toBe(2.5)
    expect(pair.lastAt).toBe(now + GAME_DAY_MS)
  })

  it('keeps snapshots limited to the squad and historical account data limited to owned players', () => {
    const owner: { chemistry?: Chemistry } = {}
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90), stat('c', 'away', 0, 90), stat('d', 'away', 0, 90)], now)
    expect(Object.keys(chemistrySnapshot(owner.chemistry, ['a', 'b', 'new'], now))).toEqual([chemistryKey('a', 'b')])
    expect(Object.keys(chemistryForPlayers(owner.chemistry, new Set(['a']), now))).toEqual([chemistryKey('a', 'b')])
  })

  it('merges training once without accepting client match minutes or unrelated relationships', () => {
    const owner: { chemistry?: Chemistry } = {}
    const client: { chemistry?: Chemistry } = {}
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)], now)
    recordTrainingChemistry(client, [['a', 'b'], ['a', 'c']], now)
    client.chemistry![chemistryKey('a', 'b')].minutes = 99999
    mergeChemistryTraining(owner, client.chemistry, new Set(['a', 'b']), now)
    mergeChemistryTraining(owner, client.chemistry, new Set(['a', 'b']), now)
    expect(owner.chemistry![chemistryKey('a', 'b')]).toMatchObject({ minutes: 90, training: 0.5 })
    expect(owner.chemistry![chemistryKey('a', 'c')]).toBeUndefined()
  })

  it('returns accurate change flags from mergeChemistryTraining and respects prune: false', () => {
    const owner: { chemistry?: Chemistry } = {}
    const freshAt = now - 1000
    const expiredAt = freshAt - CHEMISTRY_EXPIRY_DAYS * GAME_DAY_MS - 10
    recordMatchChemistry(owner, [stat('x', 'home', 0, 90), stat('y', 'home', 0, 90)], expiredAt)
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)], expiredAt)

    const client: { chemistry?: Chemistry } = {}
    recordTrainingChemistry(client, [['a', 'b']], freshAt)
    expect(mergeChemistryTraining(owner, client.chemistry, new Set(['a', 'b']), freshAt, GAME_DAY_MS, { prune: false })).toBe(true)
    // Unrelated expired pair ('x', 'y') stays untouched when prune: false; expired target ('a', 'b') was reset and updated.
    expect(owner.chemistry![chemistryKey('x', 'y')]).toBeDefined()
    expect(owner.chemistry![chemistryKey('a', 'b')]).toMatchObject({ minutes: 0, training: 0.5 })

    // Repeating with the same or lower training is a no-op.
    expect(mergeChemistryTraining(owner, client.chemistry, new Set(['a', 'b']), freshAt, GAME_DAY_MS, { prune: false })).toBe(false)
    expect(mergeChemistryTraining(owner, undefined, new Set(['a', 'b']), freshAt, GAME_DAY_MS, { prune: false })).toBe(false)
  })

  it('indexes player chemistry identically to chemistryForPlayers without duplicates or expired pairs', () => {
    const owner: { chemistry?: Chemistry } = {}
    const expiredAt = now - CHEMISTRY_EXPIRY_DAYS * GAME_DAY_MS - 10
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)], now)
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('c', 'home', 0, 90)], now)
    recordMatchChemistry(owner, [stat('d', 'home', 0, 90), stat('e', 'home', 0, 90)], expiredAt)

    const index = buildChemistryPlayerIndex(owner.chemistry)
    const ids = new Set(['a', 'b', 'd'])
    expect(chemistryForPlayersFromIndex(index, ids, now)).toEqual(chemistryForPlayers(owner.chemistry, ids, now))
    expect(Object.keys(chemistryForPlayersFromIndex(index, ids, now))).toEqual([chemistryKey('a', 'b'), chemistryKey('a', 'c')])
  })

  it('detects expired chemistry strictly after the expiry cutoff', () => {
    const owner: { chemistry?: Chemistry } = {}
    recordMatchChemistry(owner, [stat('a', 'home', 0, 90), stat('b', 'home', 0, 90)], now)
    const cutoff = now + CHEMISTRY_EXPIRY_DAYS * GAME_DAY_MS
    expect(hasExpiredChemistry(owner.chemistry, cutoff)).toBe(false)
    expect(hasExpiredChemistry(owner.chemistry, cutoff + 1)).toBe(true)
    expect(hasExpiredChemistry(undefined, cutoff + 1)).toBe(false)
  })

  it('reaches exact 100 chemistry and matches 50/80/100 tier labels', () => {
    expect(chemistryTierLabel(49.9)).toBeUndefined()
    expect(chemistryTierLabel(50)).toBe('默契搭档')
    expect(chemistryTierLabel(80)).toBe('黄金搭档')
    expect(chemistryTierLabel(100)).toBe('灵魂搭档')

    const owner: { chemistry?: Chemistry } = {}
    // 5 个赛季（193 场 × 60 分钟）打满 100
    for (let i = 0; i < 193; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 60), role: 'ss_shadow' },
        { ...stat('b', 'home', 0, 60), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS)
    }
    expect(chemistryOf(owner.chemistry, 'a', 'b', now + 193 * GAME_DAY_MS)).toBe(100)
    const bond = owner.chemistry![chemistryKey('a', 'b')].bond!
    expect(bond.tier).toBe(3)
    expect(bond.pct).toBeGreaterThanOrEqual(6.0)
    expect(bond.pct).toBeLessThanOrEqual(13.0)
    expect(Math.round(bond.pct * 10) / 10).toBe(bond.pct)
  })

  it('provides 4 distinct variants for every 22x22 RoleId small-category pair and rolls per pair on >=50% acquisition', () => {
    const allRoles = Object.keys(ROLES) as RoleId[]
    expect(allRoles).toHaveLength(21)
    for (const r1 of allRoles) {
      for (const r2 of allRoles) {
        const variants = rolePairVariants(r1, r2)
        expect(variants).toHaveLength(4)
        expect(new Set(variants.map(v => v.id)).size).toBe(4)
      }
    }

    // 同一职责组合（A=游弋影锋，B 和 C 同为防守中场）在首次达 50% 时各自随机抽不同流派与不同 1 位小数百分比
    const owner: { chemistry?: Chemistry } = {}
    const seqB = [0.05, 0.25, 0.5, 0.7] // 抽第 0 种流派，三档递增
    const seqC = [0.65, 0.85, 0.4, 0.9] // 抽第 2 种流派，三档递增
    let ib = 0, ic = 0
    const rngB = () => seqB[ib++ % seqB.length]
    const rngC = () => seqC[ic++ % seqC.length]

    // 30 场×90分钟（<50%）未觉醒
    for (let i = 0; i < 30; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 90), role: 'ss_shadow' },
        { ...stat('b', 'home', 0, 90), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS, GAME_DAY_MS, { rng: rngB })
    }
    expect(chemistryOf(owner.chemistry, 'a', 'b', now + 30 * GAME_DAY_MS)).toBeLessThan(50)
    expect(owner.chemistry![chemistryKey('a', 'b')].bond).toBeUndefined()

    // 跨过 50%：B 和 C 同为 cm_destroyer，但抽到不同流派且数值落在 [1.0, 3.0]
    for (let i = 30; i < 50; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 90), role: 'ss_shadow' },
        { ...stat('b', 'home', 0, 90), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS, GAME_DAY_MS, { rng: rngB })
    }
    for (let i = 0; i < 50; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 90), role: 'ss_shadow' },
        { ...stat('c', 'home', 0, 90), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS, GAME_DAY_MS, { rng: rngC })
    }
    const bondB1 = owner.chemistry![chemistryKey('a', 'b')].bond!
    const bondC1 = owner.chemistry![chemistryKey('a', 'c')].bond!
    expect(bondB1.tier).toBe(1)
    expect(bondC1.tier).toBe(1)
    expect(bondB1.variantId).not.toBe(bondC1.variantId)
    expect(bondB1.pct).toBeGreaterThanOrEqual(1.0)
    expect(bondB1.pct).toBeLessThanOrEqual(3.0)
    expect(bondC1.pct).toBeGreaterThanOrEqual(1.0)
    expect(bondC1.pct).toBeLessThanOrEqual(3.0)

    // 升至 80%（二阶）与 100%（三阶）：流派永久不变，百分比严格递增
    for (let i = 50; i < 95; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 90), role: 'ss_shadow' },
        { ...stat('b', 'home', 0, 90), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS, GAME_DAY_MS, { rng: rngB })
    }
    const bondB2 = owner.chemistry![chemistryKey('a', 'b')].bond!
    expect(bondB2.variantId).toBe(bondB1.variantId)
    expect(bondB2.tier).toBe(2)
    expect(bondB2.pct).toBeGreaterThanOrEqual(4.0)
    expect(bondB2.pct).toBeLessThanOrEqual(8.0)
    expect(bondB2.pct).toBeGreaterThan(bondB1.pct)

    for (let i = 95; i < 135; i++) {
      recordMatchChemistry(owner, [
        { ...stat('a', 'home', 0, 90), role: 'ss_shadow' },
        { ...stat('b', 'home', 0, 90), role: 'cm_destroyer' },
      ], now + i * GAME_DAY_MS, GAME_DAY_MS, { rng: rngB })
    }
    const bondB3 = owner.chemistry![chemistryKey('a', 'b')].bond!
    expect(bondB3.variantId).toBe(bondB1.variantId)
    expect(bondB3.effectId).toBe(bondB1.effectId)
    expect(bondB3.condition.length).toBeGreaterThan(0)
    expect(bondB3.tier).toBe(3)
    expect(bondB3.pct).toBeGreaterThanOrEqual(6.0)
    expect(bondB3.pct).toBeLessThanOrEqual(13.0)
    expect(bondB3.pct).toBeGreaterThan(bondB2.pct)
  })

  it('enforces max 3 manual locks, prioritizes locked partners, and caps single-trigger stack', () => {
    const holder: { chemistryLocks?: Record<string, string[]> } = {}
    expect(toggleChemistryLock(holder, 'a', 'p1')).toMatchObject({ ok: true, locked: true, count: 1 })
    expect(toggleChemistryLock(holder, 'a', 'p2')).toMatchObject({ ok: true, locked: true, count: 2 })
    expect(toggleChemistryLock(holder, 'a', 'p3')).toMatchObject({ ok: true, locked: true, count: 3 })
    expect(toggleChemistryLock(holder, 'a', 'p4')).toMatchObject({ ok: false, count: 3 })
    expect(toggleChemistryLock(holder, 'a', 'p2')).toMatchObject({ ok: true, locked: false, count: 2 })
    expect(toggleChemistryLock(holder, 'a', 'p4')).toMatchObject({ ok: true, locked: true, count: 3 })
    expect(holder.chemistryLocks!.a).toEqual(['p1', 'p3', 'p4'])

    const makeBond = (pct: number) => ({
      roles: ['ss_shadow', 'cm_destroyer'] as [RoleId, RoleId],
      variantId: 'v',
      effectId: 'through_feed' as const,
      label: '手术刀喂饼',
      condition: '直塞连线',
      desc: '穿透直塞与禁区终结',
      tier: 3 as const,
      pct,
    })
    const bonds = {
      [chemistryKey('a', 'p1')]: makeBond(9.0),
      [chemistryKey('a', 'p2')]: makeBond(12.5),
      [chemistryKey('a', 'p3')]: makeBond(8.5),
      [chemistryKey('a', 'p4')]: makeBond(7.0),
      [chemistryKey('a', 'p5')]: makeBond(13.0),
    }
    const active = selectActiveChemistryBonds('a', ['p1', 'p2', 'p3', 'p4', 'p5'], undefined, bonds, holder.chemistryLocks, chemistryKey)
    expect(active).toHaveLength(CHEMISTRY_MAX_ACTIVE_BONDS)
    // 锁定的 p1/p3/p4 优先于未锁定的高数值 p5/p2
    expect(active.map(x => x.partnerId)).toEqual(['p1', 'p3', 'p4'])
    // 3 条同类机制叠加（9.0 + 8.5 + 7.0 = 24.5%）受单次触发上限 20.0% 约束
    expect(sumMatchingBondPct(active, ['through_feed'])).toBe(CHEMISTRY_SINGLE_TRIGGER_MAX_PCT)
    expect(sumMatchingBondPct(active, ['aerial_wall'])).toBe(0)
  })

  it('losslessly converts legacy curve pairs to the 5-season curve while preserving real minutes', () => {
    const key = chemistryKey('a', 'b')
    const store: Chemistry = {
      [key]: { players: ['a', 'b'], minutes: 2700, training: 20, lastAt: now },
    }
    // 迁移前按旧曲线可读出精确值 ~75.97
    const before = chemistryOf(store, 'a', 'b', now)
    expect(before).toBeCloseTo(75.97, 1)

    // 迁移后默契百分比 1:1 保持不变、真实 minutes 不被篡改，且幂等
    expect(migrateChemistryCurve(store)).toBe(true)
    expect(migrateChemistryCurve(store)).toBe(false)
    expect(store[key].curveV).toBe(2)
    expect(store[key].minutes).toBe(2700)
    expect(store[key].minutesOffset).toBeGreaterThan(0)
    expect(chemistryOf(store, 'a', 'b', now)).toBeCloseTo(before, 2)

    // 迁移后再踢 60 分钟，沿新 5 赛季曲线平滑上涨且不会回退
    const owner = { chemistry: store }
    recordMatchChemistry(owner, [stat('a', 'home', 0, 60), stat('b', 'home', 0, 60)], now + GAME_DAY_MS)
    const after = chemistryOf(owner.chemistry, 'a', 'b', now + GAME_DAY_MS)
    expect(after).toBeGreaterThan(before)
    expect(after - before).toBeLessThan(1.0)
    expect(owner.chemistry[key].minutes).toBe(2760)
  })
})
