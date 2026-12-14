import { describe, expect, it } from 'vitest'
import { renderAutoSubEditor, applyAutoSubAction, applyAutoSubFieldChange } from '../src/ui/auto-sub-editor.ts'
import { emptyAutoSubs } from '../src/game/match/management.ts'
import { createInitialGame } from '../src/game/state.ts'
import { setLineup } from '../src/game/actions.ts'
import type { AutoSubPlan } from '../src/game/types.ts'

const editor = (plan: AutoSubPlan, scope: 'lineup' | 'match' = 'lineup', disabled = false) =>
  renderAutoSubEditor({ scope, plan, formationId: '4-4-2', starters: [], bench: [], disabled })
const field = (value: string, scope = 'lineup', disabled = false) => ({
  dataset: { asScope: scope, asField: 'preMatchStaminaBelow' }, value, disabled,
} as unknown as HTMLSelectElement)
const select = (html: string) => html.match(/<select id="auto-sub-pre-match-stamina"[\s\S]*?<\/select>/)?.[0] ?? ''

describe('赛前轮换界面', () => {
  it('阵容设置默认选中 65%，独立显示关闭和全部 1–99% 阈值并正确切换', () => {
    const plan = emptyAutoSubs()
    let html = select(editor(plan))
    expect(html).toContain('<option value="65" selected>65%</option>')
    for (let i = 1; i <= 99; i++) expect(html).toContain(`value="${i}"`)
    plan.preMatchStaminaBelow = null
    html = select(editor(plan))
    expect(html).toContain('<option value="" selected>关闭</option>')
    plan.preMatchStaminaBelow = 67
    html = select(editor(plan))
    expect(html).toContain('<option value="67" selected>67%</option>')
    expect(html).not.toContain('<option value="" selected>')
  })

  it('修改阵容草稿，保存后生效，也可以关闭', () => {
    const game = createInitialGame(12)
    const draft = structuredClone(game.autoSubs ?? emptyAutoSubs())
    const getDraft = () => draft
    expect(applyAutoSubFieldChange(field('70'), getDraft)).toBe('lineup')
    expect(draft.preMatchStaminaBelow).toBe(70)
    expect(game.autoSubs?.preMatchStaminaBelow).not.toBe(70)
    expect(setLineup(game, structuredClone(game.lineup), draft).ok).toBe(true)
    expect(game.autoSubs?.preMatchStaminaBelow).toBe(70)
    expect(applyAutoSubFieldChange(field(''), getDraft)).toBe('lineup')
    expect(draft.preMatchStaminaBelow).toBeNull()
    expect(setLineup(game, structuredClone(game.lineup), draft).ok).toBe(true)
    expect(game.autoSubs?.preMatchStaminaBelow).toBeNull()
  })

  it('阵容页呈现说明、顶部保存和草稿未保存状态', async () => {
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) } })
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} } })
    const { game, ui } = await import('../src/ui/state.ts')
    const { renderLineup } = await import('../src/ui/screens/lineup.ts')
    Object.assign(game, createInitialGame(12))
    ui.lineupDraft = structuredClone(game.lineup)
    ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
    applyAutoSubFieldChange(field('75'), () => ui.autoSubsDraft)
    const html = renderLineup()
    expect(select(html)).toContain('<option value="75" selected>75%</option>')
    for (const text of ['未保存', '保存阵容', '赛前 30 分钟', '预计开球体能', '健康、未停赛、位置熟练且体力达标', '不消耗场内换人次数', '不覆盖保存的阵容', '指定球员', '正式杯赛', '挑战赛满体能']) expect(html).toContain(text)
  })

  it('赛中隐藏并拒绝更改，锁定时禁用并拒绝更改', () => {
    const plan = { ...emptyAutoSubs(), preMatchStaminaBelow: 50 }
    expect(editor(plan, 'match')).not.toContain('preMatchStaminaBelow')
    expect(editor(plan, 'match')).not.toContain('赛前轮换')
    expect(select(editor(plan, 'lineup', true))).toMatch(/<select[^>]*disabled/)
    expect(applyAutoSubFieldChange(field('80', 'match'), () => plan)).toBeNull()
    expect(applyAutoSubFieldChange(field('80', 'lineup', true), () => plan)).toBeNull()
    expect(applyAutoSubFieldChange(field('100'), () => plan)).toBeNull()
    expect(plan.preMatchStaminaBelow).toBe(50)
  })

  it('按位置精细设置：修改选人范围、伤病顶替、单槽位阈值/锁定、优先级、替补顺位与一键通宵托管预设', () => {
    const game = createInitialGame(12)
    const draft = structuredClone(game.autoSubs ?? emptyAutoSubs())
    const getDraft = () => draft
    const slotId = game.lineup.starters[1].slotId
    const cand1 = game.lineup.bench[0]
    const cand2 = game.lineup.bench[1]

    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asField: 'preMatchPool' }, value: 'squad', disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('squad')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asField: 'preMatchPreferBy' }, value: 'ca', disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPreferBy).toBe('ca')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asField: 'preMatchReplaceInjured' }, checked: true, disabled: false } as unknown as HTMLInputElement, getDraft)).toBe('lineup')
    expect(draft.preMatchReplaceInjured).toBe(true)

    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asPmPrio: slotId }, value: '1', disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asPmStamina: slotId }, value: '78', disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asPmCand: slotId, candIndex: '0' }, value: cand1, disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asPmCand: slotId, candIndex: '1' }, value: cand2, disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asPmFallback: slotId }, checked: false, disabled: false } as unknown as HTMLInputElement, getDraft)).toBe('lineup')

    expect(draft.preMatchSlotRules).toEqual([{
      slotId,
      priority: 1,
      staminaBelow: 78,
      candidateIds: [cand1, cand2],
      allowFallback: false,
    }])
    expect(setLineup(game, structuredClone(game.lineup), draft).ok).toBe(true)

    // 一键通宵托管预设：自动锁门将、中前场 78%、开启伤病顶替与全队池；重置后清空单位置规则
    const presetBtn = { dataset: { asScope: 'lineup', preset: 'overnight', formation: game.lineup.formationId } } as unknown as HTMLElement
    expect(applyAutoSubAction('auto-sub-pm-preset', presetBtn, getDraft)).toBe('lineup')
    expect(draft.preMatchSlotRules?.some(r => r.slotId === 'gk' && r.staminaBelow === null)).toBe(true)
    const resetBtn = { dataset: { asScope: 'lineup', preset: 'reset', formation: game.lineup.formationId } } as unknown as HTMLElement
    expect(applyAutoSubAction('auto-sub-pm-preset', resetBtn, getDraft)).toBe('lineup')
    expect(draft.preMatchSlotRules).toBeUndefined()
  })

  it('未入选 18 人大名单白名单勾选：支持单选切换、全选/清空、全队模式下反选与通宵托管保留白名单', () => {
    const game = createInitialGame(12)
    const starterIds = new Set(game.lineup.starters.map(s => s.playerId))
    const benchIds = new Set(game.lineup.bench)
    const reserves = game.roster.filter(p => !starterIds.has(p.id) && !benchIds.has(p.id))
    expect(reserves.length).toBeGreaterThanOrEqual(2)
    const [r1, r2] = reserves
    const allIds = reserves.map(p => p.id).join(',')
    const squad = game.roster.map(p => ({
      playerId: p.id,
      name: p.name,
      position: 'CM' as const,
      staminaPct: 95,
      ca: 240,
      inStarters: starterIds.has(p.id),
      inBench: benchIds.has(p.id),
    }))

    const draft = structuredClone(game.autoSubs ?? emptyAutoSubs())
    const getDraft = () => draft
    const html0 = renderAutoSubEditor({ scope: 'lineup', plan: draft, formationId: game.lineup.formationId, starters: [], bench: [], squad })
    expect(html0).toContain('未入选 18 人轮换白名单')
    expect(html0).toContain(`0/${reserves.length} 人参与`)
    expect(html0).toContain('value="selected"')

    // 默认仅替补席状态下点击 r1 -> 自动切至 selected 并加入 r1
    expect(applyAutoSubAction('auto-sub-pm-reserve-toggle', { dataset: { asScope: 'lineup', player: r1.id, allIds }, disabled: false } as unknown as HTMLElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('selected')
    expect(draft.preMatchReserveIds).toEqual([r1.id])
    expect(setLineup(game, structuredClone(game.lineup), draft).ok).toBe(true)

    // 点击一键通宵托管时保留用户已勾选的指定白名单，不强行覆盖成全队
    expect(applyAutoSubAction('auto-sub-pm-preset', { dataset: { asScope: 'lineup', preset: 'overnight', formation: game.lineup.formationId } } as unknown as HTMLElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('selected')
    expect(draft.preMatchReserveIds).toEqual([r1.id])

    // 切全队后点击 r1 -> 转为排除 r1 的指定白名单
    draft.preMatchPool = 'squad'
    expect(applyAutoSubAction('auto-sub-pm-reserve-toggle', { dataset: { asScope: 'lineup', player: r1.id, allIds }, disabled: false } as unknown as HTMLElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('selected')
    expect(draft.preMatchReserveIds).not.toContain(r1.id)
    expect(draft.preMatchReserveIds).toContain(r2.id)

    // 全选与清空
    expect(applyAutoSubAction('auto-sub-pm-reserve-preset', { dataset: { asScope: 'lineup', preset: 'all', ids: allIds }, disabled: false } as unknown as HTMLElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('selected')
    expect(draft.preMatchReserveIds).toEqual(reserves.map(p => p.id))
    expect(applyAutoSubAction('auto-sub-pm-reserve-preset', { dataset: { asScope: 'lineup', preset: 'none' }, disabled: false } as unknown as HTMLElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBeUndefined()
    expect(draft.preMatchReserveIds).toBeUndefined()

    // 下拉框切回仅替补席同步清空残留的 preMatchReserveIds；单位置顺位主动选中未入选球员则自动加入白名单
    draft.preMatchPool = 'selected'
    draft.preMatchReserveIds = [r1.id]
    expect(applyAutoSubFieldChange({ dataset: { asScope: 'lineup', asField: 'preMatchPool' }, value: 'bench', disabled: false } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBeUndefined()
    expect(draft.preMatchReserveIds).toBeUndefined()

    const slotId = game.lineup.starters[1].slotId
    expect(applyAutoSubFieldChange({
      dataset: { asScope: 'lineup', asPmCand: slotId, candIndex: '0' },
      value: r2.id,
      disabled: false,
      selectedOptions: [{ dataset: { reserve: '1' } }],
    } as unknown as HTMLSelectElement, getDraft)).toBe('lineup')
    expect(draft.preMatchPool).toBe('selected')
    expect(draft.preMatchReserveIds).toContain(r2.id)
  })
})
