import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { economyOf } from '../src/game/economy.ts'
import { startScouting } from '../src/game/scouting.ts'
import { startTraining } from '../src/game/actions.ts'
import type { TalentGrant } from '../src/game/talent-types.ts'
import type { PositionTable } from '../src/game/types.ts'
import {
  hasTalentGrantAfter,
  latestTalentHiddenDeltas,
  renderTalentGrantHistory,
  renderTalentTrainingSnapshotNotice,
  renderTalentWatchLine,
  talentWatchComment,
} from '../src/ui/talent-view.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { renderScoutControls, renderScoutReport } from '../src/ui/screens/scouting.ts'
import { renderTraining } from '../src/ui/screens/training.ts'

const oldUi = { ...ui }
afterEach(() => {
  setGame(originalGame)
  Object.assign(ui, oldUi)
})

const positions = (values: Partial<PositionTable> = {}): PositionTable => ({
  GK: 0,
  CB: 0,
  W: 0,
  CM: 0,
  ST: 0,
  ...values,
})

function grant(overrides: Partial<TalentGrant> = {}): TalentGrant {
  return {
    id: 'grant-1',
    name: '天生射手',
    matchId: 'league-42',
    seasonIndex: 3,
    at: Date.UTC(2026, 0, 2),
    main: { shooting: 250 },
    hidden: { offBall: 3 },
    ...overrides,
  }
}

