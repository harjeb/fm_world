import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { startTraining } from '../src/game/actions.ts'
import { addTrainedCard, equipCard } from '../src/game/cards.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { createAIClub, reconcileAIClubCeilingBreak } from '../src/game/ai-club.ts'
import { reconcileCeilingBreakCards } from '../src/game/peak-reward.ts'
import { applyCupCeilingReward, effectiveClubCeilings, effectiveTrainingCeilings } from '../src/game/cup-rewards.ts'
import { grantBookSkill } from '../src/game/legend-learning.ts'
import { personalHiddenCeiling } from '../src/game/hidden-ceilings.ts'
import {
  MAX_ATTR_BREAKTHROUGHS_PER_ATTR,
  MAX_TOTAL_CEILING_BONUS,
  applyPeakBreakthrough,
  playerAttrBreakthroughCount,
  remainingCeilingBonusRoom,
  useAttrBreakthroughBook,
} from '../src/game/peak-milestones.ts'
import {
  SHOP_BREAKTHROUGH_BOOK_LIST,
  SHOP_BREAKTHROUGH_BOOK_PRICE,
  attrBreakthroughBookCount,
  buyShopItem,
  ensureShop,
  seasonItemPurchaseCount,
} from '../src/game/shop.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'
import { renderShop } from '../src/ui/screens/shop.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { renderTraining } from '../src/ui/screens/training.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { game as uiGame, ui } from '../src/ui/state.ts'

const servers: AppServer[] = []
const dirs: string[] = []

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-shop-bt-'))
  dirs.push(dir)
  const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = (app.server.address() as AddressInfo).port
  return { app, base: `http://127.0.0.1:${port}`, dir }
}

