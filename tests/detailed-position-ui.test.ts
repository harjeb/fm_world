import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createTrainingSession, performTrainingAction } from '../src/game/training.ts'
import { addTrainedCard } from '../src/game/cards.ts'
import { detailedPositionValue } from '../src/game/detailed-positions.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { emptyAutoSubs } from '../src/game/match/management.ts'
import { STYLES_REV3 } from '../src/game/pes/tactics.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderTraining: typeof import('../src/ui/screens/training.ts').renderTraining
let buildTrainingRequest: typeof import('../src/ui/screens/training.ts').buildTrainingRequest
let renderLineup: typeof import('../src/ui/screens/lineup.ts').renderLineup
let renderInventory: typeof import('../src/ui/screens/inventory.ts').renderInventory
let originalGame: typeof game
let originalUi: typeof ui
beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderTraining, buildTrainingRequest } = await import('../src/ui/screens/training.ts'))
  ;({ renderLineup } = await import('../src/ui/screens/lineup.ts'))
  ;({ renderInventory } = await import('../src/ui/screens/inventory.ts'))
})
afterAll(() => { setGame(originalGame); Object.assign(ui, originalUi); vi.unstubAllGlobals() })
beforeEach(() => {
  setGame(createInitialGame(12))
  Object.assign(ui, originalUi, { trainingPlayerId: null, trainingBookIds: [], trainingTeammateIds: [], lineupDraft: null, autoSubsDraft: null, lineupSlot: null })
})

describe('教练检查', () => {
  it('只显示一条「被克制阵容」，并随未保存的战术变化', () => {
    const draft = autoFillLineup(game.roster, '4-3-3')
    ui.lineupDraft = draft
    const check = () => renderLineup().match(/<h3>教练检查<\/h3>([\s\S]*?)<\/section>/)![1].replace(/<[^>]+>/g, '')
    const first = check()
    expect(first).toContain('被克制阵容：5-3-2 低位直传反击')
    expect(first).toContain('教练建议：')
    expect(first.match(/被克制阵容：/g)).toHaveLength(1)
    expect(first).not.toContain('最怕遇到')
    draft.tacticalInstructions = structuredClone(STYLES_REV3.blank.instructions)
    expect(check()).toContain('被克制阵容：4-3-3 高位压迫')
    draft.starters.pop()
    expect(check()).not.toContain('被克制阵容：')
  })

  it('停赛仅显示本队仍在停赛的球员姓名，不显示对手和离队球员的编号', () => {
    const [suspended, cleared] = game.roster
    const opponent = game.aiTeams[0].players[0]
    game.suspensions = {
      [suspended.id]: { matches: 1, atRound: 2 },
      [cleared.id]: { matches: 0, atRound: 1 },
      [opponent.id]: { matches: 2, atRound: 2 },
      'd2n_05-former-player': { matches: 4, atRound: 2 },
    }
    const html = renderLineup()
    const check = html.match(/<h3>教练检查<\/h3>([\s\S]*?)<\/section>/)![1].replace(/<[^>]+>/g, '')
    expect(check).toContain(`${suspended.name} 停赛 1 场`)
    expect(check.match(/停赛 \d+ 场/g)).toEqual(['停赛 1 场'])
    expect(game.suspensions[opponent.id]?.matches).toBe(2)
  })
})

describe('细分位置界面', () => {
  it('培养选择细分位置并实际只提升选中位置', () => {
    const player = game.roster.find(item => item.positions.GK === 0)!
    player.positions.W = player.basePositions.W = 0
    player.detailedPositions = { LB: 0, RB: 0 }
    player.baseDetailedPositions = { LB: 0, RB: 0 }
    const session = createTrainingSession(player, 123)
    delete session.scheduleVersion
    game.training[player.id] = session
    Object.assign(ui, { screen: 'training', trainingPlayerId: player.id, trainingKind: 'position', trainingPosition: 'LB' })
    const html = renderTraining()
    for (const label of ['左后卫', '中后卫', '右后卫', '后腰', '左前卫', '中前卫', '右前卫', '前腰', '左边锋', '影锋', '中锋', '右边锋']) expect(html).toContain(label)
    expect(html).toMatch(/<option value="LB" selected/)
    const request = buildTrainingRequest()
    expect(request).toEqual({ kind: 'position', position: 'LB', detailed: true })
    expect(performTrainingAction(session, request, undefined, 0, { silent: true }).ok).toBe(true)
    expect(detailedPositionValue(session.candidate, 'LB')).toBeGreaterThan(0)
    expect(detailedPositionValue(session.candidate, 'RB')).toBe(0)
  })

  it('库存卡显示各细分位置和独立熟练度', () => {
    const player = game.roster.find(item => item.positions.GK === 0)!
    const session = createTrainingSession(player, 123)
    session.candidate.detailedPositions = { LB: 41, RB: 96 }
    addTrainedCard(game, session)
    Object.assign(ui, { screen: 'inventory', inventorySearch: '', inventoryPos: 'ALL', recycleSelectedIds: [], recycleConfirm: false })
    const html = renderInventory()
    expect(html).toContain('左后卫 熟练 41')
    expect(html).toContain('右后卫 熟练 96')
  })

  it('阵容页按对应槽位显示细分熟练度，而不是粗略的边路数值', () => {
    const slot = FORMATIONS[game.lineup.formationId].slots.find(item => item.id === 'lb')!
    const starter = game.lineup.starters.find(item => item.slotId === slot.id)!
    const player = game.roster.find(item => item.id === starter.playerId)!
    player.positions.W = 100
    player.detailedPositions = { LB: 12, RB: 95 }
    Object.assign(ui, { screen: 'lineup', lineupDraft: structuredClone(game.lineup), autoSubsDraft: emptyAutoSubs(), lineupSlot: slot.id })
    const html = renderLineup()
    const row = html.match(new RegExp(`<tr[^>]*data-key="${player.id}"[^>]*>[\\s\\S]*?</tr>`))![0]
    expect(row).toContain('左后卫（LB）熟练度 12 / 100')
    expect(row).toContain('右后卫 熟练 95')
    expect(row).not.toContain('左后卫（LB）熟练度 100 / 100')
  })
})
