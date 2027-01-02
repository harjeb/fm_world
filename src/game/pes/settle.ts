/**
 * 接触点结算（docs/pes2d-migration-plan.md 阶段 3，路线 C）：把 pes2d 物理比赛里每个接触点的成败，
 * 交给现有引擎的概率模型（`SettlementKernel`，阶段 1 抽出来的）按球员真实属性裁决。
 *
 * 这个模型同时是**游戏层的状态**：它持有一份 `MatchState`（现有引擎的比赛状态类型），里面有 14 个球员的
 * 属性、技能、特性、体力、黄牌、伤病，以及按事件流累计出来的球员 / 球队统计。内核要的 `MatchPlayerState`
 * 坐标、体力在每次结算前从物理比赛同步过来（物理米 → 现有引擎的 100×64 单位，下半场两队换边时旋转 180°，
 * 保证主队永远朝 +x 进攻）。
 *
 * 统计**只从事件流推出来**（`onEvent`）：每个事件对应的数字就是同一份数据，不会出现“事件说进球、统计没有”。
 * 只有跑动、触球、体力、控球这类物理量在 `finalize` 时从物理比赛里取。
 */
import { starTraitOf } from '../data/star-traits.ts'
import { derivedRng } from '../rng.ts'
import { prepareMatchInjuries } from '../injury.ts'
import { commentLog } from '../match/commentary.ts'
import { shotPositionText, shotTargetText } from '../match/shooting.ts'
import { recordStyleImprintAction } from '../style-imprint.ts'
import { satisfactionVariance } from '../satisfaction-effects.ts'
import * as play from '../match/imprint-play.ts'
import { dirOf, inBox, progressOf } from '../match/pitch.ts'
import { halfTurnAt, halfTurnReceiveBonus, shortPassAfterReception } from '../match/style-imprint-actions.ts'
import { recordChance, recordChanceGoal, recordClaim, recordConceded, recordKeeperShoutXg, recordSave, recordShot, recordTackleAttempt } from '../match/performance.ts'
import { MatchRatings } from '../match/ratings.ts'
import { reserveStaminaDrainScale } from '../match/tactical-counters.ts'
import type { InjuryContactKind } from '../match/injury-skills.ts'
import { SettlementKernel, pickByWeight, totalWeight } from '../match/resolution.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH, buildMatchTeam, skillTierMultiplier } from '../match/team.ts'
import { ensureUniqueMatchNumbers } from '../shirt-numbers.ts'
import { clamp, distanceToSegment, goalXOf } from '../match/pitch.ts'
import { legendMultiplier } from '../legend-bonus.ts'
import type { GameState, GoalDetail, MatchLogEntry, MatchTeamStats, SkillId } from '../types.ts'
import type { MatchPlayerState, MatchSide, MatchState, MatchTeamInput, MatchTeamState } from '../match/types.ts'
import type { ContactModel, DuelVerdict, FoulVerdict, PassKind, PassVerdict, ShotRequest, ShotVerdict } from './contact.ts'
import type { PesMatch } from './sim.ts'
import type { BallMeta, PesEvent, PesPlayer, TeamIndex, Vec2 } from './spec.ts'

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/**
 * 接触频率换算（阶段 4 校准）。现有引擎一场约 100 次传球、几十次回合动作；pes2d 一场约 350 次传球、
 * 三百多次近身纠缠，所以按“每次接触”结算的风险要打折，整场累计才和现有引擎相当。
 */
export interface SettlementTuning {
  /** 每次上抢承担的失败风险占现有引擎一次盘带对抗的比例（断球、球滚向一旁） */
  duelRate: number
  /** 同上，犯规这一项（现有引擎一场 8 次左右犯规，其中一半来自战术犯规） */
  duelFoulRate: number
  /** 战术犯规：出球前被贴身防守时的犯规概率折扣 */
  tacticalFoulRate: number
  /** 抢断 / 犯规接触后的伤病概率折扣，独立于对抗和犯规频率。 */
  injuryRate: number
}

export const DEFAULT_TUNING: SettlementTuning = { duelRate: 0.35, duelFoulRate: 0.18, tacticalFoulRate: 0.2, injuryRate: 0.25 }
const sideOf = (ti: TeamIndex | number): MatchSide => (ti === 0 ? 'home' : 'away')

export const emptyTeamStats = (): MatchTeamStats => ({
  possession: 0, passes: 0, passesCompleted: 0, shots: 0, shotsOnTarget: 0, goals: 0, interceptions: 0, tackles: 0,
  fouls: 0, corners: 0, xg: 0, distance: 0, yellowCards: 0, redCards: 0,
})

export interface PesSettlementInit {
  seed: number
  home: MatchTeamInput
  away: MatchTeamInput
  knockout: boolean
  durationSeconds: number
  /** 越位规则（现有引擎的开关，后台比赛不判越位） */
  offside: boolean
  /** 赛前的伤病，球员带伤上场（`prepareMatchInjuries`） */
  injuries?: GameState['injuries']
  /** 挑战赛：不生成新的伤病。 */
  noInjuries?: boolean
  now?: number
  tuning?: Partial<SettlementTuning>
}

/** 模型自己的、不属于 MatchState 的状态。 */
interface Extra {
  knockout: boolean
  offside: boolean
  tuning: SettlementTuning
  /** 最近一次成功传球（助攻用）：传球人 pid 和时间 */
  lastPass: { passer: number; t: number } | null
  /** 单独追踪创造机会，防止复用助攻状态导致反弹射门重复计数。旧存档缺省表示不完整。 */
  keyPass?: { passer: number; receiver: number; t: number; cross: boolean; wingDelivery?: true } | null
  /** 最近一脚射门的细节（进球战报用） */
  lastShot: { pid: number; t: number; xg: number; /** 这脚射门已经写进文字直播 */ logged: boolean; meta: Record<string, number | string | boolean>; keyPasser?: number; keeperXgRecorded?: boolean } | null
  /** 新战术实验快照保存已触发的单场一次体力技能，旧快照保持原结构。 */
  secondWindUsed?: number[]
  /** 每个 pid 上场 / 离场的模拟时刻（算出场分钟；没有 left 表示踢到终场） */
  joined: Record<number, number>
  left: Record<number, number>
}

export interface PesSettlementJSON {
  game: MatchState
  extra: Extra
}

/** 战术滑杆之外，游戏层需要的比赛状态（对应现有 MatchEngine 构造函数里建的那一份）。 */
export function createGameState(init: PesSettlementInit): MatchState {
  const home = buildMatchTeam(init.home, 'home')
  const away = buildMatchTeam(init.away, 'away')
  const state: MatchState = {
    seed: init.seed,
    rulesVersion: 4,
    step: 0,
    clock: 0,
    durationSeconds: init.durationSeconds,
    half: 1,
    phase: 'open',
    score: { home: 0, away: 0 },
    teams: [home, away],
    ball: { x: PITCH_LENGTH / 2, y: GOAL_Y, ownerId: null, justReceived: false },
    possession: null,
    pendingSetPiece: null,
    finished: false,
    offside: init.offside,
    shootout: null,
    log: [],
    commentary: [],
    stats: { home: emptyTeamStats(), away: emptyTeamStats() },
    failures: {
      unrecognized: { count: 0, examples: [] },
      misjudged: { count: 0, examples: [] },
      position_timing: { count: 0, examples: [] },
      execution: { count: 0, examples: [] },
    },
    playerFailures: {},
    skillStats: [],
    decisionStats: { recognized: 0, missed: 0, choices: {} },
    instructions: [],
    decisionRng: { state: '0', inc: '1' },
    resultRng: { state: '0', inc: '1' },
    lastGoalBy: null,
    ...(init.noInjuries ? { noInjuries: true } : {}),
  }
  for (const team of state.teams) {
    // 存档要能 JSON 往返且同队不可重复号码：修复无效/NaN/多 0 号残留为 1–99 唯一号码。
    ensureUniqueMatchNumbers([...team.players, ...team.bench])
    for (const player of [...team.players, ...team.bench]) {
      for (const skillId of player.skills) {
        state.skillStats.push({ skillId, playerId: player.id, side: player.side, name: player.name, conditions: 0, applied: 0 })
      }
    }
  }
  if (init.injuries) prepareMatchInjuries(state, init.injuries, init.now ?? Date.now())
  return state
}