describe('S7 隐藏天赋可见信息', () => {
  it('球探短评只依据公开 talentWatch 与位置，关闭时不输出任何占位', () => {
    const striker = { talentWatch: true, positions: positions({ ST: 100 }), positionProfile: { primary: 'CF' as const } }
    const winger = { talentWatch: true, positions: positions({ W: 100 }), positionProfile: { primary: 'RWF' as const } }
    expect(talentWatchComment(striker)).toBe('值得跟踪 · 建议观察他在禁区内的跑位')
    expect(talentWatchComment(winger)).toBe('值得跟踪 · 可以多看看他在边路的处理球')
    expect(talentWatchComment({ ...striker, talentWatch: false })).toBeUndefined()
    expect(talentWatchComment({ positions: positions({ ST: 100 }) })).toBeUndefined()
    expect(renderTalentWatchLine({ ...striker, talentWatch: false })).toBe('')
    expect(renderTalentWatchLine(striker, { compact: true })).toContain('值得跟踪')
    expect(renderTalentWatchLine(striker, { compact: true })).not.toContain('禁区')
    expect(renderTalentWatchLine(striker)).toContain('值得跟踪 · 建议观察他在禁区内的跑位')
    expect(renderTalentWatchLine(striker)).not.toMatch(/天赋|觉醒|进度|条件/)
  })

  it('已确认觉醒历史展示赛季、比赛、天赋名与实际到账增量，隐藏增量按权限裁剪', () => {
    const player = { talentGrants: [grant()] }
    const full = renderTalentGrantHistory(player, { canSeeExactHiddenDelta: true })
    expect(full).toContain('觉醒记录')
    expect(full).toContain('天生射手')
    expect(full).toContain('第 3 赛季')
    expect(full).toContain('league-42')
    expect(full).toContain('射术')
    expect(full).toContain('+250')
    expect(full).toContain('无球跑位')
    expect(full).toContain('+3')
    expect(full).not.toMatch(/进度|倒计时|触发条件/)

    const publicView = renderTalentGrantHistory(player, { canSeeExactHiddenDelta: false })
    expect(publicView).toContain('射术')
    expect(publicView).toContain('+250')
    expect(publicView).toContain('隐藏属性个人上限提升')
    expect(publicView).not.toContain('无球跑位')
    expect(publicView).not.toContain('+3')
    expect(renderTalentGrantHistory({ talentGrants: [] })).toBe('')
  })

  it('取最近一次确认的隐藏增量并识别快照之后的公开觉醒', () => {
    const older = grant({ id: 'old', at: 100, hidden: { offBall: 2, anticipation: 1 } })
    const newer = grant({ id: 'new', at: 300, hidden: { offBall: 3 } })
    expect(latestTalentHiddenDeltas({ talentGrants: [older, newer] })).toEqual([
      { key: 'offBall', delta: 3 },
      { key: 'anticipation', delta: 1 },
    ])
    expect(hasTalentGrantAfter({ talentGrants: [newer] }, 299)).toBe(true)
    expect(hasTalentGrantAfter({ talentGrants: [newer] }, 300)).toBe(false)
    expect(hasTalentGrantAfter({ talentGrants: [] }, 0)).toBe(false)
  })

  it('球员详情展示短评与觉醒历史；本队实验室 LV1 标出本次隐藏上限增量，仅主属性变化时不标亮隐藏行', () => {
    const game = createInitialGame(881)
    game.season.index = 4
    const player = game.roster.find((item) => item.positions.GK === 0)!
    setGame(game)
    Object.assign(ui, { screen: 'squad', detailPlayerId: player.id, playerDetailView: 'profile' })

    player.age = 17
    player.talentWatch = true
    player.talentGrants = [grant()]
    economyOf(game).analytics = 1 // LV1
    const html = renderDetailOverlay()
    expect(html).toContain('值得跟踪 · ')
    expect(html).toContain('觉醒记录')
    expect(html).toContain('天生射手')
    expect(html).toContain('第 3 赛季')
    expect(html).toContain('league-42')
    expect(html).toContain('本次觉醒（隐藏属性当前 / 本次个人上限增量）')
    expect(html).toContain('无球跑位')
    expect(html).toContain('本次上限 +3')
    expect(html).not.toMatch(/进度条|觉醒进度|待觉醒|剩余空间/)

    player.talentGrants = [grant({ hidden: {} })]
    const mainOnly = renderDetailOverlay()
    expect(mainOnly).toContain('射术')
    expect(mainOnly).toContain('+250')
    expect(mainOnly).not.toContain('本次觉醒（隐藏属性当前 / 本次个人上限增量）')

    player.talentWatch = false
    expect(renderDetailOverlay()).not.toContain('值得跟踪')
  })

  it('非本队详情只展示已发生觉醒的公开信息，不泄露精确隐藏增量', () => {
    const game = createInitialGame(882)
    const player = game.freeStars[0]
    player.talentGrants = [grant()]
    setGame(game)
    Object.assign(ui, { screen: 'transfer', transferTab: 'free', detailPlayerId: player.id, playerDetailView: 'profile' })
    const html = renderDetailOverlay()
    expect(html).toContain('觉醒记录')
    expect(html).toContain('射术')
    expect(html).toContain('+250')
    expect(html).toContain('隐藏属性个人上限提升')
    expect(html).not.toContain('无球跑位')
    expect(html).not.toContain('个人上限 <b>+3</b>')
  })

  it('球探报告与考察控件显示短评，旧报告在已确认觉醒后标记资料有更新', () => {
    const game = createInitialGame(883)
    economyOf(game).balance = 100_000
    const player = game.aiTeams[0].players[0]
    player.age = 17
    player.talentWatch = true
    const report = startScouting(game, player, { source: 'club', clubId: game.aiTeams[0].id }, 1, 100).report!
    setGame(game)

    const fresh = renderScoutReport(report, game.roster, report.readyAt)
    expect(fresh).toContain('值得跟踪 · ')
    expect(fresh).not.toContain('报告后能力资料有更新')

    player.talentGrants = [grant({ at: report.readyAt + 1 })]
    const stale = renderScoutReport(report, game.roster, report.readyAt)
    expect(stale).toContain('报告后能力资料有更新')
    expect(renderScoutControls(player.id, 'club', game.aiTeams[0].id)).toContain('值得跟踪 · ')

    player.talentWatch = false
    expect(renderScoutReport(report, game.roster, report.readyAt)).not.toContain('值得跟踪')
  })

  it('课程进行中发生觉醒时提示本期按原上限结算', () => {
    const game = createInitialGame(884)
    const player = game.roster.find((item) => item.positions.GK === 0)!
    expect(startTraining(game, player.id, 7).ok).toBe(true)
    player.talentGrants = [grant()]
    setGame(game)
    Object.assign(ui, { screen: 'training', trainingPlayerId: player.id })
    const html = renderTraining()
    expect(html).toContain('本期课程按原上限结算，新课程可使用新增空间')
    expect(renderTalentTrainingSnapshotNotice(player, game.training[player.id])).toContain('觉醒发生在培养期间')
    expect(renderTalentTrainingSnapshotNotice(player, { candidate: player })).toBe('')
    expect(renderTalentTrainingSnapshotNotice(player, undefined)).toBe('')
  })
})
