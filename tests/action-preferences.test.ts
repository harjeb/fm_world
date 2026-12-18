import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PREFERENCE_PRESETS,
  compactOverridesForRole,
  countCustomPreferences,
  effectivePreferenceValue,
  effectiveSlotPreferences,
  matchingPreferencePresetId,
  preferenceLimits,
  roleCommonPreferenceKeys,
  roleSignaturePreferenceKeys,
  ROLE_SIGNATURE_KEYS,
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
  // 清掉职责默认习惯，单独验证每个滑块的引擎效果
  for (const q of [...team.players, ...opp.players]) q.prefs = {}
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

    // 快捷预设与匹配识别（按职责生效后的最终档位比较；与职责默认相同的项不落盘）
    const finisher = PREFERENCE_PRESETS.find((p) => p.id === 'finisher')!
    expect(applySlotPreferenceValues(lineup, 'stl', finisher.values)).toBe(true)
    expect(lineup.slotPreferences?.stl).toEqual({ shoot: 2, passRisk: 1 })
    expect(matchingPreferencePresetId(lineup.slotPreferences?.stl, false, 'st_runner')).toBe('finisher')
    expect(normalizeSlotPreferences({ shoot: 0, dribble: 2, gkRush: 1 }, false)).toEqual({ shoot: 0, dribble: 2 })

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
  it('禁区内前锋面对门线未出击门将与空位队友时，拉高射门欲望直接起脚而不盲目增加禁区外远射', () => {
    const scenario = (shoot: -2 | 0 | 2) => {
      const { pes, m, team, opp } = setupDecisionMatch()
      const shooter = team.players.find((q) => q.role === 'ST')!
      const receiver = team.players.find((q) => q.role === 'CM')!
      // 禁区内 13.1m 处，一名后卫位于中路射门锥内、另一名压缩外侧带球空间，左侧有空位包抄队友，门将站门线不出击
      shooter.pos = { x: 39.4, y: 2.0 }
      receiver.pos = { x: 38.9, y: -5.5 }
      opp.players[1].pos = { x: 43.4, y: 1.5 }
      opp.players[2].pos = { x: 40.9, y: 3.4 }
      opp.players[0].pos = { x: 51.0, y: 0 }
      if (shoot !== 0) shooter.prefs = { shoot }
      Object.assign(m.ball, { ...shooter.pos, owner: shooter.pid, frozen: false })
      return decideOnBall(pes, shooter.pid)
    }
    expect(scenario(-2)?.type).toBe('pass')
    expect(scenario(0)?.type).toBe('pass')
    expect(scenario(2)?.type).toBe('shot')

    // 禁区外 21.5m 受阻时，shoot=+2 与远射解耦，不盲目远射；远射倾向由 longShot 控制
    const { pes, m, team, opp } = setupDecisionMatch()
    const shooter = team.players.find((q) => q.role === 'ST')!
    const receiver = team.players.find((q) => q.role === 'CM')!
    shooter.pos = { x: 31.0, y: 0.5 }
    receiver.pos = { x: 21.0, y: -6.0 }
    opp.players[1].pos = { x: 38.0, y: 1.6 }
    opp.players[2].pos = { x: 32.8, y: -1.8 }
    opp.players[0].pos = { x: 51.0, y: 0 }
    shooter.prefs = { shoot: 2 }
    Object.assign(m.ball, { ...shooter.pos, owner: shooter.pid, frozen: false })
    const shootValue = (p: PesPlayer) => (m as unknown as {
      shootValue(p: PesPlayer, press: number, opps: PesPlayer[]): number
    }).shootValue(p, 0.1, opp.players)
    const outsideBase = shootValue(shooter)
    expect(decideOnBall(pes, shooter.pid)?.type).not.toBe('shot')
    shooter.prefs = { longShot: 2 }
    expect(shootValue(shooter)).toBeGreaterThan(outsideBase * 1.5)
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

    const stlRole = lineup.starters.find((item) => item.slotId === 'stl')!.role
    const stored = lineup.slotPreferences?.stl
    const engine = effectiveSlotPreferences(stlRole, stored, false)
    expect(engine).toMatchObject({ shoot: 2, forwardRun: 1 })
    const starter = pes.state.teams[0].players.find((p) => p.slotId === 'stl')!
    expect(starter.actionPreferences).toEqual(stored)
    const starterPid = pes.settlement.pidFor(starter.id)
    expect(pes.match.players[starterPid].prefs).toEqual(engine)

    const benchPlayer = pes.availableBench('home').find((p) => p.positions.GK === 0)!
    expect(pes.substitute(starter.id, benchPlayer.id, 'home').ok).toBe(true)
    const replacement = pes.state.teams[0].players.find((p) => p.slotId === 'stl')!
    expect(replacement.actionPreferences).toEqual(stored)
    const repPid = pes.settlement.pidFor(replacement.id)
    expect(pes.match.players[repPid].prefs).toEqual(engine)

    const restored = PesGame.restore(JSON.parse(JSON.stringify(pes.serialize())))
    pes.advance(3)
    restored.advance(3)
    expect(restored.serialize()).toEqual(pes.serialize())
  })
})

