import { describe, expect, it } from 'vitest'
import { PITCH_CARDS } from '../src/game/events/pitch-cards/cards.ts'
import { cardTilt, foilCard } from '../src/ui/pitch-card-art.ts'

describe('Pitch card presentation', () => {
  it('centers the face and clamps tilt at the edges', () => {
    expect(cardTilt(.5, .5)).toEqual({ x: 0, y: 0 })
    expect(cardTilt(0, 1)).toEqual({ x: -10, y: -12 })
    expect(cardTilt(1.5, -.3)).toEqual({ x: 10, y: 12 })
  })

  it('keeps each card’s name, effect and current cost legible', () => {
    for (const card of Object.values(PITCH_CARDS)) {
      const html = foilCard(card, 0)
      const labels = { solid: '稳定', wing: '边路', center: '中路', team: '配合', rally: '反击', press: '压制', shield: '保护', solo: '独守', draw: '抽牌' }
      expect(html).toContain(`pc-effect-${card.effect}">${labels[card.effect]}</span>`)
      expect(html).toContain(card.name)
      expect(html).toContain('data-foil="' + card.id + '"')
      expect(html).toContain(`data-card-type="${card.type}"`)
      expect(html).not.toContain('data-card-pos=')
      expect(html).toContain(`class="pc-role">${{ player: '球员', action: '动作', shout: '喊话' }[card.type]}</span>`)
      expect(html).toContain('消耗 0 AP')
      expect(html).toContain(card.pos ? 'assets/portraits/' : '<svg')
    }
  })
})
