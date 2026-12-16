import { PITCH_CARDS } from './cards.ts'
import type {
  PitchCardBoardPlayer,
  PitchCardCoachStyle,
  PitchCardDef,
  PitchCardId,
  PitchCardLogEntry,
  PitchCardMatchState,
  PitchCardMove,
  PitchCardSide,
  PitchCardSideState,
  PitchCardWinReason,
  PitchCardZone,
} from './types.ts'

export const PITCH_CARDS_WIN_GOALS = 2
export const PITCH_CARDS_MAX_HAND = 7
export const PITCH_CARDS_MAX_ZONE_PLAYERS = 2
export const PITCH_CARDS_MAX_BOARD_PLAYERS = 5
export const PITCH_CARDS_MAX_ROUNDS = 14
export const PITCH_CARDS_INITIAL_HAND = 5

export function nextRng(match: PitchCardMatchState): number {
  let s = (match.rngState + 0x6d2b79f5) | 0
  match.rngState = s
  let t = Math.imul(s ^ (s >>> 15), 1 | s)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function flipCoin(match: PitchCardMatchState): boolean {
  return nextRng(match) < 0.5
}

function shuffleWithMatch<T>(match: PitchCardMatchState, arr: T[]): T[] {
  const copy = [...arr]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRng(match) * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export function ownBackZone(side: PitchCardSide): PitchCardZone {
  return side === 0 ? 0 : 2
}

export function enemyGoalZone(side: PitchCardSide): PitchCardZone {
  return side === 0 ? 2 : 0
}

export function nextZoneTowardGoal(side: PitchCardSide, z: PitchCardZone): PitchCardZone {
  if (side === 0) return z === 0 ? 1 : 2
  return z === 2 ? 1 : 0
}

export function zoneLabelForPlayer(z: PitchCardZone): string {
  return z === 0 ? '己方后场' : z === 1 ? '中场' : '敌方后场'
}

export function totalBoardOutfield(ps: PitchCardSideState): number {
  return ps.zones[0].length + ps.zones[1].length + ps.zones[2].length
}

export function hasActivePlayerInZone(ps: PitchCardSideState, z: PitchCardZone): boolean {
  return ps.zones[z].some((bp) => !bp.locked)
}

export function isT1NoShot(match: PitchCardMatchState, side: PitchCardSide): boolean {
  return match.round === 1 && side === match.firstSide
}

export function effectiveCardCost(card: PitchCardDef, ps?: PitchCardSideState): number {
  const disc = ps?.nextCardDiscount ?? 0
  return Math.max(0, card.cost - disc)
}

export function defenderGuardValue(def: PitchCardDef): number {
  if (def.pos !== 'DEF') return 0
  if (def.tags?.includes('guard_3')) return 3
  if (def.tags?.includes('guard_2')) return 2
  return 1
}

function zoneAuraValue(def: PitchCardDef): number {
  if (def.tags?.includes('zone_aura_2')) return 2
  if (def.tags?.includes('zone_aura_1')) return 1
  return 0
}

function rushValue(def: PitchCardDef): number {
  if (def.tags?.includes('rush_3')) return 3
  if (def.tags?.includes('rush_2')) return 2
  if (def.tags?.includes('rush_1')) return 1
  return 0
}

export function stealValue(def: PitchCardDef): number {
  if (def.tags?.includes('steal_2')) return 2
  if (def.tags?.includes('steal_1')) return 1
  return 0
}

function actionShotValue(def: PitchCardDef): number {
  if (def.tags?.includes('action_shot_3')) return 3
  if (def.tags?.includes('action_shot_2')) return 2
  if (def.tags?.includes('action_shot_1')) return 1
  return 0
}

function soloShotValue(def: PitchCardDef): number {
  if (def.tags?.includes('solo_shot_2')) return 2
  if (def.tags?.includes('solo_shot_1')) return 1
  return 0
}

function longshotValue(def: PitchCardDef): number {
  if (def.tags?.includes('longshot_2')) return 2
  if (def.tags?.includes('longshot_1')) return 1
  return 0
}

export function zonePower(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  z: PitchCardZone,
  mode: 'attack' | 'steal' | 'defend',
): number {
  const list = ps.zones[z].filter((bp) => !bp.locked)
  if (list.length === 0) return 0
  let total = 0
  let aura = 0
  let rush = 0
  let stealBonus = 0
  for (const bp of list) {
    const def = PITCH_CARDS[bp.cardId]
    total += def.power ?? 0
    aura += zoneAuraValue(def)
    if (mode === 'attack' && bp.enteredTurn === match.round) rush += rushValue(def)
    if (mode === 'steal') stealBonus = Math.max(stealBonus, stealValue(def))
  }
  if (mode === 'attack') return total + aura + rush + ps.turnPowerBonus
  if (mode === 'steal') return total + aura + stealBonus + ps.turnPowerBonus
  return total + aura
}

export function goalLineDefense(
  match: PitchCardMatchState,
  def: PitchCardSideState,
  opts?: { longshot?: boolean; ignoreBlockers?: boolean },
): number {
  const gk = PITCH_CARDS[def.gkId]
  let total = gk.save ?? 2
  if (opts?.longshot && gk.tags?.includes('anti_longshot')) total += 1
  if (!opts?.ignoreBlockers) {
    const bz = ownBackZone(def.side)
    for (const bp of def.zones[bz]) {
      if (bp.locked) continue
      total += defenderGuardValue(PITCH_CARDS[bp.cardId])
    }
  }
  if (match.round > PITCH_CARDS_MAX_ROUNDS) {
    total = Math.max(0, total - 2 * (match.round - PITCH_CARDS_MAX_ROUNDS))
  }
  return total
}

export function computeShotPower(
  att: PitchCardSideState,
  shotZone: PitchCardZone,
  shooter: PitchCardBoardPlayer,
  actionBonus: number,
  opts?: { longshot?: boolean },
): number {
  const shooterDef = PITCH_CARDS[shooter.cardId]
  const zoneAura = att.zones[shotZone]
    .filter((bp) => !bp.locked)
    .reduce((sum, bp) => sum + zoneAuraValue(PITCH_CARDS[bp.cardId]), 0)
  let power = (shooterDef.power ?? 1) + actionBonus + zoneAura + att.turnPowerBonus
  if (actionBonus > 0) power += actionShotValue(shooterDef)
  else power += soloShotValue(shooterDef)
  if (opts?.longshot) power += longshotValue(shooterDef)
  return power
}

export function shooterIgnoresBlockers(
  att: PitchCardSideState,
  shotZone: PitchCardZone,
  shooter: PitchCardBoardPlayer,
): boolean {
  const def = PITCH_CARDS[shooter.cardId]
  if (def.tags?.includes('ignore_blockers')) return true
  if (def.tags?.includes('duo_ignore_blockers')) {
    return att.zones[shotZone].filter((bp) => !bp.locked).length >= 2
  }
  return false
}

export function pickBestShooter(
  att: PitchCardSideState,
  shotZone: PitchCardZone,
  actionBonus: number,
  opts?: { longshot?: boolean },
): PitchCardBoardPlayer | null {
  const list = att.zones[shotZone].filter((bp) => !bp.locked)
  if (!list.length) return null
  return [...list].sort((a, b) => {
    const pa = computeShotPower(att, shotZone, a, actionBonus, opts) + (shooterIgnoresBlockers(att, shotZone, a) ? 2 : 0)
    const pb = computeShotPower(att, shotZone, b, actionBonus, opts) + (shooterIgnoresBlockers(att, shotZone, b) ? 2 : 0)
    return pb - pa || b.stamina - a.stamina
  })[0]
}

function pushLog(
  match: PitchCardMatchState,
  side: PitchCardSide,
  kind: PitchCardLogEntry['kind'],
  text: string,
): void {
  match.logs.unshift({ round: match.round, side, kind, text })
  if (match.logs.length > 60) match.logs.length = 60
}

function sideLabel(side: PitchCardSide): string {
  return side === 0 ? '我方' : '对手'
}

function drawCards(ps: PitchCardSideState, n: number): number {
  let drawn = 0
  for (let i = 0; i < n; i++) {
    if (ps.deck.length === 0) break
    const card = ps.deck.pop()!
    if (ps.hand.length < PITCH_CARDS_MAX_HAND) {
      ps.hand.push(card)
    } else {
      ps.discard.push(card)
    }
    drawn++
  }
  return drawn
}

function healAllBoard(ps: PitchCardSideState, amount: number): void {
  for (const z of [0, 1, 2] as PitchCardZone[]) {
    for (const bp of ps.zones[z]) {
      bp.stamina = Math.min(bp.maxStamina, bp.stamina + amount)
    }
  }
}

function grantShieldToStrongest(match: PitchCardMatchState, ps: PitchCardSideState): boolean {
  let best: PitchCardBoardPlayer | null = null
  let bestPwr = -1
  for (const z of [0, 1, 2] as PitchCardZone[]) {
    for (const bp of ps.zones[z]) {
      if (bp.shield) continue
      const pwr = PITCH_CARDS[bp.cardId].power ?? 0
      if (pwr > bestPwr) {
        bestPwr = pwr
        best = bp
      }
    }
  }
  if (!best) return false
  best.shield = true
  pushLog(match, ps.side, 'play', `🛡️ ${sideLabel(ps.side)}【${PITCH_CARDS[best.cardId].name}】获得铁人护盾（抵消下次扣体）`)
  return true
}

function spendStamina(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  z: PitchCardZone,
  uid: number,
  amount = 1,
): void {
  const list = ps.zones[z]
  const idx = list.findIndex((p) => p.uid === uid)
  if (idx === -1) return
  let remaining = amount
  if (list[idx].shield && remaining > 0) {
    list[idx].shield = false
    remaining -= 1
    pushLog(match, ps.side, 'play', `🛡️ ${sideLabel(ps.side)}【${PITCH_CARDS[list[idx].cardId].name}】铁人护盾生效，抵消体能消耗！`)
  }
  if (remaining <= 0) return
  list[idx].stamina -= remaining
  if (list[idx].stamina <= 0) {
    const out = list.splice(idx, 1)[0]
    ps.discard.push(out.cardId)
    pushLog(match, ps.side, 'warn', `${sideLabel(ps.side)}【${PITCH_CARDS[out.cardId].name}】体能耗尽下场休息`)
  }
}

function lockEnemyStrongest(match: PitchCardMatchState, actorSide: PitchCardSide, opp: PitchCardSideState): boolean {
  const searchOrder: PitchCardZone[] = [
    match.ballZone,
    ownBackZone(opp.side),
    1,
    enemyGoalZone(opp.side),
  ]
  const seen = new Set<PitchCardZone>()
  for (const z of searchOrder) {
    if (seen.has(z)) continue
    seen.add(z)
    const candidates = opp.zones[z].filter((bp) => !bp.locked)
    if (!candidates.length) continue
    candidates.sort((a, b) => (PITCH_CARDS[b.cardId].power ?? 0) - (PITCH_CARDS[a.cardId].power ?? 0))
    const target = candidates[0]
    target.locked = true
    pushLog(
      match,
      actorSide,
      'play',
      `🔒 贴身盯防！${sideLabel(opp.side)}【${PITCH_CARDS[target.cardId].name}】被锁死至其回合结束`,
    )
    return true
  }
  return false
}

function finishEnemyTired(match: PitchCardMatchState, actorSide: PitchCardSide, opp: PitchCardSideState): boolean {
  // 优先直接斩杀对手场上仅剩 1 体能的最强球员
  let tiredTarget: { z: PitchCardZone; idx: number; pwr: number } | null = null
  let strongestTarget: { z: PitchCardZone; bp: PitchCardBoardPlayer; pwr: number } | null = null
  for (const z of [0, 1, 2] as PitchCardZone[]) {
    const list = opp.zones[z]
    for (let i = 0; i < list.length; i++) {
      const bp = list[i]
      const pwr = PITCH_CARDS[bp.cardId].power ?? 0
      if (bp.stamina === 1 && (!tiredTarget || pwr > tiredTarget.pwr)) {
        tiredTarget = { z, idx: i, pwr }
      }
      if (!strongestTarget || pwr > strongestTarget.pwr) {
        strongestTarget = { z, bp, pwr }
      }
    }
  }
  if (tiredTarget) {
    const removed = opp.zones[tiredTarget.z].splice(tiredTarget.idx, 1)[0]
    opp.discard.push(removed.cardId)
    pushLog(
      match,
      actorSide,
      'play',
      `💥 持续施压！残血的${sideLabel(opp.side)}【${PITCH_CARDS[removed.cardId].name}】抽筋下场休息！`,
    )
    return true
  }
  if (strongestTarget) {
    pushLog(
      match,
      actorSide,
      'play',
      `💥 持续施压！${sideLabel(opp.side)}【${PITCH_CARDS[strongestTarget.bp.cardId].name}】体能 -1`,
    )
    spendStamina(match, opp, strongestTarget.z, strongestTarget.bp.uid, 1)
    return true
  }
  return false
}

function sapEnemyStamina(
  match: PitchCardMatchState,
  actorSide: PitchCardSide,
  opp: PitchCardSideState,
  preferredZone: PitchCardZone,
  amount = 1,
): boolean {
  const order: PitchCardZone[] = [preferredZone, ownBackZone(opp.side), 1, enemyGoalZone(opp.side)]
  const seen = new Set<PitchCardZone>()
  for (const z of order) {
    if (seen.has(z)) continue
    seen.add(z)
    if (!opp.zones[z].length) continue
    const target = [...opp.zones[z]].sort(
      (a, b) => (PITCH_CARDS[b.cardId].power ?? 0) - (PITCH_CARDS[a.cardId].power ?? 0),
    )[0]
    pushLog(
      match,
      actorSide,
      'play',
      `🌀 晃倒过人！${sideLabel(opp.side)}【${PITCH_CARDS[target.cardId].name}】失去 ${amount} 点体能`,
    )
    spendStamina(match, opp, z, target.uid, amount)
    return true
  }
  return false
}

function moveAllyForward(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  excludeUid?: number,
): boolean {
  const bZone = ownBackZone(ps.side)
  const gZone = enemyGoalZone(ps.side)
  const pairs: [PitchCardZone, PitchCardZone][] = [
    [1, gZone],
    [bZone, 1],
  ]
  for (const [fromZ, toZ] of pairs) {
    if (ps.zones[toZ].length >= PITCH_CARDS_MAX_ZONE_PLAYERS) continue
    const candidates = ps.zones[fromZ].filter((bp) => bp.uid !== excludeUid)
    if (!candidates.length) continue
    candidates.sort((a, b) => {
      const la = a.locked ? 0 : 1
      const lb = b.locked ? 0 : 1
      if (la !== lb) return lb - la
      return (PITCH_CARDS[b.cardId].power ?? 0) - (PITCH_CARDS[a.cardId].power ?? 0)
    })
    const mover = candidates[0]
    const idx = ps.zones[fromZ].findIndex((bp) => bp.uid === mover.uid)
    ps.zones[fromZ].splice(idx, 1)
    ps.zones[toZ].push(mover)
    pushLog(
      match,
      ps.side,
      'play',
      `🏃 换区前插！${sideLabel(ps.side)}【${PITCH_CARDS[mover.cardId].name}】从【${zoneLabelForPlayer(fromZ)}】前插至【${zoneLabelForPlayer(toZ)}】`,
    )
    return true
  }
  return false
}

function pullEnemyOutOfBack(
  match: PitchCardMatchState,
  actorSide: PitchCardSide,
  opp: PitchCardSideState,
): boolean {
  const bz = ownBackZone(opp.side)
  if (!opp.zones[bz].length) return false
  const sorted = [...opp.zones[bz]].sort((a, b) => {
    const ga = defenderGuardValue(PITCH_CARDS[a.cardId])
    const gb = defenderGuardValue(PITCH_CARDS[b.cardId])
    if (ga !== gb) return gb - ga
    return (PITCH_CARDS[b.cardId].power ?? 0) - (PITCH_CARDS[a.cardId].power ?? 0)
  })
  const target = sorted[0]
  if (opp.zones[1].length < PITCH_CARDS_MAX_ZONE_PLAYERS) {
    const idx = opp.zones[bz].findIndex((bp) => bp.uid === target.uid)
    opp.zones[bz].splice(idx, 1)
    opp.zones[1].push(target)
    pushLog(
      match,
      actorSide,
      'play',
      `🧲 调虎离山！${sideLabel(opp.side)}【${PITCH_CARDS[target.cardId].name}】被拉出后场至中场！`,
    )
    return true
  }
  // 中场满员时改晃掉 1 点体能，确保卡牌不空放
  pushLog(
    match,
    actorSide,
    'play',
    `🧲 调虎离山！对手中场满员，改为拉扯消耗【${PITCH_CARDS[target.cardId].name}】1 点体能`,
  )
  spendStamina(match, opp, bz, target.uid, 1)
  return true
}

function finishMatch(match: PitchCardMatchState, winner: PitchCardSide, reason: PitchCardWinReason, text: string): void {
  match.ended = true
  match.winner = winner
  match.winReason = reason
  pushLog(match, winner, 'end', text)
}

export interface CreatePitchCardMatchInput {
  matchId: string
  mode: 'ranked' | 'practice'
  seed: number
  firstSide: PitchCardSide
  playerName: string
  playerDeckName: string
  playerStyle: PitchCardCoachStyle
  playerCards: readonly PitchCardId[]
  opponentGhostId: string
  opponentName: string
  opponentDeckName: string
  opponentStyle: PitchCardCoachStyle
  opponentCards: readonly PitchCardId[]
}

function makeSide(
  side: PitchCardSide,
  ownerName: string,
  deckName: string,
  coachStyle: PitchCardCoachStyle,
  deck: PitchCardId[],
): PitchCardSideState {
  return {
    side,
    ownerName,
    deckName,
    coachStyle,
    deck,
    hand: [],
    discard: [],
    gkId: 'gk_base',
    zones: [[], [], []],
    score: 0,
    ap: 0,
    maxAp: 0,
    turnPowerBonus: 0,
    nextCardDiscount: 0,
    usedBaseAdv: false,
    usedBaseShot: false,
    usedBaseSteal: false,
  }
}

export function createPitchCardMatch(input: CreatePitchCardMatchInput): PitchCardMatchState {
  const match: PitchCardMatchState = {
    version: 2,
    matchId: input.matchId,
    mode: input.mode,
    seed: input.seed >>> 0,
    rngState: (input.seed >>> 0) || 1,
    uidSeq: 1,
    round: 1,
    firstSide: input.firstSide,
    activeSide: input.firstSide,
    ballZone: 1,
    ballOwner: input.firstSide,
    ended: false,
    opponentGhostId: input.opponentGhostId,
    sides: [
      makeSide(0, input.playerName, input.playerDeckName, input.playerStyle, []),
      makeSide(1, input.opponentName, input.opponentDeckName, input.opponentStyle, []),
    ],
    logs: [],
  }

  match.sides[0].deck = shuffleWithMatch(match, [...input.playerCards])
  match.sides[1].deck = shuffleWithMatch(match, [...input.opponentCards])
  const secondSide: PitchCardSide = input.firstSide === 0 ? 1 : 0
  drawCards(match.sides[input.firstSide], PITCH_CARDS_INITIAL_HAND - 1)
  drawCards(match.sides[secondSide], PITCH_CARDS_INITIAL_HAND)

  pushLog(
    match,
    input.firstSide,
    'turn',
    `开球！${sideLabel(input.firstSide)}先手（首回合 2 AP 且暂禁射门），先入 ${PITCH_CARDS_WIN_GOALS} 球直接获胜！`,
  )
  startTurn(match, input.firstSide)
  return match
}

export function startTurn(match: PitchCardMatchState, side: PitchCardSide): void {
  if (match.ended) return
  if (side === 1) match.opponentPlays = []
  match.activeSide = side
  const ps = match.sides[side]
  const opp = match.sides[side === 0 ? 1 : 0]

  ps.turnPowerBonus = 0
  ps.nextCardDiscount = 0
  ps.usedBaseAdv = false
  ps.usedBaseShot = false
  ps.usedBaseSteal = false

  if (match.round === 1 && side === match.firstSide) {
    ps.maxAp = 2
  } else if (match.round === 1) {
    ps.maxAp = 3
  } else {
    ps.maxAp = Math.min(6, (ps.maxAp || 2) + 1)
  }
  ps.ap = ps.maxAp

  drawCards(ps, 1)
  if (ps.deck.length === 0 && ps.hand.length === 0) {
    finishMatch(
      match,
      opp.side,
      'deck_out',
      `${sideLabel(side)}牌库与手牌彻底耗尽！${sideLabel(opp.side)}获胜！`,
    )
    return
  }

  pushLog(
    match,
    side,
    'turn',
    `第 ${match.round} 回合 · ${sideLabel(side)}行动（${ps.ap} AP｜球在${zoneLabelForPlayer(match.ballZone)}）`,
  )
}

function resolveAdvance(
  match: PitchCardMatchState,
  att: PitchCardSideState,
  def: PitchCardSideState,
  actionBonus: number,
  skipContest: boolean,
  targetZone?: PitchCardZone,
  skipReason?: string,
): void {
  const fromZ = match.ballZone
  const toZ = targetZone ?? nextZoneTowardGoal(att.side, fromZ)
  const attUids = att.zones[fromZ].filter((p) => !p.locked).map((p) => p.uid)

  if (skipContest) {
    match.ballZone = toZ
    pushLog(
      match,
      att.side,
      'play',
      skipReason ?? `${sideLabel(att.side)}一脚穿透传球，球直抵【${zoneLabelForPlayer(toZ)}】！`,
    )
    for (const uid of attUids) spendStamina(match, att, fromZ, uid, 1)
    return
  }

  const atkPwr = zonePower(match, att, fromZ, 'attack') + actionBonus
  const defPwr = zonePower(match, def, fromZ, 'defend')
  if (atkPwr > defPwr) {
    match.ballZone = toZ
    pushLog(
      match,
      att.side,
      'play',
      `${sideLabel(att.side)}推进成功（${atkPwr} > ${defPwr}），球进入【${zoneLabelForPlayer(toZ)}】！`,
    )
  } else {
    pushLog(match, att.side, 'warn', `${sideLabel(att.side)}推进受阻（${atkPwr} ≤ ${defPwr}），球留在原区`)
  }
  for (const uid of attUids) spendStamina(match, att, fromZ, uid, 1)
}

function resolveSteal(
  match: PitchCardMatchState,
  stealer: PitchCardSideState,
  holder: PitchCardSideState,
  actionBonus: number,
  fastBreak = false,
): void {
  const z = match.ballZone
  const myPwr = zonePower(match, stealer, z, 'steal') + actionBonus
  const oppPwr = zonePower(match, holder, z, 'defend')
  const activePlayers = stealer.zones[z].filter((p) => !p.locked)
  const uids = activePlayers.map((p) => p.uid)
  const hasFastBreak =
    fastBreak || activePlayers.some((bp) => PITCH_CARDS[bp.cardId].tags?.includes('steal_fastbreak'))

  if (myPwr > oppPwr) {
    match.ballOwner = stealer.side
    pushLog(
      match,
      stealer.side,
      'play',
      `${sideLabel(stealer.side)}抢断成功（${myPwr} > ${oppPwr}），夺回球权！`,
    )
    const gZone = enemyGoalZone(stealer.side)
    if (hasFastBreak && match.ballZone !== gZone) {
      const nextZ = nextZoneTowardGoal(stealer.side, match.ballZone)
      if (!(isT1NoShot(match, stealer.side) && nextZ === gZone)) {
        match.ballZone = nextZ
        pushLog(
          match,
          stealer.side,
          'play',
          `⚡ 断球快反！${sideLabel(stealer.side)}顺势将球推入【${zoneLabelForPlayer(nextZ)}】！`,
        )
      }
    }
  } else {
    pushLog(match, stealer.side, 'warn', `${sideLabel(stealer.side)}逼抢未果（${myPwr} ≤ ${oppPwr}）`)
  }
  for (const uid of uids) spendStamina(match, stealer, z, uid, 1)
}

function recordGoal(
  match: PitchCardMatchState,
  att: PitchCardSideState,
  def: PitchCardSideState,
  scorerName: string,
  power: number,
  gDef: number,
  customText?: string,
): void {
  att.score++
  const seq = (match.lastGoalEvent?.seq ?? 0) + 1
  match.lastGoalEvent = {
    seq,
    scorerSide: att.side,
    scorerName,
    power,
    defense: gDef,
    scoreHome: match.sides[0].score,
    scoreAway: match.sides[1].score,
  }
  pushLog(
    match,
    att.side,
    'goal',
    customText ??
      `⚽ GOAL!! ${sideLabel(att.side)}【${scorerName}】破门得分（威力 ${power} > 防线 ${gDef}）｜比分 ${match.sides[0].score}:${match.sides[1].score}`,
  )
  if (att.score >= PITCH_CARDS_WIN_GOALS) {
    finishMatch(match, att.side, 'goals_2', `终场哨响！${sideLabel(att.side)}率先攻入 ${PITCH_CARDS_WIN_GOALS} 球获胜！`)
    return
  }
  if (match.round > PITCH_CARDS_MAX_ROUNDS) {
    finishMatch(match, att.side, 'sudden_death', `金球绝杀！${sideLabel(att.side)}赢得加时骤死战！`)
    return
  }
  match.ballZone = 1
  match.ballOwner = def.side
}

function resolveShot(
  match: PitchCardMatchState,
  att: PitchCardSideState,
  def: PitchCardSideState,
  shooter: PitchCardBoardPlayer,
  shotZone: PitchCardZone,
  actionBonus: number,
  opts?: {
    longshot?: boolean
    ignoreBlockers?: boolean
    coinInstantGoal?: boolean
    coinBonus?: number
    coinIgnoreBlockers?: boolean
  },
): void {
  const shooterDef = PITCH_CARDS[shooter.cardId]

  // 1) 抛硬币直接破门（如大力蒙一脚 / 神仙外脚背）
  if (opts?.coinInstantGoal) {
    const heads = flipCoin(match)
    if (heads) {
      spendStamina(match, att, shotZone, shooter.uid, 1)
      const gDef = goalLineDefense(match, def, { longshot: opts.longshot, ignoreBlockers: true })
      const pwr = Math.max(gDef + 1, computeShotPower(att, shotZone, shooter, actionBonus, opts))
      recordGoal(
        match,
        att,
        def,
        shooterDef.name,
        pwr,
        gDef,
        `🪙 抛硬币：正面!! ${sideLabel(att.side)}【${shooterDef.name}】神仙球直接挂死角破门！比分 ${match.sides[0].score + 1}:${match.sides[1].score}`,
      )
      return
    }
    pushLog(match, att.side, 'warn', `🪙 抛硬币：反面，转为常规射门结算`)
  }

  let extraBonus = 0
  let extraIgnore = false

  // 2) 动作卡抛硬币加威力（如幸运折射）
  if (opts?.coinBonus) {
    const heads = flipCoin(match)
    if (heads) {
      extraBonus += opts.coinBonus
      if (opts.coinIgnoreBlockers) extraIgnore = true
      pushLog(
        match,
        att.side,
        'play',
        `🪙 抛硬币：正面!! 折射变线威力额外 +${opts.coinBonus}${opts.coinIgnoreBlockers ? ' 且无视协防' : ''}！`,
      )
    } else {
      pushLog(match, att.side, 'warn', `🪙 抛硬币：反面，按基础威力结算`)
    }
  }

  // 3) 球员自身抛硬币射门特技（如赌神机会主义）
  if (shooterDef.tags?.includes('coin_shot_3')) {
    const heads = flipCoin(match)
    if (heads) {
      extraBonus += 3
      pushLog(match, att.side, 'play', `🪙 【${shooterDef.name}】抛硬币：正面!! 射门威力额外 +3！`)
    } else {
      pushLog(match, att.side, 'warn', `🪙 【${shooterDef.name}】抛硬币：反面`)
    }
  }

  const ignoreBlockers = Boolean(
    opts?.ignoreBlockers || extraIgnore || shooterIgnoresBlockers(att, shotZone, shooter),
  )
  const power = computeShotPower(att, shotZone, shooter, actionBonus, opts) + extraBonus
  const gDef = goalLineDefense(match, def, { longshot: opts?.longshot, ignoreBlockers })

  spendStamina(match, att, shotZone, shooter.uid, 1)
  if (!ignoreBlockers) {
    const bz = ownBackZone(def.side)
    const blockerUids = def.zones[bz]
      .filter((bp) => !bp.locked && PITCH_CARDS[bp.cardId].pos === 'DEF')
      .map((bp) => bp.uid)
    for (const uid of blockerUids) spendStamina(match, def, bz, uid, 1)
  }

  if (power > gDef) {
    recordGoal(match, att, def, shooterDef.name, power, gDef)
  } else {
    match.ballZone = ownBackZone(def.side)
    match.ballOwner = def.side
    pushLog(
      match,
      def.side,
      'play',
      `🧤 神扑没收！${sideLabel(def.side)}防线（${gDef}）挡住【${shooterDef.name}】（威力 ${power}），夺回球权`,
    )
    const gkDef = PITCH_CARDS[def.gkId]
    if (gkDef.tags?.includes('counter_draw')) {
      drawCards(def, 1)
      pushLog(match, def.side, 'play', `${sideLabel(def.side)}【${gkDef.name}】反击手抛球抽 1 张牌`)
    }
    if (gkDef.tags?.includes('counter_heal')) {
      healAllBoard(def, 1)
      pushLog(match, def.side, 'play', `${sideLabel(def.side)}【${gkDef.name}】振奋防线，己方全员恢复 1 点体能`)
    }
    if (gkDef.tags?.includes('counter_shield')) {
      grantShieldToStrongest(match, def)
    }
  }
}

function endTurnInternal(match: PitchCardMatchState, side: PitchCardSide): void {
  const ps = match.sides[side]
  // 回合结束时自动解除己方被贴身盯防锁死的球员
  for (const z of [0, 1, 2] as PitchCardZone[]) {
    for (const bp of ps.zones[z]) {
      if (bp.locked) bp.locked = false
    }
  }

  if (ps.deck.length === 0) {
    if (ps.hand.length > 0) {
      const dropped = ps.hand.pop()!
      ps.discard.push(dropped)
    }
    for (const z of [0, 1, 2] as PitchCardZone[]) {
      const uids = ps.zones[z].map((p) => p.uid)
      for (const uid of uids) spendStamina(match, ps, z, uid, 1)
    }
    pushLog(match, side, 'warn', `${sideLabel(side)}牌库已空，触发体力透支（弃 1 牌且全员 -1 体能）`)
  }

  const nextSide: PitchCardSide = side === 0 ? 1 : 0
  if (nextSide === match.firstSide) {
    if (match.round >= PITCH_CARDS_MAX_ROUNDS && match.sides[0].score !== match.sides[1].score) {
      const w: PitchCardSide = match.sides[0].score > match.sides[1].score ? 0 : 1
      finishMatch(
        match,
        w,
        'turn_limit_score',
        `打满 ${PITCH_CARDS_MAX_ROUNDS} 回合！${sideLabel(w)}以 ${match.sides[0].score}:${match.sides[1].score} 获胜！`,
      )
      return
    }
    match.round++
    if (match.round > PITCH_CARDS_MAX_ROUNDS) {
      pushLog(match, nextSide, 'warn', '进入金球骤死加时！双方门线防线每回合 -2，下一粒进球直接定胜负！')
    }
  }

  startTurn(match, nextSide)
}

export function applyPitchCardMove(
  match: PitchCardMatchState,
  side: PitchCardSide,
  move: PitchCardMove,
): { ok: true } | { ok: false; error: string } {
  if (side !== 1 || move.type === 'end_turn') return resolveMove(match, side, move)

  // A whole AI turn reaches the client at once. Snapshot the card before payment
  // removes it, and the outcome before the next move changes possession again.
  const action = move.type === 'play_card' ? match.sides[side].hand[move.handIndex] : move.type
  const zone = move.type === 'play_card' ? move.zone ?? match.ballZone : match.ballZone
  const score = match.sides[side].score
  const result = resolveMove(match, side, move)
  if (result.ok) {
    const plays = match.opponentPlays ??= []
    plays.push({ action, zone, ballZone: match.ballZone, owner: match.ballOwner, scored: match.sides[side].score > score })
  }
  return result
}

function resolveMove(
  match: PitchCardMatchState,
  side: PitchCardSide,
  move: PitchCardMove,
): { ok: true } | { ok: false; error: string } {
  if (match.ended) return { ok: false, error: '本局比赛已结束' }
  if (match.activeSide !== side) return { ok: false, error: '当前不是你的行动回合' }

  const ps = match.sides[side]
  const opp = match.sides[side === 0 ? 1 : 0]
  const gZone = enemyGoalZone(side)
  const bZone = ownBackZone(side)

  if (move.type === 'end_turn') {
    endTurnInternal(match, side)
    return { ok: true }
  }

  if (move.type === 'base_advance') {
    if (ps.ap < 1) return { ok: false, error: 'AP 不足' }
    if (ps.usedBaseAdv) return { ok: false, error: '本回合已使用过基础推进' }
    if (match.ballOwner !== side) return { ok: false, error: '当前未持有球权' }
    if (match.ballZone === gZone) return { ok: false, error: '球已在敌方后场，可直接起脚射门' }
    if (!hasActivePlayerInZone(ps, match.ballZone)) return { ok: false, error: '当前球区没有可行动的己方球员' }
    if (isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === gZone) {
      return { ok: false, error: '先手第 1 回合暂禁攻入敌方禁区' }
    }
    ps.ap -= 1
    ps.usedBaseAdv = true
    resolveAdvance(match, ps, opp, 0, false)
    return { ok: true }
  }

  if (move.type === 'base_shot') {
    if (ps.ap < 1) return { ok: false, error: 'AP 不足' }
    if (ps.usedBaseShot) return { ok: false, error: '本回合已使用过基础射门' }
    if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止射门' }
    if (match.ballOwner !== side || match.ballZone !== gZone) return { ok: false, error: '需先将球推进至敌方后场' }
    const shooter = pickBestShooter(ps, gZone, 0)
    if (!shooter) return { ok: false, error: '敌方后场没有可起脚的己方球员' }
    ps.ap -= 1
    ps.usedBaseShot = true
    resolveShot(match, ps, opp, shooter, gZone, 0)
    return { ok: true }
  }

  if (move.type === 'base_steal') {
    if (ps.ap < 1) return { ok: false, error: 'AP 不足' }
    if (ps.usedBaseSteal) return { ok: false, error: '本回合已使用过基础逼抢' }
    if (match.ballOwner === side) return { ok: false, error: '当前已由我方控球' }
    if (!hasActivePlayerInZone(ps, match.ballZone)) return { ok: false, error: '当前球区没有可逼抢的己方球员' }
    ps.ap -= 1
    ps.usedBaseSteal = true
    resolveSteal(match, ps, opp, 0)
    return { ok: true }
  }

  // ===== play_card =====
  const idx = move.handIndex
  if (!Number.isInteger(idx) || idx < 0 || idx >= ps.hand.length) {
    return { ok: false, error: '手牌索引无效' }
  }
  const cardId = ps.hand[idx]
  const card = PITCH_CARDS[cardId]
  const cost = effectiveCardCost(card, ps)
  if (ps.ap < cost) return { ok: false, error: `AP 不足（需要 ${cost} AP）` }

  const payCard = () => {
    ps.ap -= cost
    ps.nextCardDiscount = 0
    ps.hand.splice(idx, 1)
  }

  // 1. 球员卡
  if (card.type === 'player') {
    if (card.pos === 'GK') {
      payCard()
      if (ps.gkId !== 'gk_base') ps.discard.push(ps.gkId)
      ps.gkId = card.id
      pushLog(match, side, 'play', `${sideLabel(side)}换上门将【${card.name}】（扑救 ${card.save}）`)
      if (card.tags?.includes('enter_heal')) {
        healAllBoard(ps, 1)
        pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】指挥防线，己方全员恢复 1 点体能`)
      }
      return { ok: true }
    }
    const z = move.zone
    if (z !== 0 && z !== 1 && z !== 2) return { ok: false, error: '请选择部署区域（己方后场 / 中场 / 敌方后场）' }
    const needZoneSub = ps.zones[z].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
    const needBoardSub = totalBoardOutfield(ps) >= PITCH_CARDS_MAX_BOARD_PLAYERS
    if (needZoneSub || needBoardSub) {
      let vz = move.subVictimZone
      let vUid = move.subVictimUid
      if (vz !== 0 && vz !== 1 && vz !== 2) {
        const searchZones: PitchCardZone[] = needZoneSub ? [z] : [0, 1, 2]
        let lowest: { z: PitchCardZone; p: PitchCardBoardPlayer } | null = null
        for (const sz of searchZones) {
          for (const p of ps.zones[sz]) {
            if (!lowest || p.stamina < lowest.p.stamina) lowest = { z: sz, p }
          }
        }
        if (!lowest) return { ok: false, error: '请选择一名要换下的己方球员' }
        vz = lowest.z
        vUid = lowest.p.uid
      }
      if (needZoneSub && vz !== z) return { ok: false, error: '该区域已满 2 人，请换下同区的一名己方球员' }
      const vIdx = ps.zones[vz].findIndex((p) => p.uid === vUid)
      if (vIdx === -1) return { ok: false, error: '未找到要换下的球员' }
      const subOut = ps.zones[vz].splice(vIdx, 1)[0]
      ps.discard.push(subOut.cardId)
      pushLog(match, side, 'play', `${sideLabel(side)}换下【${PITCH_CARDS[subOut.cardId].name}】`)
    }
    payCard()
    const newUid = match.uidSeq++
    ps.zones[z].push({
      uid: newUid,
      cardId: card.id,
      stamina: card.stamina ?? 2,
      maxStamina: card.stamina ?? 2,
      enteredTurn: match.round,
      ...(card.tags?.includes('ironman') ? { shield: true } : {}),
    })
    pushLog(
      match,
      side,
      'play',
      `${sideLabel(side)}在【${zoneLabelForPlayer(z)}】部署【${card.name}】（战力 ${card.power}${card.tags?.includes('ironman') ? ' · 🛡️铁人' : ''}）`,
    )

    if (card.tags?.includes('enter_draw')) {
      drawCards(ps, 1)
      pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】入场抽 1 张牌`)
    }
    if (card.tags?.includes('enter_heal')) {
      healAllBoard(ps, 1)
      pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】入场令己方全员恢复 1 点体能`)
    }
    if (card.tags?.includes('enter_boost_2')) {
      ps.turnPowerBonus += 2
      pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】入场激励：本回合全队战力与射门 +2`)
    } else if (card.tags?.includes('enter_boost_1')) {
      ps.turnPowerBonus += 1
      pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】入场激励：本回合全队战力与射门 +1`)
    }
    if (card.tags?.includes('enter_ap_1')) {
      ps.ap += 1
      pushLog(match, side, 'play', `⚡ ${sideLabel(side)}【${card.name}】入场节奏加速：+1 AP`)
    }
    if (card.tags?.includes('enter_duo_ap_1') && ps.zones[z].length >= 2) {
      ps.ap += 1
      pushLog(match, side, 'play', `⚡ ${sideLabel(side)}【${card.name}】双人配合触发：返还 +1 AP`)
    }
    if (card.tags?.includes('enter_discount_1')) {
      ps.nextCardDiscount += 1
      pushLog(match, side, 'play', `⚡ ${sideLabel(side)}【${card.name}】流畅串联：本回合下一张牌费用 -1 AP`)
    }
    if (card.tags?.includes('enter_lock')) {
      lockEnemyStrongest(match, side, opp)
    }
    if (card.tags?.includes('enter_finish_tired')) {
      finishEnemyTired(match, side, opp)
    }
    if (card.tags?.includes('enter_sap')) {
      sapEnemyStamina(match, side, opp, z, 1)
    }
    if (card.tags?.includes('enter_move_ally')) {
      moveAllyForward(match, ps, newUid)
    }
    if (card.tags?.includes('enter_pull')) {
      pullEnemyOutOfBack(match, side, opp)
    }
    if (card.tags?.includes('enter_clear_mid') && match.ballZone === bZone) {
      match.ballZone = 1
      match.ballOwner = side
      pushLog(match, side, 'play', `🦶 ${sideLabel(side)}【${card.name}】入场大脚解围，直接将球踢回中场！`)
    }
    if (card.tags?.includes('enter_coin_luck')) {
      if (flipCoin(match)) {
        ps.ap += 1
        drawCards(ps, 1)
        pushLog(match, side, 'play', `🪙 【${card.name}】抛硬币：正面!! 立刻 +1 AP 并抽 1 张牌！`)
      } else {
        ps.turnPowerBonus += 1
        pushLog(match, side, 'play', `🪙 【${card.name}】抛硬币：反面，本回合全队战力 +1`)
      }
    }
    return { ok: true }
  }

  // 2. 教练喊话（数据驱动）
  if (card.type === 'shout' && card.shoutEffect) {
    const eff = card.shoutEffect
    payCard()
    ps.discard.push(card.id)
    const notes: string[] = []
    if (eff.powerBonus) {
      ps.turnPowerBonus += eff.powerBonus
      notes.push(`全队战力与射门 +${eff.powerBonus}`)
    }
    if (eff.gainAp) {
      ps.ap += eff.gainAp
      notes.push(`+${eff.gainAp} AP`)
    }
    if (eff.nextCardDiscount) {
      ps.nextCardDiscount += eff.nextCardDiscount
      notes.push(`下张牌费 -${eff.nextCardDiscount}`)
    }
    if (eff.heal) {
      healAllBoard(ps, eff.heal)
      notes.push(`全员回 ${eff.heal} 体能`)
    }
    if (eff.draw) {
      drawCards(ps, eff.draw)
      notes.push(`抽 ${eff.draw} 牌`)
    }
    if (notes.length) {
      pushLog(match, side, 'shout', `${sideLabel(side)}发动喊话【${card.name}】：${notes.join('，')}`)
    }
    if (eff.grantShield) grantShieldToStrongest(match, ps)
    if (eff.lockEnemy) lockEnemyStrongest(match, side, opp)
    if (eff.finishTired) finishEnemyTired(match, side, opp)
    return { ok: true }
  }

  // 3. 赛场动作卡（数据驱动）
  if (card.type === 'action' && card.actionEffect) {
    const eff = card.actionEffect

    if (eff.kind === 'advance') {
      if (match.ballOwner !== side || match.ballZone === gZone || !hasActivePlayerInZone(ps, match.ballZone)) {
        return { ok: false, error: `需在我方控球、有可行动球员且未到敌方禁区时使用「${card.name}」` }
      }
      if (isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === gZone) {
        return { ok: false, error: '先手第 1 回合暂禁攻入敌方禁区' }
      }
      payCard()
      ps.discard.push(card.id)
      const activeCount = ps.zones[match.ballZone].filter((bp) => !bp.locked).length
      const skip = Boolean(eff.outnumberSkip && activeCount >= 2)
      resolveAdvance(
        match,
        ps,
        opp,
        eff.bonus,
        skip,
        undefined,
        skip
          ? `🤝 以多打少！${sideLabel(side)}双人【${card.name}】直接跳过对抗推进至【${zoneLabelForPlayer(nextZoneTowardGoal(side, match.ballZone))}】！`
          : undefined,
      )
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'steal') {
      if (match.ballOwner === side || !hasActivePlayerInZone(ps, match.ballZone)) {
        return { ok: false, error: `需在对手控球且当前球区有可行动己方球员时使用「${card.name}」` }
      }
      payCard()
      ps.discard.push(card.id)
      resolveSteal(match, ps, opp, eff.bonus, Boolean(eff.fastBreak))
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'direct_pass') {
      if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合暂禁直传攻入敌方禁区' }
      const validZone =
        eff.fromZone === 'mid'
          ? match.ballZone === 1
          : eff.fromZone === 'back'
            ? match.ballZone === bZone
            : match.ballZone !== gZone
      if (match.ballOwner !== side || !validZone || !hasActivePlayerInZone(ps, match.ballZone)) {
        return { ok: false, error: `当前球区不满足「${card.name}」的发动条件` }
      }
      payCard()
      ps.discard.push(card.id)
      resolveAdvance(match, ps, opp, 0, true, gZone)
      if (eff.heal) healAllBoard(ps, eff.heal)
      if (eff.draw) drawCards(ps, eff.draw)
      if (eff.gainAp) {
        ps.ap += eff.gainAp
        pushLog(match, side, 'play', `⚡ 【${card.name}】返还 +${eff.gainAp} AP`)
      }
      return { ok: true }
    }

    if (eff.kind === 'clear_ball') {
      if (match.ballZone !== bZone || !hasActivePlayerInZone(ps, bZone)) {
        return { ok: false, error: `需在球位于己方后场且后场有己方球员时才能发动「${card.name}」` }
      }
      payCard()
      ps.discard.push(card.id)
      const dest: PitchCardZone = eff.toEnemyGoal && !isT1NoShot(match, side) ? gZone : 1
      match.ballOwner = side
      match.ballZone = dest
      const uids = ps.zones[bZone].filter((bp) => !bp.locked).map((bp) => bp.uid)
      pushLog(
        match,
        side,
        'play',
        `🦶 强行解围！${sideLabel(side)}【${card.name}】无视战力，直接夺权踢至【${zoneLabelForPlayer(dest)}】！`,
      )
      for (const uid of uids) spendStamina(match, ps, bZone, uid, 1)
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'move_ally_forward') {
      const canMoveMid = ps.zones[1].length > 0 && ps.zones[gZone].length < PITCH_CARDS_MAX_ZONE_PLAYERS
      const canMoveBack = ps.zones[bZone].length > 0 && ps.zones[1].length < PITCH_CARDS_MAX_ZONE_PLAYERS
      if (!canMoveMid && !canMoveBack) {
        return { ok: false, error: '当前没有可前插的己方球员或前方区域已满' }
      }
      payCard()
      ps.discard.push(card.id)
      moveAllyForward(match, ps)
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'pull_enemy_out') {
      if (opp.zones[ownBackZone(opp.side)].length === 0) {
        return { ok: false, error: '对手后场当前没有可拉扯的防守球员' }
      }
      payCard()
      ps.discard.push(card.id)
      pullEnemyOutOfBack(match, side, opp)
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'sap_stamina') {
      if (totalBoardOutfield(opp) === 0) {
        return { ok: false, error: '对手场上当前没有外场球员' }
      }
      payCard()
      ps.discard.push(card.id)
      sapEnemyStamina(match, side, opp, match.ballZone, eff.amount ?? 1)
      if (eff.draw) drawCards(ps, eff.draw)
      return { ok: true }
    }

    if (eff.kind === 'shot') {
      if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止射门' }
      let shotZone: PitchCardZone
      let isLong = false
      if (eff.anyAttackZone) {
        if (match.ballOwner !== side || (match.ballZone !== 1 && match.ballZone !== gZone)) {
          return { ok: false, error: `需在中场或敌方后场控球时才能发动「${card.name}」` }
        }
        shotZone = match.ballZone
        isLong = shotZone === 1
      } else {
        shotZone = eff.fromMidfield ? 1 : gZone
        isLong = Boolean(eff.fromMidfield)
        if (match.ballOwner !== side || match.ballZone !== shotZone) {
          return {
            ok: false,
            error: isLong ? `需在中场控球时才能发动「${card.name}」` : `需在敌方后场控球时才能发动「${card.name}」`,
          }
        }
      }
      const shooter = pickBestShooter(ps, shotZone, eff.bonus, { longshot: isLong })
      if (!shooter) return { ok: false, error: `${isLong ? '中场' : '敌方后场'}没有可起脚的己方球员` }
      payCard()
      ps.discard.push(card.id)
      resolveShot(match, ps, opp, shooter, shotZone, eff.bonus, {
        longshot: isLong,
        ignoreBlockers: Boolean(eff.ignoreBlockers),
        coinInstantGoal: Boolean(eff.coinInstantGoal),
        coinBonus: eff.coinBonus,
        coinIgnoreBlockers: Boolean(eff.coinIgnoreBlockers),
      })
      if (eff.draw && !match.ended) {
        drawCards(ps, eff.draw)
        pushLog(match, side, 'play', `${sideLabel(side)}【${card.name}】顺势抽 ${eff.draw} 张牌`)
      }
      return { ok: true }
    }
  }

  return { ok: false, error: '该卡牌暂无法在当前局面打出' }
}
