import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import type { MatchRecord, Player } from '../src/game/types.ts'
import { renderStyleImprintGains } from '../src/ui/screens/review.ts'
import {
  renderStyleImprintPicker,
  renderStyleImprintInline,
  styleImprintGainText,
  styleImprintNotice,
  styleImprintProgressText,
  styleImprintSummary,
  styleImprintTableTag,
} from '../src/ui/style-imprint-view.ts'

const player = () => createInitialGame(701).roster.find(item => !item.basePositions.GK)!

function withImprint(xp: number): Player {
  const value = player()
  value.styleImprint = { id: 'half-turn', xp }
  return value
}

describe('S5 风格烙印界面文案与战报明细', () => {
  it('provides an accessible inline picker with season and lock restrictions', () => {
    const p = withImprint(126)
    const html = renderStyleImprintInline(p, 5, false)
    expect(html).toContain(`data-style-imprint-player="${p.id}"`)
    expect(html).toContain(`aria-label="为${p.name}选择风格烙印"`)
    expect(html).toContain('半转身（当前，位置不足 85）')
    expect(html).toContain('126/240 → 彩')
    expect(renderStyleImprintInline(p, 1, false)).toContain('第 5 赛季开放')
    expect(renderStyleImprintInline(p, 5, true)).toContain('disabled')
    expect(renderStyleImprintInline(p, 5, true)).toContain('比赛进行中或阵容锁定')
  })
  it('修习中、金色、彩色满级都显示下一档门槛和品级', () => {
    const learning = withImprint(40)
    expect(styleImprintProgressText(learning.styleImprint)).toBe('40/80 → 金')
    expect(styleImprintSummary(learning)).toContain('40/80 → 金')
    expect(styleImprintSummary(learning)).toContain('修习中')
    const gold = withImprint(126)
    expect(styleImprintProgressText(gold.styleImprint)).toBe('126/240 → 彩')
    expect(styleImprintSummary(gold)).toContain('金色')
    expect(styleImprintTableTag(gold)).toContain('126/240 → 彩')
    const rainbow = withImprint(240)
    expect(styleImprintProgressText(rainbow.styleImprint)).toBe('240/240')
    expect(styleImprintSummary(rainbow)).toContain('彩色')
    expect(styleImprintSummary(rainbow)).not.toContain('（满级）')
    expect(styleImprintSummary(rainbow)).toContain('tag skill-rainbow')
    expect(styleImprintSummary(rainbow)).toContain('skill-label')
    expect(styleImprintTableTag(rainbow)).toContain('tag skill-rainbow')
    expect(styleImprintTableTag(rainbow)).not.toContain('（满级）')
    expect(renderStyleImprintInline(rainbow, 5, false)).toContain('imprint-menu-trigger is-rainbow')
    expect(renderStyleImprintInline(rainbow, 5, false)).toContain('imprint-inline-progress is-rainbow')
    expect(styleImprintNotice(rainbow)).toContain('彩色 240/240')
    expect(styleImprintNotice(rainbow)).not.toContain('（满级）')
    expect(styleImprintNotice({ styleImprint: undefined })).toBe('')
  })

  it('未启用新烙印但装备旧卡时清晰标注银色基线', () => {
    const legacy: Player = { ...player(), routeId: 'safe_organization' }
    delete legacy.styleImprint
    const summary = styleImprintSummary(legacy)
    const tableTag = styleImprintTableTag(legacy)
    expect(summary).toContain('旧卡银色基线')
    expect(summary).not.toContain('&lt;span')
    expect(tableTag).toContain('旧卡银色')
    expect(tableTag).not.toContain('&lt;span')
    expect(tableTag.match(/<span class="tag/g)?.length).toBe(1)
    const picker = renderStyleImprintPicker(legacy, false)
    expect(picker).toContain('旧卡银色基线')
    expect(picker).not.toContain('&lt;span')
    expect(picker).toContain('经验从 0 开始')
    expect(picker).toContain('data-style-imprint-player')
  })

  it('更换确认明确提示经验与金／彩进度全部清 0，并保留锁定说明', () => {
    const picker = renderStyleImprintPicker(withImprint(126), false)
    expect(picker).toContain('更换后当前烙印经验与金/彩进度将全部清 0')
    expect(picker).toContain('126/240 → 彩')
    expect(renderStyleImprintPicker(withImprint(126), true)).toContain('比赛进行中或阵容锁定时不可更换')
  })

  it('战报明细严格输出保底、动作、进度和晋升标签', () => {
    const sample = styleImprintGainText({ playerId: 'p', name: '球员', id: 'half-turn', before: 58, after: 72, base: 8, actionXp: 6, actions: 3 })
    expect(sample).toMatchObject({ gained: 14, detail: '出场保底 +8，动作 ×3 +6', progress: '72/80 → 金', promoted: null })
    expect(styleImprintGainText({ playerId: 'p', name: '球员', id: 'half-turn', before: 0, after: 8, base: 8, actionXp: 0, actions: 0 }).detail).toBe('出场保底')
    expect(styleImprintGainText({ playerId: 'p', name: '球员', id: 'half-turn', before: 0, after: 8, base: 0, actionXp: 8, actions: 1 }).detail).toBe('动作 ×1 +8')
    expect(styleImprintGainText({ playerId: 'p', name: '球员', id: 'half-turn', before: 79, after: 87, base: 8, actionXp: 0, actions: 0 })).toMatchObject({ progress: '87/240 → 彩', promoted: 'gold' })
    expect(styleImprintGainText({ playerId: 'p', name: '球员', id: 'half-turn', before: 239, after: 240, base: 8, actionXp: 0, actions: 0 })).toMatchObject({ progress: '240/240', promoted: 'rainbow' })

    const gains = [
      { playerId: 'p1', name: '测试一', id: 'half-turn' as const, before: 58, after: 72, base: 8, actionXp: 6, actions: 3 },
      { playerId: 'p2', name: '测试二', id: 'half-turn' as const, before: 0, after: 8, base: 8, actionXp: 0, actions: 0 },
      { playerId: 'p3', name: '测试三', id: 'half-turn' as const, before: 0, after: 8, base: 0, actionXp: 8, actions: 1 },
      { playerId: 'p4', name: '测试四', id: 'half-turn' as const, before: 74, after: 82, base: 8, actionXp: 0, actions: 0 },
      { playerId: 'p5', name: '测试五', id: 'half-turn' as const, before: 239, after: 240, base: 8, actionXp: 0, actions: 0 },
    ]
    const record = { seasonIndex: 5, isLeague: true, styleImprintGains: gains } as unknown as MatchRecord
    const html = renderStyleImprintGains(record)
    expect(html).toContain('+14 XP：出场保底 +8，动作 ×3 +6｜进度 72/80 → 金')
    expect(html).toContain('+8 XP：出场保底｜进度 8/80 → 金')
    expect(html).toContain('+8 XP：动作 ×1 +8｜进度 8/80 → 金')
    expect(html).toContain('晋升金色')
    expect(html).toContain('tag skill-rainbow"><span class="skill-label">晋升彩色</span></span>')
    expect(html).toContain('进度 240/240')
    expect(html).not.toContain('彩（满级）')
    expect(renderStyleImprintGains({ ...record, isLeague: false, mode: 'friendly' } as MatchRecord)).toBe('')
  })
})
