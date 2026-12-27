import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'
import { FILLER_POSITIONS, FREE_MARKET_LOW_CA_THRESHOLD, FREE_MARKET_MIN_DAILY_FRESH, FREE_MARKET_POSITION_FLOORS, FREE_MARKET_TARGET, MARKET_RANDOM_CA_MAX, MARKET_RANDOM_CA_MIN, MARKET_RANDOM_CA_RARE_MAX, marketDayOf, refreshFreeMarket, refreshLocalFreeMarket } from '../src/game/free-market.ts'
import { mainDetailedPosition } from '../src/game/detailed-positions.ts'
import { caOf } from '../src/game/ca.ts'
import { isOnMarketToday, marketDayOfMonth } from '../src/game/market-window.ts'
import { buyFreeAgent } from '../src/game/market.ts'
import { DAY_MS, freeMarketDayIndex, nextFreeMarketRefreshAt } from '../src/game/calendar.ts'
import { economyOf } from '../src/game/economy.ts'
import { createWorldGame } from '../src/game/world.ts'
import type { Player } from '../src/game/types.ts'

const visibleCount = (pool: Player[], anchor: Parameters<typeof isOnMarketToday>[0], now: number) => pool.filter((player) => isOnMarketToday(anchor, player, now)).length

describe('自由市场每日补充', () => {
  it('先算当天挂牌的球星，不足 200 人用随机球员补满；球星都留着', () => {
    const game = createWorldGame(3101)
    const now = game.world!.calendarStartAt! + 3 * DAY_MS + 1000
    const stars = [...game.freeStars]
    const { pool, changed } = refreshFreeMarket({ pool: stars, anchor: game, now, seed: game.seed })
    expect(changed).toBe(true)
    // The daily rotation is date-dependent. Only a position shortfall can exceed the target.
    const visible = pool.filter(p => isOnMarketToday(game, p, now))
    const initial = visible.slice(0, FREE_MARKET_TARGET)
    const topUps = Object.entries(FREE_MARKET_POSITION_FLOORS).reduce((sum, [pos, minimum]) =>
      sum + Math.max(0, minimum - initial.filter(p => mainDetailedPosition(p) === pos).length), 0)
    expect(visible.length).toBe(FREE_MARKET_TARGET + topUps)
    for (const star of stars) expect(pool).toContain(star)
    const fillers = pool.filter((player) => player.marketDay !== undefined)
    expect(fillers.every((player) => player.marketDay === marketDayOf(game, now) && !player.starKey)).toBe(true)
    expect(new Set(pool.map((player) => player.id)).size).toBe(pool.length)
  })

  it('市场随机补充球员的基础 CA 落在 200-230 区间，并偶尔出现 230-240 的高潜球员', () => {
    const game = createWorldGame(3110)
    const cas: number[] = []
    for (let day = 1; day <= 4; day++) {
      const now = game.world!.calendarStartAt! + day * DAY_MS + 1000
      const { pool } = refreshFreeMarket({ pool: [], anchor: game, now, seed: game.seed + day })
      for (const player of pool) {
        if (player.marketDay === undefined) continue
        const isGk = player.positions.GK > 0
        const ca = caOf(player.attrs, isGk)
        const baseCa = caOf(player.baseAttrs ?? player.attrs, isGk)
        expect(ca).toBeGreaterThanOrEqual(MARKET_RANDOM_CA_MIN - 0.5)
        expect(ca).toBeLessThanOrEqual(MARKET_RANDOM_CA_RARE_MAX + 0.5)
        expect(Math.abs(ca - baseCa)).toBeLessThan(0.2)
        expect(player.pa).toBeGreaterThanOrEqual(ca)
        cas.push(ca)
      }
    }
    const normalBand = cas.filter((ca) => ca >= MARKET_RANDOM_CA_MIN - 0.5 && ca <= MARKET_RANDOM_CA_MAX + 0.5)
    const rareBand = cas.filter((ca) => ca > MARKET_RANDOM_CA_MAX + 0.2 && ca <= MARKET_RANDOM_CA_RARE_MAX + 0.5)
    expect(normalBand.length / cas.length).toBeGreaterThan(0.85)
    expect(rareBand.length).toBeGreaterThan(0)
    expect(rareBand.length / cas.length).toBeLessThan(0.15)
  })

  it('第二天没人买的随机球员销毁、换一批新的，名单不会越滚越大；正在竞拍的先留着', () => {
    const game = createWorldGame(3102)
    const start = game.world!.calendarStartAt! + 1000
    let pool = refreshFreeMarket({ pool: [...game.freeStars], anchor: game, now: start, seed: game.seed }).pool
    const dayOne = pool.filter((player) => player.marketDay !== undefined)
    const kept = dayOne[0]
    const sizes: number[] = []
    for (let day = 1; day <= 6; day++) {
      const now = start + day * DAY_MS
      pool = refreshFreeMarket({ pool, anchor: game, now, seed: game.seed, busy: (id) => id === kept.id }).pool
      expect(visibleCount(pool, game, now)).toBeGreaterThanOrEqual(FREE_MARKET_TARGET)
      sizes.push(pool.length)
    }
    // 前一天的补充球员都没了，只剩还在竞拍的那一个
    expect(pool.some((player) => player.id === kept.id)).toBe(true)
    expect(dayOne.filter((player) => pool.some((item) => item.id === player.id))).toHaveLength(1)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(game.freeStars.length + FREE_MARKET_TARGET + 1)
  })

  it('同一天、同一个世界补出来的人完全一样', () => {
    const game = createWorldGame(3103)
    const now = game.world!.calendarStartAt! + 5 * DAY_MS
    const a = refreshFreeMarket({ pool: [...game.freeStars], anchor: game, now, seed: game.seed }).pool.map((player) => [player.id, player.name])
    const b = refreshFreeMarket({ pool: [...game.freeStars], anchor: game, now, seed: game.seed }).pool.map((player) => [player.id, player.name])
    expect(a).toEqual(b)
  })

  it('签下的补充球员成了正式球员，第二天不会被销毁', () => {
    const game = createWorldGame(3104)
    game.freeStars = []
    const now = Date.now()
    expect(refreshLocalFreeMarket(game, now)).toBe(true)
    // 同一天只补一次
    expect(refreshLocalFreeMarket(game, now + 1000)).toBe(false)
    economyOf(game).balance = 100_000_000
    game.season.round = 1
    const filler = game.freeStars.find((player) => player.marketDay !== undefined)!
    expect(buyFreeAgent(game, filler.id).ok).toBe(true)
    const signed = game.roster.find((player) => player.id === filler.id)!
    expect(signed.marketDay).toBeUndefined()
    refreshLocalFreeMarket(game, now + 2 * DAY_MS)
    expect(game.roster.some((player) => player.id === filler.id)).toBe(true)
    expect(game.freeStars.some((player) => player.marketDay !== undefined && player.marketDay < marketDayOf(game, now + 2 * DAY_MS))).toBe(false)
  })

  it('联机账号的存档不在本地补（由服务器补）', () => {
    const game = createWorldGame(3105)
    game.shared = true
    const before = game.freeStars.length
    expect(refreshLocalFreeMarket(game, Date.now())).toBe(false)
    expect(game.freeStars).toHaveLength(before)
  })
})

