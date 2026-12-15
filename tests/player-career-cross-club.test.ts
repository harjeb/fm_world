import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { AccountStore } from '../server/account-store.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import type { MatchRecord } from '../src/game/types.ts'

const dirs: string[] = []
const stores: AccountStore[] = []
const servers: AppServer[] = []

afterEach(async () => {
  while (servers.length) await servers.pop()!.shutdown()
  while (stores.length) stores.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

function makeRecord(overrides: Partial<MatchRecord> & { id: string }): MatchRecord {
  return {
    id: overrides.id,
    seasonIndex: overrides.seasonIndex ?? 5,
    round: overrides.round ?? 1,
    isLeague: overrides.isLeague ?? true,
    mode: overrides.mode,
    cupId: overrides.cupId,
    homeId: overrides.homeId ?? 'club_a',
    awayId: overrides.awayId ?? 'club_b',
    homeName: 'Club A',
    awayName: 'Club B',
    score: overrides.score ?? { home: 2, away: 1 },
    result: 'W',
    opponentId: 'club_b',
    opponentName: 'Club B',
    homeAway: 'home',
    seed: 1,
    durationSeconds: 900,
    date: Date.now(),
    commentary: [],
    playerStats: overrides.playerStats ?? [],
  } as MatchRecord
}

describe('全服跨队球员生涯记录（SQLite 持久化与接口）', () => {
  it('按 match_id 幂等汇总多赛季、多球队的联赛与赛季杯赛数据，排除友谊赛/挑战赛', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-career-store-'))
    dirs.push(dir)
    const store = new AccountStore(dir)
    stores.push(store)

    const s4League = makeRecord({
      id: 'm-s4-league-1',
      seasonIndex: 4,
      isLeague: true,
      score: { home: 3, away: 0 },
      playerStats: [
        {
          playerId: 'home:star_1',
          sourceId: 'star_1',
          name: '前锋A',
          side: 'home',
          position: 'ST',
          minutes: 90,
          goals: 2,
          assists: 1,
          shots: 5,
          shotsOnTarget: 3,
          passes: 20,
          passesCompleted: 16,
          tackles: 1,
          interceptions: 0,
          distance: 10200,
          touches: 42,
          rating: 8.6,
        },
        {
          playerId: 'away:gk_1',
          sourceId: 'gk_1',
          name: '门将B',
          side: 'away',
          position: 'GK',
          minutes: 90,
          goals: 0,
          assists: 0,
          shots: 0,
          passes: 18,
          passesCompleted: 14,
          tackles: 0,
          interceptions: 1,
          saves: 6,
          goalsConceded: 3,
          distance: 4500,
          touches: 25,
          rating: 6.8,
        },
      ],
    })

    // 同一球员转会到另一支球队（away）并在 S5 踢联赛 + 星联杯
    const s5League = makeRecord({
      id: 'm-s5-league-1',
      seasonIndex: 5,
      isLeague: true,
      score: { home: 0, away: 2 },
      playerStats: [
        {
          playerId: 'away:star_1',
          sourceId: 'star_1',
          name: '前锋A',
          side: 'away',
          position: 'ST',
          minutes: 90,
          goals: 1,
          assists: 0,
          shots: 4,
          shotsOnTarget: 2,
          passes: 25,
          passesCompleted: 21,
          tackles: 2,
          interceptions: 1,
          distance: 10500,
          touches: 48,
          rating: 7.8,
        },
      ],
    })
    const s5Cup = makeRecord({
      id: 'm-s5-cup-1',
      seasonIndex: 5,
      isLeague: false,
      mode: 'cup',
      cupId: 'season-cross',
      score: { home: 1, away: 1 },
      playerStats: [
        {
          playerId: 'home:star_1',
          sourceId: 'star_1',
          name: '前锋A',
          side: 'home',
          position: 'ST',
          minutes: 90,
          goals: 1,
          assists: 2,
          shots: 3,
          passes: 30,
          passesCompleted: 26,
          tackles: 0,
          interceptions: 0,
          distance: 10000,
          touches: 50,
          rating: 8.2,
        },
      ],
    })
    // 友谊赛不得计入正式生涯
    const friendly = makeRecord({
      id: 'm-s5-friendly-1',
      seasonIndex: 5,
      isLeague: false,
      mode: 'friendly',
      score: { home: 5, away: 0 },
      playerStats: [
        {
          playerId: 'home:star_1',
          sourceId: 'star_1',
          name: '前锋A',
          side: 'home',
          position: 'ST',
          minutes: 90,
          goals: 4,
          assists: 1,
          shots: 8,
          passes: 20,
          passesCompleted: 18,
          tackles: 0,
          interceptions: 0,
          distance: 9000,
          touches: 40,
          rating: 9.5,
        },
      ],
    })

    expect(store.recordOfficialMatchCareerStats([s4League, s5League, s5Cup, friendly])).toBe(3)
    // 重复写入相同 match_id 幂等跳过，绝不双算
    expect(store.recordOfficialMatchCareerStats([s4League, s5League, s5Cup])).toBe(0)

    const career = store.loadPlayerCareer('star_1', 5)
    expect(career.seasonIndex).toBe(5)
    expect(career.season.league.appearances).toBe(1)
    expect(career.season.league.goals).toBe(1)
    expect(career.season.cup.appearances).toBe(1)
    expect(career.season.cup.goals).toBe(1)
    expect(career.season.cup.assists).toBe(2)
    expect(career.season.all.appearances).toBe(2)
    expect(career.season.all.goals).toBe(2)
    expect(career.season.all.assists).toBe(2)

    // 生涯跨赛季 + 跨俱乐部合计：S4(2球1助) + S5联赛(1球) + S5杯赛(1球2助) = 3场 4球 3助
    expect(career.career.all.appearances).toBe(3)
    expect(career.career.all.goals).toBe(4)
    expect(career.career.all.assists).toBe(3)
    expect(career.career.all.wins).toBe(2)
    expect(career.career.league.appearances).toBe(2)
    expect(career.career.league.goals).toBe(3)

    // 对手门将数据也完整入库
    const gkCareer = store.loadPlayerCareer('gk_1', 5)
    expect(gkCareer.career.all.appearances).toBe(1)
    expect(gkCareer.career.all.saves).toBe(6)
    expect(gkCareer.career.all.goalsConceded).toBe(3)
    expect(gkCareer.career.all.saveRate).toEqual({ success: 6, attempts: 9, matches: 1 })
  })

  it('GET /api/player/career 支持查看任意球员（含其他球队效力期间）的跨队生涯统计并持久化', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-career-http-'))
    dirs.push(dir)

    // 预置一条其他球队的历史正式赛记录（模拟重启回填前/已入库数据）
    const seedStore = new AccountStore(dir)
    seedStore.recordOfficialMatchCareerStats([
      makeRecord({
        id: 'm-cross-club-history',
        seasonIndex: 1,
        isLeague: true,
        score: { home: 2, away: 0 },
        playerStats: [
          {
            playerId: 'home:external-star-99',
            sourceId: 'external-star-99',
            name: '跨队球星',
            side: 'home',
            position: 'ST',
            minutes: 90,
            goals: 2,
            assists: 1,
            shots: 6,
            passes: 22,
            passesCompleted: 18,
            tackles: 1,
            interceptions: 0,
            distance: 9800,
            touches: 39,
            rating: 8.9,
          },
        ],
      }),
    ])
    seedStore.close()

    const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'career_viewer', password: 'password123' }),
    })
    expect(reg.status).toBe(201)
    const { token } = (await reg.json()) as { token: string }

    // 未登录禁止访问
    expect((await fetch(`${base}/api/player/career?id=external-star-99`)).status).toBe(401)

    // 登录后可查询其他球队球员的跨队生涯数据
    const res = await fetch(`${base}/api/player/career?id=external-star-99`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body.playerId).toBe('external-star-99')
    expect(body.career.all.appearances).toBe(1)
    expect(body.career.all.goals).toBe(2)
    expect(body.career.all.assists).toBe(1)
  })
})
