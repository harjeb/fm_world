import { describe, expect, it } from 'vitest'
import { DAY_MS } from '../src/game/calendar.ts'
import { ensureShop } from '../src/game/shop.ts'
import { attrLimit } from '../src/game/scale.ts'
import { createInitialGame } from '../src/game/state.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import { buyYouthGuidance, YOUTH_GUIDANCE_OFFERS } from '../src/game/youth-guidance.ts'
import { ensureYouth, settleYouth, shiftYouthClock, youthCA, youthView } from '../src/game/youth.ts'

const NOW = Date.UTC(2026, 10, 29, 1)
function fixture() {
  const game = createInitialGame(8091)
  game.season.fixtures.forEach(f => { f.played = true })
  ensureYouth(game, NOW)
  ensureShop(game)
  game.shop!.points = 300
  return { game, member: game.youth!.members[1] }
}

describe('青训指导兑换与成长', () => {
  it.each([[0, 3], [0.5, 2], [1, 1]])('第 %s 天购买高级指导，首日成长为正常的 %s 倍，不追溯', (when, expected) => {
    const { game, member } = fixture()
    const normal = structuredClone(game)
    const initial = youthCA(member.player)
    const other = game.youth!.members[0]
    const at = NOW + when * DAY_MS
    expect(buyYouthGuidance(game, 'advanced', member.player.id, at)).toMatchObject({ ok: true, price: 100, points: 200 })
    expect(member.guidance?.advancedAt).toBe(at)
    settleYouth(normal, NOW + DAY_MS)
    settleYouth(game, NOW + DAY_MS)
    const baseGrowth = youthCA(normal.youth!.members[1].player) - initial
    expect(baseGrowth).toBeGreaterThan(0)
    expect(youthCA(member.player) - initial).toBeCloseTo(baseGrowth * expected, 7)
    expect(youthCA(other.player)).toBeCloseTo(youthCA(normal.youth!.members[0].player), 7)
    expect(youthView(game, NOW + DAY_MS)?.members[1].guidance).toEqual({ advanced: true, elite: false })
  })

  it('特级不提前涨属性，到期有比赛未公布也兑现潜力，并同步给临时征召中的球员', () => {
    const { game, member } = fixture()
    const player = member.player
    const original = youthCA(player)
    const potential = member.ceiling
    member.endsAt = NOW + DAY_MS
    game.roster.push(player)
    member.calledUp = true
    const scheduled = game.season.fixtures.find(f => f.isPlayer)!
    scheduled.kickoffAt = NOW + DAY_MS / 2
    scheduled.played = false
    expect(applyYouthAction(game, { action: 'buy_guidance', guidanceId: 'elite', playerId: player.id }, NOW).ok).toBe(true)
    expect(game.shop!.points).toBe(300 - YOUTH_GUIDANCE_OFFERS.elite.price)
    settleYouth(game, member.endsAt - 1)
    expect(youthCA(player)).toBe(original)
    expect(member.growth).toHaveLength(0)

    settleYouth(game, member.endsAt)
    expect(member.settledAt).toBe(member.endsAt)
    expect(youthCA(game.roster.find(p => p.id === player.id)!)).toBeCloseTo(potential, 8)
    expect(member.growth).toHaveLength(1)
    expect(member.growth[0]).toMatchObject({ at: member.endsAt, minutes: 0 })
    expect(member.ceiling).toBe(potential)
    settleYouth(game, member.endsAt + DAY_MS)
    expect(member.growth).toHaveLength(1)
  })

  it('重点属性已满仍能用其余属性补足潜力，不扣已有属性', () => {
    const { game, member } = fixture()
    member.endsAt = NOW + DAY_MS
    // 合成上限用于覆盖正常低潜力青年很难遇到的「培养方向全满」分支。
    member.ceiling = 650
    expect(member.plan).toMatchObject({ position: 'CB', focus: 'balanced' })
    for (const key of ['tackling', 'heading', 'strength', 'defPos'] as const) {
      member.player.attrs[key] = member.player.baseAttrs[key] = attrLimit(key, false)
    }
    const before = { ...member.player.baseAttrs }
    expect(buyYouthGuidance(game, 'elite', member.player.id, NOW).ok).toBe(true)
    settleYouth(game, member.endsAt)
    expect(youthCA(member.player)).toBeCloseTo(member.ceiling, 8)
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      expect(member.player.baseAttrs[key]).toBeGreaterThanOrEqual(before[key])
      expect(member.player.baseAttrs[key]).toBeLessThanOrEqual(attrLimit(key, false))
    }
  })

  it('校验在营、到期、点券余额及重复兑换；允许两个不同效果共同生效', () => {
    const { game, member } = fixture()
    const id = member.player.id
    expect(buyYouthGuidance(game, 'unknown', id, NOW).ok).toBe(false)
    expect(buyYouthGuidance(game, 'elite', game.roster[0].id, NOW).ok).toBe(false)
    expect(buyYouthGuidance(game, 'advanced', id, member.endsAt).ok).toBe(false)
    expect(game.shop!.points).toBe(300)
    expect(buyYouthGuidance(game, 'advanced', id, NOW).ok).toBe(true)
    expect(buyYouthGuidance(game, 'advanced', id, NOW).ok).toBe(false)
    expect(buyYouthGuidance(game, 'elite', id, NOW).ok).toBe(true)
    expect(member.guidance).toEqual({ advancedAt: NOW, elite: true })
    expect(buyYouthGuidance(game, 'elite', id, NOW).ok).toBe(false)
    expect(buyYouthGuidance(game, 'advanced', game.youth!.members[2].player.id, NOW).ok).toBe(false)
    expect(game.shop!.points).toBe(0)

    shiftYouthClock(game, DAY_MS / 2)
    expect(member.guidance?.advancedAt).toBe(NOW - DAY_MS / 2)
  })
})
