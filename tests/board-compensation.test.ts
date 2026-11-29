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
  BOARD_TRUST_RECOVERY_ID,
  grantBoardBugCompensation,
  restoreBoardTrustAfterBug,
} from '../src/game/compensation.ts'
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
})
