import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import { clubRosterPanel, renderClubOverlay } from '../src/ui/club-view.ts'
import { renderWorld } from '../src/ui/screens/world.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

const initialGame = game
const initialSelection = { clubViewId: ui.clubViewId, worldClubId: ui.worldClubId, worldDivision: ui.worldDivision }
afterEach(() => {
  setGame(initialGame)
  Object.assign(ui, initialSelection)
})

describe('AI 球队资料中的传奇教练', () => {
  it('世界页点开球队后，在球员表上方显示教练姓名和两项技能', () => {
    setGame(createWorldGame(91))
    ui.worldDivision = 'champions'
    ui.worldClubId = 'ai_07'
    const html = renderWorld()
    expect(html).toContain('传奇教练 · 穆里尼奥')
    expect(html).toContain('培养提升')
    expect(html).toContain('全主属性培养上限 +200')
    expect(html).toContain('<span class="tag skill-rainbow"><span class="skill-label">防守铁壁</span></span>')
    expect(html).toContain('临场指挥')
    expect(html).toContain('<span class="tag skill-rainbow"><span class="skill-label">逆境动员</span></span>')
    expect(html.indexOf('传奇教练 · 穆里尼奥')).toBeLessThan(html.indexOf('data-club-player="', html.indexOf('id="world-roster"')))
  })

  it('联机名单还在加载也能先看到教练；没有教练的队伍不显示空栏目', () => {
    const summary = { id: 'ai_03', name: '拜仁慕尼黑', color: '#fff', formationId: '4-3-3', tier: 'champions', players: [], rosterDeferred: true } as const
    const html = clubRosterPanel({ ...summary, players: [] })
    expect(html).toContain('传奇教练 · 海因克斯')
    expect(html).toContain('全主属性培养上限 +100')
    expect(html).toContain('<span class="tag gold">全队联动</span>')
    expect(html).toContain('<span class="tag skill-rainbow"><span class="skill-label">失球不乱</span></span>')
    expect(html).not.toMatch(/(?:彩色|金色) · /)
    expect(html).toContain('正在加载球队名单')
    expect(clubRosterPanel({ ...summary, id: 'd1_01', players: [] })).not.toContain('legend-coach-panel')
  })

  it('没有世界数据的旧单机联赛也能从队名打开教练资料', () => {
    setGame(createInitialGame(91))
    ui.clubViewId = 'ai_06'
    const html = renderClubOverlay()
    expect(html).toContain('传奇教练 · 克鲁伊夫')
    expect(html).toContain('<span class="tag skill-rainbow"><span class="skill-label">盘带大师</span></span>')
    expect(html).toContain('<span class="tag skill-rainbow"><span class="skill-label">主动破局</span></span>')
    expect(html).toContain('data-club-player=')
  })
})
