import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAppServer, type AppServer } from '../server/app.ts'
import { AccountStore } from '../server/account-store.ts'
import { buildAssistantMatchEvidence, fallbackMatchEvidence } from '../server/chat-assistant-match.ts'
import { computeMatchJobWithTrace, matchJobId, recordForClub, type MatchJob } from '../server/match-job.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { GameState, MatchRecord } from '../src/game/types.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'

describe('小助手使用真实比赛证据', () => {
  let temp: string
  let job: MatchJob
  let record: MatchRecord
  let trace: Buffer
  let tracePath: string
  beforeAll(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-assistant-match-'))
    const game = createInitialGame(77)
    const home = structuredClone(game.aiTeams[0]), away = structuredClone(game.aiTeams[1])
    job = {
      id: matchJobId(1, 'division', { round: 1, homeId: home.id, awayId: away.id }),
      season: 1, divisionId: 'division', round: 1, kickoffAt: Date.UTC(2026, 10, 20), lockedAt: Date.UTC(2026, 10, 19),
      seed: 987654, gameDayMs: 86_400_000,
      home: { team: home, injuries: {}, suspended: [], medical: 1, coachId: 'private-account-id' },
      away: { team: away, injuries: {}, suspended: [], medical: 1, ai: true },
    }
    const result = computeMatchJobWithTrace(job)
    record = recordForClub(job, result.result, home.id)
    trace = result.trace!
    tracePath = path.join(temp, 'real.trace')
    fs.writeFileSync(tracePath, trace)
  }, 60_000)
  afterAll(() => fs.rmSync(temp, { recursive: true, force: true }))

  it('从真实比赛提取失球时间、球员、射门、轨迹、球权、战术和最近防守距离', () => {
    const evidence = buildAssistantMatchEvidence(record, tracePath)
    expect(evidence.ownSide).toBe('home')
    expect(evidence.score).toEqual(record.score)
    expect(evidence.trace.available).toBe(true)
    const conceded = evidence.goals.find(goal => goal.side === 'away')!
    const raw = record.goalDetails!.find(goal => goal.side === 'away')!
    expect(conceded.minute).toBe("40'")
    expect(evidence.publicPlayers[conceded.scorer!]).toBe(raw.playerName)
    expect(conceded.distance).toBeCloseTo(raw.distance, 1)
    expect(conceded.chance).toBe(raw.chance)
    expect(conceded.shotXg).toBeCloseTo(0.42, 2)
    const frames = conceded.observedSequence!.frames
    expect(frames.length).toBeGreaterThanOrEqual(5)
    const before = frames.find(frame => frame.simulationSecondsBeforeGoal > 5 && frame.simulationSecondsBeforeGoal < 7)!
    const finish = frames.find(frame => frame.simulationSecondsBeforeGoal > 1 && frame.simulationSecondsBeforeGoal < 1.3)!
    expect(before.matchSecondsBeforeGoal).toBeCloseTo(36.6, 0)
    expect(finish.matchSecondsBeforeGoal).toBeCloseTo(6.6, 0)
    expect(before.nearestOpponentToScorer!.meters).toBeCloseTo(1.9, 1)
    expect(finish.nearestOpponentToScorer!.meters).toBeCloseTo(15.5, 1)
    expect(finish.ball.owner).toBe(conceded.scorer)
    expect(finish.ownFormation).toBeDefined()
    expect(finish.ownInstructions?.['后防线']).toMatch(/低位|中位|高位/u)
    expect(finish.ownInstructions).not.toHaveProperty('defense')
    expect(conceded.observedSequence!.actions.some(action => action.type === 'pass' && action.ballBefore?.owner)).toBe(true)
    expect(conceded.observedSequence!.actions.some(action => action.type === 'shot')).toBe(true)
    const json = JSON.stringify(evidence)
    expect(json).not.toContain('private-account-id')
    expect(json).not.toContain(record.awayName)
    expect(json).not.toContain('r1-15-v5f4vh')
    expect(json).not.toMatch(/consistency|dirtiness|password|secret|opponentInstructions/u)
    expect(evidence.players.filter(player => player.side === 'away').every(player => player.staminaLeft === undefined)).toBe(true)
  })

  it('缺失或不匹配的轨迹不伪造画面，单粒分享只聚焦被选进球', () => {
    const missing = buildAssistantMatchEvidence(record)
    expect(missing.trace.available).toBe(false)
    expect(missing.goals[0].observedSequence).toBeUndefined()
    const wrong = buildAssistantMatchEvidence({ ...record, score: { home: 0, away: 0 } }, tracePath)
    expect(wrong.trace.available).toBe(false)
    const focus = buildAssistantMatchEvidence(record, tracePath, 3)
    expect(focus.requestedGoalId).toBe('G4')
    const summary = fallbackMatchEvidence([focus])!
    expect(summary).toContain("40'")
    expect(summary).toContain(record.goalDetails![3].playerName)
    expect(summary).toContain('1.9 米')
    expect(summary).toContain('15.5 米')
    expect(summary).not.toContain('建议回看')
  })

  it('服务器从冷存档恢复本人比赛，验证归属及结束状态后提供轨迹，防止窥探他人或直播未来', async () => {
    const dir = path.join(temp, 'server')
    let clock = Date.UTC(2026, 10, 25, 8)
    const calls: any[] = []
    const provider = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const payload = JSON.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')).messages[1].content)
      calls.push(payload)
      res.setHeader('Content-Type', 'application/json')
      const draft = payload.sharedDetails?.kind === 'tactics' && !payload.matchEvidence
        ? '这套战术前场上抢时，若两侧一起压上，会给对手直传留下空间。可以先留一侧保护身后。'
        : '第40分钟，对方在禁区接球后完成射门。'
      res.end(JSON.stringify({ choices: [{ message: { content: payload.answer === undefined ? draft : 'ALLOW' } }] }))
    })
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
    const llm = { baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`, model: 'test' }
    let app: AppServer | undefined
    const listen = async (withModel = true) => {
      app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock, ...(withModel ? { chatLlm: llm } : {}) })
      await new Promise<void>(resolve => app!.server.listen(0, '127.0.0.1', resolve))
      return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    }
    try {
      let base = await listen()
      const register = async (username: string) => {
        const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123' }) })
        expect(res.status).toBe(201)
        return res.json() as Promise<{ token: string; user: { id: string }; game: GameState }>
      }
      const alice = await register('actual_match_a'), bob = await register('actual_match_b')
      const clubId = alice.game.world!.clubs.find(club => club.id === 'player')!.squadKey!
      expect(clubId).toBeTruthy()
      await app!.shutdown(); app = undefined

      const finishedJob = structuredClone(job)
      finishedJob.home.team.id = clubId
      finishedJob.home.coachId = alice.user.id
      finishedJob.kickoffAt = clock - LEAGUE_REALTIME_MS - 60_000
      finishedJob.lockedAt = finishedJob.kickoffAt - 1_800_000
      finishedJob.id = matchJobId(1, 'owned-test', { round: 1, homeId: clubId, awayId: finishedJob.away.team.id })
      const finished = computeMatchJobWithTrace(finishedJob)
      const ownRecord = recordForClub(finishedJob, finished.result, clubId)
      const archivedAway = { ...recordForClub(finishedJob, finished.result, finishedJob.away.team.id), id: 'archived-away-match', createdAt: finishedJob.kickoffAt - 60_000 }

      const futureJob = structuredClone(finishedJob)
      futureJob.kickoffAt = clock - 60_000
      futureJob.id = matchJobId(1, 'owned-future', { round: 1, homeId: clubId, awayId: futureJob.away.team.id })
      const future = computeMatchJobWithTrace(futureJob)
      const futureRecord = recordForClub(futureJob, future.result, clubId)
      const store = new AccountStore(dir)
      try {
        const aliceAccount = store.accounts.find(account => account.id === alice.user.id)!
        const bobAccount = store.accounts.find(account => account.id === bob.user.id)!
        const tamperedOwn = structuredClone(ownRecord)
        tamperedOwn.score = { home: 99, away: 99 }
        tamperedOwn.goalDetails = []
        aliceAccount.game.matchHistory = [tamperedOwn, futureRecord, archivedAway]
        // 篡改他人比赛的本地摘要不能让另一个账号获取其轨迹。
        bobAccount.game.matchHistory = [structuredClone(ownRecord)]
        store.save(aliceAccount); store.save(bobAccount); store.flushSync()
      } finally { store.close() }
      const queueDir = path.join(dir, 'match-jobs')
      fs.mkdirSync(queueDir, { recursive: true })
      const indexFile = path.join(queueDir, 'index.json')
      const queue: any[] = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : []
      for (const [item, result, status] of [[finishedJob, finished, 'published'], [futureJob, future, 'ready']] as const) {
        fs.writeFileSync(path.join(queueDir, `${item.id}.input.json`), JSON.stringify(item))
        fs.writeFileSync(path.join(queueDir, `${item.id}.result.json`), JSON.stringify(result.result))
        fs.writeFileSync(path.join(queueDir, `${item.id}.trace`), result.trace!)
        queue.push({ id: item.id, season: item.season, divisionId: item.divisionId, round: item.round, kickoffAt: item.kickoffAt, lockedAt: item.lockedAt, status, attempts: 1 })
      }
      fs.writeFileSync(indexFile, JSON.stringify(queue))
      base = await listen()
      const ask = async (token: string, text: string, recordId: string) => {
        clock += 2_000
        const before = calls.length
        const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: `@小助手 ${text}`, share: { kind: 'match', recordId }, username: 'forged_name' }) })
        expect(res.status).toBe(200)
        await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(before + 2)
        return calls[before]
      }
      const own = await ask(alice.token, '分析这场丢球', ownRecord.id)
      expect(own.matchEvidence).toHaveLength(1)
      expect(own.sharedDetails.score).toEqual(ownRecord.score)
      expect(own.matchEvidence[0].score).toEqual(ownRecord.score)
      expect(own.matchEvidence[0]).toMatchObject({ source: 'published_job', ownSide: 'home', ownSideLabel: '主队', publicSharerUsername: 'actual_match_a' })
      expect(calls[1].matchEvidence).toEqual(own.matchEvidence)
      expect(calls[1].answer).toMatch(/^主队：actual_match_a（你方）。/u)
      expect(JSON.stringify(own)).not.toContain('forged_name')
      expect(JSON.stringify(own)).not.toContain(alice.user.id)
      expect(own.matchEvidence[0].goals).toHaveLength(ownRecord.goalDetails!.length)
      expect(own.matchEvidence[0].trace.available).toBe(true)
      expect(own.matchEvidence[0].goals.find((goal: any) => goal.side === 'away').observedSequence.frames.length).toBeGreaterThan(0)
      const blocked = async (token: string, recordId: string) => {
        clock += 2_000
        const before = calls.length
        const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '@小助手 分析这场丢球', share: { kind: 'match', recordId } }) })
        expect(res.status).toBe(400)
        expect(calls).toHaveLength(before)
      }
      await blocked(bob.token, ownRecord.id)
      await blocked(alice.token, futureRecord.id)
      const away = await ask(alice.token, '分析这场丢球', archivedAway.id)
      expect(away.matchEvidence[0]).toMatchObject({ source: 'account_archive', ownSide: 'away', ownSideLabel: '客队', publicSharerUsername: 'actual_match_a', score: ownRecord.score })
      expect(calls.at(-1).matchEvidence).toEqual(away.matchEvidence)
      expect(calls.at(-1).answer).toMatch(/^客队：actual_match_a（你方）。/u)
      expect(fallbackMatchEvidence(away.matchEvidence)).toMatch(/^客队：actual_match_a（你方）。/u)
      const beforeRecent = calls.length
      clock += 2_000
      const recent = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '@小助手 上场比赛为什么丢球？' }) })
      expect(recent.status).toBe(200)
      await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(beforeRecent + 2)
      expect(calls[beforeRecent].matchEvidence[0].score).toEqual(ownRecord.score)
      expect(calls[beforeRecent].matchEvidence[0].trace.available).toBe(true)
      expect(calls[beforeRecent].matchEvidence[0].publicSharerUsername).toBeUndefined()
      const askWithShare = async (text: string, share?: object) => {
        clock += 2_000
        const before = calls.length
        const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `@小助手 ${text}`, ...(share ? { share } : {}) }) })
        expect(res.status).toBe(200)
        await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(before + 2)
        return calls[before]
      }
      for (const text of ['', '这套战术为什么经常被打反击？']) {
        const before = calls.length
        const tactic = await askWithShare(text, { kind: 'tactics' })
        expect(tactic.sharedDetails.kind).toBe('tactics')
        expect(tactic.sharedDetails).toMatchObject({ instructions: expect.any(Object), slots: expect.any(Array) })
        expect(tactic.matchEvidence).toBeUndefined()
        expect(tactic.source.join('\n')).toContain('game/pes/tactics.ts')
        expect(tactic.source.join('\n')).not.toContain('game/review.ts')
        expect(calls[before + 1].source).toBeUndefined()
        expect(calls[before + 1].matchEvidence).toBeUndefined()
        expect(calls[before + 1].answer).toContain('一侧保护身后')
        expect(calls[before + 1].answer).not.toContain('第40分钟')
      }
      const ownTactic = await askWithShare('我当前的战术阵型怎么样？')
      expect(ownTactic.matchEvidence).toBeUndefined()
      const focused = await askWithShare('分析这个进球', { kind: 'goal', recordId: ownRecord.id, goalIndex: 3 })
      expect(focused.matchEvidence[0].requestedGoalId).toBe('G4')
      expect(focused.matchEvidence[0].publicSharerUsername).toBeUndefined()
      const general = await askWithShare('高位逼抢的一般原理是什么？')
      expect(general.matchEvidence).toBeUndefined()

      // 即使没有配置模型，也必须使用真实关键进球和轨迹，而不是固定的「建议回看」。
      await app!.shutdown(); app = undefined
      base = await listen(false)
      clock += 2_000
      const withoutModel = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '@小助手 分析这场丢球', share: { kind: 'match', recordId: ownRecord.id } }) })
      expect(withoutModel.status).toBe(200)
      const lastReply = async () => {
        const response = await fetch(`${base}/api/chat`)
        const data = await response.json() as { messages: { text: string }[] }
        return data.messages.at(-1)?.text ?? ''
      }
      await expect.poll(lastReply).toContain("40'")
      expect(await lastReply()).toContain('1.9 米')
      expect(await lastReply()).toContain('15.5 米')
      expect(await lastReply()).not.toContain('建议回看')
    } finally {
      if (app) await app.shutdown()
      provider.closeAllConnections()
      await new Promise<void>(resolve => provider.close(() => resolve()))
    }
  }, 120_000)

  it('模型端收到同一场真实战报及轨迹，不收到对手非公开战术、账号或密钥', async () => {
    const payloads: any[] = []
    const provider = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const payload = JSON.parse(body.messages[1].content)
      payloads.push(payload)
      res.setHeader('Content-Type', 'application/json')
      const content = payload.answer === undefined ? '第40分钟，马内在禁区内获得空间并完成射门。' : 'ALLOW'
      res.end(JSON.stringify({ choices: [{ message: { content } }] }))
    })
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
    const { createChatAssistant } = await import('../server/chat-assistant.ts')
    try {
      const assistant = createChatAssistant({ baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`, model: 'test' }, () => 1)
      const asked = assistant.ask('coach-private', '分析我上场的丢球', undefined, () => [buildAssistantMatchEvidence(record, tracePath)])
      expect(asked.ok).toBe(true)
      if (asked.ok) expect(await asked.answer).toContain('第40分钟')
      expect(payloads).toHaveLength(2)
      expect(payloads[0].matchEvidence[0].goals[3].minute).toBe("40'")
      expect(payloads[0].matchEvidence[0].goals[3].observedSequence.frames.length).toBeGreaterThan(0)
      expect(payloads[1].matchEvidence).toEqual(payloads[0].matchEvidence)
      const raw = JSON.stringify(payloads)
      expect(raw).not.toContain('coach-private')
      expect(raw).not.toContain('private-account-id')
      expect(raw).not.toContain(record.awayName)
    } finally { provider.closeAllConnections(); await new Promise<void>(resolve => provider.close(() => resolve())) }
  })
})
