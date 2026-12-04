import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import { ensurePve } from '../src/game/pve.ts'
import { startPeakChallenge, restoreActiveEngine } from '../src/game/actions.ts'
import { MotionRatings } from '../src/game/pes/ability.ts'
import {
  peakCoachBonus,
  peakCoachBonusForPlayer,
  peakCoachBonusPoints,
  peakCoachBonusTheme,
  peakCoachBonusText,
} from '../src/game/data/peak-coach.ts'
import { MAIN_ATTR_SCALE, MAX_ATTR_RATING } from '../src/game/scale.ts'
import type { AttrKey } from '../src/game/types.ts'

const label = (key: AttrKey) => key

describe('教练场上加成：逐关点数', () => {
  it('按设计表逐项对得上，且严格逐关递增', () => {
    expect(peakCoachBonusPoints(100)).toBe(0)
    expect(peakCoachBonusPoints(220)).toBe(0)
    expect(peakCoachBonusPoints(221)).toBe(10)
    expect(peakCoachBonusPoints(222)).toBe(20)
    expect(peakCoachBonusPoints(230)).toBe(100)
    expect(peakCoachBonusPoints(231)).toBe(102)
    expect(peakCoachBonusPoints(260)).toBe(164)
    expect(peakCoachBonusPoints(300)).toBe(250)
    expect(peakCoachBonusPoints(301)).toBe(252)
    expect(peakCoachBonusPoints(400)).toBe(450)
    expect(peakCoachBonusPoints(401)).toBe(451)
    expect(peakCoachBonusPoints(500)).toBe(550)
    let previous = 0
    for (let stage = 221; stage <= 600; stage++) {
      const points = peakCoachBonusPoints(stage)
      expect(points, `stage ${stage}`).toBeGreaterThan(previous)
      previous = points
    }
  })

  it('分配比例与示例一致，主次之和等于总点数', () => {
    expect(peakCoachBonus(221)).toEqual({ main: 'passing', mainPoints: 5, sub: 'tackling', subPoints: 5 })
    expect(peakCoachBonus(230)).toEqual({ main: 'passing', mainPoints: 50, sub: 'tackling', subPoints: 50 })
    expect(peakCoachBonus(231)).toEqual({ main: 'passing', mainPoints: 61, sub: 'dribbling', subPoints: 41 })
    expect(peakCoachBonus(260)).toEqual({ main: 'tackling', mainPoints: 82, sub: 'strength', subPoints: 82 })
    expect(peakCoachBonus(300)).toEqual({ main: 'speed', mainPoints: 100, sub: 'acceleration', subPoints: 150 })
    expect(peakCoachBonus(220)).toBeUndefined()
    for (let stage = 221; stage <= 400; stage += 7) {
      const bonus = peakCoachBonus(stage)!
      expect(bonus.mainPoints + bonus.subPoints).toBe(peakCoachBonusPoints(stage))
    }
  })

  it('门将按同一主题映射到门将属性，点数不丢', () => {
    const bonus = peakCoachBonus(300)!
    expect(peakCoachBonusForPlayer(bonus, false)).toEqual({ speed: 100, acceleration: 150 })
    const gk = peakCoachBonusForPlayer(bonus, true)!
    expect(gk.rushing).toBe(100)
    expect(gk.reflexes).toBe(150)
    expect(Object.values(gk).reduce((sum, value) => sum + value, 0)).toBe(250)
    expect(peakCoachBonusForPlayer(undefined, true)).toBeUndefined()
  })

  it('展示文案带主题与具体点数；220 关及以前为空', () => {
    expect(peakCoachBonusText(220, label)).toBe('')
    expect(peakCoachBonusText(300, label)).toBe(`${peakCoachBonusTheme(300).label} · speed +100、acceleration +150`)
  })
})

function boostedEngine(bonus: { main: AttrKey; mainPoints: number; sub: AttrKey; subPoints: number } | undefined) {
  const game = createInitialGame(313)
  const home = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
  const away = structuredClone(home)
  if (bonus) away.coachBonus = bonus
  return new MatchEngine({ seed: 7, home, away, knockout: false })
}

