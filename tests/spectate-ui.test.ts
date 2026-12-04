import { afterEach, describe, expect, it } from 'vitest'
import { game, game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderSpectate, spectateEntryHtml } from '../src/ui/spectate.ts'
import { resetSpectateStore, spectateStore } from '../src/ui/spectate-store.ts'
import type { SpectateBroadcast, SpectateStateResponse } from '../src/game/spectate.ts'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'

const originalScreen = ui.screen
afterEach(() => {
  resetSpectateStore()
  ui.screen = originalScreen
  setGame(originalGame)
})

function broadcast(patch: Partial<SpectateBroadcast> = {}): SpectateBroadcast {
  return {
    matchId: 'q-' + 'a'.repeat(64), cupId: 'community', cupName: '社区杯', fixtureId: 'fx-1', round: 2, stage: 'knockout',
    kickoffAt: Date.UTC(2026, 10, 11, 12), home: { id: 'h', name: '主队', color: '#4f9dff', human: true }, away: { id: 'a', name: '客队', color: '#ff5a5f', human: false },
    hasHuman: true, status: 'live', durationSeconds: 900, startedAt: Date.UTC(2026, 10, 11, 12), traceRev: 'base',
    score: { home: 1, away: 2 }, clock: 120, ...patch,
  }
}

describe('杯赛观战界面', () => {
  it('开球时间、准备中、观看直播和终场入口按服务端状态显示，纯 AI 没有入口', () => {
    expect(spectateEntryHtml(undefined)).toBe('')
    expect(spectateEntryHtml(broadcast({ status: 'scheduled' }))).toContain('开球')
    expect(spectateEntryHtml(broadcast({ status: 'preparing' }))).toContain('直播准备中')
    const live = spectateEntryHtml(broadcast())
    expect(live).toContain('观看直播')
    expect(live).toContain('data-action="watch-live"')
    expect(live).toContain(`data-match="${broadcast().matchId}"`)
    expect(spectateEntryHtml(broadcast({ status: 'finished' }))).toContain('已结束')
  })

  it('观战页显示比分/时间，弹幕按纯文本转义，不借用玩家自己的比赛状态', () => {
    const { world, freeStars, reserveStars } = createOwnerlessWorld(7, Date.UTC(2026, 10, 9, 12))
    setGame(createWorldGameFromWorld(world, world.divisions[0].clubIds![0], 7, Date.UTC(2026, 10, 9, 12), freeStars, reserveStars))
    const b = broadcast()
    const state: SpectateStateResponse = {
      broadcast: b, serverTime: b.startedAt + 120_000, traceRev: 'base', allowedClock: 150, allowedFrame: 1500, totalChunks: 10, complete: false, recomputing: false,
      score: { home: 1, away: 2 }, clock: 120, half: 1, phase: 'play', finished: false, reset: false, logIndex: 0, commentaryIndex: 0, timeline: [{ frame: 1200, clock: 120, half: 1, finished: false, score: { home: 1, away: 2 }, logCount: 0, commentaryCount: 0 }], log: [], commentary: [], danmaku: [],
    }
    spectateStore.active = true
    spectateStore.matchId = b.matchId
    spectateStore.broadcast = b
    spectateStore.state = state
    spectateStore.status = 'live'
    spectateStore.messages = [{ id: 'd1', matchId: b.matchId, userId: 'u1', userName: 'u', clubName: '观众队', text: '<img src=x onerror=alert(1)>', at: Date.now() }]
    const html = renderSpectate()
    expect(html).toContain('1 : 2')
    expect(html).toContain('data-pes-clock')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('id="spectate-danmaku-input"')
    expect(html).toContain('隐藏弹幕')
    expect(game.activeMatch).toBeUndefined()
  })
})
