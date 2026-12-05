import { beforeAll, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { startPeakChallenge } from '../src/game/actions.ts'
import { ensurePve, applyPveResult } from '../src/game/pve.ts'
import { buildPeakTeam, peakStageDef, isEndlessPeakStage, peakEndlessChapter, peakStageTargetCa, clearPeakTeamCache } from '../src/game/peak.ts'
import { PEAK_FIXED_STAGE_COUNT } from '../src/game/data/peak-config.ts'
import { peakEndlessRainbowShare, peakEndlessSkillSlots } from '../src/game/data/peak-endless.ts'
import { peakStageReward } from '../src/game/data/peak-rewards.ts'
import { ensurePeakMilestones } from '../src/game/peak-milestones.ts'
import { startingCa } from '../src/game/pve-strength.ts'
import { skillCategory } from '../src/game/skill-categories.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import type { MatchContext, MatchRecord } from '../src/game/types.ts'

// 固定关卡（1–100）读取冻结快照；无尽关卡按需生成，不依赖这份内容。
beforeAll(loadPveContent)

const STAGE_100_CA = 1300

describe('无尽之路：难度曲线', () => {
  it('101 关从 1300 起逐关递增，220 关封顶 1940，再深也不会越界', () => {
    expect(peakStageTargetCa(100)).toBe(STAGE_100_CA)
    expect(peakStageTargetCa(101)).toBe(1305)
    for (let stage = 102; stage <= 140; stage++) expect(peakStageTargetCa(stage) - peakStageTargetCa(stage - 1)).toBe(5)
    expect(peakStageTargetCa(140)).toBe(1500)
    for (let stage = 141; stage <= 160; stage++) expect(peakStageTargetCa(stage) - peakStageTargetCa(stage - 1)).toBe(6)
    expect(peakStageTargetCa(160)).toBe(1620)
    for (let stage = 161; stage <= 180; stage++) expect(peakStageTargetCa(stage) - peakStageTargetCa(stage - 1)).toBe(5)
    expect(peakStageTargetCa(180)).toBe(1720)
    expect(peakStageTargetCa(190) - peakStageTargetCa(189)).toBe(10)
    for (let stage = 191; stage <= 194; stage++) expect(peakStageTargetCa(stage) - peakStageTargetCa(stage - 1)).toBe(5)
    expect(peakStageTargetCa(200)).toBe(1840)
    for (let stage = 201; stage <= 220; stage++) expect(peakStageTargetCa(stage) - peakStageTargetCa(stage - 1)).toBe(5)
    expect(peakStageTargetCa(220)).toBe(1940)
    expect(peakStageTargetCa(221)).toBe(1940)
    expect(peakStageTargetCa(9999)).toBe(1940)
  })

  it('难度单调不降，且不会因为取整出现倒退', () => {
    let previous = peakStageTargetCa(100)
    for (let stage = 101; stage <= 400; stage++) {
      const ca = peakStageTargetCa(stage)
      expect(ca).toBeGreaterThanOrEqual(previous)
      previous = ca
    }
  })

  it('章节按十关划分，章末是第 110、120…… 关', () => {
    expect(peakEndlessChapter(101)).toBe(1)
    expect(peakEndlessChapter(110)).toBe(1)
    expect(peakEndlessChapter(111)).toBe(2)
    expect(peakEndlessChapter(150)).toBe(5)
    expect(peakEndlessChapter(1000)).toBe(90)
  })

  it('固定关卡与无尽关卡共用同一个关卡读取入口', () => {
    expect(PEAK_FIXED_STAGE_COUNT).toBe(100)
    expect(isEndlessPeakStage(100)).toBe(false)
    expect(isEndlessPeakStage(101)).toBe(true)
    expect(peakStageDef(100).kind).toBe('national')
    const endless = peakStageDef(101)
    expect(endless.kind).toBe('endless')
    expect(endless.stage).toBe(101)
    expect(endless.targetCa).toBe(1305)
    expect(Math.abs(endless.actualCa - 1305)).toBeLessThan(1)
  })
})

describe('无尽之路：对手生成', () => {
  it('同一关永远生成同一支球队（重试不换对手）', () => {
    clearPeakTeamCache()
    const first = buildPeakTeam(163)
    clearPeakTeamCache()
    const second = buildPeakTeam(163)
    expect(second.name).toBe(first.name)
    expect(second.formationId).toBe(first.formationId)
    expect(second.tactics).toEqual(first.tactics)
    expect(second.players.map((p) => [p.name, p.skills, p.skillTiers, p.attrs.shooting])).toEqual(
      first.players.map((p) => [p.name, p.skills, p.skillTiers, p.attrs.shooting]),
    )
  })

  it('相邻关卡是不同的对手，首发 CA 对齐目标曲线', () => {
    const a = buildPeakTeam(101)
    const b = buildPeakTeam(102)
    expect(a.name !== b.name || JSON.stringify(a.players.map((p) => p.name)) !== JSON.stringify(b.players.map((p) => p.name))).toBe(true)
    expect(Math.abs(startingCa(buildPeakTeam(140)) - 1500)).toBeLessThan(1)
    expect(Math.abs(startingCa(buildPeakTeam(200)) - 1840)).toBeLessThan(1)
    expect(Math.abs(startingCa(buildPeakTeam(230)) - 1940)).toBeLessThan(1)
  })

  it('每章第 10 关是章末挑战，有固定战术主题；普通关沿用生成画像', () => {
    const final = buildPeakTeam(110)
    expect(final.name).toContain('北岸竞技')
    expect(final.formationId).toBe('4-4-2')
    expect(final.tactics.press).toBe('high')
    const next = buildPeakTeam(120)
    expect(next.name).toContain('白塔联')
    expect(next.formationId).toBe('5-3-2')
    const plain = buildPeakTeam(109)
    expect(plain.name).not.toContain('北岸竞技')
  })

  it('技能从全金逐步升到全彩，名额按章节放开', () => {
    expect(peakEndlessSkillSlots(101)).toEqual({ main: 1, auxiliary: 0 })
    expect(peakEndlessSkillSlots(115)).toEqual({ main: 1, auxiliary: 1 })
    expect(peakEndlessSkillSlots(130)).toEqual({ main: 2, auxiliary: 1 })
    expect(peakEndlessRainbowShare(105)).toBe(0)
    expect(peakEndlessRainbowShare(125)).toBeCloseTo(0.2, 6)
    expect(peakEndlessRainbowShare(220)).toBe(1)

    const gold = buildPeakTeam(105)
    const goldTiers = gold.players.flatMap((player) => Object.values(player.skillTiers ?? {}))
    expect(goldTiers.length).toBeGreaterThan(0)
    expect(goldTiers.every((tier) => tier === 'gold')).toBe(true)

    const rainbow = buildPeakTeam(220)
    const rainbowTiers = rainbow.players.flatMap((player) => Object.values(player.skillTiers ?? {}))
    expect(rainbowTiers.length).toBeGreaterThan(0)
    expect(rainbowTiers.every((tier) => tier === 'rainbow')).toBe(true)

    const mid = buildPeakTeam(150)
    const midTiers = mid.players.flatMap((player) => Object.values(player.skillTiers ?? {}))
    const share = midTiers.filter((tier) => tier === 'rainbow').length / midTiers.length
    expect(share).toBeGreaterThan(0.25)
    expect(share).toBeLessThan(0.55)
  })

  it('技能名额与类别一致，门将不会拿到外场技能', () => {
    const team = buildPeakTeam(160)
    for (const player of team.players) {
      const gk = player.positions.GK > 0
      const mains = player.skills.filter((id) => skillCategory(id) === 'main')
      const aux = player.skills.filter((id) => skillCategory(id) === 'auxiliary')
      expect(mains.length).toBeGreaterThanOrEqual(2)
      expect(aux.length).toBeGreaterThanOrEqual(1)
      expect(new Set(player.skills).size).toBe(player.skills.length)
      if (gk) expect(player.skills.some((id) => id.startsWith('gk_') || id.startsWith('lg_gk') || id.startsWith('lg_save'))).toBe(true)
    }
  })
})

describe('无尽之路：首通奖励', () => {
  it('101–200 每关 200 球迷，201 起每关 20 球迷，固定关卡不变', () => {
    expect(peakStageReward(10)).toMatchObject({ kind: 'money', amount: 30_000 })
    // 新版首通把第 100 关并入无尽路段：新玩家拿 200（旧账本里已结算过第 100 关的保留 300）。
    expect(peakStageReward(100)).toEqual({ stage: 100, kind: 'fans', amount: 200 })
    expect(peakStageReward(99)).toMatchObject({ kind: 'fans', amount: 300 })
    expect(peakStageReward(101)).toEqual({ stage: 101, kind: 'fans', amount: 200 })
    expect(peakStageReward(200)).toEqual({ stage: 200, kind: 'fans', amount: 200, kit: { kind: 'decal', id: 'kd_trophy' } })
    expect(peakStageReward(201)).toEqual({ stage: 201, kind: 'fans', amount: 20 })
    expect(peakStageReward(999)).toEqual({ stage: 999, kind: 'fans', amount: 20 })
    expect(peakStageReward(0)).toBeUndefined()
    expect(peakStageReward(-3)).toBeUndefined()
    expect(peakStageReward(12.5)).toBeUndefined()
  })

  it('无尽关卡首通只发一次，重打不重复', () => {
    const game = createInitialGame(4101)
    game.pve!.peak.cleared = 100
    ensurePeakMilestones(game)
    const fans = game.economy!.fans
    expect(applyPeakWin(game, 101)).toBe(true)
    expect(game.economy!.fans).toBe(fans + 200)
    expect(applyPeakWin(game, 101)).toBe(true) // 重打：进度不变，奖励也不再发
    expect(game.economy!.fans).toBe(fans + 200)
    expect(game.pve!.peak.claimedStageRewards).toContain(101)
  })

  it('章末首通和旧进度发放外观，重复结算不会补发球迷', () => {
    const game = createInitialGame(4105)
    game.pve!.peak.cleared = 109
    ensurePeakMilestones(game)
    expect(game.cosmetics?.unlockedKitPatterns ?? []).not.toContain('kp_topo')
    const fans = game.economy!.fans
    applyPeakWin(game, 110)
    applyPeakWin(game, 110)
    expect(game.economy!.fans).toBe(fans + 200)
    expect(game.cosmetics?.unlockedKitPatterns.filter(id => id === 'kp_topo')).toEqual(['kp_topo'])
    expect(game.cosmetics?.unlockedKitDecals ?? []).not.toContain('kd_compass')

    game.pve!.peak.cleared = 200
    game.pve!.peak.claimedStageRewards = Array.from({ length: 200 }, (_, i) => i + 1)
    expect(ensurePeakMilestones(game)).toBe(true)
    expect(ensurePeakMilestones(game)).toBe(false)
    expect(game.economy!.fans).toBe(fans + 200)
    expect(game.cosmetics?.unlockedKitPatterns).toHaveLength(8)
    expect(game.cosmetics?.unlockedKitDecals).toHaveLength(8)
  })
})

function applyPeakWin(game: ReturnType<typeof createInitialGame>, stage: number): boolean {
  const context = { isLeague: false, mode: 'peak', stage, opponentId: `peak-${stage}`, homeAway: 'home', seed: stage } as MatchContext
  const record = { id: `match-${stage}-${Math.random()}`, result: 'win', score: { home: 2, away: 0 } } as MatchRecord
  applyPveResult(game, record, context)
  return true
}

describe('无尽之路：进度与开赛', () => {
  it('通关第 100 关后进度继续增长，不会被旧存档规则重置', () => {
    const game = createInitialGame(4102)
    game.pve!.peak.cleared = 137
    ensurePve(game)
    expect(game.pve!.peak.cleared).toBe(137)
    game.pve!.peak.cleared = -5
    ensurePve(game)
    expect(game.pve!.peak.cleared).toBe(0)
    game.pve!.peak.cleared = 12.5
    ensurePve(game)
    expect(game.pve!.peak.cleared).toBe(0)
  })

  it('只能挑战已通关或下一关；开赛即记录最高挑战，超出进度会被拒绝', () => {
    const game = createInitialGame(4103)
    const now = Date.UTC(2026, 10, 14, 1)
    game.pve!.peak.cleared = 100
    expect(startPeakChallenge(game, 102, now)).toMatchObject({ ok: false })
    const ok = startPeakChallenge(game, 101, now)
    expect(ok.ok).toBe(true)
    expect(game.pve!.peak.challenged).toBe(101)
    expect(game.activeMatch?.context.stage).toBe(101)
    game.activeMatch = undefined
    // 重打已通关关卡不改变最高挑战
    expect(startPeakChallenge(game, 100, now).ok).toBe(true)
    expect(game.pve!.peak.challenged).toBe(101)
    game.activeMatch = undefined
    // 无效关卡
    expect(startPeakChallenge(game, 0, now)).toMatchObject({ ok: false })
    expect(startPeakChallenge(game, 1.5, now)).toMatchObject({ ok: false })
    expect(startPeakChallenge(game, Number.NaN, now)).toMatchObject({ ok: false })
  })

  it('无尽关卡与固定关卡共用每日次数', () => {
    const game = createInitialGame(4104)
    const now = Date.UTC(2026, 10, 14, 1)
    game.pve!.peak.cleared = 120
    for (let index = 0; index < 10; index++) {
      expect(startPeakChallenge(game, 121, now).ok).toBe(true)
      game.activeMatch = undefined
    }
    expect(startPeakChallenge(game, 121, now)).toMatchObject({ ok: false, error: expect.stringContaining('今日巅峰挑战次数已用完') })
  })
})
