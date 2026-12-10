import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createMatchRecord, teamInputFromLineup, teamInputFromAI } from '../src/game/match/setup.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { recordPesTrace } from '../src/game/pes/trace.ts'
import { EXTRA_TIME_DISPLAY_SECONDS, MATCH_DISPLAY_SECONDS, displayClock } from '../src/game/match/time.ts'
import { buildHighlightWindows, extractMatchHighlights } from '../src/game/review.ts'
import { clockText } from '../src/ui/format.ts'

let cachedInputs: { home: ReturnType<typeof teamInputFromLineup>; away: ReturnType<typeof teamInputFromAI> } | null = null
function baseInputs() {
  if (!cachedInputs) {
    const game = createInitialGame(123)
    cachedInputs = {
      home: teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: game.clubName, color: '#123456', accent: '#ffffff' }),
      away: teamInputFromAI(game.aiTeams[0]),
    }
  }
  return cachedInputs
}

function make(seed: number, enabled: boolean, rules: { knockout?: boolean; shootoutOffset?: { home: number; away: number } } = {}) {
  const { home, away } = baseInputs()
  return new PesEngine({ seed, home, away, knockout: true, durationSeconds: 120, noInjuries: true, ...rules, ...(enabled ? { extraTimeVersion: 1 as const } : {}) })
}

let cachedShootoutSeed: number | null = null
let cachedExtraGoalSeed: number | null = null

function findShootoutSeed(): number {
  if (cachedShootoutSeed !== null) return cachedShootoutSeed
  for (let seed = 1; seed <= 80; seed++) {
    const res = make(seed, true).simulate()
    if (res.extraTimePlayed && res.shootout?.finished) {
      cachedShootoutSeed = seed
      return seed
    }
  }
  throw new Error('no shootout seed found in 1..80')
}

