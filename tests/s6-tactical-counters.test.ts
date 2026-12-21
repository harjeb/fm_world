/**
 * 战术体系互克与相关物理机制回归测试（PES + FAST 双引擎共用内核）：
 *
 * 1. 结算内核四向战术克制（不写死风格/阵型 ID，仅由指令属性驱动）：
 *    - 低位防反（directCounter）> 高位快节奏压迫（highPress）：反击传球/推进/射门占优，高位强攻低位受阻；
 *    - 高位快节奏压迫（highPress）> 慢速短传控球（control）：压迫扰乱出球并提升转化；
 *    - 耐心均衡控球（control）> 低位防反（directCounter）：含禁区与弧顶（<=22m）渗透加成；
 *      纯中路窄攻（verticalTiki）撞窄低位时衰减；
 *    - 两翼拉宽（wingPlay）> 窄防（verticalTiki / directCounter）；
 *    - 中性指令（blank）与旧规则（legacyRules）下零偏移。
 * 2. 高弧度越顶长传物理：
 *    - SettlementKernel.findLineInterceptors 对 >=30m 'long' 跳过中段飞行区（0.26 < t < 0.74）的防守人，
 *      而地面短传/直塞与旧规则仍正常拦截；
 *    - PES 低位防反（defense.line === 'low'）在 passScore 中识别越顶长传净空，高位压迫不误触发。
 * 3. FAST FIFA Law 11 出脚瞬间越位（offsideAtRelease）：
 *    - 直塞球出脚瞬间不越位、飞行中反越位前插的接球人不再被误吹；出脚时已越位仍正常吹罚。
 */
import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import type { SettlementKernel } from '../src/game/match/resolution.ts'
import type { MatchPlayerState, MatchTeamState } from '../src/game/match/types.ts'
import { GOAL_Y } from '../src/game/match/team.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { PesMatch, PesPlayer } from '../src/game/pes/sim.ts'
import { cloneInstructions, legacyTacticsFromInstructions, STYLES_REV3, type StyleId } from '../src/game/pes/tactics.ts'
import type { ElevenFormationId } from '../src/game/types.ts'

const baseGame = createInitialGame(42)
const baseRoster = structuredClone(baseGame.roster)

function makeTeam(formation: ElevenFormationId, styleId: StyleId, id: string) {
  const instructions = cloneInstructions(STYLES_REV3[styleId].instructions)
  const tactics = legacyTacticsFromInstructions(instructions)
  const lineup = autoFillLineup(baseRoster, formation, tactics)
  lineup.tacticalStyle = styleId
  lineup.tacticalInstructions = instructions
  const ti = teamInputFromLineup(baseRoster, lineup, { id, name: id, color: '#111', accent: '#fff' })
  ti.familiarity = 0.9
  ti.baseFamiliarity = 0.9
  return ti
}

function makeEngine(homeStyle: StyleId, awayStyle: StyleId, opts?: { simV2?: boolean; legacy?: boolean; homeForm?: ElevenFormationId; awayForm?: ElevenFormationId }) {
  const home = makeTeam(opts?.homeForm ?? '4-3-3', homeStyle, 'H')
  const away = makeTeam(opts?.awayForm ?? '5-3-2', awayStyle, 'A')
  if (opts?.simV2) {
    const game = new PesGame({
      seed: 101,
      home,
      away,
      durationSeconds: 900,
      offside: true,
      noInjuries: true,
      now: 0,
      ...(opts?.legacy ? { rules: { rebalanceV2: false } } : {}),
    })
    const contact = game.match.contact as unknown as {
      begin(m: PesMatch): void
      kernel: SettlementKernel
      teamOf(ti: number): MatchTeamState
    }
    contact.begin(game.match)
    return { kernel: contact.kernel, home: contact.teamOf(0), away: contact.teamOf(1) }
  }
  const eng = new MatchEngine({
    seed: 101,
    home,
    away,
    durationSeconds: 900,
    offside: true,
    noInjuries: true,
    now: 0,
    rulesVersion: opts?.legacy ? 1 : 2,
    rebalanceV2: !opts?.legacy,
  })
  const raw = eng as unknown as { kernel: SettlementKernel; state: { teams: [MatchTeamState, MatchTeamState] } }
  return { kernel: raw.kernel, home: raw.state.teams[0], away: raw.state.teams[1] }
}

function placePlayer(p: MatchPlayerState, x: number, y: number) {
  p.x = x
  p.y = y
}

function outfieldOf(team: MatchTeamState): MatchPlayerState[] {
  return team.players.filter((p) => p.onPitch && p.position !== 'GK')
}

