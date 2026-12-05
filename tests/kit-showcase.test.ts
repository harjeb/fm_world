import { afterEach, describe, expect, it, vi } from 'vitest'
import { STARTER_KIT_DECALS, STARTER_KIT_PATTERNS, equipClubCosmetics } from '../src/game/club-cosmetics.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { TierDailyBestXI } from '../src/game/types.ts'
import { renderDailyBestXIPosterDataUrl } from '../src/ui/best-xi-share.ts'
import { renderBestXIPitchView, resolveBestXIEntryClub } from '../src/ui/daily-best-xi.ts'
import { kitDomId, showcaseJersey, showcaseJerseyCacheSize } from '../src/ui/kit-showcase.ts'
import { renderPublicEntityCard } from '../src/ui/screens/chat.ts'
import { renderHome } from '../src/ui/screens/home.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'

function setupFixture() {
  const g = createInitialGame(12345, '青石')
  equipClubCosmetics(g, {
    equippedKitPattern: STARTER_KIT_PATTERNS[2],
    equippedKitDecal: STARTER_KIT_DECALS[0],
    kitPatternColor: '#f2b632',
    kitDecalColor: '#ffffff',
  })
  setGame(g)
  return g
}

afterEach(() => {
  setGame(originalGame)
  ui.detailPlayerId = null
  ui.playerDetailView = 'profile'
  ui.lineupDraft = null
})

describe('kit showcase locations', () => {
  it('sanitizes DOM ids and caches repeated showcase jerseys', () => {
    const id1 = kitDomId('club:Alpha/1')
    const id2 = kitDomId('club:Alpha/2')
    expect(id1).toMatch(/^[a-z0-9-]+$/)
    expect(id1).not.toBe(id2)
    const before = showcaseJerseyCacheSize()
    const a = showcaseJersey('#c81e2b', { equippedKitPattern: 'kp_sash' }, 'cache-test-unique', '测试')
    const after = showcaseJerseyCacheSize()
    const b = showcaseJersey('#c81e2b', { equippedKitPattern: 'kp_sash' }, 'cache-test-unique', '测试')
    expect(a).toBe(b)
    expect(after).toBeGreaterThanOrEqual(before)
  })

  it('shows own club jersey in home header and both clubs jerseys in next-match VS card', () => {
    setupFixture()
    const html = renderHome()
    expect(html).toContain('kit-show-lead')
    expect(html).toContain('kit-show-duel')
    expect(html).toContain('fill="#f2b632"')
    expect(html).toContain('class="club-jersey"')
  })

  it('shows back-view jersey with surname and shirt number in player detail modal', () => {
    const g = setupFixture()
    const player = g.roster[0]
    ui.detailPlayerId = player.id
    ui.playerDetailView = 'profile'
    const ownHtml = renderDetailOverlay()
    expect(ownHtml).toContain('kit-show-profile')
    expect(ownHtml).toContain(`>${player.number}<`)
    expect(ownHtml).toContain('fill="#f2b632"')

    const aiTeam = g.aiTeams[0]
    const aiPlayer = aiTeam.players[0]
    ui.detailPlayerId = aiPlayer.id
    const aiHtml = renderDetailOverlay()
    expect(aiHtml).toContain('kit-show-profile')
    expect(aiHtml).toContain(aiTeam.name)
    aiPlayer.number = 9
    expect(renderDetailOverlay()).toContain('>9<')
  })

  it('shows a mini jersey in chat public club cards', () => {
    setupFixture()
    const html = renderPublicEntityCard({
      kind: 'club',
      clubId: 'club-x',
      name: '红星联',
      color: '#c81e2b',
      tier: 'division1',
      equippedKitPattern: 'kp_hoops',
      kitPatternColor: '#ffe066',
    })
    expect(html).toContain('kit-show-chat')
    expect(html).toContain('class="club-jersey"')
    expect(html).toContain('fill="#ffe066"')
  })

  it('shows both shirt number and score chip on tactical board jersey tokens', async () => {
    const g = setupFixture()
    const starter = g.roster.find((p) => p.id === g.lineup.starters[0].playerId)!
    vi.stubGlobal('document', { addEventListener: () => {} })
    try {
      const { renderLineup } = await import('../src/ui/screens/lineup.ts')
      const html = renderLineup()
      expect(html).toContain('class="slot-dot kit"')
      expect(html).toContain('class="kit-token"')
      expect(html).toContain('class="kit-num"')
      expect(html).toContain('kit-badge')
      expect(html).toContain(`>${starter.number}<`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows club jerseys on the Daily Best-XI pitch view and handles canvas poster gracefully', () => {
    const g = setupFixture()
    const p = g.roster[0]
    const best: Pick<TierDailyBestXI, 'tier' | 'formationId' | 'players' | 'mvpPlayerId'> = {
      tier: 'division2',
      formationId: '4-4-2',
      mvpPlayerId: p.id,
      players: [{
        slotId: 'cf1',
        slotLabel: '中锋',
        position: 'ST',
        x: 50,
        y: 80,
        playerId: p.id,
        playerName: p.name,
        clubId: 'player',
        clubName: g.clubName,
        clubColor: '#c81e2b',
        rating: 8.6,
        appearances: 3,
        minutes: 270,
        goals: 4,
        assists: 1,
      }],
    }
    const resolve = (entry: TierDailyBestXI['players'][number]) => resolveBestXIEntryClub(entry, g.world, null)
    const pitchHtml = renderBestXIPitchView(best, resolve)
    expect(pitchHtml).toContain('bxi-kit-head')
    expect(pitchHtml).toContain('class="club-jersey"')
    expect(pitchHtml).toContain('fill="#f2b632"')
    // 无 DOM canvas 环境下返回 null 而不抛错
    expect(renderDailyBestXIPosterDataUrl({
      ...best, seasonIndex: 1, dateLabel: '2026-12-04', rounds: [1, 2, 3], avgRating: 8.6, minAppearances: 1, minMinutes: 60,
    }, resolve)).toBeNull()
  })
})