export class PesSettlement implements ContactModel {
  game: MatchState
  private extra: Extra
  private ratings: MatchRatings
  private kernel: SettlementKernel
  /** pid → 游戏球员 */
  private mp: MatchPlayerState[] = []
  /** 游戏球员 id → pid（只含场上的人） */
  private pidById = new Map<string, number>()
  private staminaMeta: (null | { skillsRef: readonly SkillId[]; tiersRef: MatchPlayerState['skillTiers']; base: number; secondHalfMul: number; hasAntiPress: boolean })[] = []
  private secondWindUsed = new Set<number>()
  private saveTacticalState = false
  private simV2 = false
  private normalShotGoalBase: number | undefined
  private rebalanceV2 = false
  private brawlGoalScale: number | undefined
  private brawlLongShotBoost = false
  readonly tracksStyleImprintReceptions: boolean

  constructor(source: PesSettlementInit | PesSettlementJSON) {
    if ('game' in source) {
      const copy = structuredClone(source)
      this.game = copy.game
      this.extra = copy.extra
      this.secondWindUsed = new Set(copy.extra.secondWindUsed ?? [])
      // 旧的进行中比赛没有伤病折扣，续跑仍用原概率；新比赛才采用新的校准值。
      this.extra.tuning.injuryRate ??= 1
    } else {
      this.game = createGameState(source)
      this.extra = { knockout: source.knockout, offside: source.offside, tuning: { ...DEFAULT_TUNING, ...source.tuning }, lastPass: null, keyPass: null, lastShot: null, joined: {}, left: {} }
    }
    this.tracksStyleImprintReceptions = this.game.teams.some(team => [...team.players, ...team.bench].some(player => !!player.styleImprint))
    this.ratings = new MatchRatings(() => this.game, () => this.game.durationSeconds)
    const self = this
    this.kernel = new SettlementKernel(this.ratings, {
      markSkill: (player, skillId, condition, applied) => this.markSkill(player, skillId, condition, applied),
      legacyRules: false,
      get simV2() { return self.simV2 },
      get normalShotGoalBase() { return self.normalShotGoalBase },
      get rebalanceV2() { return self.rebalanceV2 },
      get environment() { return self.game.environment },
      get brawlGoalScale() { return self.brawlGoalScale },
      get brawlLongShotBoost() { return self.brawlLongShotBoost },
      satisfactionVariance: (player, action) => satisfactionVariance(self.game.seed, player, action, self.game.step),
      positionComplexOf: (side) => self.game.teams[side === 'home' ? 0 : 1].positionComplex,
    })
  }

  get knockout(): boolean {
    return this.extra.knockout
  }

  get offside(): boolean {
    return this.extra.offside
  }

  get recordsTackleAttempts(): boolean {
    return this.extra.keyPass !== undefined
  }

  toJSON(): PesSettlementJSON {
    const extra = this.saveTacticalState ? { ...this.extra, secondWindUsed: [...this.secondWindUsed].sort((a, b) => a - b) } : this.extra
    return structuredClone({ game: this.game, extra })
  }

  /** 内核（给点球大战等游戏层逻辑用）。 */
  get settlementKernel(): SettlementKernel {
    return this.kernel
  }

  private cacheStaminaMeta(pid: number, mp: MatchPlayerState): void {
    if (!mp.skills.length) {
      this.staminaMeta[pid] = null
      return
    }
    let base = 1
    if (mp.skills.includes('iron_lung')) {
      const tierMul = skillTierMultiplier(mp, 'iron_lung')
      const cut = 0.05 + (tierMul - 1) * 0.25
      base *= Math.max(0.5, 1 - cut)
    }
    if (this.rebalanceV2 && mp.skills.includes('injury_prevention')) {
      const tierMul = skillTierMultiplier(mp, 'injury_prevention')
      base *= Math.max(0.85, 1 - 0.04 * tierMul)
    }
    let secondHalfMul = 1
    if (mp.skills.includes('lg_second_half_legs')) {
      const cut = Math.min(0.4, 0.15 * legendMultiplier(mp, 'lg_second_half_legs'))
      secondHalfMul = 1 - cut
    }
    const hasAntiPress = mp.skills.includes('sh_aux_r_anti_press_aura')
    this.staminaMeta[pid] = { skillsRef: mp.skills, tiersRef: mp.skillTiers, base, secondHalfMul, hasAntiPress }
  }

  attach(m: PesMatch): void {
    this.saveTacticalState = m.usesTacticalMechanics
    this.simV2 = !!m.rules.simV2
    this.normalShotGoalBase = m.rules.normalShotGoalBase
    this.rebalanceV2 = !!m.rules.rebalanceV2
    this.brawlGoalScale = m.spec.GOAL_HALF > 3.8 ? (m.spec.GOAL_HALF * m.spec.GOAL_H) / (3.66 * 2.44) : undefined
    this.brawlLongShotBoost = !!m.rules.longShotBoost
    if (this.rebalanceV2) this.game.rebalanceV2 = true
    const byId = new Map<string, MatchPlayerState>()
    for (const team of this.game.teams) for (const player of [...team.players, ...team.bench]) byId.set(player.id, player)
    this.mp = []
    this.staminaMeta = []
    this.pidById.clear()
    for (const q of m.players) {
      const player = byId.get(q.ref)
      if (!player) throw new Error(`游戏层找不到球员 ${q.ref}`)
      this.mp[q.pid] = player
      this.cacheStaminaMeta(q.pid, player)
    }
    for (const t of m.teams) for (const q of t.players) this.pidById.set(q.ref, q.pid)
  }

  /** 物理球员 ↔ 游戏球员的对应关系（换人后更新）。 */
  bind(pid: number, player: MatchPlayerState): void {
    this.mp[pid] = player
    this.cacheStaminaMeta(pid, player)
    this.pidById.set(player.id, pid)
  }

  unbind(player: MatchPlayerState): void {
    this.pidById.delete(player.id)
  }

  /** 场上某个游戏球员对应的 pid；不在场上为 -1。 */
  pidFor(id: string): number {
    return this.pidById.get(id) ?? -1
  }

  gamePlayer(pid: number): MatchPlayerState {
    return this.mp[pid]
  }

  /** 比赛开始时每个首发的上场时刻记为 0。 */
  markStarters(m: PesMatch): void {
    for (const q of m.players) this.extra.joined[q.pid] = 0
  }

  markJoined(pid: number, t: number): void {
    this.extra.joined[pid] = t
  }

  markLeft(pid: number, t: number): void {
    this.extra.left[pid] = t
  }

  private markSkill(player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean): void {
    if (!player.skills.includes(skillId)) return
    const stat = this.game.skillStats.find((entry) => entry.playerId === player.id && entry.skillId === skillId && entry.side === player.side)
    if (!stat) return
    if (condition) stat.conditions++
    if (applied) stat.applied++
  }

