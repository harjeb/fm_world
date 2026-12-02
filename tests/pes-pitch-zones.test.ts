import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PITCH_POSITIONS,
  POSITION_LINES,
  POSITIONS_BY_LINE,
  candidatePositionsAt,
  isValidSlotPosition,
  zoneAt,
} from '../src/game/pitch-zones.ts'
import {
  convertLegacyDetailedTable,
  detailedPositionForSlot,
  detailedPositionValue,
  effectiveSlotPosition,
  readDetailedPositions,
} from '../src/game/detailed-positions.ts'
import { FORMATIONS, FORMATION_LIST } from '../src/game/data/formations.ts'
import { ROLES, ROLES_BY_PITCH_POSITION } from '../src/game/data/roles.ts'
import { formationRows } from '../src/game/pes/formation.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { autoFillLineup, setSlotPitchPosition, setSlotPosition, validateLineup } from '../src/game/squad.ts'
import { createInitialGame } from '../src/game/state.ts'
import { migratePositionProfiles } from '../src/game/position-profile-migration.ts'
import { ensureYouth } from '../src/game/youth.ts'
import { applyAgentAction } from '../server/agent.ts'
import { game, setGame, ui } from '../src/ui/state.ts'
import { positionMap } from '../src/ui/components.ts'

let renderLineup: typeof import('../src/ui/screens/lineup.ts').renderLineup
let originalGame: typeof game
let originalUi: typeof ui
const documentEvents = new EventTarget()
const querySelector = vi.fn(() => null)

function dispatchDocumentEvent(type: string, target: object, details = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), details)
  Object.defineProperty(event, 'target', { value: target })
  documentEvents.dispatchEvent(event)
}

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector, querySelectorAll: () => [], addEventListener: documentEvents.addEventListener.bind(documentEvents) })
  ;({ renderLineup } = await import('../src/ui/screens/lineup.ts'))
})

afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  vi.unstubAllGlobals()
})

beforeEach(() => {
  setGame(createInitialGame(2026))
  Object.assign(ui, originalUi, { screen: 'lineup', lineupDraft: null, lineupSlot: null, lineupHeatMode: 'auto' })
})

describe('实况 13 位置与球场分区几何', () => {
  it('13 个标准位置无遗漏归属 4 条线，且每个位置都有合法职责池', () => {
    expect(PITCH_POSITIONS).toHaveLength(13)
    const flattened = POSITION_LINES.flatMap((line) => POSITIONS_BY_LINE[line])
    expect(new Set(flattened).size).toBe(13)
    for (const pos of PITCH_POSITIONS) {
      expect(ROLES_BY_PITCH_POSITION[pos].length).toBeGreaterThan(0)
      for (const roleId of ROLES_BY_PITCH_POSITION[pos]) {
        expect(ROLES[roleId]).toBeDefined()
      }
    }
    expect(ROLES.ss_shadow.label).toBe('游弋影锋')
    expect(ROLES_BY_PITCH_POSITION.SS[0]).toBe('ss_shadow')
  })

  it('10 套 11 人制阵型（含 4-4-1-1 与 3-4-2-1）所有槽位坐标均落在正确实况分区', () => {
    expect(FORMATION_LIST.map((f) => f.id)).toContain('4-4-1-1')
    expect(FORMATION_LIST.map((f) => f.id)).toContain('3-4-2-1')

    expect(FORMATIONS['4-4-1-1'].slots.map(detailedPositionForSlot)).toEqual([
      'GK', 'LB', 'CB', 'CB', 'RB', 'LMF', 'CMF', 'CMF', 'RMF', 'SS', 'CF',
    ])
    expect(FORMATIONS['3-4-2-1'].slots.map(detailedPositionForSlot)).toEqual([
      'GK', 'CB', 'CB', 'CB', 'LMF', 'CMF', 'CMF', 'RMF', 'SS', 'SS', 'CF',
    ])
    expect(FORMATIONS['4-3-3'].slots.map(detailedPositionForSlot)).toEqual([
      'GK', 'LB', 'CB', 'CB', 'RB', 'CMF', 'DMF', 'CMF', 'LWF', 'CF', 'RWF',
    ])
    expect(FORMATIONS['5-3-2'].slots.map(detailedPositionForSlot)).toEqual([
      'GK', 'LB', 'CB', 'CB', 'CB', 'RB', 'CMF', 'DMF', 'CMF', 'CF', 'CF',
    ])
    expect(FORMATIONS['3-5-2'].slots.map(detailedPositionForSlot)).toEqual([
      'GK', 'CB', 'CB', 'CB', 'LMF', 'CMF', 'DMF', 'CMF', 'RMF', 'CF', 'CF',
    ])
  })

  it('边界过渡带支持相邻位置手动互切，并拒绝非法跨区或门将越界', () => {
    // 4-4-2 双前锋默认 x=0.70 落在 SS/CF 过渡带内，可直接手动切换 CF ⇄ SS
    expect(zoneAt(0.70, 0.40)).toBe('CF')
    expect(candidatePositionsAt(0.70, 0.40)).toEqual(['CF', 'SS'])
    expect(isValidSlotPosition(0.70, 0.40, 'SS')).toBe(true)
    expect(isValidSlotPosition(0.70, 0.40, 'AMF')).toBe(false)

    // 3-4-2-1 左影锋 (0.62, 0.31) 位于 SS 核心，同时贴近 AMF 和 LWF 边界
    expect(zoneAt(0.62, 0.31)).toBe('SS')
    const ssCands = candidatePositionsAt(0.62, 0.31)
    expect(ssCands[0]).toBe('SS')
    expect(ssCands).toContain('AMF')
    expect(ssCands).toContain('LWF')

    // 边锋 LWF 紧贴中路时只能横切 SS，不能直接横切 CF；靠近底端也贴近 LMF
    expect(candidatePositionsAt(0.72, 0.23)).toEqual(['LWF'])
    expect(candidatePositionsAt(0.65, 0.23)).toEqual(['LWF', 'SS'])
    expect(candidatePositionsAt(0.63, 0.23)).toEqual(['LWF', 'SS', 'LMF'])

    // 门将槽位永远锁定 GK
    expect(candidatePositionsAt(0.45, 0.50, true)).toEqual(['GK'])
    expect(isValidSlotPosition(0.05, 0.50, 'CB', true)).toBe(false)
  })
})

