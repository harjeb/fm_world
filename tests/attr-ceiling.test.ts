import { describe, expect, it } from 'vitest'
import {
  ceilingsFromProfile,
  fmRatingToWeight,
  hiddenAttrCeiling,
  normalizeCeilings,
  profileFromFm,
  profileFromWeights,
} from '../src/game/data/attr-profile.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { effectiveClubCeilings, effectiveTrainingCeilings } from '../src/game/cup-rewards.ts'
import { hiddenPotentialSummary, personalHiddenCeiling, personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { createTrainingSession, planTraining } from '../src/game/training.ts'
import { attrMax, HIDDEN_ATTR_CEILING_MIN, HIDDEN_ATTR_HARD_MAX, HIDDEN_ATTR_MAX, isMainAttr } from '../src/game/scale.ts'
import { startScouting, visibleScoutReports } from '../src/game/scouting.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type Attributes } from '../src/game/types.ts'
import { attrCeiling } from '../src/ui/format.ts'

const blank = (value: number): Attributes => {
  const keys = Object.keys(createPlayerFromSeed(PLAYER_SEEDS[0]).attrs) as AttrKey[]
  return Object.fromEntries(keys.map(key => [key, value])) as Attributes
}

describe('属性上限映射', () => {
  it('FM 1-20 分映射为 0-1 权重，且单调递增', () => {
    expect(fmRatingToWeight(1)).toBe(0)
    expect(fmRatingToWeight(20)).toBeCloseTo(1, 6)
    const series = [1, 5, 10, 15, 20].map(fmRatingToWeight)
    for (let i = 1; i < series.length; i++) expect(series[i]).toBeGreaterThan(series[i - 1])
    // 非法值回退默认权重，不产生 NaN
    expect(Number.isFinite(fmRatingToWeight(Number.NaN))).toBe(true)
  })

  it('FM 属性名合并到本作属性，同一属性取较高分', () => {
    const profile = profileFromFm({ Passing: 20, Crossing: 4, Finishing: 18, Reflexes: 3 })
    expect(profile.passing).toBeCloseTo(1, 6) // 20 分胜出，不被 4 分的 Crossing 拉低
    expect(profile.shooting!).toBeGreaterThan(0.8)
  })

  it('画像归一化：最高权重为 1，其余按比例', () => {
    const profile = profileFromWeights({ passing: 0.8, shooting: 0.4, speed: 0 })
    expect(profile.passing).toBeCloseTo(1, 6)
    expect(profile.shooting).toBeCloseTo(0.5, 6)
    expect(profile.speed).toBe(0)
  })

  it('强项上限高于弱项，且每个人上限不同', () => {
    const player = createPlayerFromSeed(PLAYER_SEEDS[0])
    const isGk = player.positions.GK > 0
    const ceilings = ceilingsFromProfile(player.attrs, { passing: 1, shooting: 0.1 }, { tier: 3, isGk })
    expect(ceilings.passing).toBeGreaterThan(ceilings.shooting)
    for (const key of Object.keys(ceilings) as AttrKey[]) {
      expect(Number.isFinite(ceilings[key])).toBe(true)
      expect(ceilings[key]).toBeLessThanOrEqual(attrMax(key, isGk))
      if (!isGk && player.attrs[key] === 0) expect(ceilings[key]).toBe(0)
    }
  })

  it('500 名球员的主属性上限互不相同，且不统一到 1500', () => {
    const main = ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed'] as AttrKey[]
    const values = PLAYER_SEEDS.map(createPlayerFromSeed)
      .filter(player => player.positions.GK === 0)
      .flatMap(player => main.map(key => player.ceilings[key]))
    expect(new Set(values.map(value => Math.round(value))).size).toBeGreaterThan(100)
    expect(values.every(value => value < 1500)).toBe(true)
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(300)
  })

  it('上限修正不会把球员冻在当前属性之下，也不会超过绝对上限', () => {
    const current = blank(300)
    const ceilings = { ...current, passing: 100, shooting: 9999, speed: Number.NaN } as Attributes
    const fixed = normalizeCeilings(current, ceilings, key => attrMax(key, false))
    expect(fixed.passing).toBe(300) // 上限低于当前属性时抬到当前值，避免无法成长/数值倒挂
    expect(fixed.shooting).toBe(1500)
    expect(fixed.speed).toBe(1500) // 非法值回退绝对上限
  })

  it('隐藏属性按画像与星级差异化分档（26–40），兼容旧课程（v0=20 / v1=40）并联动俱乐部上限', () => {
    const players = PLAYER_SEEDS.map(createPlayerFromSeed)
    const fieldPlayer = players.find((p) => p.positions.GK === 0)!
    const gkPlayer = players.find((p) => p.positions.GK > 0)!
    expect(fieldPlayer).toBeTruthy()
    expect(gkPlayer).toBeTruthy()

    // 基础生成 ceilings 保持 20 基准不变（不破坏旧存档与 PA 计算）
    for (const player of players) {
      const isGk = player.positions.GK > 0
      for (const key of ALL_ATTRIBUTES) {
        if (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key)) {
          expect(player.ceilings[key]).toBe(0)
        } else if (!isMainAttr(key, isGk)) {
          expect(player.ceilings[key]).toBe(HIDDEN_ATTR_MAX)
        }
      }
    }

    // 500 名真实球星的个人隐藏属性上限落在 [26, 40]，且因人、因维度显著分化
    const visionCaps = players.filter((p) => p.positions.GK === 0).map((p) => personalHiddenCeiling(p, 'vision'))
    expect(visionCaps.every((v) => v >= HIDDEN_ATTR_CEILING_MIN && v <= HIDDEN_ATTR_HARD_MAX)).toBe(true)
    expect(new Set(visionCaps.map((v) => Math.round(v))).size).toBeGreaterThan(5)
    expect(Math.max(...visionCaps) - Math.min(...visionCaps)).toBeGreaterThanOrEqual(5)

    // 同球员内部、高星与低星随机球员之间均有明显区分
    expect(hiddenAttrCeiling(1, 5, 0.5)).toBe(40)
    expect(hiddenAttrCeiling(0, 1, 0)).toBe(HIDDEN_ATTR_CEILING_MIN)
    expect(hiddenAttrCeiling(0.1, 1, 0.5)).toBeGreaterThanOrEqual(HIDDEN_ATTR_CEILING_MIN)
    const lowRandom = createRandomPlayer({ seed: 1001, position: 'CB', tier: 1 })
    const eliteStar = players.find((p) => p.enName === 'Xavi' || p.enName === 'Andrés Iniesta' || p.enName === 'Luka Modrić') ?? fieldPlayer
    expect(personalHiddenCeiling(eliteStar, 'vision')).toBeGreaterThan(personalHiddenCeiling(lowRandom, 'vision'))

    // 兼容三种培养版本：v0(旧)=20、v1(S4进行中)=40、v2(新)=个人差异化(26-40)+俱乐部联动
    const legacyOutfield = structuredClone(fieldPlayer)
    legacyOutfield.ceilings.vision = 13.4
    legacyOutfield.ceilings.composure = 12.1
    legacyOutfield.ceilings.reflexes = 15
    const personalVision = personalHiddenCeiling(legacyOutfield, 'vision')
    expect(personalVision).toBeGreaterThanOrEqual(HIDDEN_ATTR_CEILING_MIN)
    expect(personalVision).toBeLessThanOrEqual(HIDDEN_ATTR_HARD_MAX)

    const effOutfield = effectiveClubCeilings(legacyOutfield, 0)
    expect(effOutfield.vision).toBe(personalVision)
    expect(effOutfield.reflexes).toBe(0)
    expect(attrCeiling(legacyOutfield, 'vision')).toBe(personalVision)
    expect(attrCeiling(legacyOutfield, 'reflexes')).toBe(0)

    // 俱乐部主属性上限加成按每 +100 联动 +1 隐藏上限（封顶 40），且绝不倒扣已有超高属性
    const effBoosted = effectiveClubCeilings(lowRandom, 250)
    const baseRandVision = personalHiddenCeiling(lowRandom, 'vision')
    expect(effBoosted.vision).toBe(Math.min(HIDDEN_ATTR_HARD_MAX, Math.round((baseRandVision + 2.5) * 10) / 10))
    const overCapped = structuredClone(lowRandom)
    overCapped.attrs.vision = 39
    expect(effectiveClubCeilings(overCapped, 0).vision).toBe(39)

    // 旧课程 v0=20、进行中 v1=40、新开 v2=差异化个人上限
    const oldSession = createTrainingSession(legacyOutfield, 42)
    delete oldSession.hiddenCeilingVersion
    expect(effectiveTrainingCeilings(oldSession).vision).toBe(HIDDEN_ATTR_MAX)

    const v1Session = createTrainingSession(legacyOutfield, 42)
    v1Session.hiddenCeilingVersion = 1
    expect(effectiveTrainingCeilings(v1Session).vision).toBe(HIDDEN_ATTR_HARD_MAX)

    const v2Session = createTrainingSession(legacyOutfield, 42)
    expect(v2Session.hiddenCeilingVersion).toBe(2)
    expect(effectiveTrainingCeilings(v2Session).vision).toBe(personalVision)

    // 门将外场隐藏属性也差异化
    const gkHidden = personalHiddenCeilingsOf(gkPlayer)
    expect(gkHidden.vision).toBeGreaterThanOrEqual(HIDDEN_ATTR_CEILING_MIN)
    expect(gkHidden.vision).toBeLessThanOrEqual(HIDDEN_ATTR_HARD_MAX)
    expect(attrCeiling(gkPlayer, 'vision')).toBe(gkHidden.vision)
  })

  it('培养触及隐藏天花板与球探报告给出不泄密的定性提示', () => {
    const lowRandom = createRandomPlayer({ seed: 2026, position: 'CB', tier: 1 })
    const session = createTrainingSession(lowRandom, 77)
    const caps = effectiveTrainingCeilings(session)
    // 让所有隐藏属性顶满个人天花板，主属性留有空间
    for (const key of ALL_ATTRIBUTES) {
      if (!isMainAttr(key, false) && !(GK_ATTRIBUTES as readonly string[]).includes(key)) {
        session.candidate.attrs[key] = caps[key]
      }
    }
    const plan = planTraining(session, { kind: 'activity', activityId: 'exchange' }, undefined, 0, true)
    expect(plan.invalid).toBeFalsy()
    expect(plan.cappedHidden).toBe(true)
    expect(plan.note).toContain('无形特质')
    expect(plan.note).not.toMatch(/\b\d{2}\b/)

    // 球探报告：进行中不泄露 hiddenPotential，完成后仅给出定性评语与突出/短板方向
    const game = createInitialGame(909)
    const now = Date.UTC(2026, 11, 6, 4, 0, 0)
    const target = game.aiTeams[0]!.players[0]!
    const res = startScouting(game, target, { source: 'club', clubId: game.aiTeams[0]!.id }, 4, now)
    expect(res.ok, res.error).toBe(true)
    const pending = visibleScoutReports(game, now)[0]!
    expect('hiddenPotential' in pending).toBe(false)
    const ready = visibleScoutReports(game, res.report!.readyAt + 1)[0]!
    expect('hiddenPotential' in ready && ready.hiddenPotential).toBeTruthy()
    const summary = 'hiddenPotential' in ready ? ready.hiddenPotential! : hiddenPotentialSummary(target)
    expect(['elite', 'high', 'solid', 'ordinary']).toContain(summary.tier)
    expect(summary.strengths.length).toBeGreaterThan(0)
    expect(JSON.stringify(summary)).not.toMatch(/\b(2[6-9]|3\d|40)\b/)
  })

  it('手工画像传奇（如卡卡）与 200 名 FM27 新球星对齐同星级隐藏上限与球商，且不改主属性上限', () => {
    const kakaSeed = PLAYER_SEEDS.find((s) => s.enName === 'Kaká')!
    const zidaneSeed = PLAYER_SEEDS.find((s) => s.enName === 'Zinedine Zidane')!
    const pepeSeed = PLAYER_SEEDS.find((s) => s.enName === 'Pepe')!
    const kaka = createPlayerFromSeed(kakaSeed)
    const zidane = createPlayerFromSeed(zidaneSeed)
    const pepe = createPlayerFromSeed(pepeSeed)

    // 漏写的非招牌隐藏属性按位置/风格基线补齐，卡卡与齐达内进入顶级球商；显式偏低的手工项（佩佩镇定 0.6）仍保留个性差异
    expect(hiddenPotentialSummary(kaka).tier).toBe('elite')
    expect(hiddenPotentialSummary(zidane).tier).toBe('elite')
    expect(personalHiddenCeiling(kaka, 'vision')).toBeGreaterThanOrEqual(37.5)
    expect(personalHiddenCeiling(pepe, 'composure')).toBeLessThan(personalHiddenCeiling(kaka, 'composure'))

    // 200 名 FM27 新球星同星级（t3/t4）外场隐藏上限均值与 FM 样本（~35.8 / ~37.2）对齐，不再因 0.3 默认权重集体塌陷
    const hidKeys = ALL_ATTRIBUTES.filter((k) => !isMainAttr(k, false) && !(GK_ATTRIBUTES as readonly string[]).includes(k))
    const avgHid = (p: ReturnType<typeof createPlayerFromSeed>) => {
      const caps = personalHiddenCeilingsOf(p)
      return hidKeys.reduce((sum, k) => sum + (caps[k] ?? 0), 0) / hidKeys.length
    }
    const fm27T4 = PLAYER_SEEDS.filter((s) => s.source === 'fm27' && s.tier === 4 && s.pos !== 'GK').map(createPlayerFromSeed)
    const fm27T3 = PLAYER_SEEDS.filter((s) => s.source === 'fm27' && s.tier === 3 && s.pos !== 'GK').map(createPlayerFromSeed)
    const mean = (vals: number[]) => vals.reduce((a, b) => a + b, 0) / vals.length
    expect(fm27T4).toHaveLength(28)
    expect(fm27T3).toHaveLength(111)
    expect(mean(fm27T4.map(avgHid))).toBeGreaterThan(36.5)
    expect(mean(fm27T3.map(avgHid))).toBeGreaterThan(35.0)
    expect(fm27T4.every((p) => hiddenPotentialSummary(p).tier === 'elite')).toBe(true)
  })
})