  /* ---------- 物理 → 游戏单位 ---------- */
  private toGame(m: PesMatch, v: Vec2): Vec2 {
    const P = m.spec
    const flip = m.teams[0].dir < 0
    return { x: ((flip ? -v.x : v.x) + P.HL) * (PITCH_LENGTH / P.L), y: ((flip ? -v.y : v.y) + P.HW) * (PITCH_WIDTH / P.W) }
  }

  /** 每次结算前：同步时钟、比分、球员坐标和体力，并让“步”加一（特性的随机判定按步派生）。 */
  private begin(m: PesMatch): void {
    const g = this.game
    g.step++
    g.clock = m.time
    g.half = m.half
    g.score.home = m.teams[0].score
    g.score.away = m.teams[1].score
    for (const t of m.teams) {
      for (const q of t.players) {
        const player = this.mp[q.pid]
        const at = this.toGame(m, q.pos)
        player.x = at.x
        player.y = at.y
        if (player.skills.includes('lg_second_win') && !this.secondWindUsed.has(q.pid) && q.stamina < 0.4) {
          q.stamina = Math.min(1, q.stamina + (12 * legendMultiplier(player, 'lg_second_win')) / Math.max(1, player.maxStamina))
          this.secondWindUsed.add(q.pid)
          this.markSkill(player, 'lg_second_win', true, true)
        }
        player.stamina = q.stamina * player.maxStamina
      }
    }
  }

  private teamOf(ti: TeamIndex | number): MatchTeamState {
    return this.game.teams[ti]
  }

  private pidOf(player: MatchPlayerState): number {
    const pid = this.pidById.get(player.id)
    if (pid === undefined) throw new Error(`球员 ${player.id} 不在场上`)
    return pid
  }

  /** 只含给定球员的球队视图（不改原球队）：让内核在“局部人群”里结算争顶、二点球。 */
  private view(team: MatchTeamState, pids: number[]): MatchTeamState {
    return { ...team, players: pids.map((pid) => this.mp[pid]) }
  }

  private now(m: PesMatch){return m.time*900/this.game.durationSeconds}
  imprintMove(m:PesMatch,p:PesPlayer){
    const q=this.mp[p.pid],id=q?.styleImprint?.id
    if(m.ball.restartStart || m.ball.frozen){if(q?.imprintRun)delete q.imprintRun; return 0}
    if(!play.tracksMovement(id)) return 0
    const pos=this.toGame(m,p.pos),target=this.toGame(m,p.target),o=m.players[m.ball.owner],f=m.ball.meta
    const owner=o && !m.ball.frozen?{...this.toGame(m,o.pos),id:this.mp[o.pid].id,side:this.mp[o.pid].side}:undefined
    const line=id==='drop-and-release'?m.teams[1-p.ti].players.map(v=>this.toGame(m,v.pos).x).sort((a,b)=>(b-a)*dirOf(q.side))[1]:0
    return play.movement(q,pos,target,owner,this.now(m),p.mode==='carry' && p.urgency>=0.8 && (p.vel.x*m.teams[p.ti].dir)>Math.abs(p.vel.y),p.mode==='run' || (id==='overlap-outside' && p.mode==='support'),line,f?.icpt===p.pid && p.mode==='press'?f.chaseKey:undefined,id==='blindside-arrival'?m.teams[p.ti].players.some(other=>(other.pos.x-p.pos.x)*m.teams[p.ti].dir>0):undefined)
  }
  private backToGoal(m:PesMatch,p:PesPlayer,f:BallMeta){return !f.setPiece && f.type==='pass' && m.players[f.from]?.ti===p.ti && f.intended===p.pid && play.active(this.mp[p.pid],'layoff-wall') && progressOf(this.mp[p.pid].side,this.toGame(m,p.pos).x)>=2/3 && p.facing.x*m.teams[p.ti].dir<0}
  imprintClaim(m:PesMatch,p:PesPlayer,f:BallMeta,contested:boolean){
    const q=this.mp[p.pid], from=this.mp[f.from], at=this.toGame(m,p.pos)
    delete m.ball.imprintWindow
    if(f.setPiece || !from || f.offside && f.intended===p.pid)return
    if(f.rebound && p.pid!==f.rebound.shooter && m.players[f.rebound.shooter]?.ti===p.ti) m.ball.imprintWindow=play.windowFor(q,'box-rebound',f.rebound.at)
    if (contested && (f.type === 'blocked' && f.deflected !== false || f.type === 'clear')) play.count(q, 'second-contact')
    if(f.chaseKey && f.icpt===p.pid && q.imprintRun?.owner===f.chaseKey) play.count(q,'chase-behind')
    if(f.type==='pass' && from.side===q.side && f.intended===p.pid && f.result==='ok'){
      play.completeDelivery(from,q,f.delivery,at)
      if (play.receiveRun(q, from, f.delivery, at, f.runTrace))
        m.ball.imprintWindow = play.windowFor(q, 'drop-and-release', this.now(m))
      if (this.backToGoal(m, p, f)) m.ball.imprintWindow = play.windowFor(q, 'layoff-wall', this.now(m))
    }
  }
  /* ---------- 传球 ---------- */
  pass(m: PesMatch, passer: PesPlayer, receiver: PesPlayer, aim: Vec2, kind: PassKind, setPiece = false, ground=true): PassVerdict {
    this.begin(m)
    const carrier = this.mp[passer.pid]
    const target = this.mp[receiver.pid]
    const opp = this.teamOf(1 - passer.ti)
    const to = this.toGame(m, aim)
    if (setPiece) {
      // 任意球传中：成功率走 freeKickDeliveryChance；没传好由离落点最近的防守者解围
      const p = this.kernel.freeKickDeliveryChance(carrier, to)
      if (m.rng.float() < p) return { result: 'ok', interceptor: -1, p }
      const clearer = this.nearestOpponent(m, passer.ti, aim)
      return clearer ? { result: 'icpt', interceptor: clearer.pid, p } : { result: 'miss', interceptor: -1, p }
    }
    const reception = m.ball.halfTurnReception
    const outlet = kind === 'short' && reception?.pid === passer.pid && m.ball.owner === passer.pid
      ? shortPassAfterReception(carrier, reception.receivedAt, m.time, this.game.durationSeconds) : undefined
    let d =
      !m.ball.restartStart && (!!carrier.styleImprint || !!target.styleImprint)
        ? play.delivery(
            carrier,
            target,
            carrier,
            to,
            kind,
            ground && kind !== 'cross',
            receiver.vel.x * m.teams[receiver.ti].dir > 0,
            this.now(m),
            m.ball.owner === passer.pid ? m.ball.imprintWindow : undefined,
          )
        : undefined
    if (kind === 'cross' && !m.ball.restartStart) d = play.crossRunners(this.teamOf(passer.ti).players, carrier, carrier, d)
    const bonus = d?.passer ? play.rating(carrier) : 0
    const model = this.kernel.passModel(carrier, target, kind, opp, carrier, to, true, { passingBonus: bonus || outlet?.passingBonus, visionBonus:d?.passer==='final-through' && bonus?2:0 })
    // 物理比赛里接球人是跑向落点的：用落点当他的位置算偏离，不扣“落点离接球人太远”的惩罚
    const odds = this.kernel.passOdds(model, kind, to, to)
    const roll = m.rng.float()
    if (roll < odds.p)
      return {
        result: 'ok',
        interceptor: -1,
        p: odds.p,
        ...(d ? { delivery: d, ...(d.runner && target.imprintRun ? { runTrace: { ...target.imprintRun } } : {}) } : {}),
        ...(outlet?.oneTouchLink ? { oneTouchLink: true } : {}),
      }
    if (roll < odds.p + odds.intercepted) {
      return model.interceptor
        ? { result:'icpt', interceptor:this.pidOf(model.interceptor), p:odds.p,...(kind==='through' && play.active(model.interceptor,'chase-behind') && (to.x-carrier.x)*dirOf(carrier.side)>0 && opp.players.filter(q=>q.onPitch && (q.x-to.x)*dirOf(carrier.side)>0).length<2 ? {chaseKey:String(m.time)}:{}) }
        : { result: 'miss', interceptor: -1, p: odds.p }
    }
    if (roll < odds.p + odds.intercepted + odds.out) return { result: 'out', interceptor: -1, p: odds.p }
    return { result: 'miss', interceptor: -1, p: odds.p }
  }