const servers: AppServer[] = [], dirs: string[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('联机：全服自由市场每天补到 200 人', () => {
  it('市场接口能看到 200 人，其中有便宜的随机球员', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-free-market-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const market = await (await fetch(`${base}/api/market`)).json() as { pool: Player[] }
    expect(market.pool.length).toBeGreaterThanOrEqual(FREE_MARKET_TARGET)
    const fillers = market.pool.filter((player) => player.marketDay !== undefined)
    expect(fillers.length).toBeGreaterThan(0)
    expect(fillers.every((player) => {
      const ca = caOf(player.attrs, player.positions.GK > 0)
      return ca >= MARKET_RANDOM_CA_MIN - 0.5 && ca <= MARKET_RANDOM_CA_RARE_MAX + 0.5
    })).toBe(true)
  })

  it('存量旧版自由市场重启时自动把当天低 CA 随机人刷新为 200-240，且保留真实球星', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-free-market-upgrade-'))
    dirs.push(dataDir)
    const app1 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    app1.close()
    // 模拟旧版自由市场存档：移除 marketRandomCaVersion，并把今天的随机人压低到 ~185 CA
    const raw = readStoredWorld<any>(dataDir)
    delete raw.marketRandomCaVersion
    const originalStars = raw.freeStars.filter((p: Player) => p.marketDay === undefined).map((p: Player) => p.id)
    for (const p of raw.freeStars) {
      if (p.marketDay !== undefined) {
        for (const k of Object.keys(p.attrs)) p.attrs[k] = Math.round(p.attrs[k] * 0.85 * 10) / 10
        p.baseAttrs = { ...p.attrs }
      }
    }
    writeStoredWorld(dataDir, raw)

    const app2 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`
    const market = await (await fetch(`${base}/api/market`)).json() as { pool: Player[] }
    const fillers = market.pool.filter((p) => p.marketDay !== undefined)
    expect(fillers.length).toBeGreaterThan(0)
    expect(fillers.every((p) => {
      const ca = caOf(p.attrs, p.positions.GK > 0)
      return ca >= MARKET_RANDOM_CA_MIN - 0.2 && ca <= MARKET_RANDOM_CA_RARE_MAX + 0.2
    })).toBe(true)
    const upgradedWorld = readStoredWorld<any>(dataDir)
    expect(upgradedWorld.marketRandomCaVersion).toBe(2)
    const afterStars = upgradedWorld.freeStars.filter((p: Player) => p.marketDay === undefined).map((p: Player) => p.id)
    expect(afterStars).toEqual(originalStars)
  })

  it('提高每日补充中边后卫与边前卫占比；即便超编池已满 200 人也保底补齐', () => {
    const fbShare = FILLER_POSITIONS.filter((pos) => pos === 'LB' || pos === 'RB').length / FILLER_POSITIONS.length
    const wmShare = FILLER_POSITIONS.filter((pos) => pos === 'LMF' || pos === 'RMF').length / FILLER_POSITIONS.length
    expect(fbShare).toBeGreaterThanOrEqual(0.4)
    expect(wmShare).toBeGreaterThanOrEqual(0.16)

    const game = createWorldGame(3115)
    const now = game.world!.calendarStartAt! + 3 * DAY_MS + 1000
    const bloatedPool = Array.from({ length: 240 }, (_, i) => {
      const p = structuredClone(game.freeStars[i % game.freeStars.length])
      p.id = `released-gk-${i}`
      p.name = `冗员${i}`
      p.enName = `Spare ${i}`
      p.releasedToMarket = true
      p.positions = { GK: 95, CB: 0, W: 0, CM: 0, ST: 0 }
      p.detailedPositions = { GK: 95 }
      p.positionProfile = { version: 2, primary: 'GK', floors: { GK: 95 } }
      return p
    })
    const { pool, changed } = refreshFreeMarket({ pool: bloatedPool, anchor: game, now, seed: game.seed })
    expect(changed).toBe(true)
    for (const pos of ['LB', 'RB', 'LMF', 'RMF'] as const) {
      const count = pool.filter((p) => mainDetailedPosition(p) === pos).length
      expect(count).toBeGreaterThanOrEqual(FREE_MARKET_POSITION_FLOORS[pos]!)
    }
  })

  it('已到当天的存量自由市场升级 marketPositionBalanceVersion 后会立即补齐边后卫与边前卫', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-market-pos-balance-'))
    dirs.push(dataDir)
    const app1 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    app1.close()
    const raw = readStoredWorld<any>(dataDir)
    delete raw.marketPositionBalanceVersion
    raw.freeStars = raw.freeStars.filter((p: Player) => !['LB', 'RB', 'LMF', 'RMF'].includes(mainDetailedPosition(p) ?? ''))
    writeStoredWorld(dataDir, raw)

    const app2 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`
    const market = await (await fetch(`${base}/api/market`)).json() as { pool: Player[] }
    for (const pos of ['LB', 'RB', 'LMF', 'RMF'] as const) {
      expect(market.pool.filter((p) => mainDetailedPosition(p) === pos).length).toBeGreaterThanOrEqual(FREE_MARKET_POSITION_FLOORS[pos]!)
    }
    expect(readStoredWorld<any>(dataDir).marketPositionBalanceVersion).toBe(1)
  })

  it('自由市场每天北京时间 22:30 刷新，22:29 不刷新，00:00 不重复刷新（含球星轮换与联机池）', async () => {
    // 2026-12-04 北京时间 22:29:59.999 = UTC 14:29:59.999
    const before2230 = Date.UTC(2026, 11, 4, 14, 29, 59, 999)
    const at2230 = Date.UTC(2026, 11, 4, 14, 30, 0, 0)
    const afterMidnight = Date.UTC(2026, 11, 4, 16, 0, 1, 0) // 北京时间 12-05 00:00:01
    const nextBefore2230 = Date.UTC(2026, 11, 5, 14, 29, 59, 0)
    const nextAt2230 = Date.UTC(2026, 11, 5, 14, 30, 0, 0)

    expect(freeMarketDayIndex(at2230)).toBe(freeMarketDayIndex(before2230) + 1)
    expect(freeMarketDayIndex(afterMidnight)).toBe(freeMarketDayIndex(at2230))
    expect(freeMarketDayIndex(nextBefore2230)).toBe(freeMarketDayIndex(at2230))
    expect(freeMarketDayIndex(nextAt2230)).toBe(freeMarketDayIndex(at2230) + 1)
    expect(nextFreeMarketRefreshAt(before2230)).toBe(at2230)
    expect(nextFreeMarketRefreshAt(at2230)).toBe(nextAt2230)
    expect(nextFreeMarketRefreshAt(afterMidnight)).toBe(nextAt2230)

    const game = createWorldGame(3199)
    expect(marketDayOfMonth(game, at2230)).toBe((marketDayOfMonth(game, before2230) % 28) + 1)
    expect(marketDayOfMonth(game, afterMidnight)).toBe(marketDayOfMonth(game, at2230))

    // 联机服务：22:29 不换批，22:30 刷新出新一批随机球员，00:00 保持 22:30 批次不变
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-market-2230-'))
    dirs.push(dataDir)
    let clock = Date.UTC(2026, 11, 4, 14, 0, 0, 0) // 北京时间 22:00
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const fetchFillerIds = async () => {
      const m = await (await fetch(`${base}/api/market`)).json() as { pool: Player[] }
      return m.pool.filter((p) => p.marketDay !== undefined).map((p) => p.id).sort()
    }

    const at2200 = await fetchFillerIds()
    clock = before2230
    expect(await fetchFillerIds()).toEqual(at2200)

    clock = at2230
    const refreshed2230 = await fetchFillerIds()
    expect(refreshed2230).not.toEqual(at2200)

    clock = afterMidnight
    expect(await fetchFillerIds()).toEqual(refreshed2230)

    clock = nextAt2230
    expect(await fetchFillerIds()).not.toEqual(refreshed2230)
  })

  it('存量池满编且位置下限均满足时，每天仍保底投放新随机自由球员，同时精简非 16–19 岁低 CA 冗员使该区间约 75% 为小妖', async () => {
    const game = createWorldGame(3121)
    const now = game.world!.calendarStartAt! + 4 * DAY_MS + 1000
    const day = marketDayOf(game, now)
    // 构造 300 名 16–19 岁低 CA 存量小妖 + 600 名非 16–19 岁低 CA 滞销成年球员
    const makeLegacy = (i: number, age: number): Player => {
      const pos = FILLER_POSITIONS[i % FILLER_POSITIONS.length]
      const p = structuredClone(game.freeStars[i % game.freeStars.length])
      p.id = `legacy-${age}-${i}`
      p.name = `存量${age}_${i}`
      p.enName = `Legacy ${age} ${i}`
      delete p.starKey
      delete p.marketDay
      p.releasedToMarket = true
      p.age = age
      p.positions = { GK: pos === 'GK' ? 90 : 0, CB: pos === 'CB' ? 90 : 0, W: ['LB', 'RB', 'LMF', 'RMF', 'LWF', 'RWF'].includes(pos) ? 90 : 0, CM: ['DMF', 'CMF', 'AMF'].includes(pos) ? 90 : 0, ST: ['CF', 'SS'].includes(pos) ? 90 : 0 }
      p.basePositions = { ...p.positions }
      p.detailedPositions = { [pos]: 90 }
      p.positionProfile = { version: 2, primary: pos, floors: { [pos]: 90 } }
      for (const k of Object.keys(p.attrs)) p.attrs[k as keyof Player['attrs']] = Math.min(p.attrs[k as keyof Player['attrs']], 180)
      p.baseAttrs = { ...p.attrs }
      return p
    }
    const crowdedPool: Player[] = [
      ...Array.from({ length: 240 }, (_, i) => makeLegacy(i, 17 + (i % 3))),
      ...Array.from({ length: 600 }, (_, i) => makeLegacy(i + 240, 24 + (i % 5))),
    ]
    const first = refreshFreeMarket({ pool: crowdedPool, anchor: game, now, seed: game.seed })
    expect(first.changed).toBe(true)
    const freshToday = first.pool.filter((p) => p.marketDay === day)
    expect(freshToday.length).toBeGreaterThanOrEqual(FREE_MARKET_MIN_DAILY_FRESH)
    const lowCaNonStars = first.pool.filter((p) => !p.starKey && caOf(p.baseAttrs ?? p.attrs, (p.basePositions?.GK ?? p.positions.GK) > 0) <= FREE_MARKET_LOW_CA_THRESHOLD)
    const lowCaU19 = lowCaNonStars.filter((p) => (p.age ?? 24) >= 16 && (p.age ?? 24) <= 19)
    expect(lowCaU19.length / lowCaNonStars.length).toBeGreaterThanOrEqual(0.74)
    expect(first.pool.length).toBeLessThan(crowdedPool.length * 0.6)

    // 联机 S7 存量服升级 marketStagnantPruneVersion 后，保留当日已投放新秀（含值得跟踪）同时精简滞销低 CA 成年冗员
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-market-daily-fresh-'))
    dirs.push(dataDir)
    const app1 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    app1.close()
    const raw = readStoredWorld<any>(dataDir)
    raw.world.seasonIndex = 7
    const watchedToday = makeLegacy(999, 17)
    watchedToday.id = `fa${raw.freeMarketDay}-0-watch`
    watchedToday.marketDay = raw.freeMarketDay
    watchedToday.talentWatch = true
    raw.freeStars = [...crowdedPool, watchedToday]
    delete raw.marketStagnantPruneVersion
    writeStoredWorld(dataDir, raw)

    const app2 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`
    const market = await (await fetch(`${base}/api/market`)).json() as { pool: Player[] }
    expect(market.pool.some((p) => p.id === watchedToday.id && p.talentWatch === true)).toBe(true)
    expect(market.pool.filter((p) => p.marketDay !== undefined).length).toBeGreaterThanOrEqual(FREE_MARKET_MIN_DAILY_FRESH)
    const onlineLowNonStars = market.pool.filter((p) => !p.starKey && caOf(p.baseAttrs ?? p.attrs, (p.basePositions?.GK ?? p.positions.GK) > 0) <= FREE_MARKET_LOW_CA_THRESHOLD)
    const onlineLowU19 = onlineLowNonStars.filter((p) => (p.age ?? 24) >= 16 && (p.age ?? 24) <= 19)
    expect(onlineLowU19.length / onlineLowNonStars.length).toBeGreaterThanOrEqual(0.74)
    const stored = readStoredWorld<any>(dataDir)
    expect(stored.marketStagnantPruneVersion).toBe(1)
  })
})