function findExtraTimeGoalSeed(): number {
  if (cachedExtraGoalSeed !== null) return cachedExtraGoalSeed
  // 下半场改为客队开球与 rebalanceV2 后，优先使用已验证的新规则加时进球样本。
  for (const seed of [112, 108, ...Array.from({ length: 80 }, (_, index) => index + 1)]) {
    const res = make(seed, true).simulate()
    if (res.extraTimePlayed && !res.shootout && res.score.home !== res.score.away) {
      cachedExtraGoalSeed = seed
      return seed
    }
  }
  throw new Error('no extra-time goal seed found in the regression fixtures')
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
    const drawSeed = findShootoutSeed()
    for (const rules of [{ knockout: false }, { shootoutOffset: { home: 1, away: 0 } }]) {
      const engine = make(drawSeed, true, rules)
      const result = engine.simulate()
      expect(result.score.home).toBe(result.score.away)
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
    const etGoalSeed = findExtraTimeGoalSeed()
    const engine = make(etGoalSeed, true)
    engine.advanceTo(120)
    expect(engine.state.score.home).toBe(engine.state.score.away)
    expect(engine.state.finished).toBe(false)
    const result = engine.simulate()
    expect(result.score.home).not.toBe(result.score.away)
    expect(result.shootout).toBeNull()
    expect(result.clock).toBe(160)
    const record = createMatchRecord(createInitialGame(123), result, { isLeague: false, mode: 'cup', opponentId: 'away', opponentName: 'Away', homeAway: 'home', seed: etGoalSeed })
    expect(record.playbackSeconds).toBe(160)
    const goal = record.goalDetails!.find(g => g.clock > 120)!
    expect(goal).toBeDefined()
    expect(displayClock(goal.clock, record.durationSeconds)).toBeGreaterThan(5400)
    const windows = buildHighlightWindows(extractMatchHighlights(record), record.durationSeconds, record.playbackSeconds)
    expect(windows.some(window => window.start < goal.clock && window.end >= goal.clock)).toBe(true)
  })

  it('记录的逐球轨迹、比分与最终点球结果一致', () => {
    const shootoutSeed = findShootoutSeed()
    const { state, header } = recordPesTrace(make(shootoutSeed, true), 'test')
    expect(state.extraTimePlayed).toBe(true)
    expect(state.shootout?.finished).toBe(true)
    expect(header.chunks.at(-1)!.endTime).toBeGreaterThan(160)
    const kicks = header.log.filter(row => row.type === 'penalty' && row.text.includes('主罚'))
    expect(kicks).toHaveLength(state.shootout!.attemptsHome + state.shootout!.attemptsAway)
    expect(kicks.filter(entry => entry.team === 'home' && entry.shootoutKick?.goal)).toHaveLength(state.shootout!.home)
    expect(kicks.filter(entry => entry.team === 'away' && entry.shootoutKick?.goal)).toHaveLength(state.shootout!.away)
    expect(header.restarts.some(event => event.phase === 'shootout')).toBe(true)
    const shootoutSides = new Set(header.checkpoints.map(cp => cp.shootout?.current).filter(Boolean))
    expect(shootoutSides.has('home')).toBe(true)
    expect(shootoutSides.has('away')).toBe(true)
    expect(header.checkpoints.at(-1)?.shootout).toMatchObject(state.shootout!)
    expect(header.checkpoints.at(-1)?.finished).toBe(true)
  })

  it('加时中和点球过程中存档恢复不重抽，轨迹和最终结果保持一致', () => {
    const shootoutSeed = findShootoutSeed()
    const reference = make(shootoutSeed, true)
    reference.advanceTo(139)
    expect(reference.game.match.extraPeriod).toBe(1)
    const inExtra = PesEngine.restore(JSON.parse(JSON.stringify(reference.serialize())))
    const finalA = reference.simulate()
    const finalB = inExtra.simulate()
    expect(finalB.score).toEqual(finalA.score)
    expect(finalB.shootout).toEqual(finalA.shootout)
    expect(finalB.log).toEqual(finalA.log)
    expect(finalA.shootout).not.toBeNull()
    const shootout = make(shootoutSeed, true)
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

  it('点球大战区分命中、扑出反弹、中柱弹飞与偏出轨迹，且门将扑救方向与反弹落点一致', () => {
    const outcomes = new Set<string>()
    let checkedGoal = false
    let checkedSave = false
    let checkedPost = false
    let checkedWide = false
    for (let seed = 1; seed <= 40 && (!checkedGoal || !checkedSave || !checkedPost || !checkedWide); seed++) {
      const probe = make(seed, true)
      const finished = probe.simulate()
      if (!finished.shootout) continue
      const kicks = finished.log.filter(row => row.shootoutKick)
      for (const kick of kicks) {
        const outcome = kick.shootoutKick!.outcome
        expect(outcome).toBeDefined()
        expect(typeof kick.shootoutKick!.targetY).toBe('number')
        outcomes.add(outcome!)
      }
      // 逐球检查物理落点与门将扑向
      const sim = make(seed, true)
      sim.advanceTo(160)
      const HL = sim.game.match.spec.HL
      const GOAL_HALF = sim.game.match.spec.GOAL_HALF
      for (let k = 0; k < kicks.length; k++) {
        const kick = kicks[k]
        const outcome = kick.shootoutKick!.outcome!
        const targetY = kick.shootoutKick!.targetY!
        // 推进到每一脚结算后的反弹稳定时刻（每脚 3.2s，1.75s 命中，2.65s 已完全反弹/入网）
        sim.advanceTo(160 + k * 3.2 + 2.65)
        const ball = sim.game.match.ball
        const gk = sim.game.match.players.find(p => p.role === 'GK' && p.pos.x > HL - 4)
        expect(ball.x).toBeGreaterThan(HL - 11)
        if (outcome === 'goal' && !checkedGoal) {
          expect(ball.x).toBeGreaterThan(HL)
          expect(Math.abs(ball.y)).toBeLessThan(GOAL_HALF)
          expect(kick.text).toContain('主罚命中')
          checkedGoal = true
        } else if (outcome === 'save' && !checkedSave) {
          expect(ball.x).toBeLessThan(HL - 1)
          expect(gk).toBeDefined()
          expect(Math.sign(gk!.pos.y)).toBe(Math.sign(targetY))
          expect(kick.text).toContain('被门将扑出')
          checkedSave = true
        } else if (outcome === 'post' && !checkedPost) {
          expect(ball.x).toBeLessThan(HL)
          expect(kick.text).toContain('击中门柱弹出')
          checkedPost = true
        } else if (outcome === 'wide' && !checkedWide) {
          expect(ball.x).toBeGreaterThan(HL)
          expect(Math.abs(ball.y)).toBeGreaterThan(GOAL_HALF)
          expect(kick.text).toContain('偏出球门')
          checkedWide = true
        }
      }
    }
    expect(checkedGoal).toBe(true)
    expect(checkedSave).toBe(true)
    expect(checkedPost).toBe(true)
    expect(checkedWide).toBe(true)
    expect([...outcomes].sort()).toEqual(['goal', 'post', 'save', 'wide'])
  })

  it('clockText 支持加时赛 90:00 以上直到 120:00 的时钟显示', () => {
    expect(clockText(0)).toBe('0:00')
    expect(clockText(MATCH_DISPLAY_SECONDS)).toBe('90:00')
    expect(clockText(5401)).toBe('90:01')
    expect(clockText(6300)).toBe('105:00')
    expect(clockText(EXTRA_TIME_DISPLAY_SECONDS)).toBe('120:00')
    expect(clockText(EXTRA_TIME_DISPLAY_SECONDS + 300)).toBe('120:00')

    const etGoalSeed = findExtraTimeGoalSeed()
    const result = make(etGoalSeed, true).simulate()
    const record = createMatchRecord(createInitialGame(123), result, { isLeague: false, mode: 'cup', opponentId: 'away', opponentName: 'Away', homeAway: 'home', seed: etGoalSeed })
    const goal = record.goalDetails!.find(g => g.clock > record.durationSeconds!)!
    const goalClockText = clockText(displayClock(goal.clock, record.durationSeconds))
    const [goalMinute] = goalClockText.split(':').map(Number)
    expect(goalMinute).toBeGreaterThanOrEqual(90)
    expect(goalClockText).not.toBe('90:00')
    expect(clockText(displayClock(result.clock, record.durationSeconds))).toBe('120:00')
  })
})