  private isLiveGroundReception(m: PesMatch, player: PesPlayer, flight: BallMeta): boolean {
    return flight.type === 'pass' && !flight.loft && !flight.cross && !flight.setPiece && flight.result !== 'icpt'
      && flight.from !== player.pid && m.players[flight.from]?.ti === player.ti
  }

  private halfTurnReceiver(m: PesMatch, player: PesPlayer, flight: BallMeta): MatchPlayerState | undefined {
    const receiver = this.mp[player.pid]
    if (receiver?.styleImprint?.id !== 'half-turn' || !this.isLiveGroundReception(m, player, flight)) return
    // 用结算层的统一 100×64 坐标，在真正到球时判断，而不是用出脚时的站位。
    const sx = PITCH_LENGTH / m.spec.L, sy = PITCH_WIDTH / m.spec.W
    return m.teams[1 - player.ti].players.some(q => halfTurnAt(receiver, Math.hypot((player.pos.x - q.pos.x) * sx, (player.pos.y - q.pos.y) * sy)))
      ? receiver : undefined
  }

  styleImprintReceiveReach(m: PesMatch, player: PesPlayer, flight: BallMeta): number {
    const receiver = this.halfTurnReceiver(m, player, flight)
    if (!receiver){
      const q = this.mp[player.pid],
        at = this.toGame(m, player.pos)
      const drop =
        flight.delivery?.runner === 'drop-and-release' &&
        flight.intended === player.pid &&
        flight.runTrace &&
        (flight.runTrace.x - at.x) * dirOf(q.side) >= 4
      return (drop || this.backToGoal(m,player,flight)) && play.rating(q) ? Math.min(0.008,1-player.ab.control)*0.45:0
    }
    const { firstTouch, composure } = halfTurnReceiveBonus(receiver.styleImprint!.xp)
    // 只改这次触球的控球范围；不再回头提高传出时的成功率。
    const control = clamp(player.ab.control + (0.4 * firstTouch + 0.1 * composure) / 100, 0, 1)
    return (control - player.ab.control) * 0.45
  }

  onStyleImprintBallClaim(m: PesMatch, player: PesPlayer, flight: BallMeta): boolean {
    if (flight.type === 'loose' && flight.touchlineLock) {
      const tackler = m.players[flight.from]
      if (tackler?.ti === player.ti && m.teams[player.ti].players.includes(tackler)) {
        recordStyleImprintAction(this.mp[tackler.pid].stats, 'touchline-lock')
      }
    }
    if (flight.type === 'pass' && flight.oneTouchLink && flight.result === 'ok' && flight.intended === player.pid) {
      const passer = m.players[flight.from]
      if (passer?.ti === player.ti && m.teams[player.ti].players.includes(passer)) recordStyleImprintAction(this.mp[passer.pid].stats, 'one-touch-link')
    }
    const receiver = this.mp[player.pid]
    if (receiver?.styleImprint?.id === 'one-touch-link') return receiver.position !== 'GK' && this.isLiveGroundReception(m, player, flight)
    const halfTurn = this.halfTurnReceiver(m, player, flight)
    if (!halfTurn) return false
    recordStyleImprintAction(halfTurn.stats, 'half-turn')
    return true
  }

  private nearestOpponent(m: PesMatch, ti: TeamIndex, point: Vec2): PesPlayer | null {
    let best: PesPlayer | null = null
    let bestD = Infinity
    for (const q of m.teams[1 - ti].players) {
      const d = Math.hypot(q.pos.x - point.x, q.pos.y - point.y)
      if (d < bestD) {
        bestD = d
        best = q
      }
    }
    return best
  }

  beatsOffside(m: PesMatch, receiver: PesPlayer): boolean {
    this.begin(m)
    const player = this.mp[receiver.pid]
    const runner = starTraitOf(player.traitId)
    return runner?.kind === 'onside' && this.ratings.traitRoll(player, 'onside', runner.chance)
  }

  /** simV2：定位球专家主罚优先权（保证任意球/角球技能与球星特性稳定触发）。 */
  setPiecePreference(_m: PesMatch, player: PesPlayer, mode: 'fk_shot' | 'fk_cross' | 'corner'): number {
    const mp = this.mp[player.pid]
    if (!mp) return 0
    const trait = starTraitOf(mp.traitId)
    if (mode === 'fk_shot') {
      let score = this.ratings.eff(mp, 'shooting') * 0.6 + this.ratings.eff(mp, 'composure') * 0.4
      if (trait?.kind === 'shot' && trait.scope === 'freeKick') score += 300
      if (mp.skills.includes('lg_knuckleball')) score += 260
      if (mp.skills.includes('sh_free_kick')) score += 220
      return score
    }
    let score = this.ratings.eff(mp, 'passing') * 0.7 + this.ratings.eff(mp, 'vision') * 0.3
    if (trait?.kind === 'pass' && trait.scope === 'freeKick') score += 300
    if (mp.skills.includes('lg_set_piece_iq')) score += 260
    if (mp.skills.includes('sh_dead_ball')) score += 220
    return score
  }

  /** simV2：直接任意球专家额外射程（电梯球 +6m、任意球大师/球星任意球特性 +3m）。 */
  freeKickExtraRange(_m: PesMatch, player: PesPlayer): number {
    const mp = this.mp[player.pid]
    if (!mp) return 0
    if (mp.skills.includes('lg_knuckleball')) return 6
    const trait = starTraitOf(mp.traitId)
    if (mp.skills.includes('sh_free_kick') || (trait?.kind === 'shot' && trait.scope === 'freeKick')) return 3
    return 0
  }

  /** simV2：跑动体能消耗倍率（铁肺全程降耗，下半场省力在下半场实时生效）。 */
  staminaDrainScale(m: PesMatch, player: PesPlayer): number {
    const mp = this.mp[player.pid]
    let meta = this.staminaMeta[player.pid]
    if (mp && (!meta || meta.skillsRef !== mp.skills || meta.tiersRef !== mp.skillTiers)) {
      this.cacheStaminaMeta(player.pid, mp)
      meta = this.staminaMeta[player.pid]
    }
    if (!meta) return 1
    let scale = meta.base
    if (meta.secondHalfMul !== 1 && (m.half >= 2 || m.time >= m.spec.HALF)) {
      scale *= meta.secondHalfMul
    }
    if (meta.hasAntiPress && mp) {
      scale *= reserveStaminaDrainScale(mp, this.teamOf(1 - player.ti))
    }
    return scale
  }

  /** simV2：一脚出球允许低压接球后跳过停顿立即出球。 */
  private confirmShotImprint(pid: number) {
    const shot=this.extra.lastShot, player=this.mp[pid]
    if(!shot || shot.pid!==pid || !shot.meta.shotImprint || player?.styleImprint?.id!==shot.meta.shotImprint) return
    play.count(player,player.styleImprint.id)
    delete shot.meta.shotImprint
  }

