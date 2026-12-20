import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'

it('点球通关允许后台自动推进版本，下一关只扣一次且拒绝其他设备的旧版本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-events-online-'))
  const seed = 9124
  const startedAt = Date.UTC(2026, 11, 1, 6)
  let clock = startedAt
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 3
  for (const division of world.divisions) division.index = 3
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRolloverRecoveryVersion: 2,
  }))
  const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const register = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'penalty_probe', password: 'secret123' }),
    })
    expect(register.status).toBe(201)
    const { token } = await register.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    type Snapshot = { game: GameState; revision: number }
    const post = (path: string, body: object) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const action = (name: 'start_stage' | 'clear_stage', stage: number, playerId: string, baseRevision: number) =>
      post('/api/season-events/action', { action: name, mode: 'penalty', stage, playerId, baseRevision })
    const initial = await (await fetch(`${base}/api/game`, { headers })).json() as Snapshot
    expect(initial.game.season.index).toBe(3)
    const [taker, trainee] = initial.game.roster.filter((p) => !p.positions.GK)

    const locked = await action('start_stage', 2, taker.id, initial.revision)
    expect(locked.status).toBe(400)
    expect((await locked.json()).error).toContain('请先通关')
    const first = await action('start_stage', 1, taker.id, initial.revision)
    expect(first.status).toBe(200)
    expect((await first.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(1)

    // 培养扣掉精力，再推进时钟，让处理通关的请求自动结算少量精力并提高版本。
    const train = await post('/api/training/start', { playerId: trainee.id, bookKeys: [], points: 0 })
    expect(train.status).toBe(200)
    const training = await train.json() as Snapshot
    clock += 3 * 60_000
    const clear = await action('clear_stage', 1, taker.id, training.revision)
    expect(clear.status).toBe(200)
    const confirmed = await clear.json() as Snapshot
    expect(confirmed.revision).toBeGreaterThanOrEqual(training.revision + 2)
    expect(confirmed.game.seasonEvents?.penalty.cleared).toBe(1)
    expect(confirmed.game.seasonEvents?.dailyAttempts.used).toBe(1)

    const duplicate = () => action('start_stage', 2, taker.id, confirmed.revision)
    const second = await duplicate()
    expect(second.status).toBe(200)
    expect((await second.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(2)
    const stale = await duplicate()
    expect(stale.status).toBe(409)
    expect((await stale.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(2)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('S4 联机账号默认开放 TCG 星秀轮抽杯并拒绝点球/任意球活动请求', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-events-s4-online-'))
  const seed = 9125
  const startedAt = Date.UTC(2026, 11, 1, 6)
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 4
  for (const division of world.divisions) division.index = 4
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRolloverRecoveryVersion: 2,
  }))
  const app = createAppServer({ dataDir: dir, now: () => startedAt, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'tcg_probe', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const { token } = await reg.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    type Snapshot = { game: GameState; revision: number }
    const post = (path: string, body: object) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const initial = await (await fetch(`${base}/api/game`, { headers })).json() as Snapshot
    expect(initial.game.season.index).toBe(4)

    const penaltyDenied = await post('/api/season-events/action', {
      action: 'start_stage', mode: 'penalty', stage: 1,
      playerId: initial.game.roster.find((p) => !p.positions.GK)!.id,
      baseRevision: initial.revision,
    })
    expect(penaltyDenied.status).toBe(400)

    const started = await post('/api/season-events/action', { action: 'draft_start', baseRevision: initial.revision })
    expect(started.status).toBe(200)
    const afterStart = await started.json() as Snapshot
    expect(afterStart.game.seasonEvents?.draft?.phase).toBe('drafting')
    expect(afterStart.game.seasonEvents?.draft?.themeId).toBe('all_star')

    const pickId = afterStart.game.seasonEvents!.draft!.seatPacks[0][0].id
    const picked = await post('/api/season-events/action', { action: 'draft_pick', cardId: pickId, baseRevision: afterStart.revision })
    expect(picked.status).toBe(200)
    let latest = await picked.json() as Snapshot
    expect(latest.game.seasonEvents?.draft?.seats[0].players).toHaveLength(1)

    // 完成余下 19 次选牌 + 4 轮瑞士轮，通过联机接口领奖并校验余额、点券与防重复零领奖
    for (let step = 2; step <= 20; step++) {
      const cardId = latest.game.seasonEvents!.draft!.seatPacks[0][0].id
      const res = await post('/api/season-events/action', { action: 'draft_pick', cardId, baseRevision: latest.revision })
      expect(res.status).toBe(200)
      latest = await res.json() as Snapshot
    }
    expect(latest.game.seasonEvents?.draft?.phase).toBe('swiss')
    for (let round = 1; round <= 4; round++) {
      const res = await post('/api/season-events/action', { action: 'draft_sim_round', baseRevision: latest.revision })
      expect(res.status).toBe(200)
      latest = await res.json() as Snapshot
    }
    expect(latest.game.seasonEvents?.draft?.phase).toBe('finished')

    const balBefore = latest.game.economy!.balance
    const ptsBefore = latest.game.shop?.points ?? 0
    const claimRes = await post('/api/season-events/action', {
      action: 'draft_claim_reward',
      bookId: 'lg_calm_mind',
      baseRevision: latest.revision,
    })
    expect(claimRes.status).toBe(200)
    const claimed = await claimRes.json() as Snapshot & { moneyDelta?: number; pointsDelta?: number; bookId?: string }
    expect(claimed.moneyDelta).toBeGreaterThan(0)
    expect(claimed.pointsDelta).toBeGreaterThan(0)
    expect(claimed.game.economy!.balance).toBe(balBefore + claimed.moneyDelta!)
    expect(claimed.game.shop!.points).toBe(ptsBefore + claimed.pointsDelta!)

    // 重读 /api/game 验证落盘无回滚，再次领奖返回 400 拒绝
    const reloaded = await (await fetch(`${base}/api/game`, { headers })).json() as Snapshot
    expect(reloaded.game.economy!.balance).toBe(balBefore + claimed.moneyDelta!)
    expect(reloaded.game.shop!.points).toBe(ptsBefore + claimed.pointsDelta!)
    const repeat = await post('/api/season-events/action', { action: 'draft_claim_reward', baseRevision: reloaded.revision })
    expect(repeat.status).toBe(400)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('S4 已换季但尚未到达 seasonStartedAt 开赛时刻时，服务端拒绝开启星秀轮抽杯，到点后立即解锁', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-events-s4-lock-'))
  const seed = 9126
  const s4KickoffAt = Date.UTC(2026, 11, 5, 14, 0) // 北京时间 12/05 22:00
  let clock = Date.UTC(2026, 11, 5, 10, 10) // 北京时间 12/05 18:10（杯赛结束已换季，但未到 S4 首轮开赛）
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, s4KickoffAt)
  world.seasonIndex = 4
  for (const division of world.divisions) division.index = 4
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt: s4KickoffAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRolloverRecoveryVersion: 2,
  }))
  const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 's4_lock_probe', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const { token } = await reg.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const post = (body: object) => fetch(`${base}/api/season-events/action`, { method: 'POST', headers, body: JSON.stringify(body) })
    const initial = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
    expect(initial.game.season.index).toBe(4)

    const early = await post({ action: 'draft_start', baseRevision: initial.revision })
    expect(early.status).toBe(400)
    expect(((await early.json()) as { error: string }).error).toContain('12/05 22:00')

    clock = s4KickoffAt
    const latest = await (await fetch(`${base}/api/game`, { headers })).json() as { revision: number }
    const unlocked = await post({ action: 'draft_start', baseRevision: latest.revision })
    expect(unlocked.status).toBe(200)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('S6 绿茵牌局天梯排行接口返回全服所有真实玩家排名（含未参战玩家）并正确标记自己与排序', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-events-s6-leaderboard-'))
  const seed = 9127
  const startedAt = Date.UTC(2026, 11, 10, 6)
  let clock = startedAt
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 6
  for (const division of world.divisions) division.index = 6
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRolloverRecoveryVersion: 2,
  }))
  const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const registerUser = async (username: string) => {
      clock += 61_000
      const reg = await fetch(`${base}/api/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'secret123' }),
      })
      expect(reg.status).toBe(201)
      const data = await reg.json() as { token: string; user: { id: string } }
      return { token: data.token, id: data.user.id, headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' } }
    }

    const u1 = await registerUser('ladder_p1')
    const u2 = await registerUser('ladder_p2')
    const u3 = await registerUser('ladder_p3')

    // u1 打一局正式天梯并认输（计 1 场参战，rankedGames=1，mmr 保持 1000）
    const g1 = await (await fetch(`${base}/api/game`, { headers: u1.headers })).json() as { revision: number }
    const start1 = await fetch(`${base}/api/season-events/action`, {
      method: 'POST', headers: u1.headers,
      body: JSON.stringify({ action: 'pitch_cards_start', mode: 'ranked', baseRevision: g1.revision }),
    })
    expect(start1.status).toBe(200)
    const started1 = await start1.json() as { revision: number; game: GameState }
    // 进行中的牌局不允许关闭结算画面
    const earlyDismiss = await fetch(`${base}/api/season-events/action`, {
      method: 'POST', headers: u1.headers,
      body: JSON.stringify({ action: 'pitch_cards_dismiss_match', baseRevision: started1.revision }),
    })
    expect(earlyDismiss.status).toBe(400)

    const forfeit1 = await fetch(`${base}/api/season-events/action`, {
      method: 'POST', headers: u1.headers,
      body: JSON.stringify({ action: 'pitch_cards_forfeit', baseRevision: started1.revision }),
    })
    expect(forfeit1.status).toBe(200)
    const forfeited1 = await forfeit1.json() as { revision: number; game: GameState }
    expect(forfeited1.game.seasonEvents?.pitchCards?.activeMatch?.ended).toBe(true)
    expect(forfeited1.game.seasonEvents?.pitchCards?.lastSummary).toBeTruthy()

    // 关闭结算画面后服务端永久清理 activeMatch，但保留 lastSummary
    const dismiss1 = await fetch(`${base}/api/season-events/action`, {
      method: 'POST', headers: u1.headers,
      body: JSON.stringify({ action: 'pitch_cards_dismiss_match', baseRevision: forfeited1.revision }),
    })
    expect(dismiss1.status).toBe(200)
    const dismissed1 = await dismiss1.json() as { dismissed?: boolean; game: GameState }
    expect(dismissed1.dismissed).toBe(true)
    expect(dismissed1.game.seasonEvents?.pitchCards?.activeMatch).toBeUndefined()
    expect(dismissed1.game.seasonEvents?.pitchCards?.lastSummary).toBeTruthy()
    const reloaded1 = await (await fetch(`${base}/api/game`, { headers: u1.headers })).json() as { game: GameState }
    expect(reloaded1.game.seasonEvents?.pitchCards?.activeMatch).toBeUndefined()
    expect(reloaded1.game.seasonEvents?.pitchCards?.lastSummary).toBeTruthy()

    // u2 和 u3 从未进入过绿茵牌局，排行榜仍必须完整包含全部 3 名玩家
    const res = await fetch(`${base}/api/season-events/pitch-cards/leaderboard`, { headers: u2.headers })
    expect(res.status).toBe(200)
    const body = await res.json() as {
      leaderboard: {
        seasonIndex: number
        totalPlayers: number
        activePlayers: number
        myRank: number | null
        entries: Array<{ rank: number; accountId: string; rankedGames: number; mmr: number; isSelf?: boolean }>
      }
    }
    expect(body.leaderboard.seasonIndex).toBe(6)
    expect(body.leaderboard.totalPlayers).toBe(3)
    expect(body.leaderboard.activePlayers).toBe(1)
    expect(body.leaderboard.entries).toHaveLength(3)
    // u1 已参战，排在同为 1000 分但未参战的 u2 / u3 前面
    expect(body.leaderboard.entries[0].accountId).toBe(u1.id)
    expect(body.leaderboard.entries[0].rankedGames).toBe(1)
    expect(body.leaderboard.entries.some((e) => e.accountId === u2.id && e.isSelf === true)).toBe(true)
    expect(body.leaderboard.entries.some((e) => e.accountId === u3.id)).toBe(true)
    expect(body.leaderboard.myRank).toBe(body.leaderboard.entries.find((e) => e.accountId === u2.id)?.rank)

    // 验证 Agent API 活动接口（排行榜、图鉴、开局、手牌与三路战力、认输、清理结算）
    const tokenRes = await fetch(`${base}/api/agent/token`, { method: 'POST', headers: u2.headers })
    expect(tokenRes.status).toBe(200)
    const { token: agentToken } = await tokenRes.json() as { token: string }
    const agentHeaders = { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' }
    const agentPost = (payload: object) => fetch(`${base}/api/agent/action`, { method: 'POST', headers: agentHeaders, body: JSON.stringify(payload) })

    const lbAgent = await (await agentPost({ action: 'get_pitch_cards_leaderboard' })).json() as { ok: boolean; result: { totalPlayers: number; myRank: number | null } }
    expect(lbAgent.ok).toBe(true)
    expect(lbAgent.result.totalPlayers).toBe(3)
    expect(lbAgent.result.myRank).toBe(body.leaderboard.myRank)

    const catAgent = await (await agentPost({ action: 'get_pitch_cards_catalog' })).json() as { ok: boolean; result: { cards: Array<{ id: string; cost: number; power: number }> } }
    expect(catAgent.ok).toBe(true)
    expect(catAgent.result.cards.length).toBeGreaterThan(50)

    const agentStart = await (await agentPost({ action: 'season_event_action', event: { action: 'pitch_cards_start', mode: 'ranked' } })).json() as {
      ok: boolean
      game: { seasonEvents: { pitchCards: { state: { activeMatch: { laneScores: number[][]; opponentMmr: number | null; opponentIsHuman: boolean; player: { handCards: Array<{ id: string; cost: number }> } } | null } } } }
    }
    expect(agentStart.ok).toBe(true)
    const am = agentStart.game.seasonEvents.pitchCards.state.activeMatch!
    expect(am.laneScores).toHaveLength(3)
    expect(typeof am.opponentIsHuman).toBe('boolean')
    expect(am.player.handCards.length).toBeGreaterThan(0)

    const agentForfeit = await (await agentPost({ action: 'season_event_action', event: { action: 'pitch_cards_forfeit' } })).json() as {
      ok: boolean
      game: { seasonEvents: { pitchCards: { state: { lastSummary: { mode: string } | null } } } }
    }
    expect(agentForfeit.ok).toBe(true)
    expect(agentForfeit.game.seasonEvents.pitchCards.state.lastSummary?.mode).toBe('ranked')

    const agentDismiss = await (await agentPost({ action: 'season_event_action', event: { action: 'pitch_cards_dismiss_match' } })).json() as {
      ok: boolean
      game: { seasonEvents: { pitchCards: { state: { activeMatch: unknown; lastSummary: unknown } } } }
    }
    expect(agentDismiss.ok).toBe(true)
    expect(agentDismiss.game.seasonEvents.pitchCards.state.activeMatch).toBeNull()
    expect(agentDismiss.game.seasonEvents.pitchCards.state.lastSummary).toBeTruthy()
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})