describe('边界手动切换、比赛引擎联动与服务端校验', () => {
  it('在过渡带切换位置会同步调整职责并通过阵容校验；拖离过渡带后自动清除旧覆盖', () => {
    const g = createInitialGame(404)
    const lineup = autoFillLineup(g.roster, '4-4-2')
    const stlSlot = FORMATIONS['4-4-2'].slots.find((s) => s.id === 'stl')!
    expect(effectiveSlotPosition(lineup, stlSlot)).toBe('CF')

    // 在默认坐标 (0.70, 0.40) 手动将左前锋切换为 SS 影锋
    expect(setSlotPitchPosition(lineup, 'stl', 'SS', g.roster)).toBe(true)
    expect(lineup.slotPositions?.stl).toBe('SS')
    expect(effectiveSlotPosition(lineup, stlSlot)).toBe('SS')
    expect(validateLineup(g.roster, lineup).valid).toBe(true)

    // 站位行线位随 SS 联动为 0.78，且传入 buildMatchTeam / PesGame 可正常开赛与换人
    const rows = formationRows(lineup.formationId, lineup.customPositions, lineup.slotPositions)
    expect(rows.find((r) => r.slotId === 'stl')!.line).toBe(0.78)
    const input = teamInputFromLineup(g.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const matchTeam = buildMatchTeam(input, 'home')
    expect(matchTeam.players.find((p) => p.slotId === 'stl')!.detailedPosition).toBe('SS')

    const pes = new PesGame({ seed: 99, home: input, away: input, knockout: false })
    const ssPlayer = pes.state.teams[0].players.find((p) => p.slotId === 'stl')!
    const benchOutfield = pes.availableBench('home').find((p) => p.positions.GK === 0)!
    expect(pes.substitute(ssPlayer.id, benchOutfield.id, 'home').ok).toBe(true)

    // 拖到最前端 x=0.77（脱离 SS 过渡带）后，自动清除 SS 覆盖并回到 CF
    expect(setSlotPosition(lineup, 'stl', { x: 0.77, y: 0.40 }, g.roster)).toBe(true)
    expect(lineup.slotPositions?.stl).toBeUndefined()
    expect(effectiveSlotPosition(lineup, stlSlot)).toBe('CF')

    // 非法边界覆盖会被 validateLineup 拒绝
    lineup.slotPositions = { stl: 'DMF' }
    expect(validateLineup(g.roster, lineup).valid).toBe(false)
  })

  it('Agent 排阵接口支持 4-4-1-1 / 3-4-2-1 与 slotPositions 边界切换校验', () => {
    const g = createInitialGame(505)
    const beforeLock = (g.season.fixtures[0]?.kickoffAt ?? g.createdAt) - 3_600_000
    const lineup = autoFillLineup(g.roster, '3-4-2-1')
    expect(validateLineup(g.roster, lineup).valid).toBe(true)
    const startersWithAmfRole = lineup.starters.map((s) => (s.slotId === 'ssl' ? { ...s, role: 'cm_organizer' as const } : s))
    const res = applyAgentAction(g, {
      action: 'set_lineup',
      lineup: {
        formationId: '3-4-2-1',
        starters: startersWithAmfRole,
        bench: lineup.bench,
        slotPositions: { ssl: 'AMF' },
      },
    }, beforeLock)
    expect(res.ok).toBe(true)
    expect(g.lineup.slotPositions?.ssl).toBe('AMF')
    expect(g.lineup.starters.find((s) => s.slotId === 'ssl')?.role).toBe('cm_organizer')

    const bad = applyAgentAction(g, {
      action: 'set_lineup',
      lineup: {
        formationId: '3-4-2-1',
        starters: lineup.starters,
        bench: lineup.bench,
        slotPositions: { ssl: 'LB' },
      },
    }, beforeLock)
    expect(bad.ok).toBe(false)
  })
})

describe('旧 FM 14 位存档无损迁移与热区 UI', () => {
  it('旧翼卫/边锋/显示位置与青训计划均可平滑无损升级到实况 13 位', () => {
    const converted = convertLegacyDetailedTable(
      { DL: 70, WBL: 95, ML: 60, AML: 82, AMC: 88, ST: 90 },
      { positions: { GK: 0, CB: 30, W: 95, CM: 88, ST: 90 }, style: 'st_false9', legacyPrimary: 'WBL' },
    )
    expect(converted.LB).toBe(95)
    expect(converted.LMF).toBe(95)
    expect(converted.LWF).toBe(82)
    expect(converted.AMF).toBe(88)
    expect(converted.CF).toBe(90)
    expect(converted.SS).toBeGreaterThanOrEqual(85)

    const g = createInitialGame(606)
    ensureYouth(g, g.createdAt)
    ;(g.youth as any).recruitPosition = 'WBL'
    ;(g.youth!.members[1].plan as any).position = 'AML'
    const own = g.roster.find((p) => p.positions.GK === 0)!
    g.playerDisplayPositions = { [own.id]: 'AMC' as any }
    migratePositionProfiles(g)
    expect(g.youth!.recruitPosition).toBe('LB')
    expect(g.youth!.members[1].plan.position).toBe('LWF')
    expect(g.playerDisplayPositions[own.id]).toBe('AMF')
    expect(readDetailedPositions(own).SS).toBeGreaterThanOrEqual(0)
  })

  it('球员 13 格热区图、战术板个人/全队热区与边界切换条正常渲染', () => {
    const player = game.roster.find((p) => p.positions.GK === 0)!
    player.detailedPositions = { ...readDetailedPositions(player), SS: 94, CF: 86, AMF: 81 }
    const mapHtml = positionMap(player)
    expect(mapHtml).toContain('球场 13 分区位置热区图')
    expect(mapHtml).toContain('影锋（SS）· 熟练度 94')
    expect(mapHtml).toContain('pm-z5')

    // 4-4-2 选中左前锋（位于 SS/CF 边界过渡带）：显示个人热区和边界切换条
    ui.lineupDraft = autoFillLineup(game.roster, '4-4-2')
    ui.lineupSlot = 'stl'
    ui.lineupHeatMode = 'auto'
    const personalHtml = renderLineup()
    expect(personalHtml).toContain('class="board-heat-svg has-color"')
    expect(personalHtml.match(/class="bz-cell bz-player-\d/g)).toHaveLength(13)
    expect(personalHtml).toMatch(/<div class="slot selected[^>]*data-key="stl"/)
    expect(personalHtml).toContain('边界切换')
    expect(personalHtml).toContain('data-slot-pitch-pos="stl" data-pitch-pos="SS"')
    expect(personalHtml).toContain('data-slot-pitch-pos="stl" data-pitch-pos="CF"')

    // 切换全队覆盖热区模式
    ui.lineupHeatMode = 'team'
    const teamHtml = renderLineup()
    expect(teamHtml).toContain('board heat-team')
    expect(teamHtml).toContain('class="board-heat-svg has-color"')
    expect(teamHtml.match(/class="bz-cell bz-team-\d/g)).toHaveLength(13)
    expect(detailedPositionValue(player, 'SS')).toBe(94)
  })

  it('个人热区未选首发与关闭热区时保留 11 个球员节点和透明网格', () => {
    for (const [mode, selection] of [['auto', null], ['auto', 'bench-0'], ['off', 'gk']] as const) {
      ui.lineupHeatMode = mode
      ui.lineupSlot = selection
      const html = renderLineup()
      expect(html).toContain(`class="board heat-${mode}"`)
      expect(html).toContain('class="board-heat-svg"')
      expect(html).not.toContain('board-heat-svg has-color')
      expect(html.match(/class="bz-cell bz-grid-only"/g)).toHaveLength(13)
      expect(html.match(/data-pos-slot="[^"]+"/g)).toHaveLength(11)
    }
  })

  it('球场顶部单选框与标签关联，每次 change 只刷新一次', () => {
    const html = renderLineup()
    const topControls = html.match(/<div class="tac-board">\s*<div class="board-heat-modes"[^>]*>([\s\S]*?)<\/div>\s*<div class="board heat-auto">/)?.[1] ?? ''
    for (const [mode, label] of [['auto', '个人热区'], ['team', '全队覆盖'], ['off', '关闭热区']]) {
      expect(topControls).toContain(`<input type="radio" name="lineup-heat-mode" id="lineup-heat-${mode}" value="${mode}" data-heat-mode="${mode}"${mode === 'auto' ? ' checked' : ''}>`)
      expect(topControls).toMatch(new RegExp(`<label for="lineup-heat-${mode}"[^>]*>${label}</label>`))
    }
    expect(topControls.match(/\bchecked\b/g)).toHaveLength(1)
    expect(html).not.toContain('class="pos-bar"')

    const teamRadio = {
      name: 'lineup-heat-mode', checked: true, dataset: { heatMode: 'team' },
      closest: (selector: string) => selector === '[data-heat-mode]' ? teamRadio : null,
    }
    querySelector.mockClear()
    dispatchDocumentEvent('pointerdown', teamRadio, { button: 0, pointerId: 1 })
    dispatchDocumentEvent('click', teamRadio)
    expect(ui.lineupHeatMode).toBe('auto')
    dispatchDocumentEvent('change', teamRadio)
    dispatchDocumentEvent('change', teamRadio)
    dispatchDocumentEvent('change', { ...teamRadio, checked: false, dataset: { heatMode: 'off' } })
    expect(ui.lineupHeatMode).toBe('team')
    expect(querySelector).toHaveBeenCalledExactlyOnceWith('main.content')

    expect(setSlotPosition(ui.lineupDraft!, 'gk', { x: 0.06, y: 0.55 }, game.roster)).toBe(true)
    const withCustomSpot = renderLineup()
    expect(withCustomSpot).toContain('data-heat-mode="team" checked')
    expect(withCustomSpot).toMatch(/<div class="pos-bar"><button[^>]*data-pos-reset>还原默认位置（1）<\/button><\/div>/)
  })

  it.each([null, 'gk'])('拖动个人热区时替换为实色热区，取消后恢复原图（选中 %s）', (selection) => {
    ui.lineupDraft = autoFillLineup(game.roster, '4-4-2')
    ui.lineupSlot = selection
    const initialHeat = renderLineup().match(/<svg class="board-heat-svg[^>]*>[\s\S]*?<\/svg>/)![0]
    const heatSvg = { outerHTML: initialHeat, querySelectorAll: () => [] }
    const board = {
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => heatSvg,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 500 }),
    }
    const slot = {
      classList: { add: vi.fn(), remove: vi.fn() },
      closest: () => board, querySelector: () => null, style: { left: '', top: '' },
    }
    const dot = { dataset: { posSlot: 'stl' }, closest: () => slot, setPointerCapture: vi.fn() }
    const dotTarget = { closest: () => dot }
    dispatchDocumentEvent('pointerdown', dotTarget, { button: 0, pointerId: 1, clientX: 100, clientY: 80 })
    dispatchDocumentEvent('pointermove', dotTarget, { pointerId: 1, clientX: 100, clientY: 82 })
    expect(heatSvg.outerHTML).toBe(initialHeat)
    dispatchDocumentEvent('pointermove', dotTarget, { pointerId: 1, clientX: 110, clientY: 90 })
    expect(board.classList.add).toHaveBeenCalledWith('pos-dragging')
    expect(slot.classList.add).toHaveBeenCalledWith('is-position-dragging')
    expect(heatSvg.outerHTML).toContain('class="board-heat-svg has-color"')
    expect(heatSvg.outerHTML).not.toBe(initialHeat)
    expect(slot.style.left).toBe('34.4%')
    dispatchDocumentEvent('pointercancel', dotTarget, { pointerId: 1 })
    expect(slot.classList.remove).toHaveBeenCalledWith('is-position-dragging')
    expect(board.classList.remove).toHaveBeenCalledWith('pos-dragging')
    expect(renderLineup()).toContain(initialHeat)
  })
})
