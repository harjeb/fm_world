import { afterEach, expect, it, vi } from 'vitest'
import { createChatAssistant } from '../server/chat-assistant.ts'
import { createNewsDesk } from '../server/news-desk.ts'
import { publishRoundNews } from '../server/round-news.ts'
import type { MarketReport, MatchRecord, WorldState } from '../src/game/types.ts'

const worldForNews = () => ({
  seasonIndex: 6,
  clubs: [{ id: 'a', name: '北港' }, { id: 'b', name: '南山' }],
  divisions: [{
    divisionId: 'champions', index: 6, startedAt: 0, clubIds: ['a', 'b'],
    fixtures: [
      { round: 1, matchId: 'internal-id', kickoffAt: 0, homeId: 'a', awayId: 'b', played: true, score: { home: 2, away: 1 }, reportedBy: 'private-account' },
      { round: 2, kickoffAt: 10_000_000, homeId: 'b', awayId: 'a', played: true, score: { home: 7, away: 9 } },
    ],
  }],
} as unknown as WorldState)
const deal: MarketReport = { at: 12345, club: '北港', playerId: 'private-player', playerName: '小林', amount: 1200, kind: 'auction', bidders: 3 }
const report = '北港主场2:1击败南山。第25分钟，小李为客队扳平比分。此后双方僵持了近一小时，直到第80分钟，小周才为北港打入制胜球。\n\n南山全场比北港多出四次射门，但十二次尝试只有三次射正。北港八次起脚就有五次命中门框范围，其中两次转化为进球。'
const transfer = '小林的竞拍已经结束，北港以1,200金币完成签约。这笔交易共吸引三家俱乐部出价，最终由北港胜出。\n\n在三家竞买者中，只有北港的成交金额对外公布。其余两家的具体报价没有列入本轮成交记录，因此还无法判断这场竞价的差距。'
const reply = (body = report) => JSON.stringify({ articles: [
  { id: 1, title: '三队竞价，小林加盟北港', body: transfer },
  { id: 0, title: '小周破门，北港主场取胜', body },
] })

afterEach(() => vi.unstubAllGlobals())

it('uses one assistant request for a published issue, not future results, raw logs or account data', async () => {
  const world = worldForNews()
  const request = vi.fn(async (_url: URL, _init: RequestInit) =>
    Response.json({ choices: [{ message: { content: reply() } }] }))
  vi.stubGlobal('fetch', request)
  const assistant = createChatAssistant({ baseUrl: 'https://example.invalid/v1', model: 'test-editor' }, Date.now)
  const save = vi.fn()
  const desk = createNewsDesk(assistant.writeNews!, () => world, save)
  desk.capture({
    id: 'internal-id', isLeague: true, seasonIndex: 6, round: 1, score: { home: 2, away: 1 },
    stats: { home: { shots: 8, shotsOnTarget: 5 }, away: { shots: 12, shotsOnTarget: 3 } },
    keyEvents: [{ type: 'injury', team: 'away', clock: 301, playerId: 'p', text: 'private-log', injury: { recoveryDays: 4 } }],
    playerStats: [{ playerId: 'p', side: 'away', name: '小张', position: 'CB' }],
    goalDetails: ['home', 'away', 'home'].map((side, i) => ({ side, clock: [110, 240, 795][i], playerName: ['小王', '小李', '小周'][i] })),
  } as unknown as MatchRecord)
  expect(publishRoundNews(world, [deal], 10, desk)).toBe(false)
  expect(request).not.toHaveBeenCalled()
  expect(publishRoundNews(world, [deal], 700_000, desk)).toBe(true)
  const original = world.newsEditions!.champions
  expect(publishRoundNews(world, [deal], 700_000, desk)).toBe(false)
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(request).toHaveBeenCalledOnce()
  const [endpoint, init] = request.mock.calls[0]
  expect(String(endpoint)).toBe('https://example.invalid/v1/chat/completions')
  const { model, messages } = JSON.parse(String(init.body))
  expect(model).toBe('test-editor')
  expect(messages[0].content).toContain('100–200')
  expect(messages[1].content).not.toMatch(/private-|internal-id|7:9/)
  expect(messages[1].content).toContain('小周')
  expect(messages[1].content).toContain('小张')
  expect(messages[1].content).toContain('"shotsOnTarget":5')
  expect(original.matches[0].detail).not.toBe(report)
  expect(world.newsEditions!.champions.matches[0].detail).toBe(report)
  expect(world.newsEditions!.champions.transfers[0]).toMatchObject({ at: deal.at, detail: transfer })
  assistant.close()
})

it.each(['太短', report.repeat(2), report.replace('2:1', '3:1'), report + '<script>', report + '据内部人士透露'])(
  'keeps invalid copy out of the edition without dropping valid transfers (%#)', async body => {
    const world = worldForNews()
    const save = vi.fn()
    const desk = createNewsDesk(async () => reply(body), () => world, save)
    publishRoundNews(world, [deal], 700_000, desk)
    const original = world.newsEditions!.champions
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
    expect(world.newsEditions!.champions.matches).toEqual(original.matches)
    expect(world.newsEditions!.champions.transfers[0].detail).toBe(transfer)
  },
)

it('discards late results, falls back on errors and never regenerates on refresh', async () => {
  const world = worldForNews()
  const save = vi.fn()
  let finish!: (result: string) => void
  const write = vi.fn().mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve }))
    .mockRejectedValueOnce(new Error('timeout'))
  const desk = createNewsDesk(write, () => world, save)
  publishRoundNews(world, [], 700_000, desk)
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
  publishRoundNews(world, [], 11_000_000, desk)
  const latest = world.newsEditions!.champions
  finish(reply())
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
  expect(latest.round).toBe(2)
  expect(world.newsEditions!.champions).toBe(latest)
  expect(publishRoundNews(world, [], 11_000_000, desk)).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

it.each([99, 100, 200, 201])('counts the body alone, excluding paragraph breaks and spaces (%i)', async length => {
  const world = worldForNews()
  const prefix = '北港 2:1 南山。\n\n'
  const body = prefix + '文'.repeat(length - prefix.replace(/\s/g, '').length)
  const save = vi.fn()
  const desk = createNewsDesk(async () => reply(body), () => world, save)
  publishRoundNews(world, [deal], 700_000, desk)
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(!!world.newsEditions!.champions.matches[0].byAssistant).toBe(length >= 100 && length <= 200)
})
