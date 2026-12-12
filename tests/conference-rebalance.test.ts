import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bestElevenRating } from '../src/game/club-rating.ts'
import {
  advanceSharedAccountSeason,
  advanceWorldSeason,
  buildOwnerlessTeams,
  computeWorldTable,
  CONFERENCE_REBALANCE_START_SEASON,
  createOwnerlessWorld,
  createWorldGame,
  createWorldGameFromWorld,
  expandWorldConference,
  hasDualD1,
  ownerlessWorldFromClub,
  promotionSpotCount,
  rebalanceTierConferences,
  worldForClub,
} from '../src/game/world.ts'
import { seasonEndAt } from '../src/game/calendar.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { AccountStore } from '../server/account-store.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'
import type { Player, PlayerCard, WorldState } from '../src/game/types.ts'

const servers: AppServer[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function finishAllDivisions(world: WorldState): void {
  const names = new Map(world.clubs.map((c) => [c.id, c.name]))
  for (const div of world.divisions) {
    for (const fx of div.fixtures) {
      fx.played = true
      fx.score = { home: 1, away: 0 }
    }
    div.table = computeWorldTable(div.clubIds!, div.fixtures, names)
    div.finished = true
    div.round = 38
    div.champion = div.table[0]?.teamId ?? null
  }
  const spots = promotionSpotCount(world)
  const d2Divs = world.divisions.filter((d) => d.tier === 'division2')
  const promoted: string[] = []
  for (let rank = 0; promoted.length < spots; rank++) {
    for (const div of d2Divs) {
      const id = div.table[rank]?.teamId
      if (id && promoted.length < spots) promoted.push(id)
    }
  }
  const d1Divs = world.divisions.filter((d) => d.tier === 'division1').sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  const d1Playoff = d1Divs.length >= 2
    ? {
        teams: [d1Divs[0].table[1].teamId, d1Divs[1].table[1].teamId] as [string, string],
        matches: [],
        winnerId: d1Divs[0].table[1].teamId,
        finished: true,
      }
    : undefined
  world.promotionPlayoff = {
    seasonIndex: world.seasonIndex,
    teams: promoted,
    matches: [],
    promoted,
    finished: true,
    ...(d1Playoff ? { d1Playoff } : {}),
  }
}

function makeDualD1WorldAtSeason(seasonIndex: number, seed = 881): { world: WorldState; start: number } {
  const start = Date.UTC(2026, 10, 14, 14)
  const { world: s1 } = createOwnerlessWorld(seed, start)
  expandWorldConference(s1, seed)
  expandWorldConference(s1, seed)
  finishAllDivisions(s1)
  const repId = 'd2n_01'
  const g = createWorldGameFromWorld(s1, repId, seed, start, [], [])
  g.world = worldForClub(s1, repId)
  g.season = g.world.divisions.find((d) => d.clubIds?.includes('player'))!
  g.aiTeams = Object.values(buildOwnerlessTeams(s1, seed)).filter((t) => t.id !== repId)
  const res = advanceWorldSeason(g, seasonEndAt(start) + 1000, new Set(), false)
  expect(res.ok).toBe(true)
  const dual = ownerlessWorldFromClub(g.world!, repId)
  expect(hasDualD1(dual)).toBe(true)
  dual.seasonIndex = seasonIndex
  for (const div of dual.divisions) div.index = seasonIndex
  return { world: dual, start: dual.seasonStartedAt }
}

describe('S5+ 赛季按球队 CA 重排同级别多赛区', () => {
  it('bestElevenRating 取 1 门将 + 10 外场最强卡，不受临时换替补首发或卸卡影响', () => {
    const g = createWorldGame(7701)
    const baseBest = bestElevenRating(g.roster, [])
    expect(baseBest).toBeGreaterThan(0)

    const outfielders = g.roster.filter((p) => p.positions.GK === 0)
    const benchOut = outfielders.find((p) => !g.lineup.starters.some((s) => s.playerId === p.id)) ?? outfielders[0]
    const boostedAttrs = Object.fromEntries(
      Object.entries(benchOut.attrs).map(([k, v]) => [k, Math.min(2000, (v as number) * 1.35)]),
    ) as Player['attrs']
    const strongCard = {
      id: 'strong-card-1',
      playerId: benchOut.id,
      attrs: boostedAttrs,
      positions: benchOut.positions,
    } as unknown as PlayerCard

    // 即使最强卡放在板凳球员库存里且未装备，bestElevenRating 也会计入该卡真实战力
    const withStrongCard = bestElevenRating(g.roster, [strongCard])
    expect(withStrongCard).toBeGreaterThan(baseBest)

    // 弱卡不会拉低评分
    const weakAttrs = Object.fromEntries(
      Object.entries(benchOut.attrs).map(([k, v]) => [k, (v as number) * 0.5]),
    ) as Player['attrs']
    const weakCard = {
      id: 'weak-card-1',
      playerId: benchOut.id,
      attrs: weakAttrs,
      positions: benchOut.positions,
    } as unknown as PlayerCard
    expect(bestElevenRating(g.roster, [weakCard])).toBe(baseBest)
    expect(bestElevenRating(g.roster, [weakCard, strongCard])).toBe(withStrongCard)
  })

  it('rebalanceTierConferences 按 CA 降序蛇形平均分配（双区精英与四区先锋队数与名次和均完全均衡）', () => {
    const { world } = makeDualD1WorldAtSeason(5, 882)
    const d1Clubs = world.clubs.filter((c) => c.tier === 'division1')
    const d2Clubs = world.clubs.filter((c) => c.tier === 'division2')
    expect(d1Clubs.length).toBe(40)
    expect(d2Clubs.length).toBe(80)

    // 故意把全部高 CA 队堆在 d1-south 和 d2-north，制造严重失衡
    const ratings: Record<string, number> = {}
    d1Clubs.forEach((c, idx) => {
      c.conference = idx < 20 ? 'south' : 'north'
      ratings[c.id] = 10_000 - idx * 100
    })
    d2Clubs.forEach((c, idx) => {
      c.conference = idx < 20 ? 'north' : idx < 40 ? 'south' : idx < 60 ? 'zone3' : 'zone4'
      ratings[c.id] = 8_000 - idx * 50
    })

    expect(rebalanceTierConferences(world, 'division1', ['north', 'south'], ratings)).toBe(true)
    const d1North = d1Clubs.filter((c) => c.conference === 'north')
    const d1South = d1Clubs.filter((c) => c.conference === 'south')
    expect(d1North.length).toBe(20)
    expect(d1South.length).toBe(20)
    const sumCA = (list: typeof d1Clubs) => list.reduce((s, c) => s + ratings[c.id], 0)
    // 等差数列蛇形分配到 2 区（每区 20 队 = 10 对），两区 CA 总和数学上完全相等！
    expect(sumCA(d1North)).toBe(sumCA(d1South))
    // 顶部 4 队应呈蛇形：#1 -> north, #2 -> south, #3 -> south, #4 -> north
    expect(d1Clubs[0].conference).toBe('north')
    expect(d1Clubs[1].conference).toBe('south')
    expect(d1Clubs[2].conference).toBe('south')
    expect(d1Clubs[3].conference).toBe('north')

    expect(rebalanceTierConferences(world, 'division2', ['north', 'south', 'zone3', 'zone4'], ratings)).toBe(true)
    const d2ByConf = ['north', 'south', 'zone3', 'zone4'].map((conf) => d2Clubs.filter((c) => c.conference === conf))
    for (const group of d2ByConf) expect(group.length).toBe(20)
    const sums = d2ByConf.map(sumCA)
    expect(new Set(sums).size).toBe(1) // 4 区总 CA 完全一致
    // 前 8 队蛇形校验：0,1,2,3, 3,2,1,0
    expect(d2Clubs.slice(0, 8).map((c) => c.conference)).toEqual([
      'north', 'south', 'zone3', 'zone4',
      'zone4', 'zone3', 'south', 'north',
    ])
  })

  it('S4 换季进入 S5 以及 S5 进入 S6 均按 CA 重新均衡分组，S3 进入 S4 保持原有分区不重排', () => {
    expect(CONFERENCE_REBALANCE_START_SEASON).toBe(5)

    // --- S3 -> S4：不触发 CA 蛇形重排 ---
    const { world: s3 } = makeDualD1WorldAtSeason(3, 883)
    finishAllDivisions(s3)
    const s3D1Clubs = s3.clubs.filter((c) => c.tier === 'division1')
    const s3StayClubs = s3D1Clubs.filter((c) => {
      const div = s3.divisions.find((d) => d.clubIds?.includes(c.id))!
      const rank = div.table.findIndex((r) => r.teamId === c.id)
      return rank >= 2 && rank < div.table.length - 3
    })
    const beforeConfS3 = new Map(s3StayClubs.map((c) => [c.id, c.conference]))
    const repS3 = s3.clubs.find((c) => c.tier === 'division2')!.id
    const g3 = createWorldGameFromWorld(s3, repS3, 883, s3.seasonStartedAt, [], [])
    g3.world = worldForClub(s3, repS3)
    g3.season = g3.world.divisions.find((d) => d.clubIds?.includes('player'))!
    g3.aiTeams = Object.values(buildOwnerlessTeams(s3, 883)).filter((t) => t.id !== repS3)
    const skewedRatingsS3: Record<string, number> = {}
    s3D1Clubs.forEach((c, i) => { skewedRatingsS3[c.id] = c.conference === 'south' ? 9999 - i : 3000 - i })
    expect(advanceWorldSeason(g3, seasonEndAt(s3.seasonStartedAt) + 1000, new Set(), false, { clubRatingsById: skewedRatingsS3 }).ok).toBe(true)
    const s4 = ownerlessWorldFromClub(g3.world!, repS3)
    expect(s4.seasonIndex).toBe(4)
    for (const [id, conf] of beforeConfS3) {
      expect(s4.clubs.find((c) => c.id === id)?.conference).toBe(conf)
    }

    // --- S4 -> S5：按 CA 降序蛇形平均重排精英双区与先锋各区 ---
    finishAllDivisions(s4)
    const repS4 = s4.clubs.find((c) => c.tier === 'division2')!.id
    const g4 = createWorldGameFromWorld(s4, repS4, 883, s4.seasonStartedAt, [], [])
    g4.world = worldForClub(s4, repS4)
    g4.season = g4.world.divisions.find((d) => d.clubIds?.includes('player'))!
    g4.aiTeams = Object.values(buildOwnerlessTeams(s4, 883)).filter((t) => t.id !== repS4)
    const skewedRatingsS4: Record<string, number> = {}
    // 故意让所有豪强区（south）强队 CA 远高于群英区（north），验证 S5 开季后被均匀分到两区
    s4.clubs.forEach((c, i) => {
      if (c.tier === 'division1') skewedRatingsS4[c.id] = c.conference === 'south' ? 12_000 - i * 10 : 5_000 - i * 10
      else if (c.tier === 'division2') skewedRatingsS4[c.id] = c.conference === 'north' ? 9_000 - i * 10 : 4_000 - i * 10
      else skewedRatingsS4[c.id] = 15_000 - i * 10
    })
    expect(advanceWorldSeason(g4, seasonEndAt(s4.seasonStartedAt) + 1000, new Set(), false, { clubRatingsById: skewedRatingsS4 }).ok).toBe(true)
    const s5 = ownerlessWorldFromClub(g4.world!, repS4)
    expect(s5.seasonIndex).toBe(5)

    const s5D1North = s5.divisions.find((d) => d.divisionId === 'd1-north')!
    const s5D1South = s5.divisions.find((d) => d.divisionId === 'd1-south')!
    expect(s5D1North.clubIds!.length).toBe(20)
    expect(s5D1South.clubIds!.length).toBe(20)
    const avgOf = (ids: string[], map: Record<string, number>) => ids.reduce((s, id) => s + (map[id] ?? 0), 0) / ids.length
    // 此前豪强区与群英区相差 7000 CA，重排后两区均分 CA 差距应极小（< 5%）
    const d1DiffRatio = Math.abs(avgOf(s5D1North.clubIds!, skewedRatingsS4) - avgOf(s5D1South.clubIds!, skewedRatingsS4)) / Math.max(avgOf(s5D1North.clubIds!, skewedRatingsS4), avgOf(s5D1South.clubIds!, skewedRatingsS4))
    expect(d1DiffRatio).toBeLessThan(0.05)

    const s5D2Divs = s5.divisions.filter((d) => d.tier === 'division2')
    expect(s5D2Divs.length).toBe(4)
    const s5D2Avgs = s5D2Divs.map((d) => avgOf(d.clubIds!, skewedRatingsS4))
    expect(Math.max(...s5D2Avgs) - Math.min(...s5D2Avgs)).toBeLessThan(Math.max(...s5D2Avgs) * 0.08)

    // --- S5 -> S6：每个赛季开始都会继续按最新 CA 重新分组 ---
    finishAllDivisions(s5)
    const g5 = createWorldGameFromWorld(s5, repS4, 883, s5.seasonStartedAt, [], [])
    g5.world = worldForClub(s5, repS4)
    g5.season = g5.world.divisions.find((d) => d.clubIds?.includes('player'))!
    g5.aiTeams = Object.values(buildOwnerlessTeams(s5, 883)).filter((t) => t.id !== repS4)
    // S6 把原本排在 north 的所有队改成极高 CA，验证 S6 再次重新均分
    const s6Ratings: Record<string, number> = {}
    s5.clubs.forEach((c, i) => {
      s6Ratings[c.id] = c.conference === 'north' ? 14_000 - i * 10 : 6_000 - i * 10
    })
    expect(advanceWorldSeason(g5, seasonEndAt(s5.seasonStartedAt) + 1000, new Set(), false, { clubRatingsById: s6Ratings }).ok).toBe(true)
    const s6 = ownerlessWorldFromClub(g5.world!, repS4)
    expect(s6.seasonIndex).toBe(6)
    const s6NorthAvg = avgOf(s6.divisions.find((d) => d.divisionId === 'd1-north')!.clubIds!, s6Ratings)
    const s6SouthAvg = avgOf(s6.divisions.find((d) => d.divisionId === 'd1-south')!.clubIds!, s6Ratings)
    expect(Math.abs(s6NorthAvg - s6SouthAvg) / Math.max(s6NorthAvg, s6SouthAvg)).toBeLessThan(0.05)

    // --- 验证 advanceSharedAccountSeason 会给写入 seasonHistory 的旧赛季补齐 playerFinish ---
    const sampleClub = s5.clubs.find((c) => c.tier === 'division1')!
    const acctGame = createWorldGameFromWorld(s5, sampleClub.id, 883, s5.seasonStartedAt, [], [])
    const s6Teams = buildOwnerlessTeams(s6, 883)
    const expectedOldRank = s5.divisions.find((d) => d.clubIds?.includes(sampleClub.id))!.table.findIndex((r) => r.teamId === sampleClub.id) + 1
    advanceSharedAccountSeason(acctGame, s5, s6, sampleClub.id, s6Teams)
    const archived = acctGame.seasonHistory?.find((s) => s.index === 5)
    expect(archived).toBeTruthy()
    expect(archived?.playerFinish).toBe(expectedOldRank)
    expect(archived?.playerFinish).toBeGreaterThan(0)
  })

  it('联机全服 S4 -> S5 换季使用全服最新阵容与玩家最强卡按 CA 重排分区，并同步补齐历史排名', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-s5-rebalance-online-'))
    dirs.push(dir)
    const app1 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    await new Promise<void>((resolve) => app1.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(app1.server.address() as any).port}`

    // 注册两个人类玩家，之后放入同一个 D1 分区（豪强区 south）并拉高 CA，验证换季进 S5 后两人会被蛇形分到不同分区
    const regA = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rebal_a', password: 'secret123', clubName: '星海豪门A' }),
    })
    const regB = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rebal_b', password: 'secret123', clubName: '星海豪门B' }),
    })
    expect(regA.status).toBe(201)
    expect(regB.status).toBe(201)
    const authA = await regA.json() as { token: string; user: { id: string } }
    const authB = await regB.json() as { token: string; user: { id: string } }
    await app1.shutdown()

    // 把服务端世界构造为双区精英联赛的 S4 完赛态，把 A 和 B 都放在 d1-south 中游（避免升降级）且给超高 CA 阵容
    const { world: s4World } = makeDualD1WorldAtSeason(4, 909)
    finishAllDivisions(s4World)
    const d1South = s4World.divisions.find((d) => d.divisionId === 'd1-south')!
    const clubAId = d1South.table[5].teamId
    const clubBId = d1South.table[6].teamId
    const s4Teams = buildOwnerlessTeams(s4World, 909)

    const rawWorld = readStoredWorld<any>(dir)
    rawWorld.world = s4World
    rawWorld.teams = s4Teams
    rawWorld.aiRound = 38
    rawWorld.owners = { [clubAId]: authA.user.id, [clubBId]: authB.user.id }
    rawWorld.world.clubs.find((c: any) => c.id === clubAId).name = '星海豪门A'
    rawWorld.world.clubs.find((c: any) => c.id === clubBId).name = '星海豪门B'
    writeStoredWorld(dir, rawWorld)

    const store = new AccountStore(dir)
    const boostAccount = (userId: string, clubId: string, attrVal: number) => {
      const acct = store.accounts.find((a) => a.id === userId)!
      acct.game.world = worldForClub(s4World, clubId)
      acct.game.season = acct.game.world.divisions.find((d) => d.clubIds?.includes('player'))!
      acct.game.aiTeams = (acct.game.season.clubIds ?? []).filter((id) => id !== 'player').map((id) => structuredClone(s4Teams[id]))
      acct.game.roster = acct.game.roster.map((p) => ({
        ...p,
        attrs: Object.fromEntries(Object.keys(p.attrs).map((k) => [k, attrVal])) as Player['attrs'],
      }))
      store.save(acct)
    }
    // 给 A 与 B 全服 D1 最高的两个 CA（A #1，B #2），按蛇形分配应分别落入 north 与 south！
    boostAccount(authA.user.id, clubAId, 1950)
    boostAccount(authB.user.id, clubBId, 1900)
    store.flushSync()
    store.close()

    const nowMs = seasonEndAt(s4World.seasonStartedAt) + 60_000
    const app2 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => nowMs })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(app2.server.address() as any).port}`

    const nextRes = await fetch(`${base2}/api/world/next-season`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.token}` },
    })
    expect(nextRes.status).toBe(200)
    const bodyA = await nextRes.json() as { game: any }
    expect(bodyA.game.season.index).toBe(5)

    const resB = await fetch(`${base2}/api/game`, {
      headers: { Authorization: `Bearer ${authB.token}` },
    })
    expect(resB.status).toBe(200)
    const bodyB = await resB.json() as { game: any }
    expect(bodyB.game.season.index).toBe(5)

    // 两位原先挤在 d1-south 的最强玩家（#1 和 #2）在 S5 开季后被蛇形分入两个不同的精英分区（north 和 south）
    const confA = bodyA.game.season.conference
    const confB = bodyB.game.season.conference
    expect(new Set([confA, confB])).toEqual(new Set(['north', 'south']))
    expect(confA).toBe('north')
    expect(confB).toBe('south')

    // 两人的 S4 历史成绩均已准确记录 playerFinish（与最终积分榜一致），不再为 null
    const histA = bodyA.game.seasonHistory.find((s: any) => s.index === 4)
    const histB = bodyB.game.seasonHistory.find((s: any) => s.index === 4)
    const rankA = histA.table.findIndex((r: any) => r.teamId === 'player') + 1
    const rankB = histB.table.findIndex((r: any) => r.teamId === 'player') + 1
    expect(rankA).toBeGreaterThan(0)
    expect(rankB).toBeGreaterThan(0)
    expect(histA?.playerFinish).toBe(rankA)
    expect(histB?.playerFinish).toBe(rankB)
  })
})