  quickRelease(_m: PesMatch, player: PesPlayer): boolean {
    const mp = this.mp[player.pid]
    return !!mp?.skills.includes('one_touch')
  }

  /* ---------- 射门 ---------- */
  private keyPassFor(m: PesMatch, pid: number, at: number) {
    const pass = this.extra.keyPass
    if (!pass || pass.receiver !== pid || pass.passer === pid || at < pass.t || at - pass.t > 8) return null
    if (this.mp[pass.passer]?.side !== this.mp[pid].side) return null
    const aerial = pass.cross && m.ball.meta?.cross === true && m.ball.meta.from === pass.passer
    return m.ball.lastTouch === pid || aerial ? pass : null
  }

  shot(m: PesMatch, shooter: PesPlayer, req: ShotRequest): ShotVerdict {
    this.begin(m)
    const player = this.mp[shooter.pid]
    const team = this.teamOf(shooter.ti)
    const opp = this.teamOf(1 - shooter.ti)
    const point = { x: player.x, y: player.y }
    const detailRng = derivedRng(this.game.seed, 'shot-detail', this.game.step)
    const s = this.kernel.shotSettlement(
      player,
      team,
      opp,
      {
        point,
        header: req.header,
        penalty: req.penalty,
        freeKick: req.freeKick,
        wingDelivery: !shooter.boxCarryCount && this.keyPassFor(m, shooter.pid, m.time)?.wingDelivery,
        imprint: {
          now: this.now(m),
          inside: play.insideShot(player, point, this.now(m)),
          window: m.ball.imprintWindow,
          near: !!m.ball.meta?.cross && !m.ball.meta.setPiece && play.nearPost(player, m.ball.meta.delivery, point),
        },
      },
      detailRng,
    )
    const roll = m.rng.float()
    const { raw } = s
    const result: ShotVerdict['result'] = roll < raw.goal ? 'goal' : roll < raw.goal + raw.save ? 'save' : roll < raw.goal + raw.save + raw.block ? 'block' : 'miss'
    let hold = false
    if (result === 'save') {
      const gk = this.kernel.teamGoalkeeper(opp)
      // 点球被扑出后球在门将手里；其余按抱球概率
      hold = req.penalty || !gk || m.rng.float() < this.kernel.keeperCatchChance(gk, player)
    }
    const sealAnglePid = s.model.sealAngleKeeperId ? this.pidById.get(s.model.sealAngleKeeperId) : undefined
    const wallPid = result === 'block' && s.model.wallId ? this.pidById.get(s.model.wallId) : undefined
    const chance = s.model.chance
    const meta: Record<string, number | string | boolean> = {
      chance: chance.type,
      ...(s.action ? { shotImprint: s.action } : {}),
      ...(wallPid === undefined ? {} : { wallPid }),
      ...(sealAnglePid === undefined ? {} : { sealAnglePid }),
      distance: round3(s.model.distance),
      angle: round3(chance.angle),
      pressure: round3(chance.pressure),
      blockers: chance.blockers,
      finish: round3(s.model.finishScore),
      gk: round3(s.model.gkScore),
      onTarget: round3(s.onTarget),
      goalGiven: round3(s.goalGiven),
      // 展示字段只保留三位小数；门将评分使用最终射门结算的完整精度。
      ...(m.rules.keeperOnTargetXg ? { keeperOnTargetXg: s.goalGiven } : {}),
      block: round3(raw.block),
      foot: s.foot ?? 'head',
      technique: s.technique,
      target: s.target,
      ox: Math.round(point.x * 10) / 10,
      oy: Math.round(point.y * 10) / 10,
    }
    return { result, blocker: result === 'block' ? (s.model.wallId ? this.pidById.get(s.model.wallId)! : this.blockerOf(m, shooter, point)) : -1, xg: raw.goal, hold, meta }
  }

  /** 一脚射门至多计一次门将预期失球；旧规则保留原射前 xG 口径。 */
  private keeperShotXg(m: PesMatch, time: number, shooterPid: number | undefined, result: 'goal' | 'save'): number {
    const shot = this.extra.lastShot
    if (!shot || time - shot.t > 8) return 0
    if (!m.rules.keeperOnTargetXg) return shot.xg
    if (time < shot.t || shot.keeperXgRecorded || shooterPid !== shot.pid || shot.meta.result !== result) return 0
    shot.keeperXgRecorded = true
    const conditional = shot.meta.keeperOnTargetXg
    // 非标准来源的旧事件可能没有条件概率，沿用原概率以兼容恢复。
    return typeof conditional === 'number' && Number.isFinite(conditional) && conditional >= 0 && conditional <= 1 ? conditional : shot.xg
  }

  /** 封堵者：射门线路上离线段最近的防守者（内核只给封堵分数，不给人）。 */
  private blockerOf(m: PesMatch, shooter: PesPlayer, from: Vec2): number {
    const target = { x: goalXOf(sideOf(shooter.ti)), y: GOAL_Y }
    let best = -1
    let bestD = Infinity
    for (const t of m.teams[1 - shooter.ti].players) {
      if (t.slot === 0) continue
      const at = this.mp[t.pid]
      const d = distanceToSegment(at, from, target)
      if (d < bestD) {
        bestD = d
        best = t.pid
      }
    }
    return best
  }

  /* ---------- 近身对抗 / 犯规 / 牌 / 伤病 ---------- */
  duel(m: PesMatch, defender: PesPlayer, carrier: PesPlayer): DuelVerdict {
    this.begin(m)
    const att = this.mp[carrier.pid]
    const def = this.mp[defender.pid]
    const model = this.kernel.dribbleModel(att, def, true)
    const odds = this.kernel.dribbleOdds(model, def, this.teamOf(defender.ti))
    // 现有引擎里一次盘带对抗对应一个回合动作（约 2.5 秒）；物理比赛里同一段纠缠会反复上抢（每次间隔约 0.9 秒），
    // 所以每次上抢只承担其中 DUEL_RATE 的失败风险，整段纠缠的累计风险才和现有引擎相当。
    const { duelRate, duelFoulRate } = this.extra.tuning
    const inDefBox = this.rebalanceV2 && inBox(att.side, att)
    const tackle = duelRate * odds.tackle
    const foul = duelFoulRate * odds.foul * (inDefBox ? 0.55 : 1)
    const keep = 1 - duelRate * (odds.tackle + odds.loose) - foul
    const roll = m.rng.float()
    const base = { p: keep }
    if (roll < keep) return { outcome: 'keep', card: null, second: false, injured: -1, recoveryDays: 0, ...base }
    if (roll < keep + tackle) {
      const hurt = this.injury(att, carrier.pid, 'tackle')
      return { outcome: 'tackle', card: null, second: false, injured: hurt.pid, recoveryDays: hurt.days, ...base,
        ...(model.touchlineLock ? { touchlineLock: true } : {}) }
    }
    if (roll < keep + tackle + foul) {
      const booking = this.book(def)
      const hurt = this.injury(att, carrier.pid, 'foul')
      return { outcome: 'foul', card: booking.card, second: booking.second, injured: hurt.pid, recoveryDays: hurt.days, ...base }
    }
    return { outcome: 'loose', card: null, second: false, injured: -1, recoveryDays: 0, ...base }
  }

