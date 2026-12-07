import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { maxTrainingBooks, setTrainingBookLoadout } from '../src/game/actions.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { renderBatchBookOverlay } from '../src/ui/screens/training.ts'
import { renderTopbar } from '../src/ui/screens/shell.ts'
import { AFDIAN_URL, renderSupportOverlay } from '../src/ui/screens/overlays.ts'

const originalUi = { ...ui }
afterEach(() => { setGame(originalGame); Object.assign(ui, originalUi) })

function setup() {
  const game = createInitialGame(12)
  const player = game.roster.find(item => item.positions.GK === 0)!
  game.legendBooks = [{ id: 'lg_drill_master', tier: 'rainbow' }, { id: 'lg_vision_master', tier: 'gold' }]
  setGame(game)
  Object.assign(ui, { screen: 'academy', academyPos: 'ALL', academySearch: '', academyEra: 'ALL', batchBookPlayerId: player.id, batchBookTier: 'ALL' })
  const row = () => renderAcademy().match(new RegExp(`<tr[^>]*data-key="${player.id}"[^>]*>[\\s\\S]*?</tr>`))![0]
  return { game, player, row }
}

describe('球员页配置技能书', () => {
  it('球员名单直接打开同一份配置，筛选不清空已选书，修改不改正在培养的书槽', () => {
    const { game, player, row } = setup()
    const rainbow = game.legendBooks![0]
    const max = maxTrainingBooks(game)
    expect(row()).toContain(`data-action="batch-books-open" data-player="${player.id}"`)
    expect(row()).toContain(`配置 0/${max}`)
    expect(setTrainingBookLoadout(game, player.id, ['lg_drill_master:rainbow']).ok).toBe(true)
    game.training[player.id] = createTrainingSession(player, 133, undefined, 1, [rainbow])
    expect(row()).toContain(`配置 1/${max}`)
    ui.batchBookTier = 'gold'
    const modal = renderBatchBookOverlay()
    expect(modal).toContain('data-batch-book-tier="gold" class="active" aria-pressed="true"')
    expect(modal).toContain('data-batch-book-toggle="lg_vision_master:gold"')
    expect(modal).not.toContain('data-batch-book-toggle="lg_drill_master:rainbow"')
    expect(modal).toContain('另有 1 张已选技能卡未显示')
    expect(modal).toContain('不改变已开始的本轮培养')
    expect(setTrainingBookLoadout(game, player.id, ['lg_vision_master:gold']).ok).toBe(true)
    expect(renderBatchBookOverlay()).toMatch(/data-batch-book-toggle="lg_vision_master:gold"[^>]*checked/)
    expect(game.training[player.id].books).toEqual([rainbow])
    expect(ui.trainingBookTier).toBe('ALL')
  })

  it('未提拔青训球员不显示配置入口', () => {
    const { player, row } = setup()
    player.youthOrigin = { club: '青训', enrolledAt: 0, transferAfter: 0 }
    expect(row()).not.toContain('data-action="batch-books-open"')
    expect(row()).toContain('正式提拔后可配置')
    expect(renderBatchBookOverlay()).toBe('')
  })

  it('球员表为号码列与技能书列分配独立列宽类名，避免技能书按钮被裁切', () => {
    setup()
    const html = renderAcademy()
    expect(html).toContain('<th class="num num-col">号码</th>')
    expect(html).toContain('<th class="book-col">技能书</th>')
    expect(html).toContain('<th class="card-col">球员卡</th>')
  })

  it('顶栏用户名旁展示金色鸡腿赞赏图标，弹窗包含爱发电链接与纯一次性无游戏性功能提醒', () => {
    setup()
    const topbar = renderTopbar()
    expect(topbar).toMatch(/top-account[\s\S]*?<\/button>\s*<button[^>]*top-support[^>]*data-action="support-open"/)
    expect(topbar).toContain('#f5b841')
    expect(renderSupportOverlay()).toBe('')
    ui.supportOpen = true
    const modal = renderSupportOverlay()
    expect(modal).toContain(AFDIAN_URL)
    expect(modal).toContain('纯一次性自愿赞赏')
    expect(modal).toContain('无任何游戏性功能')
    expect(modal).toContain('本游戏永不会增加收费项目')
    expect(modal).toContain('不会提供任何游戏内特权')
    expect(modal).toContain('拼多多给的太多了')
    expect(modal).toContain('赞助一年的服务器运营费用')
  })
})
