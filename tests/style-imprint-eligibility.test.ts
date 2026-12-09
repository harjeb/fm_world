import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { canChooseStyleImprint, ensureAIStyleImprints, selectStyleImprint } from '../src/game/style-imprint.ts'
import { renderStyleImprintInline, renderStyleImprintPicker, styleImprintConfirmMessage } from '../src/ui/style-imprint-view.ts'
import type { Player } from '../src/game/types.ts'

function fieldPlayer(): Player {
  const player = structuredClone(createInitialGame(319).roster.find(p => p.basePositions.GK === 0)!)
  player.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0 }
  player.detailedPositions = { GK: 0, CB: 84, LB: 85, RB: 84, DMF: 84, CMF: 85, AMF: 84, SS: 84, LMF: 84, RMF: 84, LWF: 84, RWF: 85, CF: 84 }
  return player
}

describe('style imprint position eligibility', () => {
  it('accepts 85 and rejects 84, including both sides of grouped positions', () => {
    const p = fieldPlayer()
    expect(canChooseStyleImprint(p, 'box-wall')).toBe(false)
    expect(canChooseStyleImprint(p, 'overlap-outside')).toBe(true)
    expect(canChooseStyleImprint(p, 'half-turn')).toBe(true)
    expect(canChooseStyleImprint(p, 'touchline-carry')).toBe(true)
    expect(canChooseStyleImprint(p, 'final-through')).toBe(false)
    expect(canChooseStyleImprint(p, 'near-post-run')).toBe(false)
    expect(canChooseStyleImprint(p, 'seal-angle')).toBe(false)
    p.detailedPositions!.LB = 84
    expect(canChooseStyleImprint(p, 'overlap-outside')).toBe(false)
    p.detailedPositions!.RB = 85
    expect(canChooseStyleImprint(p, 'overlap-outside')).toBe(true)
  })

  it('uses the current displayed proficiency rather than stale base positions', () => {
    const p = fieldPlayer()
    p.baseDetailedPositions = { CB: 99 }
    expect(canChooseStyleImprint(p, 'box-wall')).toBe(false)
    p.detailedPositions!.CB = 85
    expect(canChooseStyleImprint(p, 'box-wall')).toBe(true)
    p.positions.GK = 84
    expect(canChooseStyleImprint(p, 'seal-angle')).toBe(false)
    p.positions.GK = 85
    expect(canChooseStyleImprint(p, 'seal-angle')).toBe(true)
  })

  it('enforces the rule during selection without touching an existing imprint', () => {
    const game = createInitialGame(318)
    game.season.index = 5
    const p = fieldPlayer()
    game.roster[0] = p
    p.styleImprint = { id: 'box-wall', xp: 126 }
    expect(selectStyleImprint(game, p.id, 'box-wall')).toEqual({ ok: true, changed: false })
    expect(selectStyleImprint(game, p.id, 'near-post-run').ok).toBe(false)
    expect(p.styleImprint).toEqual({ id: 'box-wall', xp: 126 })
    expect(selectStyleImprint(game, p.id, 'half-turn')).toEqual({ ok: true, changed: true })
  })

  it('filters both pickers and retains an out-of-qualification existing selection', () => {
    const p = fieldPlayer()
    p.styleImprint = { id: 'box-wall', xp: 126 }
    for (const html of [renderStyleImprintPicker(p, false), renderStyleImprintInline(p, 5, false)]) {
      expect(html).toContain('禁区壁垒（当前，位置不足 85）')
      expect(html).toContain('data-imprint="half-turn"')
      expect(html).not.toContain('data-imprint="near-post-run"')
      expect(html).toContain('85')
      expect(html).toContain('126/240 → 彩')
      expect(html).toContain('data-tip-title="风格烙印说明"')
      expect(html).not.toContain('说明 ⓘ')
      expect(html).toContain('禁区壁垒：在本方禁区站上射门线路')
      expect(html).toContain('防守站位 +4.5 → +5.5')
      expect(html).toContain('data-imprint="half-turn"')
    }
  })

  it('explains each candidate before confirming and disables selection without eligible positions', () => {
    const p = fieldPlayer()
    p.styleImprint = { id: 'one-touch-link', xp: 80 }
    for (const html of [renderStyleImprintPicker(p, false), renderStyleImprintInline(p, 5, false)]) {
      expect(html).toContain('data-tip-title="风格烙印说明"')
      expect(html).not.toContain('说明 ⓘ')
      expect(html).toContain('一脚串联：接稳队友的地滚球后')
      expect(html).toContain('传球 +4.5 → +5.5')
      expect(html).not.toContain('抢前点：')
      expect(html).toContain('data-imprint="half-turn"')
      expect(html).toContain('data-imprint="half-turn"')
    }
    for (const pos of Object.keys(p.detailedPositions!)) (p.detailedPositions as Record<string, number>)[pos] = 0
    for (const html of [renderStyleImprintPicker(p, false), renderStyleImprintInline(p, 5, false)]) {
      expect(html).toContain('没有熟练度达到 85 的位置')
      expect(html).toMatch(/<button[^>]*data-style-imprint-player[^>]*disabled/)
    }
  })

  it('shows candidate effects and the reset warning in the confirmation before selection', () => {
    const p = fieldPlayer()
    p.styleImprint = { id: 'box-wall', xp: 126 }
    const message = styleImprintConfirmMessage(p, 'one-touch-link')
    expect(message).toContain('一脚串联')
    expect(message).toContain('传球 +4.5 → +5.5')
    expect(message).toContain('全部清 0')
    expect(p.styleImprint).toEqual({ id: 'box-wall', xp: 126 })
  })

  it('does not show the selected-imprint help before any route is selected', () => {
    const p = fieldPlayer()
    for (const html of [renderStyleImprintPicker(p, false), renderStyleImprintInline(p, 5, false)]) {
      expect(html).not.toContain('data-tip-title="风格烙印说明"')
      expect(html).toContain('data-imprint="half-turn"')
      expect(html).toContain('data-morph-keep-style')
    }
  })

  it('omits skill-book comparisons and estimated success rates from imprint descriptions', () => {
    const p = fieldPlayer()
    for (const xp of [0, 80, 240]) {
      p.styleImprint = { id: 'one-touch-link', xp }
      for (const text of [renderStyleImprintPicker(p, false), renderStyleImprintInline(p, 5, false), styleImprintConfirmMessage(p, 'one-touch-link')]) {
        expect(text).not.toContain('半本')
        expect(text).not.toContain('局面成功率')
        expect(text).not.toContain('+2.5%')
        expect(text).toContain('专项加成')
      }
    }
  })

  it('AI only chooses eligible groups and leaves players without qualified positions unassigned', () => {
    const p = fieldPlayer()
    p.id = 'test-ai'
    expect(ensureAIStyleImprints([p], 5)).toBe(true)
    expect(canChooseStyleImprint(p, p.styleImprint!.id)).toBe(true)
    const none = fieldPlayer()
    none.id = 'test-none'
    for (const pos of Object.keys(none.detailedPositions!)) (none.detailedPositions as Record<string, number>)[pos] = 0
    expect(ensureAIStyleImprints([none], 5)).toBe(false)
    expect(none.styleImprint).toBeUndefined()
  })
})