  tacticalFoul(m: PesMatch, carrier: PesPlayer): FoulVerdict | null {
    this.begin(m)
    const player = this.mp[carrier.pid]
    const odds = this.kernel.tacticalFoulOdds(player, this.teamOf(1 - carrier.ti))
    if (!odds) return null
    const inDefBox = this.rebalanceV2 && inBox(player.side, player)
    const chance = odds.chance * this.extra.tuning.tacticalFoulRate * (inDefBox ? 0.45 : 1)
    if (!derivedRng(this.game.seed, 'tactical-foul', this.game.step, player.id).chance(chance)) return null
    const booking = this.book(odds.defender, odds.yellow, odds.red)
    return { defender: this.pidOf(odds.defender), card: booking.card, second: booking.second, injured: -1, recoveryDays: 0, p: chance }
  }

  /** 犯规后出牌（现有 `book` 的概率部分）：第二张黄牌变红牌。状态变化在 onEvent('card') 里。 */
  private book(player: MatchPlayerState, yellowChance?: number, redChance?: number): { card: 'yellow' | 'red' | null; second: boolean } {
    if (player.sentOff) return { card: null, second: false }
    const rng = derivedRng(this.game.seed, 'card', this.game.step, player.id)
    const odds = this.kernel.cardOdds(player, yellowChance, redChance)
    const straight = rng.chance(odds.straightRed)
    const yellow = straight ? false : rng.chance(odds.yellow)
    if (straight) return { card: 'red', second: false }
    if (yellow) return player.yellowCards + 1 >= 2 ? { card: 'red', second: true } : { card: 'yellow', second: false }
    return { card: null, second: false }
  }

  /** 身体接触后受伤：在体能、体质、技能和特性结算后，单独折算 2D 接触频率；不改变伤期。 */
  private injury(player: MatchPlayerState, pid: number, contact?: InjuryContactKind): { pid: number; days: number } {
    if (this.game.noInjuries || player.injured) return { pid: -1, days: 0 }
    const { risk } = this.kernel.injuryOdds(player, contact)
    const rng = derivedRng(this.game.seed, 'injury', this.game.step, player.id)
    if (!rng.chance(risk * this.extra.tuning.injuryRate)) return { pid: -1, days: 0 }
    return { pid, days: this.kernel.recoveryDays(rng, player, contact) }
  }

  /* ---------- 争顶 / 二点球 ---------- */
  aerial(m: PesMatch, attackers: PesPlayer[], defenders: PesPlayer[], point: Vec2, attackingTi: TeamIndex): number {
    this.begin(m)
    const attacking = this.view(this.teamOf(attackingTi), attackers.map((q) => q.pid))
    const defending = this.view(this.teamOf(1 - attackingTi), defenders.map((q) => q.pid))
    const setPieceTaker = m.ball.meta?.setPiece && m.ball.meta.from >= 0 ? this.mp[m.ball.meta.from] : null
    const contestants = this.kernel.aerialContestants(attacking, defending, this.toGame(m, point), sideOf(attackingTi), () => m.rng.float(), setPieceTaker,m.ball.meta?.setPiece?undefined:{cross:!!m.ball.meta?.cross,diagonal:!!m.ball.meta?.diagonal,otherHigh:!!m.ball.meta?.loft || m.ball.meta?.type==='clear'})
    if (!contestants.length) return -1
    const roll = m.rng.float() * totalWeight(contestants)
    return this.pidOf(pickByWeight(contestants, roll).player)
  }

  loose(m: PesMatch, claimants: PesPlayer[]): number {
    this.begin(m)
    const home = this.view(this.teamOf(0), claimants.filter((q) => q.ti === 0).map((q) => q.pid))
    const away = this.view(this.teamOf(1), claimants.filter((q) => q.ti === 1).map((q) => q.pid))
    const flight = m.ball.meta
    const second = !!flight && (flight.type === 'clear' || flight.type === 'blocked' && flight.deflected !== false)
    const candidates = this.kernel.looseBallContestants([home, away], this.toGame(m, m.ball), () => m.rng.float(), second && home.players.length > 0 && away.players.length > 0)
    if (!candidates.length) {
      // 等距 / 无候选时旧规则固定取 claimants[0]（主队先遍历），开关打开时在并列者里均匀抽签。
      if (m.rules.symmetricKickoffTieBreak === true && claimants.length > 1) {
        return claimants[Math.floor(m.rng.float() * claimants.length)].pid
      }
      return claimants[0].pid
    }
    const roll = m.rng.float() * totalWeight(candidates)
    return this.pidOf(pickByWeight(candidates, roll).player)
  }

  /** 一行文字直播：写进 log，并按现有的解说规则生成 commentary，比赛页和战报都读它们。 */
  note(type: MatchLogEntry['type'], team: MatchSide | 'none', text: string, extra: Partial<MatchLogEntry> = {}, at?: number): MatchLogEntry {
    const g = this.game
    const clock = at ?? g.clock
    // 文字直播的时钟只增不减：联赛里教练调整按现实时钟记，可能比物理比赛里的下一个事件略晚
    const stamped = Math.max(Math.floor(clock * 10) / 10, g.log.at(-1)?.clock ?? 0)
    const entry: MatchLogEntry = { seq: g.log.length + 1, clock: stamped, half: g.half, type, team, text, ...extra }
    g.log.push(entry)
    commentLog(g, entry)
    return entry
  }

  /**
   * 射门判定为“被扑 / 进球”，但球没有走到那一步（被防守者碰走、出界、终场）：
   * 统计里这脚射门和它的 xG 已经算了，文字直播里也要有一条，两边才是同一份数据。
   */
  private flushShot(at: number): void {
    const shot = this.extra.lastShot
    if (!shot || shot.logged) return
    shot.logged = true
    const shooter = this.mp[shot.pid]
    this.note('miss', shooter.side, `${shooter.name} 的${shot.meta.header ? '头球' : '射门'}没有形成威胁。`, { playerId: shooter.id, probabilities: { goal: shot.xg } }, at)
  }

  /* ---------- 事件流 → 统计 ---------- */
  private recover(player: MatchPlayerState, m: PesMatch, skillId: SkillId, amount: number): void {
    if (!player.skills.includes(skillId)) return
    const add = amount * legendMultiplier(player, skillId)
    player.stamina = Math.min(player.maxStamina, player.stamina + add)
    const pid = this.pidById.get(player.id)
    if (pid !== undefined) {
      const q = m.players[pid]
      if (q) q.stamina = Math.min(1, q.stamina + add / Math.max(1, player.maxStamina))
    }
    this.markSkill(player, skillId, true, true)
  }

