import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { caOf } from '../src/game/ca.ts'
import { customDisplayPosition, displayPositionOptions, setPlayerDisplayPosition } from '../src/game/display-positions.ts'
import { mainDetailedPosition } from '../src/game/detailed-positions.ts'
import { game as liveGame, setGame, ui } from '../src/ui/state.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { renderAccountOverlay, renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { playerPositionBadge } from '../src/ui/components.ts'
import { publicConfig, refreshRegistrationClubs } from '../src/online.ts'

const originalGame = liveGame
const originalUi = { ...ui }
afterEach(() => { setGame(originalGame); Object.assign(ui, originalUi) })

function fixture() {
  const game = createInitialGame(12)
  const player = game.roster.find(item => item.positions.GK === 0)!
  const natural = mainDetailedPosition(player)
  const [alternative, notReady] = (['LB', 'DMF', 'AMF'] as const).filter(position => position !== natural)
  player.detailedPositions = { ...player.detailedPositions, [alternative]: 70, [notReady]: 69 }
  return { game, player, alternative, notReady }
}

describe('本队自定义显示位置', () => {
  it('启动页尚未初始化 game 时，注册选队预览与位置徽章不抛异常且展示内联错误', async () => {
    const { game, player } = fixture()
    setGame(undefined as unknown as typeof game)
    expect(liveGame).toBeUndefined()
    expect(customDisplayPosition(undefined, player)).toBeUndefined()
    expect(playerPositionBadge(player)).toContain('pos')

    const prevFetch = globalThis.fetch
    const prevReg = publicConfig.registration
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({
        clubs: [{
          id: 'd2n_06',
          name: '巴罗',
          color: '#1e56a0',
          tier: 'division2',
          conference: 'north',
          managed: false,
          aiTakeover: false,
          formationId: '4-3-3',
          rating: 9900,
          players: game.roster.slice(0, 5).map((item) => ({
            ...item,
            ca: caOf(item.attrs, item.positions.GK > 0),
          })),
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
      publicConfig.registration = 'invite'
      await refreshRegistrationClubs()
      Object.assign(ui, {
        bootGate: true,
        accountOpen: true,
        authMode: 'register',
        registrationClubId: 'd2n_06',
        accountAuthError: '邀请码不正确',
      })
      const html = renderAccountOverlay()
      expect(html).toContain('巴罗')
      expect(html).toContain('确认球队并注册')
      expect(html).toContain('邀请码不正确')
      expect(html).toContain('CA ')
    } finally {
      globalThis.fetch = prevFetch
      publicConfig.registration = prevReg
    }
  })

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
    expect(positionCell).toContain(`（${alternative}）`)
    expect(positionCell).toContain(`data-player-display-position="${player.id}"`)
    expect(positionCell).toContain(`<option value="${alternative}" selected>`)
    expect(positionCell).not.toContain(`<option value="${notReady}"`)
    expect(positionCell).toContain('<option value=""')
    player.detailedPositions![alternative] = 69
    expect(customDisplayPosition(game, player)).toBeUndefined()
    expect(playerPositionBadge(player)).not.toContain(`（${alternative}）`)
    expect(renderDetailOverlay()).toContain('当前卡不满足，使用自动位置')
    ui.detailPlayerId = game.aiTeams[0].players[0].id
    expect(renderDetailOverlay()).not.toContain('data-player-display-position')
  })
})
