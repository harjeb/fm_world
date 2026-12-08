import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelCurrentDialog } from '../src/ui/dialog.ts'
import { game, setGame, ui } from '../src/ui/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import { ensureYouth } from '../src/game/youth.ts'
import { onlineState } from '../src/online.ts'

const mocks = vi.hoisted(() => ({
  save: vi.fn(() => true),
  morph: vi.fn(),
  online: false,
  youthOnline: vi.fn(async (_body: unknown) => {}),
  selectValues: { advanced: '', elite: '' } as Record<string, string>,
  domSelects: new Map<string, { id: string; value: string; dataset: Record<string, string>; options: { value: string }[]; querySelector: (selector: string) => { value: string } | null }>(),
}))

vi.mock('../src/game/state.ts', async (original) => ({
  ...await original<typeof import('../src/game/state.ts')>(),
  saveGame: mocks.save,
}))
vi.mock('../src/ui/morph.ts', () => ({ morph: mocks.morph }))
vi.mock('../src/ui/tooltip.ts', () => ({ installTooltips: vi.fn(), syncTooltip: vi.fn() }))
vi.mock('../src/online.ts', async (original) => ({
  ...await original<typeof import('../src/online.ts')>(),
  isOnlineMode: () => mocks.online,
  youthActionOnline: mocks.youthOnline,
  loadPublicConfig: () => new Promise(() => {}),
}))

let click: (event: unknown) => Promise<void>
let change: (event: unknown) => Promise<void>
let input: (event: unknown) => void
const app = { toggleAttribute: vi.fn(), setAttribute: vi.fn() }
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui, shopYouthPlayerIds: { ...ui.shopYouthPlayerIds } }
  const listeners: Record<string, Array<(event: unknown) => unknown>> = {}
  vi.stubGlobal('document', {
    getElementById: (id: string) => id === 'app' ? app : null,
    querySelectorAll: (selector: string) => selector.includes('data-shop-youth-player') ? [...mocks.domSelects.values()] : [],
    querySelector: (selector: string) => {
      const m = selector.match(/^#shop-youth-(advanced|elite)$/)
      return m ? (mocks.domSelects.get(m[1]) ?? null) : null
    },
    addEventListener: (type: string, listener: (event: unknown) => unknown) => {
      ;(listeners[type] ??= []).push(listener)
    },
  })
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    setInterval: vi.fn(),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    scrollTo: vi.fn(),
  })
  await import('../src/ui/app.ts')
  click = listeners.click.at(-1) as (event: unknown) => Promise<void>
  change = listeners.change.at(-1) as (event: unknown) => Promise<void>
  input = listeners.input.at(-1) as (event: unknown) => void
})

afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  Object.assign(onlineState, { status: 'offline', user: null })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterEach(() => { cancelCurrentDialog() })

beforeEach(() => {
  const g = createWorldGame(20261203)
  ensureYouth(g, Date.now())
  g.shop = { points: 500, seasonClaims: {}, peakClaimedStages: [] }
  setGame(g)
  Object.assign(ui, originalUi, { bootGate: false, screen: 'shop', notice: '', shopYouthPlayerIds: {} })
  Object.assign(onlineState, { status: 'offline', user: null, error: '' })
  mocks.online = false
  mocks.save.mockReset().mockReturnValue(true)
  mocks.morph.mockReset()
  mocks.youthOnline.mockReset().mockResolvedValue(undefined)
  const first = g.youth!.members[0].player.id
  mocks.domSelects.clear()
  for (const id of ['advanced', 'elite'] as const) {
    mocks.selectValues[id] = first
    mocks.domSelects.set(id, {
      id: `shop-youth-${id}`,
      value: first,
      dataset: { shopYouthPlayer: id },
      options: g.youth!.members.map(m => ({ value: m.player.id })),
      querySelector: () => ({ value: ui.shopYouthPlayerIds[id] ?? first }),
    })
  }
})

