import { describe, expect, it } from 'vitest'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { lineupMatchup } from '../src/game/lineup-matchup.ts'
import { STYLES_REV3 } from '../src/game/pes/tactics.ts'
import { setSlotPosition } from '../src/game/squad.ts'
import type { ElevenFormationId, Lineup } from '../src/game/types.ts'

function lineup(formationId: ElevenFormationId): Lineup {
  const formation = FORMATIONS[formationId]
  return {
    formationId,
    tactics: { ...formation.defaultTactics },
    starters: formation.slots.map(slot => ({ slotId: slot.id, playerId: slot.id, role: slot.defaultRole })),
    bench: [],
  }
}

describe('教练对位提醒', () => {
  it('旧战术的 4-3-3 高压提示低位直传反击', () => {
    expect(lineupMatchup(lineup('4-3-3'))).toMatchObject({ formation: '5-3-2', style: '低位直传反击' })
  })

  it('以当前指令为准，防线拉高时才建议下调防线', () => {
    const draft = lineup('4-3-3')
    draft.tacticalInstructions = structuredClone(STYLES_REV3.highPress.instructions)
    expect(lineupMatchup(draft)).toMatchObject({ style: '低位直传反击', advice: expect.stringContaining('防线下调') })
    draft.tacticalInstructions = structuredClone(STYLES_REV3.blank.instructions)
    expect(lineupMatchup(draft)).toMatchObject({ style: '高位压迫' })
  })

  it('边路缺少保护与中路人数不足给出不同对手', () => {
    expect(lineupMatchup(lineup('4-1-2-1-2'))).toMatchObject({ formation: '4-3-3', style: '双翼齐飞' })
    expect(lineupMatchup(lineup('4-4-2'))).toMatchObject({ formation: '4-2-3-1', style: '中路控球' })
  })

  it('自定义站位与首发职责都会改变对位提醒', () => {
    const draft = lineup('4-4-2')
    setSlotPosition(draft, 'lb', { x: 0.55, y: 0.12 })
    expect(lineupMatchup(draft)?.style).toBe('双翼齐飞')
    setSlotPosition(draft, 'lb', { x: 0.22, y: 0.1 })
    expect(lineupMatchup(draft)?.style).toBe('中路控球')
    draft.starters.find(s => s.slotId === 'lb')!.role = 'w_inside'
    expect(lineupMatchup(draft)?.style).toBe('双翼齐飞')
  })

  it('中路渗透遇到低位密防，改成直传宽攻后需注意中位防守', () => {
    const draft = lineup('4-2-3-1')
    expect(lineupMatchup(draft)).toMatchObject({ formation: '5-3-2', style: '低位密集防守' })
    draft.tactics = { ...draft.tactics, attack: 'wing', passing: 'direct' }
    expect(lineupMatchup(draft)).toMatchObject({ formation: '4-1-4-1', style: '中位守形' })
  })
})
