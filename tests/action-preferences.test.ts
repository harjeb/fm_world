import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PREFERENCE_PRESETS,
  countCustomPreferences,
  matchingPreferencePresetId,
  normalizeSlotPreferences,
  validateLineupSlotPreferences,
} from '../src/game/action-preferences.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { PesPlayer } from '../src/game/pes/spec.ts'
import { backupTacticFromLineup, validateBackupTactics } from '../src/game/pes/tactical-plan.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import {
  applyBackupTacticToLineup,
  applySlotPreferenceValues,
  applyTacticOnlyFromPreset,
  autoFillLineup,
  clearSlotPreferences,
  saveTacticPreset,
  setSlotPreference,
  validateLineup,
} from '../src/game/squad.ts'
import { createInitialGame } from '../src/game/state.ts'
import { applyAgentAction } from '../server/agent.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderLineup: typeof import('../src/ui/screens/lineup.ts').renderLineup
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderLineup } = await import('../src/ui/screens/lineup.ts'))
})

afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  vi.unstubAllGlobals()
})

beforeEach(() => {
  setGame(createInitialGame(2028))
  Object.assign(ui, originalUi, { screen: 'lineup', lineupDraft: null, lineupSlot: null, lineupHeatMode: 'auto' })
})

function setupDecisionMatch() {
  const { home, away } = baselineTeams(1)
  const pes = new PesGame({ seed: 8001, home, away, offside: true, noInjuries: true })
  const m = pes.match
  const [team, opp] = m.teams
  team.dir = 1
  opp.dir = -1
  for (const q of team.players) q.pos = { x: -42 + (q.pid % 2), y: -28 + (q.pid % 9) * 6 }
  for (const q of opp.players) q.pos = { x: -20 - (q.pid % 5) * 2, y: 24 + (q.pid % 5) }
  // 门将稳守门线，不出击
  opp.players[0].pos = { x: 51.0, y: 0 }
  m.phase = 'play'
  m.setPiece = null
  m.restart = null
  return { pes, m, team, opp }
}

function decideOnBall(pes: PesGame, pid: number) {
  const m = pes.match
  ;(m as unknown as { decideOnBall(p: PesPlayer): void }).decideOnBall(m.players[pid])
  return m.ball.meta
}

