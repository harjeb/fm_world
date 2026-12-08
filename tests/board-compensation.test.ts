import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import {
  BOARD_BUG_COMPENSATION_CUTOFF,
  BOARD_BUG_COMPENSATION_ID,
  BOARD_BUG_COMPENSATION_MONEY,
  BOARD_TRUST_HANDOVER_BACKFILL_ID,
  BOARD_TRUST_RECOVERY_DEPLOYMENT,
  BOARD_TRUST_RECOVERY_ID,
  LIVE_MATCH_BUG_COMPENSATION_CUTOFF,
  LIVE_MATCH_BUG_COMPENSATION_ID,
  LIVE_MATCH_BUG_COMPENSATION_MONEY,
  RENEWAL_WAGE_RECALIBRATION_ID,
  grantBoardBugCompensation,
  grantLiveMatchBugCompensation,
  restoreBoardTrustAfterBug,
  restoreMissedBoardTrustAfterHandover,
} from '../src/game/compensation.ts'
import { ALL_ATTRIBUTES } from '../src/game/types.ts'
import { attrStorage } from '../src/game/scale.ts'
import { economyOf } from '../src/game/economy.ts'
import { ensureAchievements } from '../src/game/achievements.ts'
import { createInitialGame } from '../src/game/state.ts'
import { BOARD_INITIAL_CONFIDENCE, ensureBoard } from '../src/game/board.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'

const servers: AppServer[] = []
const dirs: string[] = []

afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('董事会等问题一次性补偿 100 万', () => {
  it('截止时间前注册的账号只发放一次，之后注册的账号不发放', () => {
    const early = createInitialGame(2001)
    ensureAchievements(early, 1)
    const before = economyOf(early).balance
    expect(grantBoardBugCompensation(early, BOARD_BUG_COMPENSATION_CUTOFF - 1, 5)).toBe(BOARD_BUG_COMPENSATION_MONEY)
    expect(economyOf(early).balance).toBe(before + BOARD_BUG_COMPENSATION_MONEY)
    expect(early.achievements?.compensations?.[BOARD_BUG_COMPENSATION_ID]).toBe(5)
    // 幂等：重复调用不再发放
    expect(grantBoardBugCompensation(early, BOARD_BUG_COMPENSATION_CUTOFF - 1, 9)).toBe(0)
    expect(economyOf(early).balance).toBe(before + BOARD_BUG_COMPENSATION_MONEY)

    const late = createInitialGame(2002)
    ensureAchievements(late, 1)
    const lateBefore = economyOf(late).balance
    expect(grantBoardBugCompensation(late, BOARD_BUG_COMPENSATION_CUTOFF + 1, 5)).toBe(0)
    expect(economyOf(late).balance).toBe(lateBefore)
    expect(late.achievements?.compensations?.[BOARD_BUG_COMPENSATION_ID]).toBeUndefined()
  })

  it.each([31, 100, 108.5])('信任度 %s 只补不扣，保留原考核与预算，后续不重复补', (confidence) => {
    const game = createInitialGame(2003)
    const board = ensureBoard(game)
    board.confidence = confidence
    board.lastGrade = 'C'
    const before = structuredClone(board)
    const economyBefore = structuredClone(game.economy)
    expect(restoreBoardTrustAfterBug(game, 0)).toBe(true)
    expect(ensureBoard(game)).toEqual({ ...before, confidence: Math.max(confidence, 100) })
    expect(game.economy).toEqual(economyBefore)
    expect(game.achievements?.compensations?.[BOARD_TRUST_RECOVERY_ID]).toBe(0)

    board.confidence = 70 // 以后正常考核将信任度降低，不会再次被补偿覆盖。
    expect(restoreBoardTrustAfterBug(game, 1)).toBe(false)
    expect(board.confidence).toBe(70)
  })

  it('服务器启动后对旧账号自动补偿，重启与旧客户端回传不会重复入账', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-compensation-test-'))
    dirs.push(dir)
    // 先注册，再用修改后的测试存档模拟尚未应用信任度补偿的旧账号。
    let clock = Date.UTC(2026, 10, 10, 8, 15)
    const open = async () => {
      const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
      servers.push(app)
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
    }
    const request = async (base: string, url: string, init: { body?: object; token?: string; method?: string } = {}) => {
      const res = await fetch(base + url, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
        body: init.body && JSON.stringify(init.body),
      })
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }

    const first = await open()
    const reg = await request(first.base, '/api/register', { body: { username: 'comp_early', password: 'password1' } })
    expect(reg.status).toBe(201)
    const token = reg.body.token as string
    const loaded = await request(first.base, '/api/game', { token })
    expect(loaded.status).toBe(200)
    const granted = loaded.body.game.achievements.compensations[BOARD_BUG_COMPENSATION_ID]
    expect(typeof granted).toBe('number')
    const balance = loaded.body.game.economy.balance as number
    expect(balance).toBeGreaterThanOrEqual(BOARD_BUG_COMPENSATION_MONEY)
    expect(loaded.body.game.board?.confidence ?? BOARD_INITIAL_CONFIDENCE).toBe(BOARD_INITIAL_CONFIDENCE)

    // 旧客户端用清掉账本的存档回传：服务器以自己的账本为准，不会重复发放，也不会丢账本。
    const forged = structuredClone(loaded.body.game)
    delete forged.achievements.compensations
    const saved = await request(first.base, '/api/game', {
      method: 'PUT',
      token,
      body: { game: forged, baseRevision: loaded.body.revision },
    })
    expect(saved.status).toBe(200)
    first.app.close()

    const oldDb = readStoredAccounts(dir)
    const oldGame = oldDb.accounts[0].game
    delete oldGame.achievements!.compensations![BOARD_TRUST_RECOVERY_ID]
    const oldBoard = ensureBoard(oldGame)
    oldBoard.confidence = 31
    oldBoard.lastGrade = 'C'
    writeStoredAccounts(dir, oldDb)

    const second = await open()
    const relogin = await request(second.base, '/api/login', { body: { username: 'comp_early', password: 'password1' } })
    expect(relogin.status).toBe(200)
    const again = await request(second.base, '/api/game', { token: relogin.body.token as string })
    expect(again.body.game.achievements.compensations[BOARD_BUG_COMPENSATION_ID]).toBe(granted)
    expect(again.body.game.economy.balance).toBe(balance)
    expect(again.body.game.board).toMatchObject({ confidence: 100, lastGrade: 'C' })
    expect(again.body.game.achievements.compensations[BOARD_TRUST_RECOVERY_ID]).toBe(clock)

    const stale = await request(second.base, '/api/game', {
      method: 'PUT', token, body: { game: forged, baseRevision: loaded.body.revision },
    })
    expect(stale.status).toBe(409)
    const oldFields = structuredClone(again.body.game)
    oldFields.board.confidence = 31
    delete oldFields.achievements.compensations[BOARD_TRUST_RECOVERY_ID]
    expect((await request(second.base, '/api/game', {
      method: 'PUT', token, body: { game: oldFields, baseRevision: again.body.revision },
    })).status).toBe(200)

    second.app.close()
    const durable = readStoredAccounts(dir).accounts[0].game
    expect(durable.board?.confidence).toBe(100)
    expect(durable.achievements?.compensations?.[BOARD_TRUST_RECOVERY_ID]).toBe(clock)
  }, 60_000)

  it('2026-11-29 直播比分与批量培养问题一次性补偿 100 万：旧账号自动到账且幂等，新注册账号不发放', async () => {
    const early = createInitialGame(2011)
    ensureAchievements(early, 1)
    const before = economyOf(early).balance
    expect(grantLiveMatchBugCompensation(early, LIVE_MATCH_BUG_COMPENSATION_CUTOFF - 1, 77)).toBe(LIVE_MATCH_BUG_COMPENSATION_MONEY)
    expect(economyOf(early).balance).toBe(before + LIVE_MATCH_BUG_COMPENSATION_MONEY)
    expect(early.achievements?.compensations?.[LIVE_MATCH_BUG_COMPENSATION_ID]).toBe(77)
    expect(grantLiveMatchBugCompensation(early, LIVE_MATCH_BUG_COMPENSATION_CUTOFF - 1, 88)).toBe(0)
    expect(economyOf(early).balance).toBe(before + LIVE_MATCH_BUG_COMPENSATION_MONEY)

    const late = createInitialGame(2012)
    ensureAchievements(late, 1)
    const lateBefore = economyOf(late).balance
    expect(grantLiveMatchBugCompensation(late, LIVE_MATCH_BUG_COMPENSATION_CUTOFF + 1, 77)).toBe(0)
    expect(economyOf(late).balance).toBe(lateBefore)

    // 联机端到端：旧存档启动自动补 100 万，重启与旧客户端回传不重复入账，新注册账号不领取
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-live-comp-test-'))
    dirs.push(dir)
    const clock = Date.UTC(2026, 10, 29, 12, 0, 0)
    const open = async () => {
      const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock, memoryPressure: () => false })
      servers.push(app)
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
    }
    const req = async (base: string, pathname: string, init: { body?: object; token?: string; method?: string } = {}) => {
      const res = await fetch(base + pathname, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
        body: init.body && JSON.stringify(init.body),
      })
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }

    const first = await open()
    const reg = await req(first.base, '/api/register', { body: { username: 'existing_coach', password: 'password1' } })
    expect(reg.status).toBe(201)
    const token = reg.body.token as string
    const initialGame = await req(first.base, '/api/game', { token })
    const baseBalance = initialGame.body.game.economy.balance as number
    // 新注册账号已标记跳过本次补偿
    expect(initialGame.body.game.achievements.compensations[LIVE_MATCH_BUG_COMPENSATION_ID]).toBe(clock)
    first.app.close()

    // 模拟线上既有的老账号（尚未记录 LIVE_MATCH_BUG_COMPENSATION_ID）
    const stored = readStoredAccounts(dir)
    delete stored.accounts[0].game.achievements!.compensations![LIVE_MATCH_BUG_COMPENSATION_ID]
    writeStoredAccounts(dir, stored)

    const second = await open()
    const relogin = await req(second.base, '/api/login', { body: { username: 'existing_coach', password: 'password1' } })
    const after = await req(second.base, '/api/game', { token: relogin.body.token as string })
    expect(after.body.game.economy.balance).toBe(baseBalance + LIVE_MATCH_BUG_COMPENSATION_MONEY)
    expect(after.body.game.achievements.compensations[LIVE_MATCH_BUG_COMPENSATION_ID]).toBe(clock)

    // 旧客户端清掉账本回传并重启：不再重复入账
    const forged = structuredClone(after.body.game)
    delete forged.achievements.compensations[LIVE_MATCH_BUG_COMPENSATION_ID]
    expect((await req(second.base, '/api/game', { method: 'PUT', token: relogin.body.token as string, body: { game: forged, baseRevision: after.body.revision } })).status).toBe(200)
    second.app.close()

    const third = await open()
    const relogin3 = await req(third.base, '/api/login', { body: { username: 'existing_coach', password: 'password1' } })
    const after3 = await req(third.base, '/api/game', { token: relogin3.body.token as string })
    expect(after3.body.game.economy.balance).toBe(baseBalance + LIVE_MATCH_BUG_COMPENSATION_MONEY)
    third.app.close()
  }, 60_000)

  it('2026-12-01 旧版续约工资一次性回调：启动即下调已按旧公式提前续约的高薪并拦截旧端覆盖，新注册账号自动跳过', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-renewal-recal-test-'))
    dirs.push(dir)
    const clock = Date.UTC(2026, 11, 1, 12, 0, 0)
    const open = async () => {
      const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock, memoryPressure: () => false })
      servers.push(app)
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
    }
    const req = async (base: string, pathname: string, init: { body?: object; token?: string; method?: string } = {}) => {
      const res = await fetch(base + pathname, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
        body: init.body && JSON.stringify(init.body),
      })
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }

    const first = await open()
    const reg = await req(first.base, '/api/register', { body: { username: 'renewal_legacy', password: 'password1' } })
    expect(reg.status).toBe(201)
    const token = reg.body.token as string
    const initial = await req(first.base, '/api/game', { token })
    // 新注册账号默认已标记跳过旧公式回调
    expect(initial.body.game.achievements.compensations[RENEWAL_WAGE_RECALIBRATION_ID]).toBe(clock)
    const staleRevision = initial.body.revision as number
    first.app.close()

    // 模拟线上已按旧版线性 CA 公式提前续约高薪的老账号（未打回调标记）
    const stored = readStoredAccounts(dir)
    const oldGame = stored.accounts[0].game
    delete oldGame.achievements!.compensations![RENEWAL_WAGE_RECALIBRATION_ID]
    const target = oldGame.roster.find((p) => p.positions.GK === 0)!
    target.baseAttrs = structuredClone(target.baseAttrs ?? target.attrs)
    for (const key of ALL_ATTRIBUTES) target.attrs[key] = attrStorage(key, 85, false)
    target.contract = { clubId: 'player', wage: 5_450, expiresSeason: (oldGame.season?.index ?? 1) + 5, renewals: 1 }
    writeStoredAccounts(dir, stored)

    // 重启后启动阶段即完成回调
    const second = await open()
    const relogin = await req(second.base, '/api/login', { body: { username: 'renewal_legacy', password: 'password1' } })
    const after = await req(second.base, '/api/game', { token: relogin.body.token as string })
    const updatedTarget = after.body.game.roster.find((p: any) => p.id === target.id)
    expect(updatedTarget.contract.wage).toBeLessThan(5_450)
    expect(updatedTarget.contract.wage).toBeGreaterThan(500)
    expect(after.body.game.achievements.compensations[RENEWAL_WAGE_RECALIBRATION_ID]).toBe(clock)

    // 旧客户端基于回调前的版本回传旧高薪必须被 409 拒绝
    const stalePush = await req(second.base, '/api/game', {
      method: 'PUT',
      token: relogin.body.token as string,
      body: { game: oldGame, baseRevision: staleRevision },
    })
    expect(stalePush.status).toBe(409)
    second.app.close()

    // 再次重启：幂等不再改动
    const third = await open()
    const relogin3 = await req(third.base, '/api/login', { body: { username: 'renewal_legacy', password: 'password1' } })
    const after3 = await req(third.base, '/api/game', { token: relogin3.body.token as string })
    expect(after3.body.game.roster.find((p: any) => p.id === target.id).contract.wage).toBe(updatedTarget.contract.wage)
    third.app.close()
  }, 60_000)

  it('接手未完成 S2 信任度补偿的空缺席位导致遗漏时自动补满至 100，S3 新注册或已考核账号不受影响', async () => {
    // 1. 继承了 S2 B/C/D 异常扣分且在 11-29 恢复之后被注册记账跳过的账号 → 补回至 100
    const s2Penalized = createInitialGame(2020)
    ensureAchievements(s2Penalized, BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000)
    ;(s2Penalized.achievements!.compensations ??= {})[BOARD_TRUST_RECOVERY_ID] = BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000
    const b1 = ensureBoard(s2Penalized)
    b1.confidence = 56
    b1.lastGrade = 'B'
    b1.history.push({
      seasonIndex: 2, tier: 'division2', ambition: 'expected', leagueTarget: 3, leagueActual: 3,
      cupId: 'community', cupTarget: 'sf', cupActual: 'qualified', grade: 'B',
      confidenceBefore: 60, confidenceAfter: 56, bonusPaid: 0, nextBudgetMultiplier: 1,
      summary: 'test S2 B grade',
    })
    expect(restoreMissedBoardTrustAfterHandover(s2Penalized, BOARD_TRUST_RECOVERY_DEPLOYMENT + 120_000)).toBe(true)
    expect(b1.confidence).toBe(100)
    expect(s2Penalized.achievements!.compensations![BOARD_TRUST_HANDOVER_BACKFILL_ID]).toBe(BOARD_TRUST_RECOVERY_DEPLOYMENT + 120_000)
    expect(restoreMissedBoardTrustAfterHandover(s2Penalized, BOARD_TRUST_RECOVERY_DEPLOYMENT + 180_000)).toBe(false)

    // 2. 带有 S2 前历史补偿标记（board-bug-20261128）但错过了 11-29 恢复窗口的空缺接管号 → 补回至 100
    const missedPreRecovery = createInitialGame(2021)
    ensureAchievements(missedPreRecovery, BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000)
    const missedComp = (missedPreRecovery.achievements!.compensations ??= {})
    missedComp[BOARD_BUG_COMPENSATION_ID] = BOARD_BUG_COMPENSATION_CUTOFF
    missedComp[BOARD_TRUST_RECOVERY_ID] = BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000
    const b2 = ensureBoard(missedPreRecovery)
    b2.confidence = 60
    expect(restoreMissedBoardTrustAfterHandover(missedPreRecovery, BOARD_TRUST_RECOVERY_DEPLOYMENT + 120_000)).toBe(true)
    expect(b2.confidence).toBe(100)

    // 3. S3 无 S2 历史的全新注册账号 → 保持默认信任度 60 不误补
    const freshS3 = createInitialGame(2022)
    ensureAchievements(freshS3, BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000)
    ;(freshS3.achievements!.compensations ??= {})[BOARD_TRUST_RECOVERY_ID] = BOARD_TRUST_RECOVERY_DEPLOYMENT + 60_000
    const b3 = ensureBoard(freshS3)
    b3.confidence = 60
    expect(restoreMissedBoardTrustAfterHandover(freshS3, BOARD_TRUST_RECOVERY_DEPLOYMENT + 120_000)).toBe(false)
    expect(b3.confidence).toBe(60)
  })
})
