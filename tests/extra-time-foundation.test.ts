import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createMatchRecord, teamInputFromLineup, teamInputFromAI } from '../src/game/match/setup.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { recordPesTrace } from '../src/game/pes/trace.ts'
import { displayClock } from '../src/game/match/time.ts'
import { buildHighlightWindows, extractMatchHighlights } from '../src/game/review.ts'

function make(seed: number, enabled: boolean, rules: { knockout?: boolean; shootoutOffset?: { home: number; away: number } } = {}) {
  const game = createInitialGame(123)
  const home = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: game.clubName, color: '#123456', accent: '#ffffff' })
  const away = teamInputFromAI(game.aiTeams[0])
  return new PesEngine({ seed, home, away, knockout: true, durationSeconds: 120, noInjuries: true, ...rules, ...(enabled ? { extraTimeVersion: 1 as const } : {}) })
}

describe('加时引擎基础', () => {
  it('旧规则仍按原样决赛；启用后总比分打平进入 30 分钟加时并连续保留状态', () => {
    let found = false
    for (let seed = 1; seed <= 30 && !found; seed++) {
      const legacy = make(seed, false)
      const old = legacy.simulate()
      if (!old.shootout) continue
      const fresh = make(seed, true)
      const result = fresh.simulate()
      expect(result.extraTimePlayed).toBe(true)
      expect(fresh.game.match.time).toBeGreaterThanOrEqual(160)
      expect(result.clock).toBeCloseTo(fresh.game.match.time, 1)
      expect(result.log.some(row => row.text.includes('进入加时赛'))).toBe(true)
      expect(Math.max(...result.teams.flatMap(team => team.players.map(player => player.stats.minutes)))).toBeCloseTo(120, 1)
      expect(result.shootout ? result.shootout.home !== result.shootout.away : result.score.home !== result.score.away).toBe(true)
      if (result.shootout) {
        const kicks = result.log.filter(row => row.type === 'penalty' && row.text.includes('主罚'))
        expect(kicks.length).toBe(result.shootout.attemptsHome + result.shootout.attemptsAway)
        expect(kicks[0].clock).toBeGreaterThan(160)
        for (let i = 1; i < kicks.length; i++) expect(kicks[i].clock).toBeGreaterThan(kicks[i - 1].clock)
      }
      found = true
    }
    expect(found).toBe(true)
  })

  it('小组赛平局和总比分未打平的次回合均在 90 分钟结束', () => {
    for (const rules of [{ knockout: false }, { shootoutOffset: { home: 1, away: 0 } }]) {
      const engine = make(2, true, rules)
      const result = engine.simulate()
      expect(result.score).toEqual({ home: 0, away: 0 })
      expect(result.extraTimePlayed).toBeUndefined()
      expect(result.shootout).toBeNull()
      expect(result.clock).toBe(120)
    }
  })

  it('后台电脑球队也踢实际加时，不需要 2D 仿真或增加常规比赛耗时', () => {
    const game = createInitialGame(123)
    const home = teamInputFromAI(game.aiTeams[0])
    const away = teamInputFromAI(game.aiTeams[1])
    for (let seed = 1; seed <= 16; seed++) {
      const opts = { seed, home, away, knockout: true, durationSeconds: 120, rulesVersion: 2, recordPlayback: false }
      const legacy = new MatchEngine(opts).simulate()
      if (!legacy.shootout) continue
      const result = new MatchEngine({ ...opts, extraTimeVersion: 1 }).simulate()
      expect(result.extraTimePlayed).toBe(true)
      expect(result.clock).toBeCloseTo(160)
      expect(result.log.some(entry => entry.text === '加时上半场结束。')).toBe(true)
      expect(result.teams[0].players.some(player => player.stats.offMinute === 120)).toBe(true)
      return
    }
    throw new Error('test fixture did not reach extra time')
  })

  it('加时进球计入最终比分，战报与高光采用 90–120 分钟的时钟；无需再踢点球', () => {
    const engine = make(18, true)
    engine.advanceTo(120)
    expect(engine.state.score).toEqual({ home: 0, away: 0 })
    expect(engine.state.finished).toBe(false)
    const result = engine.simulate()
    expect(result.score).toEqual({ home: 1, away: 0 })
    expect(result.shootout).toBeNull()
    expect(result.clock).toBe(160)
    const record = createMatchRecord(createInitialGame(123), result, { isLeague: false, mode: 'cup', opponentId: 'away', opponentName: 'Away', homeAway: 'home', seed: 18 })
    expect(record.playbackSeconds).toBe(160)
    const goal = record.goalDetails![0]
    expect(displayClock(goal.clock, record.durationSeconds)).toBeGreaterThan(5400)
    const windows = buildHighlightWindows(extractMatchHighlights(record), record.durationSeconds, record.playbackSeconds)
    expect(windows.some(window => window.start < goal.clock && window.end >= goal.clock)).toBe(true)
  })

  it('记录的逐球轨迹、比分与最终点球结果一致', () => {
    const { state, header } = recordPesTrace(make(2, true), 'test')
    expect(state.extraTimePlayed).toBe(true)
    expect(state.shootout?.finished).toBe(true)
    expect(header.chunks.at(-1)!.endTime).toBeGreaterThan(160)
    const kicks = header.log.filter(row => row.type === 'penalty' && row.text.includes('主罚'))
    expect(kicks).toHaveLength(state.shootout!.attemptsHome + state.shootout!.attemptsAway)
    expect(kicks.filter(entry => entry.team === 'home' && entry.shootoutKick?.goal)).toHaveLength(state.shootout!.home)
    expect(kicks.filter(entry => entry.team === 'away' && entry.shootoutKick?.goal)).toHaveLength(state.shootout!.away)
    expect(header.restarts.some(event => event.phase === 'shootout')).toBe(true)
    expect(header.checkpoints.at(-1)?.shootout).toMatchObject(state.shootout!)
    expect(header.checkpoints.at(-1)?.finished).toBe(true)
  })

  it('加时中和点球过程中存档恢复不重抽，轨迹和最终结果保持一致', () => {
    const reference = make(2, true)
    reference.advanceTo(139)
    expect(reference.game.match.extraPeriod).toBe(1)
    const inExtra = PesEngine.restore(JSON.parse(JSON.stringify(reference.serialize())))
    const finalA = reference.simulate()
    const finalB = inExtra.simulate()
    expect(finalB.score).toEqual(finalA.score)
    expect(finalB.shootout).toEqual(finalA.shootout)
    expect(finalB.log).toEqual(finalA.log)
    expect(finalA.shootout).not.toBeNull()
    const shootout = make(2, true)
    shootout.advanceTo(160)
    expect(shootout.state.phase).toBe('shootout')
    const startX = shootout.game.match.ball.x
    shootout.advanceTo(shootout.game.match.time)
    expect(shootout.state.shootout?.attemptsHome).toBe(0)
    expect(shootout.state.clock).toBe(160)
    shootout.advanceTo(162)
    expect(shootout.state.shootout?.attemptsHome).toBe(1)
    expect(shootout.game.match.ball.x).toBeGreaterThan(startX)
    const resumed = PesEngine.restore(JSON.parse(JSON.stringify(shootout.serialize())))
    const finalC = shootout.simulate()
    const finalD = resumed.simulate()
    expect(finalD.score).toEqual(finalC.score)
    expect(finalD.shootout).toEqual(finalC.shootout)
    expect(finalD.log).toEqual(finalC.log)
  })
})