describe('教练场上加成：结算评分', () => {
  it('在常规上限之后叠加：满属性球员也能拿到全部加点', () => {
    const plain = boostedEngine(undefined)
    const boosted = boostedEngine({ main: 'passing', mainPoints: 150, sub: 'tackling', subPoints: 60 })
    const pick = (engine: MatchEngine) => engine.getTeam('away').players.find((player) => player.position === 'CM' && player.onPitch)!
    // 先把传球顶到硬上限，确认加成不会被常规上限吃掉
    for (const engine of [plain, boosted]) {
      for (const player of engine.getTeam('away').players) player.attrs.passing = 2000
    }
    const base = plain.eff(pick(plain), 'passing')
    const withBonus = boosted.eff(pick(boosted), 'passing')
    expect(base).toBeCloseTo(MAX_ATTR_RATING, 6)
    expect(withBonus - base).toBeCloseTo(150 / MAIN_ATTR_SCALE, 6)
    expect(withBonus).toBeGreaterThan(MAX_ATTR_RATING)
    // 次属性同样生效
    const tackleBase = plain.eff(pick(plain), 'tackling')
    const tackleBonus = boosted.eff(pick(boosted), 'tackling')
    expect(tackleBonus - tackleBase).toBeCloseTo(60 / MAIN_ATTR_SCALE, 6)
  })

  it('只有属性表里的项生效，换下或被罚下后不再计入', () => {
    const engine = boostedEngine({ main: 'speed', mainPoints: 90, sub: 'acceleration', subPoints: 60 })
    const plain = boostedEngine(undefined)
    const pick = (target: MatchEngine) => target.getTeam('away').players.find((entry) => entry.position === 'CM' && entry.onPitch)!
    const player = pick(engine)
    expect(engine.eff(player, 'speed') - plain.eff(pick(plain), 'speed')).toBeCloseTo(90 / MAIN_ATTR_SCALE, 6)
    const shootingBefore = engine.eff(player, 'shooting')
    const speedWithBonus = engine.eff(player, 'speed')
    player.onPitch = false
    expect(engine.eff(player, 'speed')).toBeCloseTo(speedWithBonus - 90 / MAIN_ATTR_SCALE, 6)
    expect(engine.eff(player, 'shooting')).toBeCloseTo(shootingBefore, 6)
  })

  it('按球员位置解析：门将拿到映射后的属性', () => {
    const game = createInitialGame(313)
    const input = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    input.coachBonus = { main: 'speed', mainPoints: 100, sub: 'acceleration', subPoints: 150 }
    const team = buildMatchTeam(input, 'home')
    const gk = team.players.find((player) => player.position === 'GK')!
    const field = team.players.find((player) => player.position === 'CM')!
    expect(gk.coachBonus).toEqual({ rushing: 100, reflexes: 150 })
    expect(field.coachBonus).toEqual({ speed: 100, acceleration: 150 })
    // 替补同样带上，等换上才计入
    expect(team.bench.every((player) => !!player.coachBonus)).toBe(true)
  })

  it('PES 运动层：速度/爆发加成越过常规能力平台', () => {
    const game = createInitialGame(313)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const away = teamInputFromLineup(game.roster, game.lineup, { id: 'a', name: 'A', color: '#000', accent: '#fff' })
    home.coachBonus = { main: 'speed', mainPoints: 100, sub: 'acceleration', subPoints: 150 }
    const engine = new MatchEngine({ seed: 3, home, away, knockout: false })
    const ratings = new MotionRatings(() => engine.state, () => engine.state.durationSeconds)
    const team = engine.getTeam('home')
    const player = team.players.find((entry) => entry.position !== 'GK' && entry.onPitch)!
    // 顶到硬上限：常规换算已经封顶 1，只有平台后加成还能继续提高
    for (const key of ['speed', 'acceleration', 'agility'] as const) player.attrs[key] = 2000
    const withBonus = ratings.abilities(player)
    const without = ratings.abilities({ ...player, coachBonus: undefined })
    expect(without.pace).toBeCloseTo(1, 6)
    expect(without.accel).toBeCloseTo(1, 6)
    expect(withBonus.pace).toBeGreaterThan(without.pace)
    expect(withBonus.accel).toBeGreaterThan(without.accel)
    const perPoint = 0.009 / MAIN_ATTR_SCALE
    expect(withBonus.pace - without.pace).toBeCloseTo((0.85 * 100 + 0.15 * 150) * perPoint, 6)
    expect(withBonus.accel - without.accel).toBeCloseTo(0.7 * 150 * perPoint, 6)
  })

  it('PES 运动层：未饱和区间速度/爆发加成只叠加一次，不会重复加成', () => {
    const game = createInitialGame(313)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const away = teamInputFromLineup(game.roster, game.lineup, { id: 'a', name: 'A', color: '#000', accent: '#fff' })
    home.coachBonus = { main: 'speed', mainPoints: 100, sub: 'acceleration', subPoints: 150 }
    const engine = new MatchEngine({ seed: 3, home, away, knockout: false })
    const ratings = new MotionRatings(() => engine.state, () => engine.state.durationSeconds)
    const team = engine.getTeam('home')
    const player = team.players.find((entry) => entry.position !== 'GK' && entry.onPitch)!
    for (const key of ['speed', 'acceleration', 'agility'] as const) player.attrs[key] = 37.6
    const without = ratings.abilities({ ...player, coachBonus: undefined })
    const withBonus = ratings.abilities(player)
    expect(without.pace).toBeLessThan(0.8)
    expect(without.accel).toBeLessThan(0.8)
    const perPoint = 0.009 / MAIN_ATTR_SCALE
    expect(withBonus.pace - without.pace).toBeCloseTo((0.85 * 100 + 0.15 * 150) * perPoint, 6)
    expect(withBonus.accel - without.accel).toBeCloseTo(0.7 * 150 * perPoint, 6)
    // 换下场后不再享受教练速度/爆发加成
    const offPitch = ratings.abilities({ ...player, onPitch: false })
    expect(offPitch.pace).toBeCloseTo(without.pace, 6)
    expect(offPitch.accel).toBeCloseTo(without.accel, 6)
  })
})