  onEvent(m: PesMatch, e: PesEvent): void {
    const g = this.game
    g.clock = e.t
    g.half = m.half
    if (e.type !== 'goal' && !(e.type === 'save' && e.meta?.claim !== true)) this.flushShot(e.t)
    switch (e.type) {
      case 'pass': {
        const passer = this.mp[e.actors[0]]
        const team = g.stats[passer.side]
        passer.stats.passes++
        team.passes++
        const result = e.meta?.result
        if (result === 'ok') {
          passer.stats.passesCompleted++
          team.passesCompleted++
          this.extra.lastPass = { passer: e.actors[0], t: e.t }
          if (this.extra.keyPass !== undefined) {
            const cross = e.meta?.kind === 'cross'
            const flight = m.ball.meta
            const to = flight?.plannedTarget ? this.toGame(m, flight.plannedTarget) : this.mp[e.actors[1]]
            const wingDelivery = passer.position === 'W' && this.teamOf(e.ti).positionComplex?.w &&
              !e.meta?.setPiece && !flight?.setPiece && (cross || (!flight?.loft && to && play.isBylineCutback(passer, passer, to)))
            this.extra.keyPass = {
              passer: e.actors[0], receiver: e.actors[1], t: e.t, cross,
              ...(wingDelivery ? { wingDelivery: true } : {}),
            }
          }
        } else {
          this.extra.lastPass = null
          if (this.extra.keyPass !== undefined) this.extra.keyPass = null
          if (result === 'icpt' && typeof e.meta?.icpt === 'number') {
            const interceptor = this.mp[e.meta.icpt]
            interceptor.stats.interceptions++
            g.stats[interceptor.side].interceptions++
          }
        }
        break
      }
      case 'shot': {
        const shooter = this.mp[e.actors[0]]
        const team = g.stats[shooter.side]
        shooter.stats.shots++
        team.shots++
        team.xg += e.xg ?? 0
        const result = e.meta?.result
        const onTarget = result === 'goal' || result === 'save'
        if (onTarget) team.shotsOnTarget++
        recordShot(shooter.stats, e.xg ?? 0, onTarget)
        const pass = this.keyPassFor(m, e.actors[0], e.t)
        const passer = pass && !e.meta?.penalty && !e.meta?.freeKick ? this.mp[pass.passer] : undefined
        if (passer) recordChance(passer.stats, e.xg ?? 0)
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        this.extra.lastShot = { pid: e.actors[0], t: e.t, xg: e.xg ?? 0, logged: result === 'block' || result === 'miss', meta: { ...e.meta }, ...(passer ? { keyPasser: pass!.passer } : {}) }
        if (result === 'block') this.note('block', shooter.side, `${shooter.name} 的射门被${typeof e.meta?.blocker === 'number' ? ` ${this.mp[e.meta.blocker].name} ` : '防守者'}封堵。`, { playerId: shooter.id, probabilities: { goal: e.xg ?? 0 } }, e.t)
        else if (result === 'miss') this.note('miss', shooter.side, `${shooter.name} ${e.meta?.header ? '头球' : '射门'}偏出球门。`, { playerId: shooter.id, probabilities: { goal: e.xg ?? 0 } }, e.t)
        break
      }
      case 'goal': {
        const scorer = this.mp[e.actors[0]]
        const own = e.meta?.own === true
        const lastShot = this.extra.lastShot
        if (m.rules.keeperOnTargetXg && !own && lastShot?.keeperXgRecorded && lastShot.pid === e.actors[0] && lastShot.meta.result === 'goal' && e.t >= lastShot.t && e.t - lastShot.t <= 8) break
        const side = sideOf(e.ti as TeamIndex)
        g.stats[side].goals++
        g.lastGoalBy = side
        g.score.home = m.teams[0].score
        g.score.away = m.teams[1].score
        {
          const concedingTeam = g.teams[side === 'home' ? 1 : 0]
          const concedingGk = this.kernel.teamGoalkeeper(concedingTeam)
          if (m.rules.keeperOnTargetXg && concedingGk) {
            const oldXg = !own && lastShot && e.t - lastShot.t <= 8 ? lastShot.xg : 0
            recordKeeperShoutXg(concedingGk, oldXg)
          }
          const shotXg = !own ? this.keeperShotXg(m, e.t, e.actors[0], 'goal') : 0
          if (concedingGk) recordConceded(concedingGk.stats, shotXg)
        }
        if (!own && scorer) {
          this.confirmShotImprint(e.actors[0])
          scorer.stats.goals++
          const shot = this.extra.lastShot
          if (shot?.pid === e.actors[0] && shot.keyPasser !== undefined) recordChanceGoal(this.mp[shot.keyPasser].stats)
          const last = this.extra.lastPass
          if (last && e.t - last.t <= 8 && last.passer !== e.actors[0] && this.mp[last.passer].side === scorer.side) {
            const assister = this.mp[last.passer]
            assister.stats.assists = (assister.stats.assists ?? 0) + 1
            e.actors.push(last.passer)
            e.meta = { ...e.meta, assist: last.passer }
            this.recover(assister, m, 'lg_assist_second_wind', 6)
          }
          this.recover(scorer, m, 'lg_goal_second_wind', 8)
        }
        this.extra.lastPass = null
        {
          const meta = this.extra.lastShot?.meta
          const assistPid = typeof e.meta?.assist === 'number' ? e.meta.assist : -1
          const assister = assistPid >= 0 ? this.mp[assistPid] : null
          const header = !!meta?.header
          const situation: GoalDetail['situation'] = meta?.penalty ? 'penalty' : meta?.freeKick ? 'free_kick' : 'open'
          const technique: GoalDetail['technique'] = header ? 'header' : meta?.technique === 'power' ? 'power' : 'placed'
          const goal: GoalDetail | undefined = !own && scorer ? {
            playerId: scorer.id, playerName: scorer.name, side,
            clock: Math.floor(e.t * 10) / 10, half: m.half,
            origin: { x: typeof meta?.ox === 'number' ? meta.ox : 80, y: typeof meta?.oy === 'number' ? meta.oy : GOAL_Y },
            distance: typeof meta?.distance === 'number' ? meta.distance : 12,
            bodyPart: header ? 'head' : meta?.foot === 'left' ? 'left' : 'right',
            technique, situation,
            chance: (meta?.chance as GoalDetail['chance']) ?? 'normal',
            target: (meta?.target as GoalDetail['target']) ?? 'bottom_center',
            ...(assister ? { assistId: assister.id, assistName: assister.name } : {}),
          } : undefined
          const score = `${g.score.home} : ${g.score.away}`
          const assistText = assister ? `（${assister.name} 助攻）` : ''
          // 和旧引擎同样的写法：谁、在哪里、用什么脚法、球飞向球门的哪个角
          const text = goal
            ? `${goal.playerName}${situation === 'penalty' ? '主罚点球，' : situation === 'free_kick' ? '主罚任意球，' : ''}在${shotPositionText(goal)}${header ? '头球攻门' : `${goal.bodyPart === 'left' ? '左脚' : '右脚'}${technique === 'power' ? '抽射' : '推射'}`}，球飞入球门${shotTargetText(goal.target)}！${score}${assistText}`
            : own ? `乌龙球！${score}` : `破门！${score}${assistText}`
          this.note('goal', side, text, { ...(scorer && !own ? { playerId: scorer.id } : {}), ...(goal ? { goal } : {}), probabilities: { goal: this.extra.lastShot?.xg ?? 0 } }, e.t)
          if (this.extra.lastShot) this.extra.lastShot.logged = true
        }
        break
      }
      case 'aerial': {
        const ball = m.ball.meta
        if (this.extra.keyPass !== undefined && ball?.type === 'pass' && ball.cross && ball.from >= 0) {
          const passer = this.mp[ball.from], receiver = this.mp[e.actors[0]]
          this.extra.keyPass = passer && receiver && passer.side === receiver.side && passer !== receiver
            ? {
                passer: ball.from, receiver: e.actors[0], t: e.t, cross: true,
                ...(!ball.setPiece && passer.position === 'W' && this.teamOf(e.ti).positionComplex?.w ? { wingDelivery: true } : {}),
              } : null
        }
        break
      }
      case 'duel': {
        recordTackleAttempt(this.mp[e.actors[0]].stats)
        if (e.meta?.outcome === 'loose' && this.extra.keyPass !== undefined) this.extra.keyPass = null
        break
      }
      case 'tackle': {
        const tackler = this.mp[e.actors[0]]
        recordTackleAttempt(tackler.stats)
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        tackler.stats.tackles++
        g.stats[tackler.side].tackles++
        this.recover(tackler, m, 'lg_tackle_second_wind', 1.5)
        this.extra.lastPass = null
        break
      }
      case 'save': {
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        const keeper = this.mp[e.actors[0]]
        if (e.meta?.claim === true) {
          recordClaim(keeper.stats)
          break
        }
        const lastShot = this.extra.lastShot
        if (m.rules.keeperOnTargetXg && lastShot?.keeperXgRecorded && lastShot.pid === e.actors[1] && lastShot.meta.result === 'save' && e.t >= lastShot.t && e.t - lastShot.t <= 8) break
        if (m.rules.keeperOnTargetXg) recordKeeperShoutXg(keeper, lastShot && e.t - lastShot.t <= 8 ? lastShot.xg : 0)
        const shotXg = this.keeperShotXg(m, e.t, e.actors[1], 'save')
        recordSave(keeper.stats, shotXg)
        if (m.ball.meta?.type === 'shot') {
          if (e.meta?.hold && !m.ball.meta.setPiece) m.ball.imprintWindow = play.windowFor(keeper, 'quick-release', this.now(m))
          this.confirmShotImprint(m.ball.meta.from)
        }
        if (m.ball.meta?.type === 'shot' && m.ball.meta.sealAnglePid === e.actors[0]) {
          recordStyleImprintAction(keeper.stats, 'seal-angle')
          delete m.ball.meta.sealAnglePid
        }
        this.recover(keeper, m, 'lg_save_second_wind', 3)
        const shooter = e.actors[1] !== undefined ? this.mp[e.actors[1]] : null
        const detail = e.meta?.hold === true ? '，稳稳抱住' : e.meta?.corner === true ? '，托出底线形成角球' : '，但没有抱稳'
        this.note('save', keeper.side, `${keeper.name} 扑出${shooter ? ` ${shooter.name} 的` : ''}射门${detail}。`, { playerId: keeper.id, probabilities: { goal: this.extra.lastShot?.xg ?? 0 } }, e.t)
        if (this.extra.lastShot) this.extra.lastShot.logged = true
        break
      }
      case 'foul': {
        g.stats[sideOf(e.ti as TeamIndex)].fouls++
        this.extra.lastPass = null
        const offender = this.mp[e.actors[0]]
        if (e.meta?.tackleAttempt === true) recordTackleAttempt(offender.stats)
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        const victim = this.mp[e.actors[1]]
        this.note(e.meta?.penalty === true ? 'penalty' : 'foul', offender.side, `${offender.name} 对 ${victim?.name ?? '对手'} 犯规，判罚${e.meta?.penalty === true ? '点球' : '任意球'}。`, { playerId: offender.id }, e.t)
        break
      }
      case 'card': {
        const player = this.mp[e.actors[0]]
        const team = g.stats[player.side]
        if (e.meta?.color === 'yellow') {
          player.yellowCards++
          player.stats.yellowCards = (player.stats.yellowCards ?? 0) + 1
          team.yellowCards++
        } else {
          if (e.meta?.second === true) player.yellowCards++
          player.stats.redCards = (player.stats.redCards ?? 0) + 1
          player.sentOff = true
          player.onPitch = false
          player.cameOff = true
          team.redCards++
          this.extra.left[e.actors[0]] = e.t
        }
        this.note('foul', player.side, `${player.name} 被出示${e.meta?.color === 'yellow' ? '黄牌' : e.meta?.second === true ? '第二张黄牌，红牌罚下' : '红牌，罚下场'}。`, { playerId: player.id, card: e.meta?.color === 'yellow' ? 'yellow' : 'red' }, e.t)
        break
      }
      case 'injury': {
        const player = this.mp[e.actors[0]]
        const personId = player.personId ?? player.sourceId
        for (const team of g.teams) for (const card of [...team.players, ...team.bench]) if ((card.personId ?? card.sourceId) === personId) card.injured = true
        const days = typeof e.meta?.days === 'number' ? e.meta.days : 1
        g.log.push({ seq: g.log.length + 1, clock: Math.floor(e.t * 10) / 10, half: m.half, type: 'injury', team: player.side, text: `${player.name} 在身体接触中受伤。`, playerId: player.id, injury: { personId, recoveryDays: days } })
        break
      }
      case 'corner':
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        g.stats[sideOf(e.ti as TeamIndex)].corners++
        this.extra.lastPass = null
        this.note('setpiece', sideOf(e.ti as TeamIndex), `${g.teams[e.ti as TeamIndex].name} 获得角球。`, {}, e.t)
        break
      case 'extraHalf':
        this.note('half', 'none', '加时上半场结束，双方交换半场。', {}, e.t)
        break
      case 'half':
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        for (const team of g.teams) {
          for (const player of team.players) {
            if (!player.onPitch) continue
            this.recover(player, m, 'lg_halftime_recovery', 8)
            if (this.simV2 && player.skills.includes('iron_lung')) this.markSkill(player, 'iron_lung', true, true)
            if (this.simV2 && player.skills.includes('lg_second_half_legs')) this.markSkill(player, 'lg_second_half_legs', true, true)
            if (this.rebalanceV2 && player.skills.includes('injury_prevention')) this.markSkill(player, 'injury_prevention', true, true)
          }
        }
        this.note('half', 'none', '上半场结束，双方交换半场。', {}, e.t)
        break
      case 'offside':
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        this.extra.lastPass = null
        this.note('out', sideOf(e.ti as TeamIndex), `${this.mp[e.actors[0]].name} 越位，进攻被吹停。`, { offside: true, playerId: this.mp[e.actors[0]].id }, e.t)
        break
      case 'throwin':
      case 'goalkick':
      case 'fk':
      case 'penalty':
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        this.extra.lastPass = null
        break
      case 'kickoff':
      case 'sub':
        if (this.extra.keyPass !== undefined) this.extra.keyPass = null
        break
      default:
        break
    }
  }

