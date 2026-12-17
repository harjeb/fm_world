import { beforeEach, describe, expect, it } from 'vitest'
import { applyClassicCupAction, closeClassicCupEnrollment, classicEntryOf, createClassicCup, activeClassicFixtures, advanceClassicTable, settleClassicFixture } from '../src/game/events/classic-cup.ts'
import { LOCAL_CLASSIC_COACH } from '../src/game/events/classic-cup-offline.ts'
import { createInitialGame } from '../src/game/state.ts'
import { HOUR_MS } from '../src/game/calendar.ts'
import { game as uiGame, setGame, ui } from '../src/ui/state.ts'
import { renderClassicCup, setClassicPreview } from '../src/ui/screens/classic-cup.ts'

const now = Date.now()
const startedAt = now - HOUR_MS

function baseGame() {
  const game = createInitialGame(3302)
  game.season.index = 5
  game.season.startedAt = startedAt
  game.classicCup = createClassicCup({ index: 5, startedAt, clockShift: 0 }, game.seed)
  return game
}

function settleAll(cup: ReturnType<typeof createClassicCup>) {
  const table = cup.tables![0]
  for (let round = 1; round <= 7; round++) {
    for (const fixture of activeClassicFixtures(table)) {
      const record = { id: `classic-ui-${fixture.id}`, score: { home: 1, away: 0 }, shootout: undefined, keyEvents: [], playerStats: [] }
      expect(settleClassicFixture(cup, table, fixture, record)).toBe(true)
    }
    advanceClassicTable(cup, table)
  }
}

beforeEach(() => {
  setClassicPreview(undefined)
  setGame(baseGame())
  ui.screen = 'events'
})

describe('02 经典国家队杯 · 界面渲染', () => {
  it('报名页展示 8 支国家队的色条、默认阵型、战术风格、均分与 20 人固定名单', () => {
    const html = renderClassicCup()
    for (const name of ['巴西', '意大利', '中国', '西班牙', '葡萄牙', '阿根廷', '英格兰', '德国']) expect(html).toContain(name)
    expect(html).toContain('classic-kit')
    expect(html).toContain('首发均分')
    expect(html).toContain('前场个人创造力')
    expect(html).toContain('20 人')
    expect(html).toContain('报名此队')
    expect(html).not.toContain('领取奖励')
  })

  it('完赛后显示六档奖励、领奖按钮、可视化阵型、20 人状态表和双半区对阵图', () => {
    const cup = uiGame.classicCup!
    expect(applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, { action: 'enroll', templateId: 'chn' }, now).ok).toBe(true)
    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    settleAll(cup)
    uiGame.classicCupFinishes = { 5: { finish: 'quarter-final', recordedAt: now } }
    const ownId = classicEntryOf(cup, LOCAL_CLASSIC_COACH)!.id
    const ownFixture = cup.tables![0].fixtures.find(fixture => fixture.matchId && (fixture.homeId === ownId || fixture.awayId === ownId))
    if (ownFixture?.matchId) uiGame.challengeHistory = [{ id: ownFixture.matchId, cupId: 'season-event-classic' } as never]
    const html = renderClassicCup()
    expect(html).toContain('六档奖励')
    expect(html).toContain('领取奖励')
    expect(html).toContain('1,200,000')
    expect(html).toContain('同袍之志')
    expect(html).not.toContain('唯一彩书 ·')
    expect(html).toContain('四强')
    expect(html).toContain('首发阵型可视化')
    expect(html).toContain('20 人全队状态表')
    expect(html).toContain('上半区')
    expect(html).toContain('下半区')
    expect(html).toContain('淘汰赛对阵图')
    expect(html).toContain('决赛')
    expect(html).toContain('A–H 组积分榜')
    expect(html).toContain('本轮与历史对阵')
    expect(html).toContain('战报 / 2D 回放')

    uiGame.classicCupFinishes![5].rewardClaimedAt = now + 1
    expect(renderClassicCup()).toContain('已领取')
  })

  it('下轮对手面板展示国家队战术风格、比赛计划与首发 11 人姓名、细分位置和职责', () => {
    const cup = uiGame.classicCup!
    expect(applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, { action: 'enroll', templateId: 'bra' }, now).ok).toBe(true)
    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    // 只结算小组赛第一轮，让玩家仍有下一轮对手。
    const table = cup.tables![0]
    for (const fixture of activeClassicFixtures(table)) {
      settleClassicFixture(cup, table, fixture, { id: `opponent-${fixture.id}`, score: { home: 1, away: 0 }, keyEvents: [], playerStats: [] })
    }
    advanceClassicTable(cup, table)
    const html = renderClassicCup()
    expect(html).toContain('下轮对手 · 公开情报')
    expect(html).toContain('战术风格：')
    expect(html).toContain('比赛计划：')
    expect(html).toContain('职责')
    expect(html).toContain('首发平均')
  })

  it('已报名一支国家队后，仍可点击切换预览其他国家队并展示「改选此队」', () => {
    const cup = uiGame.classicCup!
    expect(applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, { action: 'enroll', templateId: 'bra' }, now).ok).toBe(true)
    setClassicPreview('ita')
    const html = renderClassicCup()
    expect(html).toContain('意大利 · 4-4-2')
    expect(html).toContain('改选此队')
  })

  it('未报名玩家在报名截止后也能看到赛程、积分榜与对阵图，且赛程中玩家国家队带绿头像并提示世界球队名', () => {
    const cup = uiGame.classicCup!
    // 只有其他教练报名，本地教练未报名
    expect(applyClassicCupAction(cup, 'remote-coach-1', { action: 'enroll', templateId: 'bra' }, now).ok).toBe(true)
    closeClassicCupEnrollment(cup, cup.enrollmentCloses)
    uiGame.clubName = '本地俱乐部'
    const html = renderClassicCup()
    expect(html).toContain('未报名 · 观赛赛程')
    expect(html).toContain('本轮与历史对阵')
    expect(html).toContain('小组赛第 1 轮')
    expect(html).toContain('小组赛第 2 轮')
    expect(html).toContain('小组赛第 3 轮')
    expect(html).toContain('A–H 组积分榜')
    expect(html).toContain('淘汰赛对阵图')
    expect(html).toContain('class="human-mark classic-human-mark"')
    expect(html).toContain('data-tip-title="巴西 · 真实玩家"')
    expect(html).not.toContain('下轮对手 · 公开情报')

    // 报名本人后，绿头像提示中展示玩家自己的世界球队名
    const cup2 = createClassicCup({ index: 5, startedAt, clockShift: 0 }, uiGame.seed)
    uiGame.classicCup = cup2
    uiGame.clubName = '星辰联队'
    expect(applyClassicCupAction(cup2, LOCAL_CLASSIC_COACH, { action: 'enroll', templateId: 'esp' }, now).ok).toBe(true)
    closeClassicCupEnrollment(cup2, cup2.enrollmentCloses)
    const ownHtml = renderClassicCup()
    expect(ownHtml).toContain('data-tip-title="西班牙 · 真实玩家"')
    expect(ownHtml).toContain('data-tip="世界球队：星辰联队"')
    expect(ownHtml).toContain('data-tip-tone="good"')
  })
})