describe('教练场上加成：关卡接入', () => {
  it('220 关没有加成，221 关起挂到对手球队并且不影响 CA', () => {
    expect(buildPeakTeam(220).coachBonus).toBeUndefined()
    const first = buildPeakTeam(221)
    expect(first.coachBonus).toEqual({ main: 'passing', mainPoints: 5, sub: 'tackling', subPoints: 5 })
    const deep = buildPeakTeam(300)
    expect(deep.coachBonus).toEqual({ main: 'speed', mainPoints: 100, sub: 'acceleration', subPoints: 150 })
    // CA 只由 attrs 决定，教练加成不写进球员属性
    const player = deep.players[0]
    expect(player.attrs.speed).toBeLessThan(2000)
  })

  it('真实开赛：第 221 关起的对手带着加成进入比赛，并能随存档恢复', () => {
    const game = createInitialGame(4242)
    ensurePve(game)
    game.pve!.peak.cleared = 220
    const started = startPeakChallenge(game, 221, Date.UTC(2026, 11, 3, 4))
    expect(started.ok).toBe(true)
    const engine = restoreActiveEngine(game)!
    const away = engine.getTeam('away')
    expect(away.players.filter((player) => player.coachBonus).length).toBeGreaterThan(0)
    expect(away.players.every((player) => !engine.getTeam('home').players.some((mine) => mine.coachBonus))).toBe(true)
    // 读档后仍在
    const restored = restoreActiveEngine({ ...game, activeMatch: { ...game.activeMatch!, engineState: engine.serialize() } })!
    expect(restored.getTeam('away').players.filter((player) => player.coachBonus).length).toBeGreaterThan(0)
    game.activeMatch = undefined
  })

  it('对手球队的加成随比赛输入进入引擎，且只作用于对手', () => {
    const game = createInitialGame(313)
    const ai = buildPeakTeam(300)
    const aiInput = teamInputFromLineup(game.roster, game.lineup, { id: 'ai', name: 'AI', color: '#000', accent: '#fff' })
    aiInput.coachBonus = ai.coachBonus
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new MatchEngine({ seed: 3, home, away: aiInput, knockout: false })
    expect(engine.getTeam('home').players.every((player) => !player.coachBonus)).toBe(true)
    const awayField = engine.getTeam('away').players.find((player) => player.position !== 'GK')!
    expect(awayField.coachBonus).toBeDefined()
    expect(engine.getTeam('away').players.find((player) => player.position === 'GK')?.coachBonus).toBeDefined()
  })
})