describe('槽位 5 档行动偏好校验与持久化', () => {
  it('区分外场 5 项与门将 2 项，自动清理 0 值并拒绝越界/跨界键', () => {
    const g = createInitialGame(101)
    const lineup = autoFillLineup(g.roster, '4-4-2')
    expect(setSlotPreference(lineup, 'stl', 'shoot', 2)).toBe(true)
    expect(setSlotPreference(lineup, 'stl', 'gkRush', 2)).toBe(false)
    expect(setSlotPreference(lineup, 'gk', 'gkDistribution', -2)).toBe(true)
    expect(setSlotPreference(lineup, 'gk', 'gkRush', 2)).toBe(true)
    expect(setSlotPreference(lineup, 'gk', 'shoot', 2)).toBe(false)
    expect(validateLineup(g.roster, lineup).valid).toBe(true)
    expect(countCustomPreferences(lineup.slotPreferences?.stl, false)).toBe(1)
    expect(countCustomPreferences(lineup.slotPreferences?.gk, true)).toBe(2)

    // 归零自动清除冗余键
    expect(setSlotPreference(lineup, 'stl', 'shoot', 0)).toBe(true)
    expect(lineup.slotPreferences?.stl).toBeUndefined()
    expect(clearSlotPreferences(lineup, 'gk')).toBe(true)
    expect(lineup.slotPreferences).toBeUndefined()

    // 快捷预设与匹配识别
    const finisher = PREFERENCE_PRESETS.find((p) => p.id === 'finisher')!
    expect(applySlotPreferenceValues(lineup, 'stl', finisher.values)).toBe(true)
    expect(matchingPreferencePresetId(lineup.slotPreferences?.stl, false)).toBe('finisher')
    expect(normalizeSlotPreferences({ shoot: 0, dribble: 2, gkRush: 1 }, false)).toEqual({ dribble: 2 })

    // 非法校验
    expect(validateLineupSlotPreferences({ stl: { shoot: 3 } }, '4-4-2').ok).toBe(false)
    expect(validateLineupSlotPreferences({ gk: { shoot: 1 } }, '4-4-2').ok).toBe(false)
    expect(validateLineupSlotPreferences({ ghost: { shoot: 1 } }, '4-4-2').ok).toBe(false)
  })

  it('战术预设、备选战术槽与 Agent 排阵接口完整保存和校验 slotPreferences', () => {
    const g = createInitialGame(202)
    const lineup = autoFillLineup(g.roster, '4-4-1-1')
    setSlotPreference(lineup, 'st', 'shoot', 2)
    setSlotPreference(lineup, 'st', 'passRisk', 1)
    setSlotPreference(lineup, 'gk', 'gkRush', 2)

    const saved = saveTacticPreset(lineup, '终结强攻', 1000)
    expect(saved.ok).toBe(true)
    expect(saved.preset?.lineup.slotPreferences?.st).toEqual({ shoot: 2, passRisk: 1 })
    const reapplied = applyTacticOnlyFromPreset(g.roster, autoFillLineup(g.roster, '4-4-2', undefined, lineup), saved.preset!.id)!
    expect(reapplied.slotPreferences?.st).toEqual({ shoot: 2, passRisk: 1 })
    expect(reapplied.slotPreferences?.gk).toEqual({ gkRush: 2 })

    const backup = backupTacticFromLineup(lineup, 'slot-2', '备选强攻', 'attack')
    expect(backup.slotPreferences?.st).toEqual({ shoot: 2, passRisk: 1 })
    expect(validateBackupTactics([backup])).toEqual([])
    const fromBackup = applyBackupTacticToLineup(g.roster, autoFillLineup(g.roster, '4-3-3'), backup)
    expect(fromBackup.slotPreferences?.st).toEqual({ shoot: 2, passRisk: 1 })

    const beforeLock = (g.season.fixtures[0]?.kickoffAt ?? g.createdAt) - 3_600_000
    const okRes = applyAgentAction(g, {
      action: 'set_lineup',
      lineup: {
        formationId: '4-4-1-1',
        starters: lineup.starters,
        bench: lineup.bench,
        slotPreferences: { st: { shoot: 2, forwardRun: 1 }, gk: { gkDistribution: -2 } },
      },
    }, beforeLock)
    expect(okRes.ok).toBe(true)
    expect(g.lineup.slotPreferences).toEqual({ st: { shoot: 2, forwardRun: 1 }, gk: { gkDistribution: -2 } })

    const badRes = applyAgentAction(g, {
      action: 'set_lineup',
      lineup: {
        formationId: '4-4-1-1',
        starters: lineup.starters,
        bench: lineup.bench,
        slotPreferences: { gk: { shoot: 2 } },
      },
    }, beforeLock)
    expect(badRes.ok).toBe(false)
  })
})

