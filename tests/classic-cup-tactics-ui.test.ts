import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createClassicCup, classicEntryOf } from '../src/game/events/classic-cup.ts'
import { LOCAL_CLASSIC_COACH } from '../src/game/events/classic-cup-offline.ts'
import { HOUR_MS } from '../src/game/calendar.ts'
import { game, setGame, ui } from '../src/ui/state.ts'
import { applyOfflineClassicAction, changeClassicCupDraft, classicSaveAction, classicView, renderClassicCup, selectClassicSlot } from '../src/ui/screens/classic-cup.ts'

function change(field: string, value: string) {
  return changeClassicCupDraft({ dataset: { classicField: field }, value } as HTMLSelectElement)
}

beforeEach(() => {
  vi.stubGlobal('document', { querySelectorAll: () => [] })
  const state = createInitialGame(3302)
  state.season.index = 5
  state.season.startedAt = Date.now() - HOUR_MS
  state.classicCup = createClassicCup(state.season, state.seed)
  setGame(state)
  ui.completing = false
  expect(applyOfflineClassicAction({ action: 'enroll', templateId: 'bra' }).ok).toBe(true)
  renderClassicCup()
  selectClassicSlot('gk')
})

afterEach(() => vi.unstubAllGlobals())

describe('World Cup tactics workspace', () => {
  it('opens a clickable pitch and one selected player inspector, not eleven collapsed forms', () => {
    const html = renderClassicCup()
    expect(html).toContain('国家队战术')
    for (const name of ['tactics classic-event-tactics', 'tac-body', 'tac-plan', 'tac-pitch', 'tac-bench', 'tac-style-bar', 'tac-plan-bar', 'kit-token', 'seg stretch']) expect(html).toContain(name)
    expect(html).not.toContain('MATCH PREPARATION')
    expect(html).not.toContain('classic-tactic-card')
    expect(html.match(/data-action="classic-slot"/g)).toHaveLength(11)
    expect(html.match(/data-classic-field="starter:/g)).toHaveLength(12)
    expect(html).toContain('data-classic-field="starter:gk"')
    expect(html).not.toContain('data-classic-section="starters"')
    const next = classicView()!.own!.team.lineup.starters.find(s => s.slotId !== 'gk')!
    selectClassicSlot(next.slotId)
    expect(renderClassicCup()).toContain(`data-classic-field="starter:${next.slotId}"`)
  })

  it('shows instruction descriptions, keeps edits while selecting players and saves only the event team', () => {
    const clubLineup = structuredClone(game.lineup)
    const html = renderClassicCup()
    expect(html).toContain('data-field="possession.tempo"')
    expect(html).toContain('攻防转换')
    expect(html).not.toContain('data-classic-section="instructions"')
    change('instruction:possession.tempo', 'slow')
    change('plan', 'protectLead')
    expect(renderClassicCup()).toContain('data-classic-field="stamina"')
    change('stamina', '60')
    expect(renderClassicCup()).toContain('有未保存更改')
    const action = classicSaveAction()!
    expect(action.action).toBe('lineup')
    expect(applyOfflineClassicAction(action).ok).toBe(true)
    expect(classicView()!.own!.team.lineup.tacticalInstructions!.possession.tempo).toBe('slow')
    expect(classicView()!.own!.team.lineup.matchPlan).toBe('protectLead')
    expect(classicView()!.own!.entry.autoSubs!.staminaBelow).toBe(60)
    expect(game.lineup).toEqual(clubLineup)
    expect(renderClassicCup()).not.toContain('有未保存更改')
  })

  it('keeps locked tactics inspectable but rejects changes and saving', () => {
    change('stamina', '60')
    classicEntryOf(game.classicCup!, LOCAL_CLASSIC_COACH)!.finish = 'champion'
    const html = renderClassicCup()
    expect(html).toContain('只读')
    expect(html).toContain('class="classic-controls" disabled')
    expect(html).toMatch(/data-action="classic-cup-save" disabled/)
    expect(classicSaveAction()).toBeUndefined()
    change('plan', 'allOutWin')
    expect(classicSaveAction()).toBeUndefined()
  })

  it('keeps the selected player after saving and resets navigation when changing country', () => {
    const selected = classicView()!.own!.team.lineup.starters.at(-1)!.slotId
    selectClassicSlot(selected)
    change('pref:' + selected + ':dribble', '1')
    expect(applyOfflineClassicAction(classicSaveAction()!).ok).toBe(true)
    expect(renderClassicCup()).toContain(`data-classic-field="starter:${selected}"`)
    const expected = classicView()!.own!.entry.lineage
    expect(applyOfflineClassicAction({ action: 'enroll', templateId: 'ita', expected }).ok).toBe(true)
    expect(renderClassicCup()).toContain('data-classic-field="starter:gk"')
  })

  it('changes formation, swaps a starter and saves a valid eleven without duplicate players', () => {
    selectClassicSlot('invalid-slot')
    change('formation', '4-4-2')
    const draft = classicSaveAction()!
    if (draft.action !== 'lineup') throw new Error('Expected lineup draft')
    const slotId = draft.lineup.starters.find(s => s.slotId !== 'gk')!.slotId
    const substitute = draft.lineup.bench[0]
    change(`starter:${slotId}`, substitute)
    expect(applyOfflineClassicAction(classicSaveAction()!).ok).toBe(true)
    const lineup = classicView()!.own!.team.lineup
    expect(lineup.formationId).toBe('4-4-2')
    expect(lineup.starters.find(s => s.slotId === slotId)!.playerId).toBe(substitute)
    expect(new Set([...lineup.starters.map(s => s.playerId), ...lineup.bench]).size).toBe(18)
    expect(renderClassicCup()).toContain('data-classic-field="starter:gk"')
  })
})
