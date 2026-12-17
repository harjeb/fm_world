import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame, loadGame, saveGame } from '../src/game/state.ts'
import { startTrainingWithSupport, trainingAction, previewTraining } from '../src/game/actions.ts'
import { CHEMISTRY_ATTR_MAX_BONUS, chemistryAttrMultiplier, chemistryKey, chemistryOf, chemistrySnapshot, chemistryTierLabel, recordMatchChemistry, recordTrainingChemistry } from '../src/game/chemistry.ts'
import { MAX_ATTR_RATING } from '../src/game/scale.ts'
import { MatchRatings } from '../src/game/match/ratings.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { teamInputFromAI, teamInputFromLineup, withChemistry } from '../src/game/match/setup.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { finishActiveMatch } from '../src/game/season.ts'
import { EVENTS } from '../src/game/data/events.ts'
import { partnerAssignment } from '../src/game/training-calendar.ts'
import { GAME_DAY_MS } from '../src/game/calendar.ts'

const now = Date.UTC(2026, 10, 10)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('chemistry integration', () => {
  it('grows only for partners assigned to the chosen training activity, never for previews or failures', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const game = createInitialGame(777)
    const player = game.roster.find(p => !p.positions.GK)!
    expect(startTrainingWithSupport(game, player.id, 11).ok).toBe(true)
    const session = game.training[player.id]
    session.action = 8
    session.flags = EVENTS.map(e => e.id)
    session.lastEventAction = Object.fromEntries(EVENTS.map(e => [e.id, 1000]))
    session.eventCounts = Object.fromEntries(EVENTS.map(e => [e.id, 1000]))
    const partners = partnerAssignment(session).match
    expect(partners).toHaveLength(6)
    const request = { kind: 'activity', activityId: 'match' } as const
    expect(previewTraining(game, player.id, request).error).toBeUndefined()
    expect(game.chemistry).toBeUndefined()
    expect(trainingAction(game, player.id, request, now).ok).toBe(true)
    expect(Object.keys(game.chemistry!)).toHaveLength(6)
    for (const id of partners) expect(chemistryOf(game.chemistry, player.id, id, now)).toBeGreaterThan(0)
    expect(chemistryOf(game.chemistry, partners[0], partners[1], now)).toBe(0)
    const before = structuredClone(game.chemistry)
    expect(trainingAction(game, 'missing', request, now).ok).toBe(false)
    expect(game.chemistry).toEqual(before)
  })

  it.each(['pes', 'v2'] as const)('tracks disjoint substitutes correctly in %s and preserves snapshots on restore', kind => {
    const game = createInitialGame(11)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: 'Home', color: '#fff', accent: '#000' })
    const away = teamInputFromAI(game.aiTeams[0])
    const outgoing = home.starters.find(p => !p.player.positions.GK)!
    const incoming = home.bench.find(p => !p.positions.GK)!
    recordTrainingChemistry(game, [[outgoing.player.id, incoming.id]], now)
    withChemistry(home, game.chemistry, now)
    const options = { seed: 11, home, away, knockout: false, durationSeconds: 60 }
    let engine = kind === 'pes' ? new PesEngine(options) : new MatchEngine({ ...options, rulesVersion: 2 })
    if (kind === 'pes') engine.advanceTo(30)
    else while (engine.state.clock < 30 && !engine.state.finished) engine.step()
    expect(engine.substitute(`home:${outgoing.player.id}`, `home:${incoming.id}`).ok).toBe(true)
    const saved = engine.serialize()
    engine = kind === 'pes' ? PesEngine.restore(saved) : MatchEngine.restore(saved, false)
    expect(engine.state.teams[0].chemistry).toEqual(home.chemistry)
    const state = engine.simulate()
    const stats = state.teams.flatMap(t => [...t.players, ...t.bench].map(p => p.stats))
    const out = stats.find(p => p.sourceId === outgoing.player.id)!
    const sub = stats.find(p => p.sourceId === incoming.id)!
    expect(out.offMinute).toBeLessThanOrEqual(sub.onMinute! + 0.001)
    const owner = {}
    recordMatchChemistry(owner, stats, now)
    expect(chemistrySnapshot((owner as typeof game).chemistry, [out.sourceId!, sub.sourceId!], now)).toEqual({})
  })

  it('settles completed matches once and round-trips relationships through local saves', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) })
    const game = createInitialGame(31)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: 'Home', color: '#fff', accent: '#000' })
    const engine = new MatchEngine({ seed: 31, home, away: teamInputFromAI(game.aiTeams[0]), knockout: false, durationSeconds: 60, rulesVersion: 2 })
    const context = { isLeague: false, seed: 31, homeAway: 'home', opponentId: game.aiTeams[0].id, opponentName: 'Away' } as const
    game.activeMatch = { context, engineState: engine.serialize(), lineup: game.lineup, startedAt: now, instructions: [], coachPausesLeft: 3 }
    engine.simulate()
    expect(finishActiveMatch(game, engine, now)).not.toBeNull()
    const before = structuredClone(game.chemistry)
    expect(Object.keys(before!)).not.toHaveLength(0)
    expect(finishActiveMatch(game, engine, now)).toBeNull()
    expect(game.chemistry).toEqual(before)
    expect(saveGame(game)).toBe(true)
    expect(loadGame()!.chemistry).toEqual(before)
    vi.spyOn(Date, 'now').mockReturnValue(now + 252 * GAME_DAY_MS + 1)
    expect(loadGame()!.chemistry).toEqual({})
  })

  it('applies role-pair percentage bonds (max 3 with manual locks) instead of legacy +4%, while preserving legacy replays', () => {
    expect(chemistryTierLabel(49)).toBeUndefined()
    expect(chemistryTierLabel(50)).toBe('默契搭档')
    expect(chemistryTierLabel(80)).toBe('黄金搭档')
    expect(chemistryTierLabel(100)).toBe('灵魂搭档')
    expect(chemistryAttrMultiplier(100)).toBeCloseTo(1 + CHEMISTRY_ATTR_MAX_BONUS)

    const game = createInitialGame(41)
    const baseHome = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: 'Home', color: '#fff', accent: '#000' })
    const star = baseHome.starters.find(s => !s.player.positions.GK)!
    star.player = structuredClone(star.player)
    star.player.positions = { GK: 0, CB: 100, W: 100, CM: 100, ST: 100 }
    if (star.player.detailedPositions) {
      for (const k of Object.keys(star.player.detailedPositions) as (keyof typeof star.player.detailedPositions)[]) {
        if (k !== 'GK') star.player.detailedPositions[k] = 100
      }
    }
    star.player.attrs.shooting = 2000
    star.player.attrs.passing = 1500
    star.player.attrs.tackling = 1500
    const away = teamInputFromAI(game.aiTeams[0])

    // 1) 旧版快照（无 chemistryBondVersion）保持旧全属性 +4% 兼容，不影响历史回放
    const legacyHome = structuredClone(baseHome)
    legacyHome.chemistry = {}
    const ids = legacyHome.starters.map(s => s.player.id)
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        legacyHome.chemistry[chemistryKey(ids[i], ids[j])] = 100
      }
    }
    const e0 = new MatchEngine({ seed: 41, home: baseHome, away: structuredClone(away), knockout: false, durationSeconds: 60, rulesVersion: 2 })
    const eLegacy = new MatchEngine({ seed: 41, home: legacyHome, away: structuredClone(away), knockout: false, durationSeconds: 60, rulesVersion: 2 })
    const r0 = new MatchRatings(() => e0.state, () => 60)
    const rLegacy = new MatchRatings(() => eLegacy.state, () => 60)
    const p0 = e0.state.teams[0].players.find(p => p.sourceId === star.player.id)!
    const pLegacy = eLegacy.state.teams[0].players.find(p => p.sourceId === star.player.id)!
    expect(rLegacy.eff(pLegacy, 'shooting')).toBeCloseTo(MAX_ATTR_RATING * 1.04, 3)

    // 2) 新版（chemistryBondVersion = 1）：不再静态加属性，改为技能书式条件触发（手动锁定最多 3 条）
    const bondHome = structuredClone(legacyHome)
    bondHome.chemistryBondVersion = 1
    const mates = ids.filter(id => id !== star.player.id && !bondHome.starters.find(s => s.player.id === id)?.player.positions.GK).slice(0, 4)
    bondHome.chemistryBonds = {}
    const mkBond = (partnerId: string, effectId: 'through_feed' | 'box_decoy', pct: number) => ({
      roles: ['ss_shadow', 'cm_destroyer'] as ['ss_shadow', 'cm_destroyer'],
      variantId: `v_${partnerId}`,
      effectId,
      label: effectId === 'through_feed' ? '手术刀喂饼' : '双锋牵制',
      condition: '测试触发',
      desc: '测试描述',
      tier: 3 as const,
      pct,
    })
    bondHome.chemistryBonds[chemistryKey(star.player.id, mates[0])] = mkBond(mates[0], 'through_feed', 8.5)
    bondHome.chemistryBonds[chemistryKey(star.player.id, mates[1])] = mkBond(mates[1], 'box_decoy', 6.5)
    bondHome.chemistryBonds[chemistryKey(star.player.id, mates[2])] = mkBond(mates[2], 'through_feed', 7.2)
    bondHome.chemistryBonds[chemistryKey(star.player.id, mates[3])] = mkBond(mates[3], 'through_feed', 12.0)
    // 手动锁定前 3 名搭档（排除数值更高的 mates[3]）
    bondHome.chemistryLocks = { [star.player.id]: [mates[0], mates[1], mates[2]] }

    const eBond = new MatchEngine({ seed: 41, home: bondHome, away: structuredClone(away), knockout: false, durationSeconds: 60, rulesVersion: 2 })
    const rBond = new MatchRatings(() => eBond.state, () => 60)
    const pBond = eBond.state.teams[0].players.find(p => p.sourceId === star.player.id)!

    // 新版不再静态修改 eff() 属性（移除旧全属性 +4%）
    expect(rBond.eff(pBond, 'shooting')).toBeCloseTo(MAX_ATTR_RATING, 3)
    expect(rBond.eff(pBond, 'passing')).toBeCloseTo(r0.eff(p0, 'passing'), 3)
    expect(rBond.eff(pBond, 'tackling')).toBeCloseTo(r0.eff(p0, 'tackling'), 3)

    // 触发校验：手动锁定的 mates[0] 激活 through_feed (+8.5%)，未锁定的 mates[3] 暂不激活
    expect(rBond.chemistryBondBonusPct(pBond, ['through_feed'], m => m.sourceId === mates[0])).toBe(8.5)
    expect(rBond.chemistryBondBonusPct(pBond, ['through_feed'], m => m.sourceId === mates[3])).toBe(0)

    // 真实结算内核校验：向激活了 through_feed 的搭档向前直塞，传球进攻评分显著高于无羁绊基线
    const hooks = { markSkill() {}, legacyRules: false, simV2: true }
    const k0 = new SettlementKernel(r0, hooks)
    const kBond = new SettlementKernel(rBond, hooks)
    const m0 = e0.state.teams[0].players.find(p => p.sourceId === mates[0])!
    const mBond = eBond.state.teams[0].players.find(p => p.sourceId === mates[0])!
    p0.x = 55; p0.y = 34; m0.x = 74; m0.y = 34
    pBond.x = 55; pBond.y = 34; mBond.x = 74; mBond.y = 34
    const pass0 = k0.passModel(p0, m0, 'short', e0.state.teams[1], p0, m0, false)
    const passBond = kBond.passModel(pBond, mBond, 'short', eBond.state.teams[1], pBond, mBond, false)
    expect(passBond.a).toBeCloseTo(pass0.a * 1.085, 2)

    // 换下已锁定的 mates[2] 后，场上剩余的 mates[3](+12.0%) 自动顶替补齐第 3 槽
    const incoming = eBond.state.teams[0].bench.find(p => p.position !== 'GK')!
    expect(eBond.substitute(`home:${mates[2]}`, incoming.id).ok).toBe(true)
    expect(rBond.chemistryBondBonusPct(pBond, ['through_feed'], m => m.sourceId === mates[3])).toBe(12.0)
  })
})
