import { afterEach, describe, expect, it } from 'vitest'
import { boardEffectiveWageCap, evaluateAndRollBoardSeason } from '../src/game/board.ts'
import { economyOf } from '../src/game/economy.ts'
import {
  autoOptimizeFfpCards, computeRoundIncomeWithholding, createInitialFfpState,
  executeFfpComplianceReset, ffpTransferRestrictionError, previewGameFfp,
  setFfpRegistration, settleGameRoundFfp,
} from '../src/game/ffp.ts'
import { createInitialGame } from '../src/game/state.ts'
import { advanceSharedAccountSeason, createOwnerlessWorld, createWorldGameFromWorld, worldWageBill } from '../src/game/world.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { setGame, ui } from '../src/ui/state.ts'

function clubWithPayroll(total: number) {
  const game = createInitialGame(5501)
  game.season.index = 5
  game.season.tier = 'champions'
  game.ffp = createInitialFfpState(5)
  for (const player of game.roster) {
    player.contract = { clubId: 'player', wage: 0, expiresSeason: 7 }
  }
  game.roster[0].contract!.wage = total - previewGameFfp(game).totalCapHit
  economyOf(game).balance = 100_000_000
  setGame(game)
  ui.clubTab = 'ffp'
  return game
}

afterEach(() => {
  ui.clubTab = 'facilities'
  ui.ffpRegDraft = null
})

