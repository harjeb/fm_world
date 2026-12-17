import { it, expect } from 'vitest'
import { renderPitchArena } from '../src/ui/pitch-card-arena.ts'
import { createLesson } from '../src/ui/pitch-card-tutorial.ts'
import { deploymentPreview } from '../src/ui/pitch-card-deployment.ts'
import { applyPitchCardMove, moveStamp } from '../src/game/events/pitch-cards/index.ts'

it('renders illustrated field cards, reserving 4 places per side in each lane', () => {
  const m = createLesson()
  m.sides[0].zones[0] = ['mid_runner', 'act_tackle', 'sh_encourage', 'gk_steady']
  const html = renderPitchArena(m, null)
  expect(html.match(/data-action="pc-inspect"/g)).toHaveLength(4)
  expect(html.match(/class="pc-slot"/g)).toHaveLength(20)
  expect(html).toContain('assets/portraits/')
  expect(html).toContain('data-card-type="action"')
  expect(html).toContain('data-card-type="shout"')
  expect(html).not.toContain('data-card-pos=')
  expect(html).toContain('查看球员 · 稳健门卫')
  expect(html).toContain('pc-effect-solid">稳定</span>')
  expect(html).toContain('pc-effect-team">配合</span>')
  expect(html).toContain('pc-effect-press">压制</span>')
  expect(html).toContain('pc-effect-shield">保护</span>')
  expect(html).not.toContain(' inert')
})

it('keeps revealed card nodes and animation classes stable when selecting a hand card', () => {
  const m = createLesson()
  applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'play_card', handIndex: 0, zone: 0 })
  applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'end_turn' })
  const idle = renderPitchArena(m, null)
  const selected = renderPitchArena(m, 0)
  const tokens = (html: string) => html.match(/<button [^>]*class="pc-piece [^>]*>[\s\S]*?<\/button>/g)
  expect(tokens(idle)).toHaveLength(2)
  expect(tokens(idle)?.every(token => token.includes(' fresh"'))).toBe(true)
  expect(tokens(selected)).toEqual(tokens(idle))
  expect(selected.match(/class="pc-squad (home|away)" inert/g)).toHaveLength(6)
})

it('shows three targets, predicts the score, and refunds the original card in place', () => {
  const m = createLesson()
  const initial = structuredClone(m)
  expect(renderPitchArena(m, 0).match(/data-action="pc-deploy-zone"/g)).toHaveLength(3)
  expect(deploymentPreview(m, 0, 0)).toEqual([2, 0])
  const play = { ...moveStamp(m), type: 'play_card', handIndex: 0, zone: 0 } as const
  expect(applyPitchCardMove(m, 0, play).ok).toBe(true)
  expect(m.sides[0].zones[0]).toEqual([])
  expect(m.sides[0].ap).toBe(0)
  expect(renderPitchArena(m, null)).toContain('queued')
  expect(applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'undo' }).ok).toBe(true)
  expect(m).toEqual(initial)
})

it('rejects invalid actions without mutation', () => {
  const m = createLesson()
  m.sides[0].zones[1] = Array(4).fill('mid_runner')
  const initial = structuredClone(m)
  for (const fields of [{ zone: 1, handIndex: 0 }, { zone: 2, handIndex: 2 }, { zone: 3, handIndex: 0 }, { zone: 0, handIndex: -1 }]) {
    expect(applyPitchCardMove(m, 0, { ...moveStamp(m), type: 'play_card', ...fields } as never).ok).toBe(false)
    expect(m).toEqual(initial)
  }
})
