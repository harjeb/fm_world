import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES } from '../src/game/types.ts'
import { attrHardLimit, isMainAttr, matchAttrRating } from '../src/game/scale.ts'
import { buildFixture, loadBaseSquad, AWAY_ID_PREFIX, swapFixture } from '../scripts/s6-balance/fixtures.ts'
import { playOne, runFast, runPes } from '../scripts/s6-balance/core.ts'
import { dataHash, dualEngineDeltas, holmBonferroni, meanCI, pairedP } from '../scripts/s6-balance/stats.ts'
import { seedFor, scenarioById } from '../scripts/s6-engine-balance.ts'

/**
 * S6 双引擎平衡测试夹具/统计的最小回归：
 * - 夹具与正式初始化同源（teamInputFromLineup）、每场独立状态、两侧球员 ID 唯一；
 * - 快速引擎逐场记录的「未采集」指标必须是 uncollected，而不是 0；
 * - 统计层的 CI / Holm / dataHash 稳定。
 * 只跑快速引擎（约 0.2s/场）；PES 由 s6-engine-balance.ts 的 stage 1/2 负责。
 */

describe('s6-balance fixtures', () => {
  it('mirror65 两侧阵容合法、属性精确 65 比赛评分、无技能、ID 唯一', () => {
    const fixture = buildFixture({
      home: { id: 'A', name: 'A' },
      away: { id: 'B', name: 'B' },
      squad: 'mirror65',
    })
    expect(fixture.home.starters).toHaveLength(11)
    expect(fixture.away.starters).toHaveLength(11)
    expect(fixture.environment.id).toBe('match-standard')

    const homeIds = new Set([...fixture.home.starters.map((s) => s.player.id), ...fixture.home.bench.map((p) => p.id)])
    const awayIds = new Set([...fixture.away.starters.map((s) => s.player.id), ...fixture.away.bench.map((p) => p.id)])
    expect(homeIds.size).toBe(fixture.home.starters.length + fixture.home.bench.length)
    expect(awayIds.size).toBe(fixture.away.starters.length + fixture.away.bench.length)
    for (const id of awayIds) {
      expect(id.startsWith(AWAY_ID_PREFIX)).toBe(true)
      expect(homeIds.has(id)).toBe(false)
    }

    for (const teammate of [...fixture.home.starters.map((s) => s.player), ...fixture.away.starters.map((s) => s.player)]) {
      expect(teammate.skills).toEqual([])
      expect(teammate.skillTiers).toEqual({})
      const gk = teammate.positions.GK > 0
      for (const key of ALL_ATTRIBUTES) {
        if (!isMainAttr(key, gk) && (GK_ATTRIBUTES as readonly string[]).includes(key) && !gk) continue
        if (attrHardLimit(key, gk) === 0) continue
        expect(matchAttrRating(key, teammate.attrs[key], gk)).toBeCloseTo(65, 6)
      }
    }
  })

  it('每场比赛独立初始状态：同 seed 跑两次结果逐位一致', () => {
    const fixture = buildFixture({ home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' }, squad: 'mirror65' })
    const first = runFast(fixture, 424242)
    const second = runFast(fixture, 424242)
    expect(second.record.score).toEqual(first.record.score)
    expect(second.record.stats).toEqual(first.record.stats)
    expect(second.record.playerStats).toEqual(first.record.playerStats)

    // 从同一份夹具反复构造（正式赛每场都重新锁定）也要一致
    const rebuilt = buildFixture({ home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' }, squad: 'mirror65' })
    expect(runFast(rebuilt, 424242).record.score).toEqual(first.record.score)
  })

  it('主客场互换只换方向：fixture 侧别被交换，球员配置跟着自己走', () => {
    const spec = { home: { id: 'A', name: 'A', attrScale: 1 }, away: { id: 'B', name: 'B', attrScale: 0.8 }, squad: 'mirror65' as const }
    const normal = buildFixture(spec)
    const swapped = buildFixture(swapFixture(spec))
    expect(normal.home.id).toBe('A')
    expect(normal.away.id).toBe('B')
    expect(swapped.home.id).toBe('B')
    expect(swapped.away.id).toBe('A')
    expect(normal.home.starters[0].player.attrs.passing).toBeGreaterThan(swapped.home.starters[0].player.attrs.passing)
  })

  it('快速引擎逐场记录把 PES 专属埋点标为未采集（不是 0）', () => {
    const fixture = buildFixture({ home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' }, squad: 'mirror65' })
    const row = playOne(fixture, 'test', 0, 0, 777, 'fast')
    expect(row.engine).toBe('fast')
    expect(row.extended).toBeNull()
    expect(row.uncollected).toContain('extended.plMean')
    expect(row.uncollected).toContain('extended.defLineMean')
    expect(Object.keys(row.stats.home)).toContain('shots')
    expect(row.stats.home.shots).toBeGreaterThanOrEqual(row.stats.home.shotsOnTarget)
    expect(Number.isFinite(row.score.home)).toBe(true)
  }, 120_000)
})

describe('s6-balance stats', () => {
  it('meanCI 给 n 与 95% 区间；单点样本不做假区间', () => {
    const ci = meanCI([1, 2, 3, 4, 5])
    expect(ci.n).toBe(5)
    expect(ci.mean).toBe(3)
    expect(ci.ci95[0]).toBeLessThan(3)
    expect(ci.ci95[1]).toBeGreaterThan(3)
    expect(meanCI([2])).toMatchObject({ n: 1, mean: 2, ci95: [2, 2] })
    expect(meanCI([]).n).toBe(0)
  })

  it('Holm 修正保持单调且不超过 1', () => {
    const adjusted = holmBonferroni([0.01, 0.04, 0.03, null])
    expect(adjusted[0]).toBeCloseTo(0.03, 10)
    expect(adjusted[2]).toBeCloseTo(0.06, 10)
    expect(adjusted[1]).toBeCloseTo(0.06, 10)
    expect(adjusted[3]).toBeNull()
    expect(Math.max(...(adjusted.filter((value): value is number => value !== null)))).toBeLessThanOrEqual(1)
  })

  it('pairedP 对零方差给出确定结论，对同分布样本给出大 p', () => {
    // 所有配对差值完全一致且非零 → 效应确定，p = 0
    expect(pairedP([1, 1, 1, 1])).toBe(0)
    // 零均值、零方差 → 无效应，p = 1
    expect(pairedP([-1, 1, -1, 1])).toBeCloseTo(1, 6)
    expect(pairedP([1, -1, 1, -1, 0.5, -0.5])).toBeGreaterThan(0.2)
  })

  it('dataHash 与行顺序无关，与内容有关', () => {
    const fixture = buildFixture({ home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' }, squad: 'mirror65' })
    const a = playOne(fixture, 'test', 0, 0, 999, 'fast')
    const b = playOne(fixture, 'test', 0, 1, 999, 'fast')
    expect(dataHash([a, b])).toBe(dataHash([b, a]))
    expect(dataHash([a])).not.toBe(dataHash([b]))
  }, 120_000)

  it('双引擎差值只配对两侧都已采集的指标', () => {
    const fixture = buildFixture({ home: { id: 'A', name: 'A' }, away: { id: 'B', name: 'B' }, squad: 'mirror65' })
    const fast = playOne(fixture, 'paircheck', 0, 0, 1234, 'fast')
    // 构造一条同 key 的伪 PES 记录：只验证配对逻辑与 uncollected 排除，不跑 PES 全场。
    const pes = { ...fast, engine: 'pes' as const, uncollected: [] }
    const deltas = dualEngineDeltas([fast, pes as typeof fast], ['paircheck'])
    const goals = deltas.find((row) => row.metric === 'totalGoals')
    expect(goals?.n).toBe(1)
    expect(goals?.delta).toBe(0)
    expect(goals?.withinTolerance).toBe(true)
  }, 120_000)

  it('种子派生固定且区分场景/对次', () => {
    expect(seedFor(20261218, 'mirror65', 0)).toBe(seedFor(20261218, 'mirror65', 0))
    expect(seedFor(20261218, 'mirror65', 0)).not.toBe(seedFor(20261218, 'mirror65', 1))
    expect(seedFor(20261218, 'mirror65', 0)).not.toBe(seedFor(20261218, 'gap-0.90', 0))
    expect(scenarioById('gap-0.90').awayScale).toBe(0.9)
    expect(loadBaseSquad('mirror65').roster.length).toBeGreaterThan(11)
  })
})