describe('结算内核战术体系互克（PES simV2 与 FAST 双路径）', () => {
  it.each([true, false])('simV2=%s: 三元互克方向正确（防反>高位、高位>控球、控球>防反）且中性/旧规则零偏移', (simV2) => {
    const evalTriple = (homeStyle: StyleId, awayStyle: StyleId, legacy = false) => {
      const { kernel, home, away } = makeEngine(homeStyle, awayStyle, { simV2, legacy, homeForm: '4-4-2', awayForm: '4-4-2' })
      // 固定所有球员位置确保纯几何完全一致，只测战术指令对概率的方向效应
      const ho = outfieldOf(home)
      const ao = outfieldOf(away)
      for (let i = 0; i < ho.length; i++) placePlayer(ho[i], 30 + (i % 3) * 10, 12 + Math.floor(i / 3) * 14)
      for (let i = 0; i < ao.length; i++) placePlayer(ao[i], 65 + (i % 3) * 8, 12 + Math.floor(i / 3) * 14)
      const passer = ho[4]
      const receiver = ho[8]
      const defender = ao[2]
      const blocker = ao[1]
      placePlayer(passer, 52, GOAL_Y)
      placePlayer(receiver, 78, GOAL_Y + 4)
      placePlayer(defender, 54, GOAL_Y + 1)
      placePlayer(blocker, 89, GOAL_Y + 0.8)

      const progPass = kernel.passModel(passer, receiver, 'long', away, { x: 52, y: GOAL_Y }, { x: 78, y: GOAL_Y + 4 }, false)
      const shortPass = kernel.passModel(passer, receiver, 'short', away, { x: 52, y: GOAL_Y }, { x: 64, y: GOAL_Y + 2 }, false)
      const drib = kernel.dribbleModel(passer, defender, true, false)
      placePlayer(passer, 82, GOAL_Y)
      placePlayer(defender, 85, GOAL_Y + 1.5)
      const boxShot = kernel.shotModel(passer, home, away, { point: { x: 82, y: GOAL_Y }, header: false, penalty: false, freeKick: false }, false)
      return { progPass, shortPass, drib, boxShot }
    }

    // 1) 防反 > 高位压迫，高位强攻低位受阻
    const cntVsPress = evalTriple('directCounter', 'highPress')
    const pressVsCnt = evalTriple('highPress', 'directCounter')
    const neutral = evalTriple('blank', 'blank')
    expect(cntVsPress.progPass.p).toBeGreaterThan(neutral.progPass.p)
    expect(cntVsPress.drib.p).toBeGreaterThan(neutral.drib.p)
    expect(cntVsPress.boxShot.pGoal).toBeGreaterThan(neutral.boxShot.pGoal)
    expect(cntVsPress.boxShot.block).toBeLessThan(neutral.boxShot.block)
    expect(pressVsCnt.shortPass.p).toBeLessThan(neutral.shortPass.p)
    expect(pressVsCnt.drib.p).toBeLessThan(neutral.drib.p)
    expect(pressVsCnt.boxShot.pGoal).toBeLessThan(neutral.boxShot.pGoal)
    expect(pressVsCnt.boxShot.block).toBeGreaterThan(neutral.boxShot.block)

    // 2) 高位压迫 > 控制球权（扰乱慢速短传出球并提升高位转换威胁）
    const ctrlVsPress = evalTriple('control', 'highPress')
    const pressVsCtrl = evalTriple('highPress', 'control')
    expect(ctrlVsPress.shortPass.p).toBeLessThan(neutral.shortPass.p)
    expect(ctrlVsPress.drib.p).toBeLessThan(neutral.drib.p)
    expect(pressVsCtrl.boxShot.pGoal).toBeGreaterThan(neutral.boxShot.pGoal)

    // 3) 控制球权 > 低位防反（含弧顶 18m / dist<=22m 渗透加成；纯中路窄攻 verticalTiki 衰减）
    const ctrlVsCnt = evalTriple('control', 'directCounter')
    const vtikiVsCnt = evalTriple('verticalTiki', 'directCounter')
    const cntVsCtrl = evalTriple('directCounter', 'control')
    expect(ctrlVsCnt.shortPass.p).toBeGreaterThan(neutral.shortPass.p)
    expect(ctrlVsCnt.boxShot.pGoal).toBeGreaterThan(neutral.boxShot.pGoal)
    expect(ctrlVsCnt.boxShot.pGoal).toBeGreaterThan(vtikiVsCnt.boxShot.pGoal)
    expect(cntVsCtrl.progPass.p).toBeLessThan(neutral.progPass.p)

    // 4) 中性对手与旧规则完全零偏移
    const vsNeutral = evalTriple('directCounter', 'blank')
    expect(vsNeutral.progPass.p).toBeCloseTo(neutral.progPass.p, 10)
    expect(vsNeutral.drib.p).toBeCloseTo(neutral.drib.p, 10)
    expect(vsNeutral.boxShot.pGoal).toBeCloseTo(neutral.boxShot.pGoal, 10)

    const legacyCnt = evalTriple('directCounter', 'highPress', true)
    const legacyNeu = evalTriple('blank', 'blank', true)
    expect(legacyCnt.progPass.p).toBeCloseTo(legacyNeu.progPass.p, 10)
    expect(legacyCnt.drib.p).toBeCloseTo(legacyNeu.drib.p, 10)
    expect(legacyCnt.boxShot.pGoal).toBeCloseTo(legacyNeu.boxShot.pGoal, 10)
  })

  it('双翼齐飞（wingPlay）对窄防传中/边路突破占优，而对非窄防中性队无额外加成', () => {
    const evalWing = (awayStyle: StyleId) => {
      const { kernel, home, away } = makeEngine('wingPlay', awayStyle, { simV2: true, homeForm: '3-5-2', awayForm: '4-1-2-1-2' })
      const ho = outfieldOf(home)
      const ao = outfieldOf(away)
      for (let i = 0; i < ho.length; i++) placePlayer(ho[i], 45, 34)
      for (let i = 0; i < ao.length; i++) placePlayer(ao[i], 60, 34)
      const winger = ho[5]
      const striker = ho[8]
      const def = ao[3]
      placePlayer(winger, 78, 8)
      placePlayer(striker, 90, GOAL_Y)
      placePlayer(def, 80, 9)
      const cross = kernel.passModel(winger, striker, 'cross', away, { x: 78, y: 8 }, { x: 90, y: GOAL_Y }, false)
      const wingDrib = kernel.dribbleModel(winger, def, true, false)
      const header = kernel.shotModel(striker, home, away, { point: { x: 90, y: GOAL_Y }, header: true, penalty: false, freeKick: false, wingDelivery: true }, false)
      return { cross, wingDrib, header }
    }
    const vsNarrow = evalWing('verticalTiki')
    const vsBlank = evalWing('blank')
    expect(vsNarrow.cross.p).toBeGreaterThan(vsBlank.cross.p)
    expect(vsNarrow.wingDrib.p).toBeGreaterThan(vsBlank.wingDrib.p)
    expect(vsNarrow.header.pGoal).toBeGreaterThan(vsBlank.header.pGoal)
  })
})

