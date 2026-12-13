import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorldGame, worldTransferTeams } from '../src/game/world.ts'
import { aiTransferOffers, previewClubSigning, sellerSquadError } from '../src/game/market.ts'
import { exerciseLoanBuyOption, loanInFromAIClub } from '../src/game/transfer-contracts-loans.ts'
import { untrainedPlayer } from '../src/game/cards.ts'
import { negotiationDemands, negotiationTerms } from '../src/game/negotiation.ts'
import { releaseChance } from '../src/game/transfer-rules.ts'
import { offerPlayerOutToClubs } from '../src/game/transfer-selling.ts'
import { initialDisplayCA } from '../src/game/rating.ts'
import { mainAttrsFor } from '../src/game/scale.ts'
import type { AITransferOffer } from '../src/online.ts'
import { aiTransferMarket, onlineState } from '../src/online.ts'
import { esc, shortName } from '../src/ui/format.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderTransfer: typeof import('../src/ui/screens/transfer.ts').renderTransfer
let renderDetailOverlay: typeof import('../src/ui/screens/overlays.ts').renderDetailOverlay
let renderNegotiationOverlay: typeof import('../src/ui/screens/overlays.ts').renderNegotiationOverlay
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderTransfer } = await import('../src/ui/screens/transfer.ts'))
  ;({ renderDetailOverlay, renderNegotiationOverlay } = await import('../src/ui/screens/overlays.ts'))
})
afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  Object.assign(onlineState, { status: 'offline', user: null })
  Object.assign(aiTransferMarket, { offers: [], loading: false, loaded: false, error: '' })
  vi.unstubAllGlobals()
})
beforeEach(() => {
  setGame(createWorldGame(20241107))
  Object.assign(ui, { screen: 'transfer', transferTab: 'ai', aiBuyTeam: 'ALL', aiBuyPos: 'ALL', aiBuySearch: '', aiBuyPage: 0, detailPlayerId: null, negotiation: null })
  Object.assign(onlineState, { status: 'offline', user: null })
  Object.assign(aiTransferMarket, { offers: [], loading: false, loaded: false, error: '' })
})

function foreignOffer() {
  const local = new Set(game.aiTeams.map(team => team.id))
  const offers = aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) })
  const found = offers.find(item => !local.has(item.team.id) && item.asking !== null && !sellerSquadError(item.team, item.player))!
  expect(found).toBeDefined()
  return found
}