describe('排阵 UI：5 档行动偏好滑动条与门将/外场区分', () => {
  it('选中外场槽位展示 5 项滑块与快捷模板，选中门将展示 2 项门将专属滑块', () => {
    const draft = autoFillLineup(game.roster, '4-4-2')
    draft.starters.find((item) => item.slotId === 'stl')!.role = 'st_runner'
    draft.starters.find((item) => item.slotId === 'gk')!.role = 'gk_line'
    setSlotPreference(draft, 'stl', 'shoot', 2)
    ui.lineupDraft = draft

    // 选中前锋槽位
    ui.lineupSlot = 'stl'
    const stHtml = renderLineup()
    expect(stHtml).toContain('槽位行动偏好设置')
    expect(stHtml).toContain('data-slot-pref-key="shoot"')
    expect(stHtml).toContain('data-slot-pref-key="dribble"')
    expect(stHtml).toContain('data-slot-pref-key="passRisk"')
    expect(stHtml).not.toContain('data-slot-pref-key="cross"')
    expect(stHtml).toContain('data-slot-pref-key="forwardRun"')
    expect(stHtml).toContain('data-slot-pref-key="press"')
    // 职责专属：抢身后前锋独有「冲击身后 / 斜插肋部」，不会出现其他职责的专属项
    expect(stHtml).toContain('职责专属')
    expect(stHtml).toContain('data-slot-pref-key="runBehind"')
    expect(stHtml).toContain('data-slot-pref-key="channelRun"')
    expect(stHtml).not.toContain('data-slot-pref-key="poach"')
    expect(stHtml).not.toContain('data-slot-pref-key="holdUp"')
    expect(stHtml).toContain('职责默认')
    expect(stHtml).not.toContain('data-slot-pref-key="gkRush"')
    expect(stHtml).toContain('果断终结')
    expect(stHtml).toContain('slot-pref-pip')

    // 选中门将槽位
    ui.lineupSlot = 'gk'
    const gkHtml = renderLineup()
    expect(gkHtml).toContain('data-slot-pref-key="gkDistribution"')
    expect(gkHtml).toContain('data-slot-pref-key="gkRush"')
    expect(gkHtml).toContain('data-slot-pref-key="gkQuickRelease"')
    expect(gkHtml).not.toContain('data-slot-pref-key="gkSweepHigh"')
    expect(gkHtml).not.toContain('data-slot-pref-key="shoot"')
    expect(gkHtml).toContain('清道夫出球')

    // 取消选中时顶部展示已自定义槽位汇总条
    ui.lineupSlot = null
    const summaryHtml = renderLineup()
    expect(summaryHtml).toContain('pref-summary-bar')
    expect(summaryHtml).toContain('data-slot="stl"')
  })
})