describe('高弧度越顶长传物理与 PES 低位防反线路识别', () => {
  it('findLineInterceptors: >=30m 长传跳过中段飞行弧线（0.26<t<0.74）的中场拦截者，短传/直塞与起落段正常拦截', () => {
    const { kernel, away } = makeEngine('directCounter', 'highPress', { simV2: false })
    const ao = outfieldOf(away)
    for (const p of ao) placePlayer(p, 5, 5)
    // 中段（t=0.50）拦截者：长传越顶不可拦，直塞/短传可拦
    placePlayer(ao[0], 50, GOAL_Y)
    const from = { x: 30, y: GOAL_Y }
    const to = { x: 70, y: GOAL_Y } // 40m >= 30m
    expect(kernel.findLineInterceptors(away, from, to, 'long')).toHaveLength(0)
    expect(kernel.findLineInterceptors(away, from, to, 'through').length).toBeGreaterThan(0)
    expect(kernel.findLineInterceptors(away, from, to, 'short').length).toBeGreaterThan(0)

    // 落点段（t=0.85）拦截者：即使长传也必须能拦到
    placePlayer(ao[1], 64, GOAL_Y)
    expect(kernel.findLineInterceptors(away, from, to, 'long').map((x) => x.player.id)).toContain(ao[1].id)

    // 旧规则保持 2D 线段拦截兼容
    const legacy = makeEngine('directCounter', 'highPress', { simV2: false, legacy: true })
    for (const p of outfieldOf(legacy.away)) placePlayer(p, 5, 5)
    placePlayer(outfieldOf(legacy.away)[0], 50, GOAL_Y)
    expect(legacy.kernel.findLineInterceptors(legacy.away, from, to, 'long').length).toBeGreaterThan(0)
  })

  it('PES passValue: 低位防反后场 35m 越顶长传不被中场防守人按地面净空误判挡死，高位压迫不触发该分支', () => {
    const scoreLong = (homeStyle: StyleId) => {
      const game = new PesGame({
        seed: 7,
        home: makeTeam('5-3-2', homeStyle, 'H'),
        away: makeTeam('4-3-3', 'highPress', 'A'),
        durationSeconds: 900,
        offside: true,
        noInjuries: true,
        now: 0,
      })
      const m = game.match
      const h = m.teams[0]
      const a = m.teams[1]
      const dir = h.dir
      for (const p of a.players) if (p.slot !== 0) p.pos = { x: 25 * dir, y: 25 }
      const cb = h.players[2]
      const st = h.players[10]
      cb.pos = { x: -24 * dir, y: 0 }
      st.pos = { x: 14 * dir, y: 0 } // 38m 向前长传
      // 中场线正中站一名对手（t = 0.50），地面净空为 0，但高球弧线越顶无遮挡
      a.players[6].pos = { x: -5 * dir, y: 0 }
      // 对方防线后置保证接球人不越位
      a.players[2].pos = { x: 20 * dir, y: 8 }
      a.players[3].pos = { x: 20 * dir, y: -8 }
      m.ball.owner = cb.pid
      m.ball.x = cb.pos.x
      m.ball.y = cb.pos.y
      const internals = m as unknown as {
        passValue(p: PesPlayer, mate: PesPlayer, press: number, opps: PesPlayer[], shot: number | null, finish: null): number
        passKind(p: PesPlayer, mate: PesPlayer): string
      }
      return {
        kind: internals.passKind(cb, st),
        score: internals.passValue(cb, st, 0.2, a.players, 0, null),
      }
    }

    const lowCounter = scoreLong('directCounter')
    const highPress = scoreLong('highPress')
    expect(lowCounter.kind).toBe('long')
    // 低位防反识破中场越顶净空，长传评分显著高于地面被挡死的高位压迫
    expect(lowCounter.score).toBeGreaterThan(highPress.score + 0.35)
  })
})