describe('世界 AI 转会界面', () => {
  it('shows the active club or player negotiation cooldown before market value', () => {
    const { team, player } = foreignOffer()
    const now = Date.now()
    ui.aiBuyTeam = team.id
    ui.aiBuySearch = player.name
    game.transferLedger = { installmentsOut: [], installmentsIn: [], addOnsPending: [], sellOnClauses: [], preContracts: [], activeLoans: [], negotiationCooldowns: { [`club:${team.id}:${player.id}`]: now + 60_000, [`player:${player.id}`]: now + 120_000 } }
    const html = renderTransfer()
    expect(html).toContain('<th>冷却</th>')
    expect(html).toContain(`data-radar-cooldown="${now + 120_000}"`)
    expect(html.indexOf('<th>冷却</th>')).toBeLessThan(html.indexOf('身价</th>'))
    game.transferLedger.negotiationCooldowns![`club:${team.id}:${player.id}`] = now - 1
    game.transferLedger.negotiationCooldowns![`player:${player.id}`] = now - 1
    expect(renderTransfer()).not.toContain('data-radar-cooldown=')
  })

  it('keeps the recommendation button enabled after a legacy zero-bid attempt', () => {
    const player = game.roster.find(item => item.positions.GK === 0 && !item.youthOrigin)!
    const now = Date.now()
    player.transferSettings = { status: 'open', lastOfferedOutAt: now - 1_000 }
    ui.transferTab = 'sell'
    expect(renderTransfer()).toContain('<table class="dt transfer-table">')

    const button = () => [...renderTransfer().matchAll(/<button[^>]*data-action="offer-player-out"[^>]*>/g)]
      .map(([markup]) => markup).find(markup => markup.includes(`data-player="${esc(player.id)}"`))
    expect(button()).toBeDefined()
    expect(button()).not.toContain('disabled')
    expect(offerPlayerOutToClubs({ game, playerId: player.id, clubs: [], now })).toMatchObject({ ok: true, offers: [] })
    expect(button()).not.toContain('disabled')
  })

  it('marks an active loan beside the player name and removes the badge after a buyout', async () => {
    const { renderAcademy } = await import('../src/ui/screens/academy.ts')
    const { renderClub } = await import('../src/ui/screens/club.ts')
    const { renderLineup } = await import('../src/ui/screens/lineup.ts')
    const team = game.aiTeams[0]
    const player = team.players.find((item) => item.positions.GK === 0 && !team.lineup.starters.some((slot) => slot.playerId === item.id))!
    player.age = 21
    const loan = loanInFromAIClub({ game, team, player, wageShare: 0.5, promisedRole: 'first-team', futureFee: 400_000 })
    expect(loan.ok, loan.error).toBe(true)

    game.lineup.bench[0] = player.id
    Object.assign(ui, { transferTab: 'sell', clubTab: 'contracts', detailPlayerId: player.id, playerDetailView: 'profile', lineupDraft: null })
    const badge = `<span class="tag bad loan-badge" title="租入球员 · 来自 ${esc(team.name)}">租</span>`
    for (const render of [renderAcademy, renderLineup, renderClub, renderTransfer]) {
      expect(render()).toContain(`>${esc(player.name)}</button>${badge}`)
    }
    expect(renderLineup()).toContain(`>${esc(shortName(player.name))}</span>${badge}`)
    expect(renderDetailOverlay()).toContain(`<h1 class="profile-name-row">${esc(player.name)}${badge}`)
    const regular = game.roster.find((item) => item.id !== player.id)!
    expect(renderAcademy()).not.toContain(`>${esc(regular.name)}</button>${badge}`)

    const buyout = exerciseLoanBuyOption(game, loan.agreement!.id)
    expect(buyout.ok, buyout.error).toBe(true)
    expect(renderAcademy()).not.toContain('loan-badge')
    expect(renderDetailOverlay()).not.toContain('loan-badge')
  })

  it('离线按全世界球队和姓名筛选，并可预览跨赛区球员及谈判', () => {
    const { team, player, asking } = foreignOffer()
    const before = game.aiTeams.map(item => item.id)
    ui.aiBuyTeam = team.id
    ui.aiBuySearch = player.name
    const html = renderTransfer()
    expect(html).toContain('<table class="dt transfer-table">')
    expect(html).toContain('全世界 AI 球队')
    expect(html).toContain(`data-team="${team.id}" data-player="${player.id}"`)
    expect(html).toMatch(/<button[^>]*data-action="club-buy-ai"[^>]*>谈判<\/button>/)
    expect(html).toContain(player.name)
    ui.detailPlayerId = player.id
    expect(renderDetailOverlay()).toContain(player.name)
    const answers = { goal: 'title' as const, role: 'star' as const }
    ui.negotiation = { kind: 'club', clubId: team.id, playerId: player.id, asking: asking!, value: 1, offer: asking!, ...answers }
    const preview = previewClubSigning(game, team, player, asking!, answers)
    ui.negotiation.value = preview.value
    const dialog = renderNegotiationOverlay()
    expect(dialog).toContain('<div class="kicker">转会谈判桌 · 两阶段谈判 · ')
    expect(dialog).toContain(team.name)
    expect(dialog).toContain('阶段 1 / 2')
    expect(dialog).toContain(`${Math.round(preview.club.chance * 100)}%`)
    expect(game.aiTeams.map(item => item.id)).toEqual(before)
  })

  it('联机仅用服务器公开报价显示跨区球员，不依赖本地完整球员', () => {
    const { team, player: source, asking, terms } = foreignOffer()
    const player = untrainedPlayer(source)
    const quote: AITransferOffer = {
      teamId: team.id, teamName: team.name,
      player: { id: player.id, name: player.name, enName: player.enName, country: player.country, era: player.era, age: player.age, foot: player.foot, height: player.height, positions: player.positions, detailedPositions: player.detailedPositions, traitId: player.traitId, skills: player.skills, skillTiers: player.skillTiers, ca: initialDisplayCA(player), attrs: Object.fromEntries(mainAttrsFor(player.positions.GK > 0).map(key => [key, player.attrs[key]])) },
      asking, terms, blocked: null, demands: negotiationDemands(game, player),
    }
    Object.assign(onlineState, { status: 'online', user: { id: 'coach', username: 'coach' } })
    aiTransferMarket.offers = [quote]
    aiTransferMarket.loaded = true
    ui.aiBuySearch = player.name
    const until = Date.now() + 60_000
    game.transferLedger = { installmentsOut: [], installmentsIn: [], addOnsPending: [], sellOnClauses: [], preContracts: [], activeLoans: [], negotiationCooldowns: { [`club:${team.id}:${player.id}`]: until } }
    const html = renderTransfer()
    expect(html).toContain(`data-radar-cooldown="${until}"`)
    expect(html).toContain('全世界 AI 球队')
    expect(html).toContain('刷新名单')
    expect(html).toContain(`data-team="${team.id}" data-player="${player.id}"`)
    expect(game.aiTeams.some(item => item.id === team.id)).toBe(false)
    ui.detailPlayerId = player.id
    expect(renderDetailOverlay()).toContain('位置熟练度')
    const answers = { goal: 'title' as const, role: 'star' as const }
    ui.negotiation = { kind: 'club', clubId: team.id, playerId: player.id, asking: asking!, value: terms.value, offer: asking!, ...answers }
    const clubPct = Math.round(releaseChance(terms, asking!) * 100)
    const dialog = renderNegotiationOverlay()
    expect(dialog).toContain(team.name)
    expect(dialog).toContain(`${clubPct}%`)
    quote.blocked = '卖方人数不足'
    const blockedHtml = renderTransfer()
    const blockedRow = blockedHtml.match(new RegExp(`<tr[^>]*data-key="${player.id}"[^>]*>[\\s\\S]*?</tr>`))![0]
    expect(blockedRow).toContain('暂不可谈')
    expect(blockedRow).not.toContain('非卖品')
    expect(blockedRow).not.toContain(`>${asking!.toLocaleString()}<`)
    const blocked = blockedRow.match(new RegExp(`<button[^>]*data-action="club-buy-ai"[^>]*data-team="${team.id}"[^>]*>`))![0]
    expect(blocked).toContain('disabled')
    expect(blocked).toContain('卖方人数不足')
    expect(game.aiTeams.some(item => item.id === team.id)).toBe(false)

    quote.blocked = null
    game.activeMatch = {} as typeof game.activeMatch
    const matchHtml = renderTransfer()
    expect(matchHtml).toContain('比赛进行中暂不可谈判')
    const matchBtn = matchHtml.match(new RegExp(`<button[^>]*data-action="club-buy-ai"[^>]*data-team="${team.id}"[^>]*>`))![0]
    expect(matchBtn).toContain('disabled')
    expect(matchBtn).toContain('比赛进行中暂不可谈判')
  })

  it('极简转会 UI：买人隐藏冗余探价按钮、卖人提供一键9折速卖与非卖切换、谈判弹窗折叠高级项并展示一键签约', () => {
    const { team, player, asking } = foreignOffer()
    ui.aiBuyTeam = team.id
    ui.aiBuySearch = player.name
    const buyHtml = renderTransfer()
    expect(buyHtml).not.toContain('data-action="transfer-intel"')

    ui.transferTab = 'sell'
    const sellHtml = renderTransfer()
    expect(sellHtml).toContain('data-action="quick-sell-player"')
    expect(sellHtml).toContain('data-action="toggle-not-for-sale"')

    const demands = negotiationDemands(game, player)
    const preview = previewClubSigning(game, team, player, asking!, { goal: demands.goal, role: demands.role })
    ui.negotiation = {
      kind: 'club', clubId: team.id, playerId: player.id, asking: asking!, value: preview.value,
      offer: asking!, upfront: asking!, goal: demands.goal, role: demands.role, wage: demands.expectedWage, signingFee: demands.expectedSigningFee, years: 3,
    }
    const dialog = renderNegotiationOverlay()
    expect(dialog).toContain('data-action="nego-quick-sign"')
    expect(dialog).toContain('一键签约')
    expect(dialog).toContain('<details class="nego-advanced">')
  })

  it('仅限互换（swapOnly）目标在雷达显示「仅限互换」且保持谈判按钮可点，弹窗自动展开互换区并在选人后解锁', () => {
    const { team, player, asking, terms } = foreignOffer()
    const quote: AITransferOffer = {
      teamId: team.id,
      teamName: team.name,
      player: {
        id: player.id, name: player.name, enName: player.enName, country: player.country, era: player.era, age: player.age,
        foot: player.foot, height: player.height, positions: player.positions, detailedPositions: player.detailedPositions,
        traitId: player.traitId, skills: player.skills, skillTiers: player.skillTiers,
        ca: initialDisplayCA(player),
        attrs: Object.fromEntries(mainAttrsFor(player.positions.GK > 0).map((key) => [key, player.attrs[key]])),
      },
      asking,
      terms,
      blocked: '对方阵容只剩 22 人，不再放人（可附带同位置球员互换）',
      swapOnly: true,
      demands: negotiationDemands(game, player),
    }
    Object.assign(onlineState, { status: 'online', user: { id: 'coach', username: 'coach' } })
    aiTransferMarket.offers = [quote]
    aiTransferMarket.loaded = true
    ui.aiBuySearch = player.name
    ui.aiBuyOnlyAvailable = true
    const html = renderTransfer()
    const row = html.match(new RegExp(`<tr[^>]*data-key="${player.id}"[^>]*>[\\s\\S]*?</tr>`))![0]
    expect(row).toContain('仅限互换')
    expect(row).toContain('互换谈')
    const btn = row.match(new RegExp(`<button[^>]*data-action="club-buy-ai"[^>]*data-team="${team.id}"[^>]*>`))![0]
    expect(btn).not.toContain('disabled')

    // 未选互换球员时自动展开高级区且拦截纯现金提交
    const demands = quote.demands
    ui.negotiation = {
      kind: 'club', clubId: team.id, playerId: player.id, asking: asking!, value: terms.value,
      offer: asking!, upfront: asking!, goal: demands.goal, role: demands.role, wage: demands.expectedWage, signingFee: demands.expectedSigningFee, years: 3,
    }
    const beforeSwap = renderNegotiationOverlay()
    expect(beforeSwap).toContain('<details class="nego-advanced" open>')
    expect(beforeSwap).toContain('必选球员互换')
    expect(beforeSwap).toContain('不再放人（可附带同位置球员互换）')

    // 选入同位置合规互换球员后解除拦截
    const swapFit = structuredClone(player)
    swapFit.id = 'ui-swap-fit'
    swapFit.name = '互换适配球员'
    delete swapFit.loan
    delete swapFit.youthOrigin
    game.roster.push(swapFit)
    ui.negotiation.swapIds = [swapFit.id]
    const afterSwap = renderNegotiationOverlay()
    expect(afterSwap).not.toContain('不再放人（可附带同位置球员互换）')
    expect(afterSwap).toContain('当前方案等效估值')
  })
})