describe('比赛引擎决策生效（射门/盘带/传球/传中/前插 + 门将出球与出击）', () => {
  it('前锋面对门线未出击门将且后方有空位队友时，拉高射门欲望直接起脚而不回传', () => {
    const scenario = (shoot: -2 | 0 | 2) => {
      const { pes, m, team, opp } = setupDecisionMatch()
      const shooter = team.players.find((q) => q.role === 'ST')!
      const receiver = team.players.find((q) => q.role === 'CM')!
      // 禁区前沿 21.5m 处，一名后卫位于中路射门锥内且前方稍有协防压缩带球空间（默认倾向安全回传后方中场），远角空当明确，门将站门线不出击
      shooter.pos = { x: 31.0, y: 0.5 }
      receiver.pos = { x: 21.0, y: -6.0 }
      opp.players[1].pos = { x: 38.0, y: 1.6 }
      opp.players[2].pos = { x: 32.8, y: -1.8 }
      opp.players[0].pos = { x: 51.0, y: 0 }
      if (shoot !== 0) shooter.prefs = { shoot }
      Object.assign(m.ball, { ...shooter.pos, owner: shooter.pid, frozen: false })
      return decideOnBall(pes, shooter.pid)
    }
    expect(scenario(0)?.type).toBe('pass')
    expect(scenario(2)?.type).toBe('shot')
  })

  it('盘带突破、传球冒险度、传中倾向与前插进攻滑块均在引擎对应决策函数生效', () => {
    const { pes, m, team, opp } = setupDecisionMatch()
    const winger = team.players.find((q) => q.role === 'W') ?? team.players[6]
    const striker = team.players.find((q) => q.role === 'ST')!
    const dm = team.players.find((q) => q.role === 'CM')!
    winger.pos = { x: 32, y: 24 }
    striker.pos = { x: 42, y: 2 }
    dm.pos = { x: 18, y: 10 }
    opp.players[1].pos = { x: 41, y: 6 }
    Object.assign(m.ball, { x: 10, y: 0, owner: dm.pid, frozen: false })

    // 1. 盘带突破评分：+2 明显高于 -2
    const carryValue = (p: PesPlayer) => (m as unknown as { carryValue(p: PesPlayer, press: number, opps: PesPlayer[]): number }).carryValue(p, 0.1, opp.players)
    winger.prefs = { dribble: -2 }
    const lowCarry = carryValue(winger)
    winger.prefs = { dribble: 2 }
    const highCarry = carryValue(winger)
    expect(highCarry).toBeGreaterThan(lowCarry + 0.35)

    // 2. 传球冒险度：+2 偏好向前传球且压制回传，-2 偏好安全回传
    const passValue = (p: PesPlayer, mate: PesPlayer) => (m as unknown as {
      passValue(p: PesPlayer, mate: PesPlayer, press: number, opps: PesPlayer[], shotScore?: number | null, finish?: null, target?: undefined, noise?: { value?: number }): number
    }).passValue(p, mate, 0.1, opp.players, 0, null, undefined, { value: 0 })
    const mid = team.players[5]
    mid.pos = { x: 8, y: 0 }
    const backMate = team.players[2]
    backMate.pos = { x: -8, y: 0 }
    const fwdMate = team.players[9]
    fwdMate.pos = { x: 26, y: 0 }
    mid.prefs = { passRisk: 2 }
    const riskFwdMinusBack = passValue(mid, fwdMate) - passValue(mid, backMate)
    mid.prefs = { passRisk: -2 }
    const safeFwdMinusBack = passValue(mid, fwdMate) - passValue(mid, backMate)
    expect(riskFwdMinusBack).toBeGreaterThan(safeFwdMinusBack + 0.5)

    // 3. 传中倾向：+2 明显高于 -2（保证中锋在禁区内且不越位）
    const crossOption = (p: PesPlayer) => (m as unknown as { crossOption(p: PesPlayer, press: number): { score: number } | null }).crossOption(p, 0.2)
    striker.pos = { x: 42, y: 2 }
    opp.players[1].pos = { x: 45, y: 6 }
    opp.players[2].pos = { x: 46, y: -4 }
    winger.pos = { x: 40, y: 24 }
    winger.prefs = { cross: 2 }
    const highCross = crossOption(winger)!.score
    winger.prefs = { cross: -2 }
    const lowCross = crossOption(winger)!.score
    expect(highCross).toBeGreaterThan(lowCross + 0.45)

    // 4. 前插进攻：持球态 formationTarget 纵深随 forwardRun 显著前后移动
    const formationTarget = (p: PesPlayer) => (m as unknown as { formationTarget(p: PesPlayer): { x: number; y: number } }).formationTarget(p)
    dm.prefs = { forwardRun: 2 }
    const pushX = formationTarget(dm).x
    dm.prefs = { forwardRun: -2 }
    const holdX = formationTarget(dm).x
    expect(pushX).toBeGreaterThan(holdX + 10)
  })

  it('门将出击积极度与出球倾向（短传 vs 大脚）滑块生效', () => {
    const { m, team, opp } = setupDecisionMatch()
    const gk = team.players[0]
    gk.pos = { x: -51, y: 0 }
    // 把本方外场球员移到中场，构造真正单刀情景以验证门将出击积极度
    for (const q of team.players) {
      if (q !== gk) q.pos = { x: 5, y: (q.slot - 5) * 4 }
    }
    const carrier = opp.players[9]
    // 对手带球距本方球门 16m（在默认 14m 出击半径外、但在 +2 的 19m 半径内）
    carrier.pos = { x: -36.5, y: 0 }
    Object.assign(m.ball, { x: -36.5, y: 0, z: 0, owner: carrier.pid, frozen: false })

    const decideGK = (p: PesPlayer) => (m as unknown as { decideGK(p: PesPlayer): void }).decideGK(p)
    gk.prefs = { gkRush: -2 }
    decideGK(gk)
    const stayX = gk.target.x
    const stayUrgency = gk.urgency

    gk.prefs = { gkRush: 2 }
    decideGK(gk)
    const rushX = gk.target.x
    const rushUrgency = gk.urgency
    expect(rushX).toBeGreaterThan(stayX + 4)
    expect(rushUrgency).toBeGreaterThan(stayUrgency)

    // 门将持球出球：短传偏好选近端中卫，长传偏好选远端前锋
    const cb = team.players[2]
    const st = team.players[9]
    cb.pos = { x: -34, y: 6 }
    st.pos = { x: -4, y: -4 }
    for (const q of team.players) {
      if (q !== gk && q !== cb && q !== st) q.pos = { x: -49.5, y: 1.5 }
    }
    Object.assign(m.ball, { x: -50, y: 0, z: 0, owner: gk.pid, frozen: false })
    const runDist = (level: -2 | 2) => {
      gk.prefs = { gkDistribution: level }
      gk.holdUntil = -1
      Object.assign(m.ball, { x: -50, y: 0, z: 0, owner: gk.pid, frozen: false, meta: null })
      ;(m as unknown as { decideGKOnBall(p: PesPlayer): void }).decideGKOnBall(gk)
      return m.ball.meta
    }
    expect(runDist(-2)).toMatchObject({ type: 'pass', intended: cb.pid })
    expect(runDist(2)).toMatchObject({ type: 'pass', intended: st.pid })
  })

  it('替补上场自动继承该槽位的行动偏好，且存档往返确定一致', () => {
    const g = createInitialGame(303)
    const lineup = autoFillLineup(g.roster, '4-4-2')
    setSlotPreference(lineup, 'stl', 'shoot', 2)
    setSlotPreference(lineup, 'stl', 'forwardRun', 1)
    const input = teamInputFromLineup(g.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const pes = new PesGame({ seed: 77, home: input, away: input, knockout: false, durationSeconds: 30 })

    const starter = pes.state.teams[0].players.find((p) => p.slotId === 'stl')!
    expect(starter.actionPreferences).toEqual({ shoot: 2, forwardRun: 1 })
    const starterPid = pes.settlement.pidFor(starter.id)
    expect(pes.match.players[starterPid].prefs).toEqual({ shoot: 2, forwardRun: 1 })

    const benchPlayer = pes.availableBench('home').find((p) => p.positions.GK === 0)!
    expect(pes.substitute(starter.id, benchPlayer.id, 'home').ok).toBe(true)
    const replacement = pes.state.teams[0].players.find((p) => p.slotId === 'stl')!
    expect(replacement.actionPreferences).toEqual({ shoot: 2, forwardRun: 1 })
    const repPid = pes.settlement.pidFor(replacement.id)
    expect(pes.match.players[repPid].prefs).toEqual({ shoot: 2, forwardRun: 1 })

    const restored = PesGame.restore(JSON.parse(JSON.stringify(pes.serialize())))
    pes.advance(3)
    restored.advance(3)
    expect(restored.serialize()).toEqual(pes.serialize())
  })
})

describe('排阵 UI：5 档行动偏好滑动条与门将/外场区分', () => {
  it('选中外场槽位展示 5 项滑块与快捷模板，选中门将展示 2 项门将专属滑块', () => {
    const draft = autoFillLineup(game.roster, '4-4-2')
    setSlotPreference(draft, 'stl', 'shoot', 2)
    ui.lineupDraft = draft

    // 选中前锋槽位
    ui.lineupSlot = 'stl'
    const stHtml = renderLineup()
    expect(stHtml).toContain('槽位行动偏好设置')
    expect(stHtml).toContain('data-slot-pref-key="shoot"')
    expect(stHtml).toContain('data-slot-pref-key="dribble"')
    expect(stHtml).toContain('data-slot-pref-key="passRisk"')
    expect(stHtml).toContain('data-slot-pref-key="cross"')
    expect(stHtml).toContain('data-slot-pref-key="forwardRun"')
    expect(stHtml).not.toContain('data-slot-pref-key="gkRush"')
    expect(stHtml).toContain('果断终结')
    expect(stHtml).toContain('slot-pref-pip')

    // 选中门将槽位
    ui.lineupSlot = 'gk'
    const gkHtml = renderLineup()
    expect(gkHtml).toContain('data-slot-pref-key="gkDistribution"')
    expect(gkHtml).toContain('data-slot-pref-key="gkRush"')
    expect(gkHtml).not.toContain('data-slot-pref-key="shoot"')
    expect(gkHtml).toContain('清道夫出球')

    // 取消选中时顶部展示已自定义槽位汇总条
    ui.lineupSlot = null
    const summaryHtml = renderLineup()
    expect(summaryHtml).toContain('pref-summary-bar')
    expect(summaryHtml).toContain('data-slot="stl"')
  })
})