  clearPeriodActions(m: PesMatch): void {
    this.flushShot(m.time)
    this.extra.lastShot = null
    this.extra.lastPass = null
    if (this.extra.keyPass !== undefined) this.extra.keyPass = null
  }

  /* ---------- 终场 ---------- */
  /** 物理量（跑动、触球、体力、控球、出场分钟）在终场时从物理比赛里取，其余统计已经按事件累计好了。 */
  finalize(m: PesMatch): void {
    const g = this.game
    this.flushShot(m.time)
    const D = g.durationSeconds
    const matchEnd = g.extraTimePlayed ? m.periodEnd() : D
    for (const q of m.players) {
      const player = this.mp[q.pid]
      player.stats.distance = q.distance
      player.stats.touches = q.touches
      player.stats.staminaLeft = Math.round(q.stamina * 100)
      const from = this.extra.joined[q.pid] ?? 0
      const to = Math.min(this.extra.left[q.pid] ?? m.time, matchEnd)
      player.stats.minutes = D > 0 ? Math.max(0, ((to - from) / D) * 90) : 0
      player.stats.onMinute = D > 0 ? from / D * 90 : 0
      player.stats.offMinute = D > 0 ? to / D * 90 : 0
    }
    for (const ti of [0, 1] as TeamIndex[]) {
      const stats = g.stats[sideOf(ti)]
      stats.possession = m.teams[ti].stats.possession
      stats.distance = m.players.filter((q) => q.ti === ti).reduce((sum, q) => sum + q.distance, 0)
    }
    g.clock = m.time
    g.score.home = m.teams[0].score
    g.score.away = m.teams[1].score
    // 控球秒数换成百分比（与现有流程里的 normalizePossession 一致，重复调用结果不变）
    const total = g.stats.home.possession + g.stats.away.possession
    if (total > 0) {
      g.stats.home.possession = Math.round((g.stats.home.possession / total) * 1000) / 10
      g.stats.away.possession = Math.round((g.stats.away.possession / total) * 1000) / 10
    }
  }
}
