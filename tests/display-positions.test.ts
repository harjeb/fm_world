import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { caOf } from '../src/game/ca.ts'
import { customDisplayPosition, displayPositionOptions, setPlayerDisplayPosition } from '../src/game/display-positions.ts'
import { mainDetailedPosition } from '../src/game/detailed-positions.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { playerPositionBadge } from '../src/ui/components.ts'

const originalUi = { ...ui }
afterEach(() => { setGame(originalGame); Object.assign(ui, originalUi) })

function fixture() {
  const game = createInitialGame(12)
  const player = game.roster.find(item => item.positions.GK === 0)!
  const natural = mainDetailedPosition(player)
  const [alternative, notReady] = (['DL', 'DM', 'AMC'] as const).filter(position => position !== natural)
  player.detailedPositions = { ...player.detailedPositions, [alternative]: 70, [notReady]: 69 }
  return { game, player, alternative, notReady }
}

describe('本队自定义显示位置', () => {
  it('允许熟练度刚好 70，不接受 69、外队球员或不存在的位置', () => {
    const { game, player, alternative, notReady } = fixture()
    const natural = mainDetailedPosition(player)
    const before = structuredClone({ player, lineup: game.lineup })
    expect(displayPositionOptions(player)).toContain(alternative)
    expect(displayPositionOptions(player)).not.toContain(notReady)
    expect(setPlayerDisplayPosition(game, player.id, notReady).ok).toBe(false)
    expect(setPlayerDisplayPosition(game, player.id, 'LWB').ok).toBe(false)
    expect(setPlayerDisplayPosition(game, game.aiTeams[0].players[0].id, alternative).ok).toBe(false)
    expect(setPlayerDisplayPosition(game, player.id, alternative)).toEqual({ ok: true, changed: true })
    expect(setPlayerDisplayPosition(game, player.id, alternative)).toEqual({ ok: true })
    expect(customDisplayPosition(game, player)).toBe(alternative)
    expect(mainDetailedPosition(player)).toBe(natural)
    expect(player).toEqual(before.player)
    expect(caOf(player.attrs, false)).toBe(caOf(before.player.attrs, false))
    expect(game.lineup).toEqual(before.lineup)
    expect(setPlayerDisplayPosition(game, player.id, null).changed).toBe(true)
    expect(customDisplayPosition(game, player)).toBeUndefined()
  })

  it('球员详情只给本队选择，名单显示自定义位置，换卡不足 70 回到自动', () => {
    const { game, player, alternative, notReady } = fixture()
    setGame(game)
    Object.assign(ui, { screen: 'academy', detailPlayerId: player.id, playerDetailView: 'profile', academyPos: 'ALL', academyEra: 'ALL', academySearch: '' })
    expect(setPlayerDisplayPosition(game, player.id, alternative).ok).toBe(true)
    const overlay = renderDetailOverlay()
    expect(overlay).toContain(`data-player-display-position="${player.id}"`)
    expect(overlay).toContain(`<option value="${alternative}" selected>`)
    expect(overlay).not.toContain(`<option value="${notReady}"`)
    const row = renderAcademy().match(new RegExp(`<tr[^>]*data-key="${player.id}"[^>]*>[\\s\\S]*?</tr>`))![0]
    const positionCell = row.match(/<td>([\s\S]*?)<\/td>/)![1]
    expect(positionCell).toContain('squad-position-pick')
    expect(positionCell).toContain(`title="${alternative}"`)
    expect(positionCell).toContain(`data-player-display-position="${player.id}"`)
    expect(positionCell).toContain(`<option value="${alternative}" selected>`)
    expect(positionCell).not.toContain(`<option value="${notReady}"`)
    expect(positionCell).toContain('<option value=""')
    player.detailedPositions![alternative] = 69
    expect(customDisplayPosition(game, player)).toBeUndefined()
    expect(playerPositionBadge(player)).not.toContain(`title="${alternative}"`)
    expect(renderDetailOverlay()).toContain('当前卡不满足，使用自动位置')
    ui.detailPlayerId = game.aiTeams[0].players[0].id
    expect(renderDetailOverlay()).not.toContain('data-player-display-position')
  })
})