describe('S4 → S5 工资帽', () => {
  it('联机换季保留含商业加成的上季有效帽和合同周薪，读取存档后仍可对照', () => {
    const seed = 5502
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, 1_800_000_000_000)
    const clubId = world.clubs.find(club => club.tier === 'division1')!.id
    world.seasonIndex = 4
    for (const division of world.divisions) division.index = 4
    const game = createWorldGameFromWorld(world, clubId, seed, world.seasonStartedAt, freeStars, reserveStars)
    evaluateAndRollBoardSeason(game, { seasonIndex: 3, tier: 'division1', finish: 7, totalTeams: 20, clubIds: [clubId] })
    game.board!.current!.wageCap += 5_000
    const cap = boardEffectiveWageCap(game)!
    const wageBill = worldWageBill(game)
    expect(cap).toBeGreaterThan(game.board!.current!.wageCap)
    const next = structuredClone(world)
    next.seasonIndex = 5
    for (const division of next.divisions) division.index = 5
    advanceSharedAccountSeason(game, world, next, clubId, {}, { deferWorldHydration: true })
    expect(boardEffectiveWageCap(game)).toBeNull()
    expect(game.ffp?.previousBoardWages).toEqual({ cap, wageBill })
    setGame(JSON.parse(JSON.stringify(game)))
    ui.clubTab = 'ffp'
    const html = renderClub()
    expect(html).toContain('S4 末：硬帽 ' + cap.toLocaleString() + '，周薪 ' + wageBill.toLocaleString())
    expect(html).toContain(' / ' + (350_000).toLocaleString())
    ui.clubTab = 'board'
    expect(renderClub()).not.toMatch(/超帽无法签人|商业工资帽加成|滑块换算比率|board-budget-slider/)
  })

  it('联机轮次停在已结算轮时，下一轮预估与实际账单一致，多次查看不消耗宽限', () => {
    const game = clubWithPayroll(800_000)
    for (let round = 1; round <= 11; round++) {
      game.season.round = Math.max(1, round - 1)
      const evaluation = previewGameFfp(game)
      const tax = round <= 6 ? 0 : round <= 10 ? 25_000 : 50_000
      const withheld = round <= 6 ? 0 : round <= 10 ? 7_500 : 15_000
      const before = structuredClone(game.ffp)
      const html = renderClub()
      expect(game.ffp).toEqual(before)
      expect(evaluation.forecast).toMatchObject({ round, luxuryTax: tax, graceUsed: round === 5 || round === 6 })
      expect(html).toContain('第 ' + round + ' 轮预计应缴')
      expect(html).toContain(tax.toLocaleString() + ' 税 · ' + (withheld / 1_000) + '% 扣成')
      const income = computeRoundIncomeWithholding(evaluation, game.ffp!, round, 100_000)
      expect(income.withheld).toBe(withheld)
      const entry = settleGameRoundFfp(game, round, { revenueWithheld: income.withheld })
      expect(entry).toMatchObject({ paidLuxuryTax: tax, revenueWithheld: withheld })
      expect(settleGameRoundFfp(game, round)).toBe(entry)
    }
    game.season.finished = true
    expect(previewGameFfp(game).forecast).toBeNull()
  })

  it('四档前十轮不误报禁买，欠税单独限制，过渡结束后恢复限制', () => {
    const game = clubWithPayroll(2_500_000)
    game.season.round = 10
    expect(renderClub()).not.toContain('引援受限')
    expect(ffpTransferRestrictionError(game)).toBeNull()
    expect(previewGameFfp(game).forecast?.revCutRate).toBe(0.425)
    economyOf(game).ffpTaxArrears = 200
    expect(renderClub()).toContain('引援受限')
    delete economyOf(game).ffpTaxArrears
    settleGameRoundFfp(game, 10)
    expect(renderClub()).toContain('触发 FFP 4 档')
    expect(ffpTransferRestrictionError(game)).toContain('4 档')
  })

  it('首次锁阵后的默认注册不会随换人漂移，冬窗可用草稿试算换人后的占帽', () => {
    const game = clubWithPayroll(800_000)
    for (const p of game.roster) p.age = 24
    while (game.roster.length < 26) {
      const player = structuredClone(game.roster[1])
      player.id = 'reserve-' + game.roster.length
      player.age = 24
      game.roster.push(player)
    }
    const locked = previewGameFfp(game)
    const excluded = locked.players.find(player => !player.registered)!.playerId
    game.roster.find(player => player.id === excluded)!.contract!.wage = 12_000
    const bench = game.lineup.bench[0]
    game.lineup.bench[0] = excluded
    settleGameRoundFfp(game, 1, { evaluationOverride: locked })
    expect(previewGameFfp(game).registeredIds).not.toContain(excluded)
    const draft = locked.seniorRegisteredIds.map(id => id === bench ? excluded : id)
    game.season.round = 7
    expect(setFfpRegistration(game, draft).ok).toBe(false)
    game.season.round = 19
    economyOf(game).lastIncomeRound = 19
    ui.ffpRegDraft = draft
    const preview = renderClub()
    expect(preview).toContain('按注册草稿试算')
    expect(game.ffp?.registeredIds).toEqual(locked.seniorRegisteredIds)
    expect(setFfpRegistration(game, draft).ok).toBe(true)
    const confirmed = previewGameFfp(game)
    expect(confirmed.registeredIds).toContain(excluded)
    expect(confirmed.totalCapHit).not.toBe(locked.totalCapHit)
    expect(preview).toContain('计帽 ' + confirmed.totalCapHit.toLocaleString())
  })

  it('冠联升班马前十轮的 115% 宽容线按实际级别和轮次生效', () => {
    const game = clubWithPayroll(862_500)
    game.ffp!.promotedGrace = true
    game.season.round = 10
    expect(previewGameFfp(game)).toMatchObject({ tierLevel: 0, forecast: { luxuryTax: 0, graceUsed: false } })
    game.roster[0].contract!.wage++
    expect(previewGameFfp(game).tierLevel).toBe(1)
    game.roster[0].contract!.wage--
    game.season.round = 11
    expect(previewGameFfp(game).tierLevel).toBe(1)
    game.season.tier = 'division1'
    game.season.round = 10
    expect(previewGameFfp(game)).toMatchObject({ tierLevel: 3, forecast: { taxFactor: 0.5, violationPointsAdded: 0 } })
  })

  it('S5 先锋联赛（乙级）统一接入 FFP 20 万软帽，S4 则保持未启用且不改动阵容', () => {
    const game = clubWithPayroll(250_000)
    game.season.tier = 'division2'
    evaluateAndRollBoardSeason(game, { seasonIndex: 4, tier: 'division2', finish: 12, totalTeams: 20, clubIds: [] })
    expect(boardEffectiveWageCap(game)).toBeNull()
    const html = renderClub()
    expect(html).toContain(' / ' + (200_000).toLocaleString())
    expect(html).toContain('ffp-auto-cards')
    // 首次超帽 1 档享有 2 轮宽限期，第 3 轮（R13）起按 0.4× 征收 20,000 奢侈税且零扣分
    expect(settleGameRoundFfp(game, 11)).toMatchObject({ tier: 'division2', tierLevel: 1, paidLuxuryTax: 0, graceUsed: true, pointsDeducted: 0 })
    expect(settleGameRoundFfp(game, 12)).toMatchObject({ tier: 'division2', tierLevel: 1, paidLuxuryTax: 0, graceUsed: true, pointsDeducted: 0 })
    const r13 = settleGameRoundFfp(game, 13)
    expect(r13).toMatchObject({ tier: 'division2', tierLevel: 1, paidLuxuryTax: 20_000, pointsDeducted: 0 })
    expect(r13?.graceUsed).toBeFalsy()

    // S4 仍未启用 FFP，工具箱全部拦截且不改动状态
    const s4 = clubWithPayroll(300_000)
    s4.season.index = 4
    s4.season.tier = 'division2'
    if (s4.world) s4.world.seasonIndex = 4
    evaluateAndRollBoardSeason(s4, { seasonIndex: 3, tier: 'division2', finish: 12, totalTeams: 20, clubIds: [] })
    setGame(s4)
    const s4Html = renderClub()
    expect(s4Html).toContain('董事会硬帽 ' + boardEffectiveWageCap(s4)!.toLocaleString())
    expect(s4Html).not.toMatch(/ffp-auto-cards|ffp-compliance-reset|ffp-save-registration/)
    const before = structuredClone(s4.ffp)
    expect(setFfpRegistration(s4, []).ok).toBe(false)
    expect(executeFfpComplianceReset(s4, [s4.roster[0].id]).ok).toBe(false)
    expect(autoOptimizeFfpCards(s4).ok).toBe(false)
    expect(settleGameRoundFfp(s4, 1)).toBeNull()
    expect(s4.ffp).toEqual(before)
  })
})
