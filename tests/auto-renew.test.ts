import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import { evaluateAndRollBoardSeason } from '../src/game/board.ts'
import { createInitialFfpState, FFP_START_SEASON } from '../src/game/ffp.ts'
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'
import { runAIBosmanTargetsOnPlayer } from '../src/game/transfer-contracts-loans.ts'
import { localMarketClubs } from '../src/game/transfers.ts'
import { isPlayerAutoRenew, previewContractRenewal, setPlayerAutoRenew } from '../src/game/wages.ts'
import { advanceSharedAccountSeason, createOwnerlessWorld, createWorldGame, createWorldGameFromWorld } from '../src/game/world.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { setGame, ui } from '../src/ui/state.ts'

afterEach(() => {
  ui.clubTab = 'facilities'
  ui.detailPlayerId = null
})

describe('球员到期自动续约开关与 S5 换季交互', () => {
  it('每个合同球员默认开启自动续约，换季到期时按常规续约条件自动续约，关闭则到期进入自由市场', () => {
    const seed = 7701
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, 1_800_000_000_000)
    const clubId = world.clubs.find(c => c.tier === 'division2')!.id
    world.seasonIndex = 4
    for (const d of world.divisions) d.index = 4
    const game = createWorldGameFromWorld(world, clubId, seed, world.seasonStartedAt, freeStars, reserveStars)
    while (game.roster.length < 22) {
      const clone = structuredClone(game.roster.at(-1)!)
      clone.id = `extra-${game.roster.length}`
      clone.contract = { clubId: 'player', wage: 2_000, expiresSeason: 6 }
      game.roster.push(clone)
    }
    for (const p of game.roster) {
      p.age = 22
      p.contract = { clubId: 'player', wage: 3_000, expiresSeason: 6 }
    }

    const keepByAuto = game.roster[0]!
    const letExpire = game.roster[1]!
    const blockedByReq = game.roster[2]!
    keepByAuto.contract = { clubId: 'player', wage: 4_000, expiresSeason: 4, renewals: 0 }
    letExpire.contract = { clubId: 'player', wage: 4_000, expiresSeason: 4, renewals: 0 }
    blockedByReq.contract = { clubId: 'player', wage: 4_000, expiresSeason: 4, renewals: 0 }

    // 默认全部开启
    expect(isPlayerAutoRenew(keepByAuto)).toBe(true)
    expect(isPlayerAutoRenew(letExpire)).toBe(true)

    // 关闭 letExpire 的自动续约
    expect(setPlayerAutoRenew(game, letExpire.id, false)).toEqual({ ok: true, playerId: letExpire.id, autoRenew: false })
    expect(isPlayerAutoRenew(letExpire)).toBe(false)

    // blockedByReq 处于转会请求状态，即使开启自动续约也无法自动续约
    ensureSatisfaction(game)
    game.satisfaction![blockedByReq.id]!.transferRequest = {
      status: 'active',
      season: 4,
      round: 20,
      reason: 'want_move',
      triggeredAt: Date.now(),
    }

    const expectedPreview = previewContractRenewal(game, keepByAuto)
    expect(expectedPreview.canRenew).toBe(true)

    const next = structuredClone(world)
    next.seasonIndex = 5
    for (const d of next.divisions) d.index = 5
    advanceSharedAccountSeason(game, world, next, clubId, {}, { deferWorldHydration: true })

    // 1) 开启自动续约者保留在队中，按 previewContractRenewal 正常加薪并延长期限
    const renewed = game.roster.find(p => p.id === keepByAuto.id)
    expect(renewed).toBeDefined()
    expect(renewed!.contract!.wage).toBe(expectedPreview.demandedWage)
    expect(renewed!.contract!.expiresSeason).toBe(expectedPreview.nextExpiresSeason)
    expect(renewed!.contract!.renewals).toBe(1)
    expect(isPlayerAutoRenew(renewed!)).toBe(true)

    // 2) 关闭自动续约者正常到期进入自由市场（因阵容仍 >= 18 人）
    expect(game.roster.some(p => p.id === letExpire.id)).toBe(false)
    expect(game.freeStars.some(p => p.id === letExpire.id)).toBe(true)

    // 3) 处于转会请求拒续状态者也不会自动续约
    expect(game.roster.some(p => p.id === blockedByReq.id)).toBe(false)
    expect(game.freeStars.some(p => p.id === blockedByReq.id)).toBe(true)
  })

  it('开启自动续约的到期球员不被 AI 博斯曼免签挖角；关闭后可被 AI 博斯曼免签', () => {
    const game = createWorldGame(7702)
    game.season.index = game.world!.seasonIndex = FFP_START_SEASON
    game.season.round = 22
    const clubs = localMarketClubs(game, 100_000)
    const target = game.roster.find(p => p.positions.GK === 0)!
    target.age = 26
    target.contract = { clubId: 'player', wage: 5_000, expiresSeason: FFP_START_SEASON }
    for (const key of ['shooting', 'passing', 'speed', 'dribbling', 'vision'] as const) {
      target.attrs[key] = 420
      if (target.baseAttrs) target.baseAttrs[key] = 320
    }
    for (const c of clubs) c.state.economy.balance = 50_000_000

    // 默认开启自动续约时，AI 不会静默博斯曼预签
    expect(isPlayerAutoRenew(target)).toBe(true)
    const countOn = runAIBosmanTargetsOnPlayer(game, clubs, FFP_START_SEASON, 22, 500_000)
    expect(countOn).toBe(0)
    expect(game.transferLedger?.preContracts.some(pc => pc.playerId === target.id)).toBeFalsy()

    // 关闭自动续约后，允许 AI 博斯曼预签
    setPlayerAutoRenew(game, target.id, false)
    const countOff = runAIBosmanTargetsOnPlayer(game, clubs, FFP_START_SEASON, 22, 500_000)
    expect(countOff).toBe(1)
    expect(game.transferLedger?.preContracts.some(pc => pc.playerId === target.id && pc.fromClubId === 'player')).toBe(true)
  })

  it('联机换季 deferred board roll 完整保留 FFP 重度超帽 -5 董事会信任度惩罚', () => {
    const seed = 7703
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, 1_800_000_000_000)
    const clubId = world.clubs.find(c => c.tier === 'champions')!.id
    world.seasonIndex = 5
    for (const d of world.divisions) d.index = 5
    const game = createWorldGameFromWorld(world, clubId, seed, world.seasonStartedAt, freeStars, reserveStars)
    evaluateAndRollBoardSeason(game, { seasonIndex: 4, tier: 'champions', finish: 5, totalTeams: 20, clubIds: [clubId] })
    game.board!.confidence = 80
    game.ffp = {
      ...createInitialFfpState(5),
      heavyOverCapRounds: 21,
      maxTierThisSeason: 2,
    }

    const next = structuredClone(world)
    next.seasonIndex = 6
    for (const d of next.divisions) d.index = 6
    // 复刻 server/app.ts rollSharedSeason 的两段式顺序：先 deferBoardRoll 再 evaluateAndRollBoardSeason
    advanceSharedAccountSeason(game, world, next, clubId, {}, { deferWorldHydration: true, deferBoardRoll: true })
    expect(game.ffp?.pendingBoardTrustPenalty).toEqual({ seasonIndex: 5, amount: 5 })

    const oldDiv = world.divisions.find(d => d.clubIds?.includes(clubId))!
    const finish = oldDiv.table.findIndex(r => r.teamId === clubId) + 1
    const baseline = structuredClone(game)
    delete baseline.ffp!.pendingBoardTrustPenalty
    const withoutPenalty = evaluateAndRollBoardSeason(baseline, { seasonIndex: 5, tier: 'champions', finish: finish || 1, totalTeams: 20, clubIds: [clubId] })
    const withPenalty = evaluateAndRollBoardSeason(game, { seasonIndex: 5, tier: 'champions', finish: finish || 1, totalTeams: 20, clubIds: [clubId] })

    expect(withPenalty.evaluation!.confidenceAfter).toBe(Math.max(15, withoutPenalty.evaluation!.confidenceAfter - 5))
    expect(game.board!.confidence).toBe(withPenalty.evaluation!.confidenceAfter)
    expect(game.ffp?.pendingBoardTrustPenalty).toBeUndefined()
    expect(game.ffpTrustPenaltyAppliedSeason).toBe(5)
  })

  it('联机 /api/contract/auto-renew、Agent set_auto_renew、PUT /api/game 权威保护与 UI 开关全部打通', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-auto-renew-'))
    const srv = createAppServer({ dataDir: dir, tickMs: 0 })
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    try {
      const addr = srv.server.address() as { port: number }
      const base = `http://127.0.0.1:${addr.port}`
      const reg = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'renew_tester', password: 'password123' }),
      }).then(r => r.json()) as { token: string; game: ReturnType<typeof createWorldGame>; revision: number }
      const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
      const target = reg.game.roster[0]!
      expect(isPlayerAutoRenew(target)).toBe(true)

      // 1) 通过联机接口关闭自动续约
      const toggledOff = await fetch(`${base}/api/contract/auto-renew`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ playerId: target.id, autoRenew: false }),
      }).then(r => r.json()) as { ok: boolean; autoRenew: boolean; game: ReturnType<typeof createWorldGame>; revision: number }
      expect(toggledOff.ok).toBe(true)
      expect(toggledOff.autoRenew).toBe(false)
      expect(toggledOff.game.roster.find(p => p.id === target.id)?.contract?.autoRenew).toBe(false)

      // 2) 陈旧 PUT /api/game 无法覆盖服务器已保存的 autoRenew 标记
      const stalePut = structuredClone(toggledOff.game)
      stalePut.roster.find(p => p.id === target.id)!.contract!.autoRenew = true
      await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ game: stalePut, baseRevision: toggledOff.revision }),
      })
      const afterPut = await fetch(`${base}/api/game`, { headers }).then(r => r.json()) as { game: ReturnType<typeof createWorldGame> }
      expect(afterPut.game.roster.find(p => p.id === target.id)?.contract?.autoRenew).toBe(false)

      // 3) Agent API set_auto_renew 重新开启，且 get_state 暴露 autoRenew
      const tokRes = await fetch(`${base}/api/agent/token`, { method: 'POST', headers }).then(r => r.json()) as { token: string }
      const agentHeaders = { Authorization: `Bearer ${tokRes.token}`, 'Content-Type': 'application/json' }
      const agentToggle = await fetch(`${base}/api/agent/action`, {
        method: 'POST',
        headers: agentHeaders,
        body: JSON.stringify({ action: 'set_auto_renew', playerId: target.id, autoRenew: true }),
      }).then(r => r.json()) as { ok: boolean; game: { roster: Array<{ id: string; autoRenew: boolean; contract: { autoRenew: boolean } | null }> } }
      expect(agentToggle.ok).toBe(true)
      const agentPlayer = agentToggle.game.roster.find(p => p.id === target.id)!
      expect(agentPlayer.autoRenew).toBe(true)
      expect(agentPlayer.contract?.autoRenew).toBe(true)

      // 4) UI 合同页与球员详情页均渲染自动续约开关
      setGame(toggledOff.game)
      ui.clubTab = 'contracts'
      const contractsHtml = renderClub()
      expect(contractsHtml).toContain('自动续约')
      expect(contractsHtml).toContain(`data-action="toggle-auto-renew" data-player="${target.id}"`)
      ui.detailPlayerId = target.id
      const detailHtml = renderDetailOverlay()
      expect(detailHtml).toContain('到期自动续约')
      expect(detailHtml).toContain(`data-action="toggle-auto-renew" data-player="${target.id}"`)
    } finally {
      await srv.shutdown()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
