import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import type { MatchJob } from '../server/match-job.ts'
import { CLASSIC_CUP_REWARD_BOOK, CLASSIC_CUP_REWARD_BOOK_ID } from '../src/game/data/legend-cup-skill.ts'
import { CLASSIC_CUP_ID, CLASSIC_CUP_LOCK_MS, CLASSIC_FINISH_REWARDS, CLASSIC_REWARD_TIERS, createClassicCup, type ClassicCupView } from '../src/game/events/classic-cup.ts'
import { HOUR_MS, roundsKickedOff } from '../src/game/calendar.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { fastMatchResult } from './queued-server-helpers.ts'

it('联机经典国家队杯：六档奖励由服务器结算，领奖幂等，PUT 无法伪造战绩或商店积分', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-classic-reward-online-'))
  const seed = 2402, startedAt = Date.UTC(2026, 10, 1, 14)
  const schedule = createClassicCup({ index: 5, startedAt }, seed)
  let clock = schedule.enrollmentCloses - 60_000
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 5
  for (const division of world.divisions) {
    division.index = 5
    for (const fixture of division.fixtures) {
      fixture.kickoffAt ??= startedAt
      fixture.played = true
      fixture.score = { home: 0, away: 0 }
    }
  }
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRound: roundsKickedOff(startedAt, schedule.kickoffs[6] + 12 * HOUR_MS), aiRolloverRecoveryVersion: 2,
  }))
  const compute = async (job: MatchJob) => {
    const result = await fastMatchResult(job)
    if (job.classicFixtureId) {
      // 小组赛允许平局；淘汰赛给东道主种子一点确定性优势，保证每场都有胜者。
      const home = job.seed % 4
      const away = (job.seed >> 3) % 4
      const score = job.round >= 4 && home === away ? { home: home + 1, away } : { home, away }
      Object.assign(result.record, {
        isLeague: false, mode: 'cup', cupId: CLASSIC_CUP_ID, cupFixtureId: job.classicFixtureId, score,
        result: score.home > score.away ? 'win' : score.home < score.away ? 'loss' : 'draw',
        playerStats: [],
      })
      result.fixture.score = score
    }
    return result
  }
  const create = () => createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0, compute } })
  let app = create()
  const listen = async () => {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  try {
    const base = await listen()
    const register = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'classic_reward_coach', password: 'secret123', clubId: 'd2n_01' }),
    })
    expect(register.status).toBe(201)
    const { token } = await register.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    type Snapshot = { game: GameState; revision: number }
    const load = async (): Promise<Snapshot> => (await fetch(`${base}/api/game`, { headers })).json()
    const request = (path: string, method: string, body: object) => fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) })
    const event = async (body?: object) => {
      const response = body
        ? await request('/api/season-events/classic', 'POST', body)
        : await fetch(`${base}/api/season-events/classic`, { headers })
      expect(response.status).toBe(200)
      return (await response.json() as { cup: ClassicCupView }).cup
    }

    // 报名前客户端即使把战绩、唯一彩书和奖励字段塞进普通存档，也不能凭空生成领奖凭据、彩书或商店积分。
    const initial = await load()
    initial.game.classicCupFinishes = { 5: { finish: 'champion', recordedAt: 1 } }
    initial.game.legendBooks = [...(initial.game.legendBooks ?? []), CLASSIC_CUP_REWARD_BOOK]
    initial.game.shop = { points: 50_000, seasonClaims: {}, peakClaimedStages: [] }
    const originalBalance = initial.game.economy!.balance
    initial.game.economy!.balance += 5_000_000
    const forged = await request('/api/game', 'PUT', { game: initial.game, baseRevision: initial.revision })
    expect(forged.status, await forged.clone().text()).toBe(400)
    expect((await forged.json() as { error?: string }).error).toContain('经典国家队杯')
    // 即使不改战绩、只往 legendBooks 塞《同袍之志》唯一彩书，服务器保存时也会剥离该书。
    const forgedBookOnly = await load()
    forgedBookOnly.game.legendBooks = [...(forgedBookOnly.game.legendBooks ?? []), CLASSIC_CUP_REWARD_BOOK]
    const savedBookForge = await request('/api/game', 'PUT', { game: forgedBookOnly.game, baseRevision: forgedBookOnly.revision })
    expect(savedBookForge.status).toBe(200)
    const afterForge = await load()
    expect(afterForge.game.classicCupFinishes ?? {}).toEqual({})
    expect(afterForge.game.legendBooks?.some(book => book.id === CLASSIC_CUP_REWARD_BOOK_ID)).toBe(false)
    expect(afterForge.game.shop?.points ?? 0).toBe(0)
    expect(afterForge.game.economy!.balance).toBe(originalBalance)
    const earlyClaim = await request('/api/season-events/action', 'POST', { action: 'classic_claim_reward', seasonIndex: 5, baseRevision: afterForge.revision })
    expect(earlyClaim.status).toBe(400)

    await event({ action: 'enroll', templateId: 'bra' })
    for (let round = 1; round <= 7; round++) {
      const kickoff = schedule.kickoffs[round - 1]
      clock = kickoff - CLASSIC_CUP_LOCK_MS
      for (let i = 0; i < 40; i++) await app.runMatchQueue()
      clock = kickoff + LEAGUE_REALTIME_MS + 1_000
      for (let i = 0; i < 40; i++) await app.runMatchQueue()
    }
    const finished = await load()
    const record = finished.game.classicCupFinishes?.[5]
    expect(record, '服务器应在完赛后写入权威战绩').toBeTruthy()
    expect(record!.rewardClaimedAt).toBeUndefined()
    const reward = CLASSIC_FINISH_REWARDS[record!.finish]
    const balance = finished.game.economy!.balance
    const points = finished.game.shop?.points ?? 0

    // 已有真实战绩后，仍不能把名次拔高并顺带改余额：整份存档应被拒绝。
    const better = CLASSIC_REWARD_TIERS.find((_, index) => index < CLASSIC_REWARD_TIERS.indexOf(record!.finish))
    if (better) {
      const forgedBetter = structuredClone(finished.game)
      forgedBetter.classicCupFinishes![5] = { finish: better, recordedAt: 1 }
      forgedBetter.economy!.balance += 9_000_000
      const rejected = await request('/api/game', 'PUT', { game: forgedBetter, baseRevision: finished.revision })
      expect(rejected.status, await rejected.clone().text()).toBe(400)
      const unchanged = await load()
      expect(unchanged.game.economy!.balance).toBe(balance)
      expect(unchanged.game.classicCupFinishes![5]).toEqual(record)
    }

    const claimed = await request('/api/season-events/action', 'POST', { action: 'classic_claim_reward', seasonIndex: 5, baseRevision: finished.revision })
    expect(claimed.status, await claimed.clone().text()).toBe(200)
    const claimedSnapshot = await claimed.json() as Snapshot & { ok: boolean; moneyDelta: number; pointsDelta: number; finish: string }
    expect(claimedSnapshot.ok).toBe(true)
    expect(claimedSnapshot.finish).toBe(record!.finish)
    expect(claimedSnapshot.moneyDelta).toBe(reward.money)
    expect(claimedSnapshot.pointsDelta).toBe(reward.shopPoints)
    expect(claimedSnapshot.game.economy!.balance).toBe(balance + reward.money)
    expect(claimedSnapshot.game.shop?.points ?? 0).toBe(points + reward.shopPoints)
    if (reward.book) {
      expect(claimedSnapshot.game.legendBooks?.some(book => book.id === CLASSIC_CUP_REWARD_BOOK_ID && book.tier === 'rainbow')).toBe(true)
    }
    expect(claimedSnapshot.game.classicCupFinishes![5].rewardClaimedAt).toBeTypeOf('number')

    // 旧 revision、当前 revision、跨设备重放都只能拿到“已领取”错误，不能再发钱。
    for (const revision of [finished.revision, claimedSnapshot.revision]) {
      const replay = await request('/api/season-events/action', 'POST', { action: 'classic_claim_reward', seasonIndex: 5, baseRevision: revision })
      expect([400, 409]).toContain(replay.status)
      const body = await replay.json() as { error?: string }
      if (revision === claimedSnapshot.revision) expect(body.error).toContain('已领取')
    }
    const afterReplay = await load()
    expect(afterReplay.game.economy!.balance).toBe(balance + reward.money)
    expect(afterReplay.game.shop?.points ?? 0).toBe(points + reward.shopPoints)

    // 已领取后再次伪造更高级战绩和 rewardClaimedAt 也不能回滚或重复领奖。
    const forgedRecord = afterReplay.game.classicCupFinishes![5]
    afterReplay.game.classicCupFinishes = { 5: { finish: forgedRecord.finish, recordedAt: 1 } }
    afterReplay.game.shop = { points: 0, seasonClaims: {}, peakClaimedStages: [] }
    const forgedAgain = await request('/api/game', 'PUT', { game: afterReplay.game, baseRevision: afterReplay.revision })
    expect(forgedAgain.status).toBe(200)
    const afterForgedAgain = await load()
    expect(afterForgedAgain.game.classicCupFinishes![5]).toEqual(forgedRecord)
    expect(afterForgedAgain.game.shop?.points ?? 0).toBe(points + reward.shopPoints)
    const anotherClaim = await request('/api/season-events/action', 'POST', { action: 'classic_claim_reward', seasonIndex: 5, baseRevision: afterForgedAgain.revision })
    expect(anotherClaim.status).toBe(400)
  } finally {
    await app.flush()
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
}, 180_000)
