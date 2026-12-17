import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import {
  ACTIVE_POLL_ID,
  POLL_COMMENT_MAX_LENGTH,
  POLL_COMMENT_MIN_LENGTH_OTHER,
  POLL_DISPLAY_AFTER_CLOSE_MS,
  POLL_DURATION_MS,
  SCHEDULE_POLL_DEF,
  buildPollClientView,
  buildPollSummary,
  formatPollCountdown,
  validatePollVoteInput,
} from '../src/game/poll.ts'
import { createInitialGame } from '../src/game/state.ts'

const servers: AppServer[] = []
const dirs: string[] = []

async function start(options: { dataDir?: string; now?: () => number } = {}) {
  const dir = options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fm-poll-test-'))
  if (!options.dataDir) dirs.push(dir)
  const app = createAppServer({
    dataDir: dir,
    staticDir: path.resolve('dist'),
    tickMs: 0,
    ...(options.now ? { now: options.now } : {}),
  })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = (app.server.address() as AddressInfo).port
  return { app, base: `http://127.0.0.1:${port}`, dir }
}

async function postJson(base: string, pathname: string, body: Record<string, unknown>, token?: string, extraHeaders: Record<string, string> = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

async function getJson(base: string, pathname: string, token?: string, extraHeaders: Record<string, string> = {}) {
  const response = await fetch(`${base}${pathname}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
  })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

afterEach(async () => {
  while (servers.length) await servers.pop()!.shutdown()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

describe('赛程调整 48 小时投票核心逻辑', () => {
  it('校验三个选项与自定义意见字数约束', () => {
    expect(validatePollVoteInput('keep', '  \n\t  ')).toEqual({ ok: true, optionId: 'keep', comment: '' })
    expect(validatePollVoteInput('daytime_8_22', '支持取消深夜场')).toEqual({
      ok: true,
      optionId: 'daytime_8_22',
      comment: '支持取消深夜场',
    })
    expect(validatePollVoteInput('other', '')).toMatchObject({ ok: false })
    expect(validatePollVoteInput('other', 'a'.repeat(POLL_COMMENT_MIN_LENGTH_OTHER - 1))).toMatchObject({ ok: false })
    expect(validatePollVoteInput('other', '  希望改为每天 3 轮  ')).toEqual({
      ok: true,
      optionId: 'other',
      comment: '希望改为每天 3 轮',
    })
    expect(validatePollVoteInput('other', '字'.repeat(POLL_COMMENT_MAX_LENGTH + 1))).toMatchObject({ ok: false })
    expect(validatePollVoteInput('invalid_opt', 'hi')).toMatchObject({ ok: false })
  })

  it('聚合公开统计且保持个人视图隔离，并正确格式化长倒计时', () => {
    const startsAt = 1_800_000_000_000
    const window = { startsAt, closesAt: startsAt + POLL_DURATION_MS }
    const summary = buildPollSummary(
      SCHEDULE_POLL_DEF,
      window,
      [{ optionId: 'daytime_8_22' }, { optionId: 'keep' }, { optionId: 'daytime_8_22' }],
      startsAt + 3600_000,
      3,
    )
    expect(summary.totalVotes).toBe(3)
    expect(summary.counts).toEqual({ keep: 1, daytime_8_22: 2, other: 0 })
    expect(summary.isOpen).toBe(true)
    expect(summary.displayUntil).toBe(window.closesAt + POLL_DISPLAY_AFTER_CLOSE_MS)
    const view = buildPollClientView(summary, {
      optionId: 'other',
      comment: '周末多安排',
      votedAt: startsAt + 1000,
      updatedAt: startsAt + 2000,
    })
    expect(view.resultsVisible).toBe(true)
    expect(view.counts).toEqual({ keep: 1, daytime_8_22: 2, other: 0 })
    expect(view.myVote?.optionId).toBe('other')
    expect(view.myVote?.comment).toBe('周末多安排')

    const unvotedView = buildPollClientView(summary, null)
    expect(unvotedView.resultsVisible).toBe(false)
    expect(unvotedView.totalVotes).toBe(3)
    expect(unvotedView.counts).toEqual({ keep: 0, daytime_8_22: 0, other: 0 })

    const closedUnvotedSummary = buildPollSummary(
      SCHEDULE_POLL_DEF,
      window,
      [{ optionId: 'daytime_8_22' }, { optionId: 'keep' }],
      window.closesAt + 1000,
      4,
    )
    const closedUnvotedView = buildPollClientView(closedUnvotedSummary, null)
    expect(closedUnvotedView.resultsVisible).toBe(true)
    expect(closedUnvotedView.counts).toEqual({ keep: 1, daytime_8_22: 1, other: 0 })

    expect(formatPollCountdown(POLL_DURATION_MS)).toBe('2 天')
    expect(formatPollCountdown(25 * 3600_000)).toBe('1 天 1 小时')
    expect(formatPollCountdown(2 * 3600_000 + 30 * 60_000)).toBe('2 小时 30 分')
    expect(formatPollCountdown(45_000)).toBe('45 秒')
    expect(formatPollCountdown(0)).toBe('已截止')
  })
})

describe('赛程投票服务端持久化、48 小时截止与鉴权隔离', () => {
  it('支持注册/登录下发、投票/改票持久化、匿名统计隔离与本机明细审计', async () => {
    let clock = 1_800_000_000_000
    const first = await start({ now: () => clock })
    const regA = await postJson(first.base, '/api/register', { username: 'coach_a', password: 'password1' })
    const regB = await postJson(first.base, '/api/register', { username: 'coach_b', password: 'password2' })
    const regC = await postJson(first.base, '/api/register', { username: 'coach_c', password: 'password3' })
    expect(regA.status).toBe(201)
    expect(regB.status).toBe(201)
    expect(regC.status).toBe(201)
    const tokenA = regA.body.token as string
    const tokenB = regB.body.token as string
    const tokenC = regC.body.token as string

    expect(regA.body.poll.pollId).toBe(ACTIVE_POLL_ID)
    expect(regA.body.poll.closesAt - regA.body.poll.startsAt).toBe(POLL_DURATION_MS)
    expect(regA.body.poll.isOpen).toBe(true)
    expect(regA.body.poll.resultsVisible).toBe(false)
    expect(regA.body.poll.totalVotes).toBe(0)

    // 未登录禁止访问与投票
    expect((await getJson(first.base, '/api/poll')).status).toBe(401)
    expect((await postJson(first.base, '/api/poll/vote', { optionId: 'keep' })).status).toBe(401)

    // 选择「其他意见」未填字数拒绝
    const badOther = await postJson(first.base, '/api/poll/vote', { optionId: 'other', comment: 'a' }, tokenA)
    expect(badOther.status).toBe(400)

    // 玩家 A 先投「取消后半夜」，玩家 B 投「其他意见」并附带自定义文案
    clock += 60_000
    const voteA1 = await postJson(first.base, '/api/poll/vote', { optionId: 'daytime_8_22' }, tokenA)
    expect(voteA1.status).toBe(200)
    expect(voteA1.body.updated).toBe(false)
    expect(voteA1.body.poll.counts).toEqual({ keep: 0, daytime_8_22: 1, other: 0 })
    expect(voteA1.body.poll.myVote.optionId).toBe('daytime_8_22')

    clock += 60_000
    const secretSuggestion = '建议 09:00-23:00 每天 4 轮'
    const voteB1 = await postJson(first.base, '/api/poll/vote', { optionId: 'other', comment: secretSuggestion }, tokenB)
    expect(voteB1.status).toBe(200)
    expect(voteB1.body.poll.totalVotes).toBe(2)
    expect(voteB1.body.poll.resultsVisible).toBe(true)
    expect(voteB1.body.poll.counts).toEqual({ keep: 0, daytime_8_22: 1, other: 1 })
    expect(voteB1.body.poll.myVote).toMatchObject({ optionId: 'other', comment: secretSuggestion })

    // 未投票的玩家 C 只能看到总参与人数，不能提前偷看各选项实时分布
    const pollCBefore = await getJson(first.base, '/api/poll', tokenC)
    expect(pollCBefore.status).toBe(200)
    expect(pollCBefore.body.poll.totalVotes).toBe(2)
    expect(pollCBefore.body.poll.resultsVisible).toBe(false)
    expect(pollCBefore.body.poll.counts).toEqual({ keep: 0, daytime_8_22: 0, other: 0 })

    // 建立 SSE 连接检验实时广播：已投票 A 收到真实票数，未投票 C 仅收到隐藏后的汇总
    const openSse = async (token: string) => {
      const ctrl = new AbortController()
      const sse = await fetch(`${first.base}/api/events?token=${encodeURIComponent(token)}`, { signal: ctrl.signal })
      expect(sse.status).toBe(200)
      const reader = sse.body!.getReader()
      const decoder = new TextDecoder()
      const events: Record<string, any>[] = []
      let buf = ''
      const readUntil = async (predicate: () => boolean) => {
        const deadline = Date.now() + 3000
        while (!predicate() && Date.now() < deadline) {
          const { value, done } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const parts = buf.split('\n\n')
          buf = parts.pop() ?? ''
          for (const chunk of parts) {
            const line = chunk.trim()
            if (!line.startsWith('data:')) continue
            try { events.push(JSON.parse(line.slice(5).trim())) } catch {}
          }
        }
      }
      await readUntil(() => events.some((e) => e.type === 'poll'))
      return { events, readUntil, close: () => ctrl.abort() }
    }
    const sseA = await openSse(tokenA)
    const sseC = await openSse(tokenC)

    // 玩家 A 在 48 小时内修改为「保持不变」，并且看不到玩家 B 的私有文本
    clock += 60_000
    const voteA2 = await postJson(first.base, '/api/poll/vote', { optionId: 'keep' }, tokenA)
    expect(voteA2.status).toBe(200)
    expect(voteA2.body.updated).toBe(true)
    expect(voteA2.body.poll.resultsVisible).toBe(true)
    expect(voteA2.body.poll.counts).toEqual({ keep: 1, daytime_8_22: 0, other: 1 })
    expect(JSON.stringify(voteA2.body.poll)).not.toContain(secretSuggestion)

    await sseA.readUntil(() => sseA.events.filter((e) => e.type === 'poll').some((e) => e.poll?.counts?.keep === 1))
    await sseC.readUntil(() => sseC.events.filter((e) => e.type === 'poll').length >= 2)
    const latestC = sseC.events.filter((e) => e.type === 'poll').at(-1)?.poll
    expect(latestC?.resultsVisible).toBe(false)
    expect(latestC?.totalVotes).toBe(2)
    expect(latestC?.counts).toEqual({ keep: 0, daytime_8_22: 0, other: 0 })
    sseA.close()
    sseC.close()

    // /api/internal/poll 带代理转发头时拒绝，本机直连可查看含自定义意见的完整明细
    const proxied = await getJson(first.base, '/api/internal/poll', undefined, { 'X-Forwarded-For': '1.2.3.4' })
    expect(proxied.status).toBe(403)
    const internal = await getJson(first.base, '/api/internal/poll')
    expect(internal.status).toBe(200)
    expect(internal.body.votes).toHaveLength(2)
    expect(internal.body.votes.map((v: any) => v.comment)).toContain(secretSuggestion)

    // 关闭并重启服务端（推进时间但不重置 48 小时窗口，且票数保留）
    await first.app.shutdown()
    servers.pop()
    const savedWindow = voteA1.body.poll
    clock += 5 * 3600_000
    const second = await start({ dataDir: first.dir, now: () => clock })
    const loginA = await postJson(second.base, '/api/login', { username: 'coach_a', password: 'password1' })
    expect(loginA.status).toBe(200)
    expect(loginA.body.poll.startsAt).toBe(savedWindow.startsAt)
    expect(loginA.body.poll.closesAt).toBe(savedWindow.closesAt)
    expect(loginA.body.poll.counts).toEqual({ keep: 1, daytime_8_22: 0, other: 1 })
    expect(loginA.body.poll.myVote.optionId).toBe('keep')

    // 超过 48 小时窗口后：拒绝新投票(409)，但在 24 小时展示缓冲期内所有人（含未投票者 C）都可查看最终统计结果
    clock = savedWindow.closesAt + 1000
    const afterCloseVote = await postJson(second.base, '/api/poll/vote', { optionId: 'daytime_8_22' }, tokenA)
    expect(afterCloseVote.status).toBe(409)
    const afterClosePoll = await getJson(second.base, '/api/poll', loginA.body.token)
    expect(afterClosePoll.status).toBe(200)
    expect(afterClosePoll.body.poll.isOpen).toBe(false)
    expect(afterClosePoll.body.poll.resultsVisible).toBe(true)
    expect(afterClosePoll.body.poll.totalVotes).toBe(2)
    const pollCAfterClose = await getJson(second.base, '/api/poll', tokenC)
    expect(pollCAfterClose.status).toBe(200)
    expect(pollCAfterClose.body.poll.resultsVisible).toBe(true)
    expect(pollCAfterClose.body.poll.counts).toEqual({ keep: 1, daytime_8_22: 0, other: 1 })

    // 超过展示缓冲期后自动从总览视图隐藏（/api/internal/poll 仍留存用于审计）
    clock = savedWindow.displayUntil + 1000
    const expiredPoll = await getJson(second.base, '/api/poll', loginA.body.token)
    expect(expiredPoll.status).toBe(200)
    expect(expiredPoll.body.poll).toBeNull()
    const expiredGame = await getJson(second.base, '/api/game', loginA.body.token)
    expect(expiredGame.status).toBe(200)
    expect(expiredGame.body.poll).toBeNull()
    const internalAfter = await getJson(second.base, '/api/internal/poll')
    expect(internalAfter.status).toBe(200)
    expect(internalAfter.body.votes).toHaveLength(2)
  })
})

describe('总览投票卡片界面渲染', () => {
  it('单机隐藏、联机显示 3 个选项及「其他意见」输入框，支持已投票收起', async () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: storage,
        location: { search: '', hash: '', origin: 'http://localhost' },
        addEventListener() {},
        matchMedia: () => ({ matches: false }),
      },
    })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    })

    const { game, ui } = await import('../src/ui/state.ts')
    const { onlineState } = await import('../src/online.ts')
    const { renderHome, schedulePollCard } = await import('../src/ui/screens/home.ts')

    Object.assign(game, createInitialGame(12))
    onlineState.status = 'offline'
    onlineState.poll = null
    expect(schedulePollCard()).toBe('')

    const nowMs = Date.now()
    onlineState.status = 'online'
    onlineState.user = { id: 'u1', username: 'test_coach' }
    onlineState.poll = buildPollClientView(
      buildPollSummary(
        SCHEDULE_POLL_DEF,
        { startsAt: nowMs - 1000, closesAt: nowMs + 47 * 3600_000 },
        [{ optionId: 'keep' }, { optionId: 'daytime_8_22' }],
        nowMs,
        1,
      ),
      null,
    )
    ui.pollDraftPollId = ''
    ui.pollSelectedOption = null
    ui.pollCommentDraft = ''
    ui.pollCollapsed = false

    const homeHtml = renderHome()
    expect(homeHtml).toContain('赛程节奏意向投票（48 小时）')
    expect(homeHtml).toContain('保持现有赛程不变')
    expect(homeHtml).toContain('仅后半夜不安排球赛，仅在 08:00–22:00 开赛（赛季延长约 3 天）')
    expect(homeHtml).toContain('其他意见（自行填写）')
    expect(homeHtml).toContain('投票后可查看当前结果')
    expect(homeHtml).not.toContain('票 ·')
    expect(homeHtml).not.toContain('poll-bar')
    expect(homeHtml).not.toContain('id="poll-comment-input"')

    // 选中「其他意见」后出现自定义意见文本框
    ui.pollSelectedOption = 'other'
    const withCommentBox = schedulePollCard()
    expect(withCommentBox).toContain('id="poll-comment-input"')
    expect(withCommentBox).toContain('data-action="poll-submit"')

    // 投票完成后立刻展开显示各选项得票与百分比、进度条和「我的选择」
    onlineState.poll = buildPollClientView(
      buildPollSummary(
        SCHEDULE_POLL_DEF,
        { startsAt: nowMs - 1000, closesAt: nowMs + 47 * 3600_000 },
        [{ optionId: 'keep' }, { optionId: 'daytime_8_22' }],
        nowMs,
        2,
      ),
      { optionId: 'daytime_8_22', votedAt: nowMs, updatedAt: nowMs },
    )
    const votedExpanded = schedulePollCard()
    expect(votedExpanded).toContain('1 票 · 50%')
    expect(votedExpanded).toContain('poll-bar')
    expect(votedExpanded).toContain('我的选择')

    // 已投票且收起时展示简洁已投摘要条
    ui.pollCollapsed = true
    const collapsed = schedulePollCard()
    expect(collapsed).toContain('已投票：仅后半夜不安排球赛，仅在 08:00–22:00 开赛（赛季延长约 3 天）')
    expect(collapsed).toContain('查看/修改')
  })
})