describe('FAST FIFA Law 11 出脚瞬间越位（offsideAtRelease）', () => {
  it('直塞球出脚时接球人不越位、随后越过防线不再误吹越位；出脚时已越位仍正确吹罚', () => {
    const setup = (receiverX: number) => {
      const eng = new MatchEngine({
        seed: 77,
        home: makeTeam('5-3-2', 'directCounter', 'H'),
        away: makeTeam('4-3-3', 'highPress', 'A'),
        durationSeconds: 900,
        offside: true,
        noInjuries: true,
        now: 0,
        rulesVersion: 2,
        rebalanceV2: true,
      })
      const raw = eng as unknown as {
        state: { teams: [MatchTeamState, MatchTeamState] }
        isOffside(receiver: MatchPlayerState, opp: MatchTeamState, side: 'home' | 'away', refX?: number, tol?: number): boolean
        resolvePass(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: unknown, live?: { receiveAt: number; offsideAtRelease?: boolean }): { kind: string; text: string } | null
      }
      const home = raw.state.teams[0]
      const away = raw.state.teams[1]
      for (const p of outfieldOf(home)) placePlayer(p, 40, 20)
      for (const p of outfieldOf(away)) placePlayer(p, 58, 20)
      const gk = away.players.find((p) => p.position === 'GK')!
      placePlayer(gk, 96, GOAL_Y)
      const lastDef = outfieldOf(away)[0]
      placePlayer(lastDef, 66, GOAL_Y + 4)
      const passer = outfieldOf(home)[5]
      const striker = outfieldOf(home)[8]
      placePlayer(passer, 52, GOAL_Y)
      placePlayer(striker, receiverX, GOAL_Y)
      const offsideAtRelease = raw.isOffside(striker, away, 'home', undefined, 0.2)
      // 模拟球飞行期间（moveAll 之后）前锋反越位插到最后一名后卫身后 6m
      placePlayer(striker, 72, GOAL_Y)
      const entry = raw.resolvePass(
        home,
        away,
        passer,
        { kind: 'pass', type: 'through', targetId: striker.id, point: { x: 72, y: GOAL_Y }, q: 0.9 },
        { receiveAt: 10, offsideAtRelease },
      )
      return { offsideAtRelease, entry }
    }

    const onside = setup(65.5) // 出脚时在最后一名后卫（x=66）身前 0.5m
    expect(onside.offsideAtRelease).toBe(false)
    expect(onside.entry?.text ?? '').not.toContain('越位')

    const offside = setup(68.5) // 出脚时已越过最后一名后卫 2.5m
    expect(offside.offsideAtRelease).toBe(true)
    expect(offside.entry?.text ?? '').toContain('越位')
  })
})