describe('职责驱动的行动偏好：默认档位、硬约束与职责专属行动', () => {
  it('同一槽位换职责，引擎拿到的偏好随职责默认习惯改变', () => {
    expect(effectiveSlotPreferences('st_finisher', undefined, false)).toMatchObject({ poach: 1, firstTime: 1 })
    expect(effectiveSlotPreferences('st_target', undefined, false)).toMatchObject({ dribble: -1, holdUp: 1, aerialTarget: 1 })
    expect(effectiveSlotPreferences('st_runner', undefined, false)).toMatchObject({ forwardRun: 1, runBehind: 1 })
    expect(effectiveSlotPreferences('cm_destroyer', undefined, false)).toMatchObject({ forwardRun: -1, press: 1, screen: 1 })
    // 不属于该职责的专属项不会进引擎
    expect(effectiveSlotPreferences('st_runner', { poach: 2, shoot: 2 }, false)).not.toHaveProperty('poach')
    // 玩家覆盖优先于职责默认；显式 0 可把默认档位改回普通
    expect(effectivePreferenceValue('st_finisher', { poach: 0 }, 'poach')).toBe(0)
    expect(effectivePreferenceValue('st_finisher', undefined, 'poach')).toBe(1)
  })

  it('每个职责都有 1–2 项其他职责没有的专属行动', () => {
    const owners = new Map<string, string[]>()
    for (const [role, keys] of Object.entries(ROLE_SIGNATURE_KEYS)) {
      expect(keys.length).toBeGreaterThanOrEqual(1)
      expect(keys.length).toBeLessThanOrEqual(2)
      for (const key of keys) owners.set(key, [...(owners.get(key) ?? []), role])
      // 专属项不与该职责的通用项重复
      for (const key of keys) expect(roleCommonPreferenceKeys(role, role.startsWith('gk_'))).not.toContain(key)
    }
    for (const [, roles] of owners) expect(roles).toHaveLength(1)
    // 前场三种前锋 + 影锋彼此专属项完全不同
    const fwd = ['ss_shadow', 'st_finisher', 'st_target', 'st_runner'].map((r) => roleSignaturePreferenceKeys(r).join(','))
    expect(new Set(fwd).size).toBe(4)
  })

  it('硬约束：拖后中卫无法前插，写入越界档位会被裁剪', () => {
    expect(preferenceLimits('cb_cover', 'forwardRun')).toEqual({ min: -2, max: -1 })
    expect(effectivePreferenceValue('cb_cover', { forwardRun: 2 }, 'forwardRun')).toBe(-1)
    expect(effectivePreferenceValue('cm_destroyer', { forwardRun: 2 }, 'forwardRun')).toBe(0)
    expect(compactOverridesForRole('cb_cover', { forwardRun: 2, press: 1 }, false)).toEqual({ press: 1 })

    const g = createInitialGame(404)
    const lineup = autoFillLineup(g.roster, '4-4-2')
    lineup.starters.find((item) => item.slotId === 'cbl')!.role = 'cb_cover'
    expect(setSlotPreference(lineup, 'cbl', 'forwardRun', 2)).toBe(true)
    // 裁剪到上限 -1，正好等于职责默认 → 不落盘
    expect(lineup.slotPreferences?.cbl).toBeUndefined()
    expect(setSlotPreference(lineup, 'cbl', 'forwardRun', -2)).toBe(true)
    expect(lineup.slotPreferences?.cbl).toEqual({ forwardRun: -2 })
  })

  it('职责专属行动在比赛引擎里生效（线间游弋 / 屏障防线）', () => {
    const { m, team, opp } = setupDecisionMatch()
    const formationTarget = (p: PesPlayer) => (m as unknown as { formationTarget(p: PesPlayer): { x: number; y: number } }).formationTarget(p)
    const dm = team.players.find((q) => q.role === 'CM')!
    Object.assign(m.ball, { x: 10, y: 0, owner: dm.pid, frozen: false })

    // 线间游弋：持球态向对方后卫线与中场线之间回收（纵深变化）
    const ss = team.players.find((q) => q.role === 'ST')!
    ss.prefs = {}
    const plain = formationTarget(ss)
    ss.prefs = { pocket: 2 }
    const pocket = formationTarget(ss)
    expect(Math.hypot(pocket.x - plain.x, pocket.y - plain.y)).toBeGreaterThan(1)

    // 屏障防线：无球态钉在本方防线前（更靠后）
    Object.assign(m.ball, { x: 20, y: 8, owner: opp.players[6].pid, frozen: false })
    dm.prefs = {}
    const free = formationTarget(dm)
    dm.prefs = { screen: 2 }
    const screen = formationTarget(dm)
    expect(screen.x).toBeLessThanOrEqual(free.x)
    expect(screen.x < free.x || Math.abs(screen.y) < Math.abs(free.y)).toBe(true)

    // 内收边卫（backlineCover）：无球时收窄肋部；中卫上抢后明显内收补中并拖后保护
    const fullback = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && Math.abs(q.hn.y - 0.5) >= 0.3)!
    const cb = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && Math.abs(q.hn.y - 0.5) < 0.24)!
    Object.assign(m.ball, { x: -8, y: 2, owner: opp.players[9].pid, frozen: false })
    for (const q of team.players) {
      if (q.slot !== 0 && q.line <= 0.35 && Math.abs(q.hn.y - 0.5) < 0.24) q.pos = { x: -30 * team.dir, y: q.pos.y }
    }
    team.presser = -1
    team.presser2 = -1
    fullback.prefs = {}
    const fbPlain = formationTarget(fullback)
    fullback.prefs = { backlineCover: 1 }
    const fbTuck = formationTarget(fullback)
    expect(Math.abs(fbTuck.y)).toBeLessThan(Math.abs(fbPlain.y))
    team.presser = cb.pid
    const fbStepCover = formationTarget(fullback)
    expect(Math.abs(fbStepCover.y)).toBeLessThan(Math.abs(fbTuck.y))
    expect(fbStepCover.x * team.dir).toBeLessThan(fbTuck.x * team.dir)
  })

  it('新增职责硬约束：内收边卫与节拍器限制压上，且所有新职责均有独立专属行动', () => {
    expect(preferenceLimits('w_cover_back', 'forwardRun')).toEqual({ min: -2, max: -1 })
    expect(effectivePreferenceValue('w_cover_back', { forwardRun: 2 }, 'forwardRun')).toBe(-1)
    expect(effectiveSlotPreferences('w_cover_back', undefined, false)).toMatchObject({ forwardRun: -1, trackBack: 2, backlineCover: 1 })
    expect(preferenceLimits('cm_regista', 'forwardRun')).toEqual({ min: -2, max: 0 })
    expect(effectivePreferenceValue('cm_regista', { forwardRun: 2 }, 'forwardRun')).toBe(0)
    expect(effectiveSlotPreferences('w_wingback', undefined, false)).toMatchObject({ forwardRun: 2, cross: 1, highOverlap: 1 })
    expect(effectiveSlotPreferences('cm_mezzala', undefined, false)).toMatchObject({ forwardRun: 1, dribble: 1, halfSpace: 1 })
    expect(effectiveSlotPreferences('st_pressing', undefined, false)).toMatchObject({ press: 2, pressForward: 1 })
  })

  it('普通边后卫无球防守具备基础弱侧内收与中卫补位，且仍弱于内收边卫职责', () => {
    const { m, team, opp } = setupDecisionMatch()
    const formationTarget = (p: PesPlayer) => (m as unknown as { formationTarget(p: PesPlayer): { x: number; y: number } }).formationTarget(p)
    const fullback = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && q.hn.y > 0.74)!
    const cb = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && Math.abs(q.hn.y - 0.5) < 0.24)!
    for (const q of team.players) {
      if (q.slot !== 0 && q.line <= 0.35 && Math.abs(q.hn.y - 0.5) < 0.24) q.pos = { x: -30 * team.dir, y: q.pos.y }
    }
    team.presser = -1
    team.presser2 = -1
    fullback.prefs = {}

    // 1. 球在弱侧进入本方半场：普通边后卫较旧规则明显内收保护远门柱/肋部
    Object.assign(m.ball, { x: -24 * team.dir, y: -24 * team.dir, owner: opp.players[9].pid, frozen: false })
    m.rules.fullbackDefTuck = false
    const legacyWeak = formationTarget(fullback)
    m.rules.fullbackDefTuck = true
    const normalWeak = formationTarget(fullback)
    expect(Math.abs(normalWeak.y)).toBeLessThan(Math.abs(legacyWeak.y) - 3)

    // 2. 球在边后卫同侧边路：不因弱侧内收放弃盯防同侧边锋
    Object.assign(m.ball, { x: -24 * team.dir, y: 24 * team.dir, owner: opp.players[9].pid, frozen: false })
    m.rules.fullbackDefTuck = false
    const legacyStrong = formationTarget(fullback)
    m.rules.fullbackDefTuck = true
    const normalStrong = formationTarget(fullback)
    expect(normalStrong.y).toBeCloseTo(legacyStrong.y, 4)

    // 3. 中卫前顶上抢：普通边后卫适度内收补位，但内收边卫职责仍更深更靠中
    Object.assign(m.ball, { x: -10 * team.dir, y: 0, owner: opp.players[9].pid, frozen: false })
    const normalBase = formationTarget(fullback)
    team.presser = cb.pid
    const normalCover = formationTarget(fullback)
    expect(Math.abs(normalCover.y)).toBeLessThan(Math.abs(normalBase.y))
    expect(normalCover.x * team.dir).toBeLessThan(normalBase.x * team.dir)
    fullback.prefs = { backlineCover: 1 }
    const roleCover = formationTarget(fullback)
    expect(Math.abs(roleCover.y)).toBeLessThan(Math.abs(normalCover.y))
    expect(roleCover.x * team.dir).toBeLessThan(normalCover.x * team.dir)
  })

  it('球深入本方禁区中路时，主客队两边后卫与三中卫翼卫均收缩进禁区宽度内护框而非滞留边线', () => {
    const { m, team, opp } = setupDecisionMatch()
    const formationTarget = (p: PesPlayer) => (m as unknown as { formationTarget(p: PesPlayer): { x: number; y: number } }).formationTarget(p)
    const leftFb = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && q.hn.y < 0.26)!
    const rightFb = team.players.find((q) => q.slot !== 0 && q.line <= 0.35 && q.hn.y > 0.74)!
    leftFb.prefs = {}
    rightFb.prefs = {}
    team.presser = -1
    team.presser2 = -1
    // 对手全员不在两侧边线（球与进攻点集中在禁区中路，复现线上截图场景）
    for (const o of opp.players) {
      if (o.slot !== 0) o.pos = { x: -20 * team.dir, y: 0 }
    }
    opp.players[9].pos = { x: -40 * team.dir, y: 4 * team.dir }
    Object.assign(m.ball, { x: -40 * team.dir, y: 4 * team.dir, owner: opp.players[9].pid, frozen: false })
    m.rules.fullbackDefTuck = true

    const leftTarget = formationTarget(leftFb)
    const rightTarget = formationTarget(rightFb)
    // 弱侧边卫收进禁区保护后点（|y| <= 15m），强侧边卫也收进禁区肋部（|y| <= 18.5m），不再滞留边线（±26m+）
    expect(Math.abs(leftTarget.y)).toBeLessThan(15)
    expect(Math.abs(rightTarget.y)).toBeLessThan(18.5)

    // 模拟 3-5-2 翼卫（p.line = 0.42）：同样收进禁区宽度并回撤到防线附近
    leftFb.line = 0.42
    const wbTarget = formationTarget(leftFb)
    expect(Math.abs(wbTarget.y)).toBeLessThan(15)
    expect(wbTarget.x * team.dir).toBeLessThan(-24)

    // 客队镜像场景（dir = -1）：同样正确收进禁区宽度，不会坐标符号反转
    const awayLeftFb = opp.players.find((q) => q.slot !== 0 && q.line <= 0.35 && q.hn.y < 0.26)!
    const awayRightFb = opp.players.find((q) => q.slot !== 0 && q.line <= 0.35 && q.hn.y > 0.74)!
    awayLeftFb.prefs = {}
    awayRightFb.prefs = {}
    for (const h of team.players) {
      if (h.slot !== 0) h.pos = { x: -20 * opp.dir, y: 0 }
    }
    team.players[9].pos = { x: -40 * opp.dir, y: 4 * opp.dir }
    Object.assign(m.ball, { x: -40 * opp.dir, y: 4 * opp.dir, owner: team.players[9].pid, frozen: false })
    const awayLeftTarget = formationTarget(awayLeftFb)
    const awayRightTarget = formationTarget(awayRightFb)
    expect(Math.abs(awayLeftTarget.y)).toBeLessThan(15)
    expect(Math.abs(awayRightTarget.y)).toBeLessThan(18.5)
  })
})