afterEach(() => {
  for (const app of servers.splice(0)) app.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('商店每赛季属性突破书（+100 / 500 点）与共享 2 本上限', () => {
  it('覆盖全部 12 项主属性，每赛季每项限兑 1 本（500 点），换季刷新限购且保留库存', () => {
    expect(SHOP_BREAKTHROUGH_BOOK_LIST).toHaveLength(12)
    expect(SHOP_BREAKTHROUGH_BOOK_PRICE).toBe(500)
    expect(SHOP_BREAKTHROUGH_BOOK_LIST.every((item) => item.price === 500 && item.cap === 1)).toBe(true)

    const game = createInitialGame(401)
    ensureShop(game)
    game.shop!.points = 1200

    // 第 1 赛季可买 1 本射门突破书，第 2 次被当季限购拦截
    const buy1 = buyShopItem(game, 'attr_breakthrough_shooting')
    expect(buy1).toMatchObject({ ok: true, itemId: 'attr_breakthrough_shooting', price: 500, points: 700 })
    expect(attrBreakthroughBookCount(game, 'shooting')).toBe(1)
    expect(seasonItemPurchaseCount(game, 'attr_breakthrough_shooting')).toBe(1)

    const buyDup = buyShopItem(game, 'attr_breakthrough_shooting')
    expect(buyDup.ok).toBe(false)
    expect(game.shop!.points).toBe(700)

    // 同赛季仍可购买其他属性的突破书
    const buyPass = buyShopItem(game, 'attr_breakthrough_passing')
    expect(buyPass.ok).toBe(true)
    expect(game.shop!.points).toBe(200)
    expect(attrBreakthroughBookCount(game, 'passing')).toBe(1)

    // 换到第 2 赛季：当季限购清零可再买 1 本，且原有库存跨赛季保留累加
    game.season.index = 2
    if (game.world) game.world.seasonIndex = 2
    game.shop!.points = 500
    expect(seasonItemPurchaseCount(game, 'attr_breakthrough_shooting')).toBe(0)
    const buyS2 = buyShopItem(game, 'attr_breakthrough_shooting')
    expect(buyS2.ok).toBe(true)
    expect(attrBreakthroughBookCount(game, 'shooting')).toBe(2)
  })

  it('按位置校验主属性，同步培养会话上限，并与巅峰属性突破卡共享每名球员每项 2 次上限', () => {
    const game = createInitialGame(402)
    const field = game.roster.find((p) => p.positions.GK === 0)!
    const otherField = game.roster.find((p) => p.positions.GK === 0 && p.id !== field.id)!
    const gk = game.roster.find((p) => p.positions.GK > 0)!

    field.ceilings.passing = 1400
    field.ceilings.shooting = 1400
    gk.ceilings.composure = 1400
    gk.ceilings.passing = 1400
    game.attrBreakthroughBooks = { passing: 3, shooting: 2, composure: 2, reflexes: 1 }
    game.pve!.peak.breakthroughCards = 2

    // 外场不能吃门将主属性（镇定/反应）；门将不能吃外场专属主属性（射门），但能吃镇定与传球
    expect(useAttrBreakthroughBook(game, field.id, 'composure').ok).toBe(false)
    expect(useAttrBreakthroughBook(game, field.id, 'reflexes').ok).toBe(false)
    expect(useAttrBreakthroughBook(game, gk.id, 'shooting').ok).toBe(false)
    expect(useAttrBreakthroughBook(game, gk.id, 'composure')).toMatchObject({ ok: true, amount: 100, usedCount: 1, limit: 2 })
    expect(gk.ceilings.composure).toBe(1500)

    // 开启培养后使用突破书：同步提高培养候选卡上限且不改当前属性
    expect(startTraining(game, field.id, 11).ok).toBe(true)
    const session = game.training[field.id]!
    const attrBefore = field.attrs.passing
    const capBefore = effectiveTrainingCeilings(session).passing

    // 第 1 次：商店传球突破书
    const use1 = useAttrBreakthroughBook(game, field.id, 'passing')
    expect(use1).toMatchObject({ ok: true, amount: 100, usedCount: 1, limit: MAX_ATTR_BREAKTHROUGHS_PER_ATTR })
    expect(field.ceilings.passing).toBe(1500)
    expect(field.attrs.passing).toBe(attrBefore)
    expect(effectiveTrainingCeilings(session).passing).toBe(capBefore + 100)
    expect(attrBreakthroughBookCount(game, 'passing')).toBe(2)

    // 第 2 次：巅峰之路通用属性突破卡（共享同一计数 -> 达到 2/2）
    const use2 = applyPeakBreakthrough(game, field.id, 'passing')
    expect(use2).toMatchObject({ ok: true, amount: 100, usedCount: 2, limit: MAX_ATTR_BREAKTHROUGHS_PER_ATTR })
    expect(field.ceilings.passing).toBe(1600)
    expect(playerAttrBreakthroughCount(field, 'passing')).toBe(2)
    expect(game.pve!.peak.breakthroughCards).toBe(1)

    // 第 3 次：无论是商店突破书还是巅峰突破卡均被 2 次共享上限拦截，且不消耗库存
    const blockedBook = useAttrBreakthroughBook(game, field.id, 'passing')
    expect(blockedBook.ok).toBe(false)
    expect(attrBreakthroughBookCount(game, 'passing')).toBe(2)

    const blockedCard = applyPeakBreakthrough(game, field.id, 'passing')
    expect(blockedCard.ok).toBe(false)
    expect(game.pve!.peak.breakthroughCards).toBe(1)

    // 同一球员的另一主属性、以及另一名球员的传球属性仍可继续突破
    expect(useAttrBreakthroughBook(game, field.id, 'shooting')).toMatchObject({ ok: true, usedCount: 1 })
    expect(useAttrBreakthroughBook(game, otherField.id, 'passing')).toMatchObject({ ok: true, usedCount: 1 })
  })

  it('商店界面与 Agent API 完整展示属性突破书并支持兑换与使用', () => {
    const game = createInitialGame(403)
    ensureShop(game)
    game.shop!.points = 1000
    const field = game.roster.find((p) => p.positions.GK === 0)!
    field.ceilings.shooting = 1350

    const viewBefore = agentView(game, Date.now()) as any
    expect(viewBefore.shop.breakthroughBookLimitPerAttr).toBe(2)
    expect(viewBefore.shop.breakthroughBooks).toHaveLength(12)
    const shootOffer = viewBefore.shop.breakthroughBooks.find((item: any) => item.attr === 'shooting')
    expect(shootOffer).toMatchObject({ id: 'attr_breakthrough_shooting', price: 500, cap: 1, remaining: 1, owned: 0 })

    expect(applyAgentAction(game, { action: 'buy_shop_item', itemId: 'attr_breakthrough_shooting' }).ok).toBe(true)
    const useRes = applyAgentAction(game, { action: 'use_attr_breakthrough_book', playerId: field.id, attr: 'shooting' })
    expect(useRes.ok).toBe(true)
    expect(field.ceilings.shooting).toBe(1450)

    const viewAfter = agentView(game, Date.now()) as any
    const rosterEntry = viewAfter.roster.find((p: any) => p.id === field.id)
    expect(rosterEntry.attrBreakthroughLimit).toBe(2)
    expect(rosterEntry.attrBreakthroughCounts.shooting).toBe(1)

    // UI 渲染校验：商店、球员详情、培养页与球员名单均展示突破次数
    const prevShop = uiGame.shop
    const prevBooks = uiGame.attrBreakthroughBooks
    const prevDetailId = ui.detailPlayerId
    const prevDetailView = ui.playerDetailView
    const prevTrainingId = ui.trainingPlayerId
    const uiPlayer = uiGame.roster.find((p) => p.positions.GK === 0)!
    const prevCounts = uiPlayer.attrBreakthroughCounts
    try {
      uiGame.shop = { points: 600, seasonClaims: {}, peakClaimedStages: [] }
      uiGame.attrBreakthroughBooks = { shooting: 1 }
      uiPlayer.attrBreakthroughCounts = { shooting: 1, passing: 2 }
      const html = renderShop()
      expect(html).toContain('属性突破书')
      expect(html).toContain('射术突破书')
      expect(html).toContain('扑救反应突破书')
      expect(html).toContain('镇定突破书')
      expect(html).toContain('兑换（500 点）')
      expect(html).toContain('data-action="use-attr-breakthrough-book"')
      expect(html).toContain('data-attr="shooting"')

      ui.detailPlayerId = uiPlayer.id
      ui.playerDetailView = 'profile'
      const detailHtml = renderDetailOverlay()
      expect(detailHtml).toContain('class="attr-bt active"')
      expect(detailHtml).toContain('破 1/2')
      expect(detailHtml).toContain('class="attr-bt maxed"')
      expect(detailHtml).toContain('破 2/2')
      expect(detailHtml).toContain('破 0/2')

      ui.trainingPlayerId = uiPlayer.id
      const trainingHtml = renderTraining()
      expect(trainingHtml).toContain('破 1/2')
      expect(trainingHtml).toContain('破 2/2')

      const academyHtml = renderAcademy()
      expect(academyHtml).toContain('class="attr-bt-mini active">1/2</sub>')
      expect(academyHtml).toContain('class="attr-bt-mini maxed">2/2</sub>')
      expect(academyHtml).toContain('已突破 1/2 次')
    } finally {
      uiGame.shop = prevShop
      uiGame.attrBreakthroughBooks = prevBooks
      ui.detailPlayerId = prevDetailId
      ui.playerDetailView = prevDetailView
      ui.trainingPlayerId = prevTrainingId
      uiPlayer.attrBreakthroughCounts = prevCounts
    }
  })

  it('联机接口 /api/shop/buy 与 /api/shop/use-breakthrough-book 权威结算且防客户端伪造库存或清零计数', async () => {
    const first = await startServer()
    const reg = await fetch(`${first.base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bt_coach', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const { token } = await reg.json() as { token: string }
    await first.app.flush()
    first.app.close()
    servers.pop()

    const stored = readStoredAccounts(first.dir)
    const acc = stored.accounts.find((row) => row.username === 'bt_coach')!
    acc.game.shop = { points: 500, seasonClaims: {}, peakClaimedStages: [] }
    const target = acc.game.roster.find((p) => p.positions.GK === 0)!
    target.ceilings.shooting = 1400
    writeStoredAccounts(first.dir, stored)

    const restarted = createAppServer({ dataDir: first.dir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(restarted)
    await new Promise<void>((resolve) => restarted.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Connection: 'close' }

    const buyRes = await fetch(`${base}/api/shop/buy`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ itemId: 'attr_breakthrough_shooting' }),
    })
    expect(buyRes.status).toBe(200)
    const bought = await buyRes.json() as any
    expect(bought.game.shop.points).toBe(0)
    expect(bought.game.attrBreakthroughBooks.shooting).toBe(1)

    const useRes = await fetch(`${base}/api/shop/use-breakthrough-book`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ playerId: target.id, attr: 'shooting' }),
    })
    expect(useRes.status).toBe(200)
    const used = await useRes.json() as any
    expect(used.usedCount).toBe(1)
    expect(used.game.attrBreakthroughBooks).toBeUndefined()
    const updatedPlayer = used.game.roster.find((p: any) => p.id === target.id)
    expect(updatedPlayer.ceilings.shooting).toBe(1500)
    expect(updatedPlayer.attrBreakthroughCounts.shooting).toBe(1)

    // 尝试通过 PUT /api/game 伪造库存并清零 attrBreakthroughCounts -> 被服务器拒绝还原
    const forged = structuredClone(used.game)
    forged.attrBreakthroughBooks = { shooting: 99 }
    forged.roster.find((p: any) => p.id === target.id).attrBreakthroughCounts = {}
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: forged, baseRevision: used.revision }),
    })
    expect(putRes.status).toBe(200)
    const loaded = await (await fetch(`${base}/api/game`, { headers })).json() as any
    expect(loaded.game.attrBreakthroughBooks).toBeUndefined()
    expect(loaded.game.roster.find((p: any) => p.id === target.id).attrBreakthroughCounts.shooting).toBe(1)
  }, 45_000)

  it('所有上限奖励（杯赛+成就+教练+技能书+突破卡/书）单项合计封顶 +500，并同步倒扣夹回超限旧卡与 AI 卡', () => {
    const game = createInitialGame(406)
    const field = game.roster.find((p) => p.positions.GK === 0)!
    field.ceilings.shooting = 1300
    field.ceilings.passing = 1300
    field.attrs.shooting = 1200

    // 1. 全局奖励超 500（星联 250 + 满成就 250 + 彩教练 200 + 彩上限突破 70 = 770）→ 仅生效 +500，隐藏联动同步按 +500 折算 +5.0
    const effOver = effectiveClubCeilings(field, 700, 70, 2)
    expect(effOver.shooting).toBe(1300 + MAX_TOTAL_CEILING_BONUS)
    const baseVision = personalHiddenCeiling(field, 'vision')
    expect(effOver.vision).toBe(Math.min(40, Math.round((baseVision + 5) * 10) / 10))

    // 2. 俱乐部奖励 +350（星联 250 + 100 成就）时，吃 1 本突破书 +100 -> 有效 +450；吃第 2 本受 +500 封顶有效只再增 +50
    applyCupCeilingReward(game, 'cross') // +250
    game.achievements = { version: 1, claimed: { feat_league_streak_10: { claimedAt: 1 } } } // +100 => club=350
    game.attrBreakthroughBooks = { shooting: 3, passing: 2 }
    game.pve!.peak.breakthroughCards = 2

    expect(remainingCeilingBonusRoom(game, field, 'shooting')).toBe(150)
    const b1 = useAttrBreakthroughBook(game, field.id, 'shooting')
    expect(b1).toMatchObject({ ok: true, amount: 100, effectiveAmount: 100, usedCount: 1 })
    expect(effectiveClubCeilings(field, 350, 0, 2).shooting).toBe(1750) // 1300 + 450

    expect(remainingCeilingBonusRoom(game, field, 'shooting')).toBe(50)
    const b2 = useAttrBreakthroughBook(game, field.id, 'shooting')
    expect(b2).toMatchObject({ ok: true, amount: 100, effectiveAmount: 50, usedCount: 2 })
    expect(effectiveClubCeilings(field, 350, 0, 2).shooting).toBe(1800) // 1300 + 500（封顶！）
    // 再叠加彩《上限突破》+70 与巅峰书《射手直觉》+50 仍严格封顶 +500
    expect(effectiveClubCeilings(field, 350, 70, 2).shooting).toBe(1800)
    expect(startTraining(game, field.id, 19).ok).toBe(true)
    const session = game.training[field.id]!
    expect(grantBookSkill(session, { id: 'lg_peak_striker', tier: 'rainbow' }).ok).toBe(true)
    expect(effectiveTrainingCeilings(session).shooting).toBe(1800)

    // 3. 当俱乐部自身已达 +500（星联 250 + 满成就 250）时，继续吃突破书或巅峰突破卡自动拦截且不扣库存
    game.achievements.claimed.feat_league_streak_5 = { claimedAt: 1 }
    game.achievements.claimed.feat_season_player_50_goals = { claimedAt: 1 }
    game.achievements.claimed.feat_five_goals_player = { claimedAt: 1 } // club=500
    expect(remainingCeilingBonusRoom(game, field, 'passing')).toBe(0)
    const blockedBook = useAttrBreakthroughBook(game, field.id, 'passing')
    expect(blockedBook.ok).toBe(false)
    expect(game.attrBreakthroughBooks.passing).toBe(2)
    const blockedCard = applyPeakBreakthrough(game, field.id, 'passing')
    expect(blockedCard.ok).toBe(false)
    expect(game.pve!.peak.breakthroughCards).toBe(2)

    // 4. 存量超限旧卡（无论是否携带《上限突破》）与进行中候选全部倒扣夹回「基础个人上限 + 500」
    const oldSess = createTrainingSession(field, 202)
    oldSess.candidate.attrs.shooting = 1960 // field 基础上限 1300，吃了 2 本书（personal=1500, embedded=200），新上限 1800
    oldSess.candidate.attrs.passing = 1920 // 基础上限 1300，新上限 1800
    oldSess.candidate.skills = [] // 不带 lg_ceiling_break 也必须夹回！
    oldSess.completed = true
    const oldCard = addTrainedCard(game, oldSess)
    expect(equipCard(game, field.id, oldCard.id).ok).toBe(true)
    session.candidate.attrs.shooting = 1980

    expect(reconcileCeilingBreakCards(game)).toBe(true)
    expect(oldCard.attrs.shooting).toBe(1800)
    expect(oldCard.attrs.passing).toBe(1800)
    expect(field.attrs.shooting).toBe(1800)
    expect(field.attrs.passing).toBe(1800)
    expect(session.candidate.attrs.shooting).toBe(1800)
    // 严格幂等
    expect(reconcileCeilingBreakCards(game)).toBe(false)

    // 5. AI 球队无《上限突破》但超过 baseCap + 500 的旧卡与现役属性同样倒扣夹回并重算评分
    const aiPlayer = structuredClone(field)
    aiPlayer.attrs.shooting = 1975
    aiPlayer.skills = []
    const aiClub = createAIClub({ id: 'ai_06', tier: 'champions' }, 42)
    aiClub.cards['0'] = {
      rating: 1750,
      attrs: { ...aiPlayer.attrs },
      skills: [],
      skillTiers: {},
      owner: aiPlayer.seedId,
    }
    expect(reconcileAIClubCeilingBreak('ai_06', aiClub, { clubId: 'ai_06', players: [aiPlayer] } as any)).toBe(true)
    expect(aiClub.cards['0'].attrs.shooting).toBe(1800)
    expect(aiPlayer.attrs.shooting).toBe(1800)
    expect(aiClub.cards['0'].rating).toBeLessThan(1750)
    expect(reconcileAIClubCeilingBreak('ai_06', aiClub, { clubId: 'ai_06', players: [aiPlayer] } as any)).toBe(false)
  })
})
