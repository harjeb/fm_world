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
  PitchCardZone,
} from './types.ts'

export const PITCH_CARDS_HAND_CAP = 7
export const PITCH_CARDS_OPENING_HAND = 5
export const PITCH_CARDS_DRAW_PER_TURN = 2
export const PITCH_CARDS_MAX_ZONE_PLAYERS = 2
export const PITCH_CARDS_MAX_BOARD_PLAYERS = 5
export const PITCH_CARDS_MAX_AP = 6
export const PITCH_CARDS_TURN_LIMIT = 16
export const PITCH_CARDS_GOALS_TO_WIN = 3
export const PITCH_CARDS_ROTATE_RECYCLE_COUNT = 4

export function ownBackZone(side: PitchCardSide): PitchCardZone {
  return side === 0 ? 0 : 2
}

export function oppBackZone(side: PitchCardSide): PitchCardZone {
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

export function isT1NoShot(match: PitchCardMatchState, side: PitchCardSide): boolean {
  return match.round === 1 && side === match.firstSide
}

function nextRand(match: PitchCardMatchState): number {
  let a = (match.rngState + 0x6d2b79f5) | 0
  match.rngState = a >>> 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function shuffleWithMatchRng<T>(match: PitchCardMatchState, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(match) * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function pushLog(match: PitchCardMatchState, side: PitchCardSide, kind: PitchCardLogEntry['kind'], text: string): void {
  match.logs.unshift({ round: match.round, side, kind, text })
  if (match.logs.length > 80) match.logs.length = 80
}

export function effectiveCardCost(ps: PitchCardSideState, opp: PitchCardSideState, card: PitchCardDef): number {
  let cost = card.cost
  if (card.id === 'sh_berate' && ps.score < opp.score) cost = 0
  if (card.id === 'sh_focus' && ps.score > opp.score) cost = Math.max(0, cost - 1)
  if (card.type === 'action') cost = Math.max(0, cost - ps.actionDiscount)
  return cost
}

export function zoneAtkPower(match: PitchCardMatchState, ps: PitchCardSideState, z: PitchCardZone): number {
  let total = 0
  for (const bp of ps.zones[z]) {
    const def = PITCH_CARDS[bp.cardId]
    total += def.atk ?? 0
    if (def.tags?.includes('fast_entry') && bp.enteredTurn === match.round) total += 2
  }
  return total + ps.turnAtkBonus
}

export function zoneDefPower(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  z: PitchCardZone,
  opp: PitchCardSideState,
): number {
  let total = 0
  for (const bp of ps.zones[z]) {
    if (opp.strippedUid === bp.uid) continue
    total += PITCH_CARDS[bp.cardId].def ?? 0
  }
  if (z === ownBackZone(ps.side) && ps.focusUntilRound >= match.round) total += 2
  return total
}

export function goalLineDefense(
  match: PitchCardMatchState,
  defender: PitchCardSideState,
  attacker: PitchCardSideState,
  shotTags: readonly string[] = [],
): number {
  const gkDef = PITCH_CARDS[defender.gkId]
  let total = gkDef.save ?? 2
  if (shotTags.includes('longshot') && gkDef.tags?.includes('anti_longshot')) total += 1

  const back = defender.zones[ownBackZone(defender.side)]
  let blockers = back
    .filter((bp) => attacker.strippedUid !== bp.uid)
    .map((bp) => {
      const d = PITCH_CARDS[bp.cardId]
      const blk = (d.blockBonus ?? 1) + (shotTags.includes('cross') && d.tags?.includes('anti_cross') ? 1 : 0)
      return { bp, blk }
    })
    .sort((a, b) => b.blk - a.blk)

  if (shotTags.includes('longshot') && blockers.length > 0) {
    blockers = blockers.slice(1)
  }
  for (const item of blockers) total += item.blk
  if (defender.focusUntilRound >= match.round) total += 2

  const suddenDeathPenalty = match.round > PITCH_CARDS_TURN_LIMIT ? (match.round - PITCH_CARDS_TURN_LIMIT) * 2 : 0
  return Math.max(1, total - suddenDeathPenalty)
}

export function pickBestShooter(
  ps: PitchCardSideState,
  z: PitchCardZone,
  shotTags: readonly string[] = [],
): PitchCardBoardPlayer | null {
  if (!ps.zones[z].length) return null
  return [...ps.zones[z]].sort((a, b) => {
    const da = PITCH_CARDS[a.cardId]
    const db = PITCH_CARDS[b.cardId]
    const va =
      (da.shoot ?? 0) +
      (shotTags.includes('cross') && da.tags?.includes('cross_3') ? 3 : 0) +
      (shotTags.includes('longshot') && da.tags?.includes('longshot_2') ? 2 : 0)
    const vb =
      (db.shoot ?? 0) +
      (shotTags.includes('cross') && db.tags?.includes('cross_3') ? 3 : 0) +
      (shotTags.includes('longshot') && db.tags?.includes('longshot_2') ? 2 : 0)
    return vb - va
  })[0] ?? null
}

function drawCards(ps: PitchCardSideState, count: number): void {
  for (let i = 0; i < count; i++) {
    if (ps.deck.length === 0) break
    const cardId = ps.deck.shift()!
    if (ps.hand.length < PITCH_CARDS_HAND_CAP) ps.hand.push(cardId)
    else ps.discard.push(cardId)
  }
}

function spendStamina(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  bp: PitchCardBoardPlayer,
  z: PitchCardZone,
  amount: number,
): void {
  bp.stamina -= amount
  if (bp.stamina <= 0) {
    const idx = ps.zones[z].indexOf(bp)
    if (idx !== -1) ps.zones[z].splice(idx, 1)
    ps.discard.push(bp.cardId)
    pushLog(match, ps.side, 'warn', `${ps.side === 0 ? '我方' : '对手'}的 ${PITCH_CARDS[bp.cardId].name} 体能耗尽下场休息`)
  }
}

function checkWinner(match: PitchCardMatchState): boolean {
  if (match.ended) return true
  const [p0, p1] = match.sides
  if (p0.score >= PITCH_CARDS_GOALS_TO_WIN || p1.score >= PITCH_CARDS_GOALS_TO_WIN) {
    match.ended = true
    match.winner = p0.score >= PITCH_CARDS_GOALS_TO_WIN ? 0 : 1
    match.winReason = 'goals_3'
    pushLog(match, match.winner, 'end', `终场哨响！${match.winner === 0 ? '我方' : '对手'}率先攻入 3 球获胜（${p0.score}:${p1.score}）`)
    return true
  }
  if (match.round > PITCH_CARDS_TURN_LIMIT && p0.score !== p1.score) {
    match.ended = true
    match.winner = p0.score > p1.score ? 0 : 1
    match.winReason = match.round === PITCH_CARDS_TURN_LIMIT + 1 ? 'turn_limit_score' : 'sudden_death'
    pushLog(match, match.winner, 'end', `终场哨响！${match.winner === 0 ? '我方' : '对手'}以 ${p0.score}:${p1.score} 胜出`)
    return true
  }
  return false
}

function beginTurn(match: PitchCardMatchState, side: PitchCardSide): void {
  if (checkWinner(match)) return
  match.activeSide = side
  const ps = match.sides[side]
  if (ps.deck.length === 0 && ps.hand.length === 0) {
    match.ended = true
    match.winner = side === 0 ? 1 : 0
    match.winReason = 'deck_out'
    pushLog(match, match.winner, 'end', `${side === 0 ? '我方' : '对手'}牌库与手牌彻底耗尽，体力崩盘判负！`)
    return
  }
  ps.maxAp = Math.min(PITCH_CARDS_MAX_AP, ps.maxAp + 1)
  ps.ap = ps.maxAp
  ps.turnAtkBonus = 0
  ps.turnShotBonus = 0
  ps.singleShotBonus = 0
  ps.actionDiscount = 0
  ps.fireUpZone = null
  ps.usedAdvanceDraw = false
  ps.strippedUid = null
  ps.usedBaseAdv = false
  ps.usedBaseShot = false
  ps.usedBaseSteal = false
  ps.usedDiscardAp = false

  drawCards(ps, PITCH_CARDS_DRAW_PER_TURN)
  pushLog(match, side, 'turn', `第 ${match.round} 回合 · ${side === 0 ? '我方回合' : '对手回合'}（AP ${ps.ap} · 牌库 ${ps.deck.length}）`)
}

export interface CreatePitchCardMatchParams {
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

export function createPitchCardMatch(params: CreatePitchCardMatchParams): PitchCardMatchState {
  const match: PitchCardMatchState = {
    version: 1,
    matchId: params.matchId,
    mode: params.mode,
    seed: params.seed >>> 0,
    rngState: (params.seed >>> 0) || 1,
    uidSeq: 1,
    round: 1,
    firstSide: params.firstSide,
    activeSide: params.firstSide,
    ballZone: 1,
    ballOwner: params.firstSide,
    rebound: false,
    ended: false,
    opponentGhostId: params.opponentGhostId,
    sides: [
      makeSideState(0, params.playerName, params.playerDeckName, params.playerStyle, params.playerCards, params.firstSide === 0),
      makeSideState(1, params.opponentName, params.opponentDeckName, params.opponentStyle, params.opponentCards, params.firstSide === 1),
    ],
    logs: [],
  }

  for (const ps of match.sides) {
    shuffleWithMatchRng(match, ps.deck)
    const opening = ps.deck.splice(0, PITCH_CARDS_OPENING_HAND)
    // 自动智能开局换牌（把超过 2 张的 3 费卡洗回重抽）
    const keep: PitchCardId[] = []
    const swap: PitchCardId[] = []
    for (const id of opening) {
      if (PITCH_CARDS[id].cost >= 3 && swap.length < 2) swap.push(id)
      else keep.push(id)
    }
    if (swap.length > 0) {
      const drawn = ps.deck.splice(0, swap.length)
      ps.deck.push(...swap)
      shuffleWithMatchRng(match, ps.deck)
      keep.push(...drawn)
    }
    ps.hand = keep
  }

  pushLog(match, params.firstSide, 'turn', `开球！${params.playerDeckName} vs ${params.opponentDeckName}`)
  beginTurn(match, params.firstSide)
  return match
}

function makeSideState(
  side: PitchCardSide,
  ownerName: string,
  deckName: string,
  coachStyle: PitchCardCoachStyle,
  cards: readonly PitchCardId[],
  isFirst: boolean,
): PitchCardSideState {
  return {
    side,
    ownerName,
    deckName,
    coachStyle,
    deck: [...cards],
    hand: [],
    discard: [],
    gkId: 'gk_base',
    zones: [[], [], []],
    trapId: null,
    score: 0,
    ap: 0,
    maxAp: isFirst ? 1 : 2, // beginTurn +1 -> 先手 T1=2AP, 后手 T1=3AP
    coinAvailable: !isFirst,
    turnAtkBonus: 0,
    turnShotBonus: 0,
    singleShotBonus: 0,
    focusUntilRound: -1,
    actionDiscount: 0,
    fireUpZone: null,
    usedAdvanceDraw: false,
    strippedUid: null,
    usedBaseAdv: false,
    usedBaseShot: false,
    usedBaseSteal: false,
    usedDiscardAp: false,
  }
}

function resolveShot(
  match: PitchCardMatchState,
  att: PitchCardSideState,
  def: PitchCardSideState,
  shooter: PitchCardBoardPlayer,
  shotZone: PitchCardZone,
  actionBonus: number,
  shotTags: readonly string[],
): void {
  const shooterDef = PITCH_CARDS[shooter.cardId]
  let power = (shooterDef.shoot ?? 1) + actionBonus + att.turnShotBonus + att.singleShotBonus
  att.singleShotBonus = 0
  if (shotTags.includes('cross') && shooterDef.tags?.includes('cross_3')) power += 3
  if (shotTags.includes('longshot') && shooterDef.tags?.includes('longshot_2')) power += 2
  if (match.rebound && shooterDef.tags?.includes('rebound_2')) power += 2

  let trapBonus = 0
  if (def.trapId === 'trap_save' || def.trapId === 'trap_wall') {
    const tr = PITCH_CARDS[def.trapId]
    def.discard.push(def.trapId)
    def.trapId = null
    if (tr.id === 'trap_save') {
      trapBonus += 3
      pushLog(match, def.side, 'trap', `翻开预置【${tr.name}】！${def.side === 0 ? '我方' : '对手'}门线防线 +3`)
    } else {
      power = Math.max(0, power - 2)
      drawCards(def, 1)
      pushLog(match, def.side, 'trap', `翻开预置【${tr.name}】！射门威力 -2 且抽 1 牌`)
    }
  }

  const gDef = goalLineDefense(match, def, att, shotTags) + trapBonus

  spendStamina(match, att, shooter, shotZone, 1)
  const bZ = ownBackZone(def.side)
  let skipped = false
  for (const blk of [...def.zones[bZ]]) {
    if (att.strippedUid === blk.uid) continue
    if (shotTags.includes('longshot') && !skipped) {
      skipped = true
      continue
    }
    spendStamina(match, def, blk, bZ, 1)
  }

  if (power > gDef) {
    att.score++
    match.ballZone = 1
    match.ballOwner = def.side
    match.rebound = false
    const seq = (match.lastGoalEvent?.seq ?? 0) + 1
    match.lastGoalEvent = {
      seq,
      scorerSide: att.side,
      scorerName: shooterDef.name,
      power,
      defense: gDef,
      scoreHome: match.sides[0].score,
      scoreAway: match.sides[1].score,
    }
    pushLog(match, att.side, 'goal', `GOAL!! ${shooterDef.name} 破门得分（威力 ${power} > 防线 ${gDef}）！比分 ${match.sides[0].score}:${match.sides[1].score}`)
  } else if (power === gDef) {
    match.ballZone = oppBackZone(att.side)
    match.rebound = true
    pushLog(match, att.side, 'shout', `门将脱手！（威力 ${power} = 防线 ${gDef}）禁区出现【二点球】`)
  } else {
    match.ballZone = ownBackZone(def.side)
    match.ballOwner = def.side
    match.rebound = false
    if (PITCH_CARDS[def.gkId].tags?.includes('counter_draw')) drawCards(def, 1)
    pushLog(match, def.side, 'play', `${PITCH_CARDS[def.gkId].name} 神扑没收（威力 ${power} < 防线 ${gDef}），球权转交${def.side === 0 ? '我方' : '对手'}`)
  }
  checkWinner(match)
}

function resolveAdvance(
  match: PitchCardMatchState,
  att: PitchCardSideState,
  def: PitchCardSideState,
  bonus: number,
  label: string,
  drawOnSuccess: boolean,
): { ok: true } | { ok: false; error: string } {
  const z = match.ballZone
  if (!att.zones[z].length) return { ok: false, error: `在${zoneLabelForPlayer(z)}没有己方球员` }
  const aP = zoneAtkPower(match, att, z) + bonus
  const dP = zoneDefPower(match, def, z, att)
  if (aP <= dP) return { ok: false, error: `推进力量不足（进攻 ${aP} ≤ 对手防守 ${dP}）` }

  spendStamina(match, att, att.zones[z][0], z, 1)
  if (def.zones[z].length) spendStamina(match, def, def.zones[z][0], z, 1)

  const tz = nextZoneTowardGoal(att.side, z)
  if (tz === oppBackZone(att.side) && def.trapId === 'trap_offside') {
    def.discard.push(def.trapId)
    def.trapId = null
    match.ballOwner = def.side
    match.ballZone = ownBackZone(def.side)
    match.rebound = false
    pushLog(match, def.side, 'trap', `翻开预置【造越位陷阱】！强行打断${label}并夺回球权`)
    return { ok: true }
  }

  match.ballZone = tz
  match.rebound = false
  if (drawOnSuccess) drawCards(att, 1)
  if (!att.usedAdvanceDraw && att.zones.some((zl) => zl.some((bp) => PITCH_CARDS[bp.cardId].tags?.includes('advance_draw')))) {
    att.usedAdvanceDraw = true
    drawCards(att, 1)
    pushLog(match, att.side, 'play', '中场节拍器触发：推进成功抽 1 张牌')
  }
  pushLog(match, att.side, 'play', `${att.side === 0 ? '我方' : '对手'}【${label}】推进至${zoneLabelForPlayer(tz)}（${aP} > ${dP}）`)
  return { ok: true }
}

export type PitchCardMoveResult = { ok: true } | { ok: false; error: string }

export function applyPitchCardMove(
  match: PitchCardMatchState,
  side: PitchCardSide,
  move: PitchCardMove,
): PitchCardMoveResult {
  if (match.ended) return { ok: false, error: '本局已经结束' }
  if (match.activeSide !== side) return { ok: false, error: '当前不是你的回合' }

  const ps = match.sides[side]
  const opp = match.sides[side === 0 ? 1 : 0]
  const who = side === 0 ? '我方' : '对手'

  if (move.type === 'use_coin') {
    if (!ps.coinAvailable) return { ok: false, error: '没有可用的中圈抢开币' }
    ps.coinAvailable = false
    ps.ap += 1
    pushLog(match, side, 'play', `${who}使用【中圈抢开】，本回合 +1 AP`)
    return { ok: true }
  }

  if (move.type === 'discard_for_ap') {
    if (ps.usedDiscardAp) return { ok: false, error: '本回合已使用过弃牌调息' }
    if (!Number.isInteger(move.handIndex) || move.handIndex < 0 || move.handIndex >= ps.hand.length) {
      return { ok: false, error: '无效的手牌序号' }
    }
    const [dropped] = ps.hand.splice(move.handIndex, 1)
    ps.discard.push(dropped)
    ps.ap += 1
    ps.usedDiscardAp = true
    pushLog(match, side, 'play', `${who}[弃牌调息]弃置 ${PITCH_CARDS[dropped].name}，获得 +1 AP`)
    return { ok: true }
  }

  if (move.type === 'base_advance') {
    if (ps.usedBaseAdv) return { ok: false, error: '本回合已使用过基础推进' }
    if (ps.ap < 1) return { ok: false, error: 'AP 不足（需要 1 AP）' }
    if (match.ballOwner !== side) return { ok: false, error: '当前无球，无法推进' }
    if (match.ballZone === oppBackZone(side)) return { ok: false, error: '球已在敌方禁区，可直接射门' }
    if (isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === oppBackZone(side)) {
      return { ok: false, error: '先手第 1 回合禁止推入敌方禁区' }
    }
    const r = resolveAdvance(match, ps, opp, 0, '基础推进 1AP', false)
    if (!r.ok) return r
    ps.ap -= 1
    ps.usedBaseAdv = true
    return { ok: true }
  }

  if (move.type === 'base_shot') {
    if (ps.usedBaseShot) return { ok: false, error: '本回合已使用过基础射门' }
    if (ps.ap < 1) return { ok: false, error: 'AP 不足（需要 1 AP）' }
    if (match.ballOwner !== side) return { ok: false, error: '当前无球，无法射门' }
    if (match.ballZone !== oppBackZone(side)) return { ok: false, error: '需要球在敌方后场（禁区）才能基础射门' }
    if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止射门' }
    const shooter = pickBestShooter(ps, match.ballZone, [])
    if (!shooter) return { ok: false, error: '敌方后场没有己方进攻球员' }
    ps.ap -= 1
    ps.usedBaseShot = true
    pushLog(match, side, 'play', `${who}[基础射门 1AP]由 ${PITCH_CARDS[shooter.cardId].name} 起脚`)
    resolveShot(match, ps, opp, shooter, match.ballZone, 0, [])
    return { ok: true }
  }

  if (move.type === 'base_steal') {
    if (ps.usedBaseSteal) return { ok: false, error: '本回合已使用过基础逼抢' }
    if (ps.ap < 1) return { ok: false, error: 'AP 不足（需要 1 AP）' }
    if (match.ballOwner === side) return { ok: false, error: '当前已持有球权' }
    if (!ps.zones[match.ballZone].length) return { ok: false, error: `在${zoneLabelForPlayer(match.ballZone)}没有己方防守球员` }
    const bonus = ps.zones[match.ballZone].some((b) => PITCH_CARDS[b.cardId].tags?.includes('steal_1')) ? 1 : 0
    const myD = zoneDefPower(match, ps, match.ballZone, opp) + bonus
    const thA = zoneAtkPower(match, opp, match.ballZone)
    if (myD <= thA) return { ok: false, error: `基础逼抢失败（防守 ${myD} ≤ 对手控球 ${thA}）` }
    ps.ap -= 1
    ps.usedBaseSteal = true
    spendStamina(match, ps, ps.zones[match.ballZone][0], match.ballZone, 1)
    match.ballOwner = side
    match.rebound = false
    pushLog(match, side, 'play', `${who}[基础逼抢 1AP]夺回球权（${myD} > ${thA}）`)
    return { ok: true }
  }

  if (move.type === 'end_turn') {
    if (ps.fireUpZone !== null) {
      for (const bp of [...ps.zones[ps.fireUpZone]]) {
        spendStamina(match, ps, bp, ps.fireUpZone, 1)
      }
    }
    if (ps.deck.length === 0) {
      if (ps.hand.length > 0) {
        const dropped = ps.hand.pop()!
        ps.discard.push(dropped)
        pushLog(match, side, 'warn', `[体力透支] ${who}牌库见底，弃置手牌 ${PITCH_CARDS[dropped].name}`)
      }
      for (const z of [0, 1, 2] as PitchCardZone[]) {
        for (const bp of [...ps.zones[z]]) spendStamina(match, ps, bp, z, 1)
      }
    }
    if (checkWinner(match)) return { ok: true }
    const nextSide: PitchCardSide = side === 0 ? 1 : 0
    if (nextSide === match.firstSide) match.round++
    beginTurn(match, nextSide)
    return { ok: true }
  }

  // ===== play_card =====
  if (!Number.isInteger(move.handIndex) || move.handIndex < 0 || move.handIndex >= ps.hand.length) {
    return { ok: false, error: '无效的手牌序号' }
  }
  const cardId = ps.hand[move.handIndex]
  const card = PITCH_CARDS[cardId]
  const cost = effectiveCardCost(ps, opp, card)
  if (cost > ps.ap) return { ok: false, error: `AP 不足（需要 ${cost} AP，当前 ${ps.ap} AP）` }

  if (card.type === 'player') {
    if (card.pos === 'GK') {
      ps.hand.splice(move.handIndex, 1)
      ps.ap -= cost
      if (ps.gkId !== 'gk_base') ps.discard.push(ps.gkId)
      ps.gkId = cardId
      pushLog(match, side, 'play', `${who}换上门将【${card.name}】（扑救 ${card.save}）`)
      return { ok: true }
    }
    const targetZone = move.zone
    if (targetZone !== 0 && targetZone !== 1 && targetZone !== 2) {
      return { ok: false, error: '请选择部署区域' }
    }
    const zoneFull = ps.zones[targetZone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
    const boardFull = totalBoardOutfield(ps) >= PITCH_CARDS_MAX_BOARD_PLAYERS
    if (zoneFull || boardFull) {
      const vZ = move.subVictimZone
      const vUid = move.subVictimUid
      if (vZ !== 0 && vZ !== 1 && vZ !== 2) return { ok: false, error: '场上或该区已满，请选择 1 名旧球员换下' }
      if (zoneFull && vZ !== targetZone) return { ok: false, error: '该区域已满 2 人，必须换下同区球员' }
      const vIdx = ps.zones[vZ].findIndex((b) => b.uid === vUid)
      if (vIdx === -1) return { ok: false, error: '未找到要换下的球员' }
      const [vic] = ps.zones[vZ].splice(vIdx, 1)
      ps.discard.push(vic.cardId)
      pushLog(match, side, 'play', `[主动换人] ${who}用 ${card.name} 换下 ${PITCH_CARDS[vic.cardId].name}（余体 ${vic.stamina}）`)
    } else {
      pushLog(match, side, 'play', `${who}在${zoneLabelForPlayer(targetZone)}部署 ${card.name}`)
    }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.zones[targetZone].push({
      uid: match.uidSeq++,
      cardId,
      stamina: card.stamina ?? 2,
      maxStamina: card.stamina ?? 2,
      yellowCard: false,
      enteredTurn: match.round,
    })
    return { ok: true }
  }

  if (card.type === 'trap') {
    if (ps.trapId) return { ok: false, error: '预置反制槽已有暗置卡牌' }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.trapId = cardId
    pushLog(match, side, 'trap', `${who}盖下了 1 张【预置反制卡】`)
    return { ok: true }
  }

  if (card.type === 'shout') {
    if (card.id === 'sh_encourage' && ps.score > opp.score) {
      return { ok: false, error: '【鼓励】仅在平局或落后时可用' }
    }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.discard.push(cardId)
    if (card.id === 'sh_encourage') {
      ps.turnAtkBonus += 2
      ps.turnShotBonus += 2
      drawCards(ps, 1)
      pushLog(match, side, 'shout', `${who}喊话【鼓励】：全队推进/射门 +2 并抽 1 牌`)
    } else if (card.id === 'sh_fireup') {
      ps.turnAtkBonus += 3
      ps.turnShotBonus += 3
      ps.fireUpZone = match.ballZone
      pushLog(match, side, 'shout', `${who}喊话【点燃斗志】：全队推进/射门 +3`)
    } else if (card.id === 'sh_berate') {
      ps.singleShotBonus += 4
      pushLog(match, side, 'shout', `${who}喊话【严厉斥责】：下一次射门威力 +4`)
    } else if (card.id === 'sh_focus') {
      ps.focusUntilRound = match.round + 1
      pushLog(match, side, 'shout', `${who}喊话【保持专注】：己方后场与门线防线 +2`)
    } else if (card.id === 'sh_calm') {
      for (const z of [0, 1, 2] as PitchCardZone[]) {
        for (const bp of ps.zones[z]) {
          bp.yellowCard = false
          bp.stamina = Math.min(bp.maxStamina, bp.stamina + 1)
        }
      }
      drawCards(ps, 1)
      pushLog(match, side, 'shout', `${who}喊话【冷静下来】：清黄牌、全员回 1 体能并抽 1 牌`)
    } else if (card.id === 'sh_nopressure') {
      ps.actionDiscount += 2
      pushLog(match, side, 'shout', `${who}喊话【卸下包袱】：下一张动作卡费用 -2`)
    }
    return { ok: true }
  }

  // ===== action cards =====
  if (card.id === 'act_rotate') {
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    const rec = ps.discard.splice(0, Math.min(PITCH_CARDS_ROTATE_RECYCLE_COUNT, ps.discard.length))
    ps.deck.push(...rec)
    shuffleWithMatchRng(match, ps.deck)
    drawCards(ps, 2)
    for (const z of [0, 1, 2] as PitchCardZone[]) {
      for (const bp of ps.zones[z]) bp.stamina = Math.min(bp.maxStamina, bp.stamina + 1)
    }
    pushLog(match, side, 'play', `${who}发动【战术轮换】：洗回 ${rec.length} 张牌、抽 2 张并全员回 1 体能`)
    return { ok: true }
  }

  if (card.id === 'act_tackle' || card.id === 'act_press_steal') {
    if (match.ballOwner === side) return { ok: false, error: '抢断动作仅在无球时可用' }
    if (!ps.zones[match.ballZone].length) return { ok: false, error: `在${zoneLabelForPlayer(match.ballZone)}没有己方球员` }
    const bonus =
      (card.id === 'act_press_steal' ? 5 : 3) +
      (ps.zones[match.ballZone].some((b) => PITCH_CARDS[b.cardId].tags?.includes('steal_1')) ? 1 : 0)
    const myD = zoneDefPower(match, ps, match.ballZone, opp) + bonus
    const thA = zoneAtkPower(match, opp, match.ballZone)
    if (myD <= thA) return { ok: false, error: `抢断力量不足（防守 ${myD} ≤ 对手控球 ${thA}）` }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    const actor = ps.zones[match.ballZone][0]
    if (card.id === 'act_tackle') {
      if (actor.yellowCard) spendStamina(match, ps, actor, match.ballZone, 99)
      else {
        actor.yellowCard = true
        spendStamina(match, ps, actor, match.ballZone, 1)
      }
    } else {
      spendStamina(match, ps, actor, match.ballZone, 1)
    }
    match.ballOwner = side
    match.rebound = false
    if (card.id === 'act_press_steal' && match.ballZone !== oppBackZone(side)) {
      match.ballZone = nextZoneTowardGoal(side, match.ballZone)
    }
    pushLog(match, side, 'play', `${who}打出【${card.name}】抢断成功（${myD} > ${thA}），球权进入${zoneLabelForPlayer(match.ballZone)}`)
    return { ok: true }
  }

  if (match.ballOwner !== side) return { ok: false, error: '当前无球，请先夺回球权或布置防守' }

  if (card.id === 'act_through') {
    if (match.ballZone !== 1 || !ps.zones[1].length) return { ok: false, error: '【手术刀直塞】需要球在中场且我方中场有人' }
    if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止直接攻入敌方禁区' }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    spendStamina(match, ps, ps.zones[1][0], 1, 1)
    if (opp.trapId === 'trap_offside') {
      opp.discard.push(opp.trapId)
      opp.trapId = null
      match.ballOwner = opp.side
      match.ballZone = ownBackZone(opp.side)
      pushLog(match, opp.side, 'trap', `翻开预置【造越位陷阱】！打断${who}的手术刀直塞并夺权`)
    } else {
      match.ballZone = oppBackZone(side)
      drawCards(ps, 1)
      pushLog(match, side, 'play', `${who}打出【手术刀直塞】，直插${zoneLabelForPlayer(match.ballZone)}并抽 1 牌`)
    }
    return { ok: true }
  }

  if (card.id === 'act_counter_long') {
    if (match.ballZone !== ownBackZone(side) || !ps.zones[ownBackZone(side)].length) {
      return { ok: false, error: '【防反长传】仅在球位于己方后场且有人时可用' }
    }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    spendStamina(match, ps, ps.zones[ownBackZone(side)][0], ownBackZone(side), 1)
    if (opp.trapId === 'trap_offside') {
      opp.discard.push(opp.trapId)
      opp.trapId = null
      match.ballOwner = opp.side
      match.ballZone = ownBackZone(opp.side)
      pushLog(match, opp.side, 'trap', `翻开预置【造越位陷阱】！截断${who}防反长传`)
    } else {
      match.ballZone = oppBackZone(side)
      drawCards(ps, 1)
      pushLog(match, side, 'play', `${who}发动【防反长传】，直接打入${zoneLabelForPlayer(match.ballZone)}并抽 1 牌`)
    }
    return { ok: true }
  }

  if (card.id === 'act_longshot') {
    if (match.ballZone !== 1 || !ps.zones[1].length) return { ok: false, error: '【30米重炮】需要球在中场且我方中场有人' }
    if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止射门' }
    const shooter = pickBestShooter(ps, 1, ['longshot'])!
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    pushLog(match, side, 'play', `${who}中场发动【30米重炮】，${PITCH_CARDS[shooter.cardId].name} 轰门`)
    resolveShot(match, ps, opp, shooter, 1, 4, ['longshot'])
    return { ok: true }
  }

  if (card.id === 'act_cross' || card.id === 'act_lowshot' || card.id === 'act_sub_rush') {
    if (card.id === 'act_sub_rush' && !match.rebound) return { ok: false, error: '【二点补射】仅在门将脱手出现二点球时可用' }
    if (match.ballZone !== oppBackZone(side) || !ps.zones[oppBackZone(side)].length) {
      return { ok: false, error: '需要球在敌方后场（禁区）且我方有进攻球员' }
    }
    if (isT1NoShot(match, side)) return { ok: false, error: '先手第 1 回合禁止射门' }
    const tags = card.id === 'act_cross' ? ['cross'] : card.id === 'act_lowshot' ? ['low'] : ['rebound']
    const bonus = card.id === 'act_cross' ? 3 : 2
    const shooter = pickBestShooter(ps, oppBackZone(side), tags)!
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    pushLog(match, side, 'play', `${who}在禁区打出【${card.name}】，${PITCH_CARDS[shooter.cardId].name} 起脚`)
    resolveShot(match, ps, opp, shooter, oppBackZone(side), bonus, tags)
    return { ok: true }
  }

  if (card.id === 'act_rainbow') {
    if (!ps.zones[match.ballZone].length) return { ok: false, error: `在${zoneLabelForPlayer(match.ballZone)}没有己方球员` }
    let strippedName = ''
    if (opp.zones[match.ballZone].length) {
      const bestDef = [...opp.zones[match.ballZone]].sort(
        (a, b) => (PITCH_CARDS[b.cardId].def ?? 0) - (PITCH_CARDS[a.cardId].def ?? 0),
      )[0]
      ps.strippedUid = bestDef.uid
      strippedName = PITCH_CARDS[bestDef.cardId].name
    }
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    if (strippedName) pushLog(match, side, 'play', `${who}【彩虹过人】晃开 ${strippedName}（本回合防守/协防归 0）`)
    if (
      match.ballZone !== oppBackZone(side) &&
      !(isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === oppBackZone(side))
    ) {
      resolveAdvance(match, ps, opp, 2, '彩虹过人', false)
    }
    return { ok: true }
  }

  if (card.id === 'act_onetwo') {
    if (match.ballZone === oppBackZone(side)) return { ok: false, error: '球已在敌方禁区，可以直接射门' }
    if (isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === oppBackZone(side)) {
      return { ok: false, error: '先手第 1 回合禁止推入敌方禁区' }
    }
    const r = resolveAdvance(match, ps, opp, 2, '二过一撞墙', true)
    if (!r.ok) return r
    ps.hand.splice(move.handIndex, 1)
    ps.ap -= cost
    ps.actionDiscount = 0
    ps.discard.push(cardId)
    return { ok: true }
  }

  return { ok: false, error: '不支持的卡牌动作' }
}