describe('商店青训指导切换目标球员后购买', () => {
  it('选择第一位后切换到另一位球员，重绘与点击兑换仍使用切换后的球员名称与 ID', async () => {
    const [first, second, third] = game.youth!.members
    const select = mocks.domSelects.get('advanced')!

    // 先选第一位，再切换到第二位并触发 change + 重绘
    await change({ target: { dataset: { shopYouthPlayer: 'advanced' }, value: first.player.id } })
    expect(ui.shopYouthPlayerIds.advanced).toBe(first.player.id)

    select.value = second.player.id
    await change({ target: { dataset: { shopYouthPlayer: 'advanced' }, value: second.player.id } })
    expect(ui.shopYouthPlayerIds.advanced).toBe(second.player.id)
    const renderedAfterSwitch = String(mocks.morph.mock.calls.at(-1)?.[1] ?? '')
    expect(renderedAfterSwitch).toContain(`value="${second.player.id}" data-key="${second.player.id}" selected`)

    // 切到第 3 位后点击购买，确认弹窗和实际入账都应落在第 3 位身上（不退回第一位）
    select.value = third.player.id
    input({ target: { dataset: { shopYouthPlayer: 'advanced' }, value: third.player.id } })
    const card = { querySelector: (sel: string) => sel.includes('shop-youth-player') ? select : null }
    const button = {
      dataset: { action: 'buy-youth-guidance', guidance: 'advanced' },
      matches: () => false,
      contains: () => false,
      closest: (sel: string) => sel === '[data-action]' ? button : sel === '[data-shop-guidance]' ? card : null,
    }
    const pendingClick = click({ target: button })
    const fullHtml = String(mocks.morph.mock.calls.at(-1)?.[1] ?? '')
    const modalHtml = fullHtml.slice(fullHtml.indexOf('dialog-overlay'))
    expect(modalHtml).toContain('dialog-overlay')
    expect(modalHtml).toContain(third.player.name)
    expect(modalHtml).not.toContain(first.player.name)
    const confirmBtn: Record<string, unknown> = {
      dataset: { action: 'dialog-confirm' },
      matches: () => false,
      contains: () => false,
      closest: (sel: string) => sel === '[data-action]' ? confirmBtn : null,
    }
    await click({ target: confirmBtn })
    await pendingClick

    expect(third.guidance?.advancedAt).toBeTypeOf('number')
    expect(first.guidance?.advancedAt).toBeUndefined()
    expect(ui.notice).toContain(third.player.name)
    expect(ui.shopYouthPlayerIds.advanced).toBeUndefined()
  })

  it('若只修改 DOM 下拉值后先遇到后台重绘，selections 保护仍保留当前选中球员直到购买', async () => {
    const [first, second] = game.youth!.members
    const select = mocks.domSelects.get('elite')!
    // 初次在第一个人，随后 DOM 直接切换到第二人而后台先触发重绘（如聊天/批量 Tick）
    await change({ target: { dataset: { shopYouthPlayer: 'elite' }, value: first.player.id } })
    select.value = second.player.id
    // 通过其他轻量 change 触发一次 render()（此时 querySelectorAll 返回带有新 value 的 select）
    await change({ target: { dataset: { newsDivision: 'div1' }, value: 'div1' } })
    expect(select.value).toBe(second.player.id)

    mocks.online = true
    const card = { querySelector: (sel: string) => sel.includes('shop-youth-player') ? select : null }
    const button = {
      dataset: { action: 'buy-youth-guidance', guidance: 'elite' },
      matches: () => false,
      contains: () => false,
      closest: (sel: string) => sel === '[data-action]' ? button : sel === '[data-shop-guidance]' ? card : null,
    }
    const pendingClick = click({ target: button })
    const fullHtml = String(mocks.morph.mock.calls.at(-1)?.[1] ?? '')
    const modalHtml = fullHtml.slice(fullHtml.indexOf('dialog-overlay'))
    expect(modalHtml).toContain('dialog-overlay')
    expect(modalHtml).toContain(second.player.name)
    const confirmBtn: Record<string, unknown> = {
      dataset: { action: 'dialog-confirm' },
      matches: () => false,
      contains: () => false,
      closest: (sel: string) => sel === '[data-action]' ? confirmBtn : null,
    }
    await click({ target: confirmBtn })
    await pendingClick

    expect(mocks.youthOnline).toHaveBeenCalledWith({ action: 'buy_guidance', playerId: second.player.id, guidanceId: 'elite' })
  })
})
