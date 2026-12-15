import { PITCH_CARDS } from './cards.ts'
import {
  applyPitchCardMove,
  effectiveCardCost,
  goalLineDefense,
  isT1NoShot,
  nextZoneTowardGoal,
  oppBackZone,
  ownBackZone,
  pickBestShooter,
  PITCH_CARDS_HAND_CAP,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  totalBoardOutfield,
  zoneAtkPower,
  zoneDefPower,
} from './engine.ts'
import type { PitchCardMatchState, PitchCardMove, PitchCardSide, PitchCardSideState, PitchCardZone } from './types.ts'

function findSubVictim(
  ps: PitchCardSideState,
  targetZone: PitchCardZone,
  newCardId: string,
): { subVictimZone: PitchCardZone; subVictimUid: number } | null {
  const zoneFull = ps.zones[targetZone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
  const boardFull = totalBoardOutfield(ps) >= PITCH_CARDS_MAX_BOARD_PLAYERS
  if (!zoneFull && !boardFull) return null

  const searchZones: PitchCardZone[] = zoneFull ? [targetZone] : [0, 1, 2]
  let bestZ: PitchCardZone | null = null
  let bestUid = -1
  let lowest = 999
  let victimCardId = ''
  let victimFullStamina = false

  for (const z of searchZones) {
    for (const bp of ps.zones[z]) {
      const def = PITCH_CARDS[bp.cardId]
      const score = bp.stamina * 10 + def.cost
      if (score < lowest) {
        lowest = score
        bestZ = z
        bestUid = bp.uid
        victimCardId = bp.cardId
        victimFullStamina = bp.stamina >= bp.maxStamina
      }
    }
  }
  if (bestZ === null || bestUid === -1) return null
  if (victimCardId === newCardId && victimFullStamina) return null
  return { subVictimZone: bestZ, subVictimUid: bestUid }
}

function chooseShoutMove(
  match: PitchCardMatchState,
  ps: PitchCardSideState,
  opp: PitchCardSideState,
  want: 'attack' | 'defense' | 'draw',
): PitchCardMove | null {
  const obZ = oppBackZone(ps.side)
  for (let i = 0; i < ps.hand.length; i++) {
    const c = PITCH_CARDS[ps.hand[i]]
    if (c.type !== 'shout') continue
    const cost = effectiveCardCost(ps, opp, c)
    if (cost > ps.ap) continue
    if (c.id === 'sh_encourage' && ps.score <= opp.score && (want === 'attack' || want === 'draw')) {
      return { type: 'play_card', handIndex: i }
    }
    if (c.id === 'sh_berate' && ps.score < opp.score && want === 'attack' && ps.zones[obZ].length > 0) {
      return { type: 'play_card', handIndex: i }
    }
    if (c.id === 'sh_fireup' && want === 'attack' && (ps.coachStyle === 'high_press' || ps.score <= opp.score)) {
      return { type: 'play_card', handIndex: i }
    }
    if (c.id === 'sh_nopressure' && want === 'attack' && ps.hand.some((id) => PITCH_CARDS[id].type === 'action' && PITCH_CARDS[id].cost >= 2)) {
      return { type: 'play_card', handIndex: i }
    }
    if (c.id === 'sh_focus' && want === 'defense' && ps.score >= opp.score) {
      return { type: 'play_card', handIndex: i }
    }
    if (c.id === 'sh_calm' && (want === 'draw' || want === 'defense')) {
      const need =
        ps.hand.length <= 3 ||
        ps.zones.some((zl) => zl.some((bp) => bp.stamina < bp.maxStamina || bp.yellowCard))
      if (need) return { type: 'play_card', handIndex: i }
    }
  }
  return null
}

/** 为指定阵营计算下一步最佳确定性动作；返回 null 表示可以结束回合。 */
export function chooseNextPitchCardAiMove(match: PitchCardMatchState, side: PitchCardSide): PitchCardMove | null {
  if (match.ended || match.activeSide !== side) return null
  const ps = match.sides[side]
  const opp = match.sides[side === 0 ? 1 : 0]
  const myBack = ownBackZone(side)
  const theirBack = oppBackZone(side)

  if (ps.coinAvailable && (match.ballOwner === side || match.round >= 2)) {
    return { type: 'use_coin' }
  }

  if (!ps.usedDiscardAp && (ps.ap === 0 || ps.hand.length >= PITCH_CARDS_HAND_CAP)) {
    const junk = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      return (
        (id === 'sh_focus' && ps.score < opp.score) ||
        (id === 'sh_berate' && ps.score >= opp.score) ||
        (c.type === 'trap' && ps.trapId !== null) ||
        (id === 'act_sub_rush' && !match.rebound)
      )
    })
    const drop = junk !== -1 ? junk : ps.hand.length >= PITCH_CARDS_HAND_CAP ? ps.hand.length - 1 : -1
    if (drop !== -1) return { type: 'discard_for_ap', handIndex: drop }
  }

  if (ps.ap <= 0 && !ps.hand.some((id) => effectiveCardCost(ps, opp, PITCH_CARDS[id]) === 0)) {
    return null
  }

  // 升级门将
  const gkIdx = ps.hand.findIndex((id) => {
    const c = PITCH_CARDS[id]
    return (
      c.pos === 'GK' &&
      (c.save ?? 0) > (PITCH_CARDS[ps.gkId].save ?? 0) &&
      c.cost <= ps.ap &&
      (match.ballOwner !== side || ps.coachStyle === 'park_bus')
    )
  })
  if (gkIdx !== -1) return { type: 'play_card', handIndex: gkIdx }

  if (match.ballOwner === side) {
    const inOppBack = match.ballZone === theirBack
    const inMid = match.ballZone === 1

    if (inOppBack && ps.zones[theirBack].length === 0) {
      const pIdx = ps.hand.findIndex((id) => {
        const c = PITCH_CARDS[id]
        return c.type === 'player' && c.pos !== 'GK' && c.cost <= ps.ap
      })
      if (pIdx !== -1) {
        const sub = findSubVictim(ps, theirBack, ps.hand[pIdx])
        if (totalBoardOutfield(ps) < PITCH_CARDS_MAX_BOARD_PLAYERS || sub) {
          return { type: 'play_card', handIndex: pIdx, zone: theirBack, ...(sub ?? {}) }
        }
      }
    }

    if (inOppBack && ps.zones[theirBack].length > 0 && !isT1NoShot(match, side)) {
      const rbIdx = ps.hand.findIndex((id) => id === 'act_rainbow' && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap)
      if (rbIdx !== -1 && opp.zones[theirBack].length > 0 && ps.strippedUid === null) {
        return { type: 'play_card', handIndex: rbIdx }
      }

      const shotIdx = ps.hand.findIndex(
        (id) =>
          (id === 'act_cross' || id === 'act_lowshot' || (id === 'act_sub_rush' && match.rebound)) &&
          effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap,
      )
      if (shotIdx !== -1) {
        const sh = chooseShoutMove(match, ps, opp, 'attack')
        if (sh) return sh
        return { type: 'play_card', handIndex: shotIdx }
      }

      if (!ps.usedBaseShot && ps.ap >= 1) {
        const shooter = pickBestShooter(ps, theirBack, [])!
        const sDef = PITCH_CARDS[shooter.cardId]
        const estP =
          (sDef.shoot ?? 1) +
          ps.turnShotBonus +
          ps.singleShotBonus +
          (match.rebound && sDef.tags?.includes('rebound_2') ? 2 : 0)
        const estD = goalLineDefense(match, opp, ps, [])
        if (estP >= estD - 1 || opp.zones[theirBack].length === 0) {
          const sh = chooseShoutMove(match, ps, opp, 'attack')
          if (sh && ps.ap - effectiveCardCost(ps, opp, PITCH_CARDS[ps.hand[(sh as { handIndex: number }).handIndex]]) >= 1) {
            return sh
          }
          return { type: 'base_shot' }
        }
      }
    }

    if (inMid && ps.zones[1].length > 0 && !isT1NoShot(match, side)) {
      const lIdx = ps.hand.findIndex((id) => id === 'act_longshot' && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap)
      if (lIdx !== -1) {
        const sh = chooseShoutMove(match, ps, opp, 'attack')
        if (sh && ps.ap - effectiveCardCost(ps, opp, PITCH_CARDS[ps.hand[(sh as { handIndex: number }).handIndex]]) >= effectiveCardCost(ps, opp, PITCH_CARDS[ps.hand[lIdx]])) {
          return sh
        }
        return { type: 'play_card', handIndex: lIdx }
      }
    }

    if (!inOppBack) {
      if (ps.zones[match.ballZone].length === 0) {
        const pIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          return c.type === 'player' && c.pos !== 'GK' && c.cost <= ps.ap
        })
        if (pIdx !== -1) {
          const sub = findSubVictim(ps, match.ballZone, ps.hand[pIdx])
          if (totalBoardOutfield(ps) < PITCH_CARDS_MAX_BOARD_PLAYERS || sub) {
            return { type: 'play_card', handIndex: pIdx, zone: match.ballZone, ...(sub ?? {}) }
          }
        }
      }

      if (match.ballZone === myBack && ps.zones[myBack].length > 0) {
        const clIdx = ps.hand.findIndex((id) => id === 'act_counter_long' && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap)
        if (clIdx !== -1) return { type: 'play_card', handIndex: clIdx }
      }

      if (inMid && ps.zones[1].length > 0 && !isT1NoShot(match, side)) {
        const thIdx = ps.hand.findIndex((id) => id === 'act_through' && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap)
        if (thIdx !== -1) return { type: 'play_card', handIndex: thIdx }
      }

      if (
        ps.zones[match.ballZone].length > 0 &&
        !(isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === theirBack)
      ) {
        const advIdx = ps.hand.findIndex(
          (id) => (id === 'act_onetwo' || id === 'act_rainbow') && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap,
        )
        if (advIdx !== -1) {
          const cId = ps.hand[advIdx]
          const strippedBonus =
            cId === 'act_rainbow' && opp.zones[match.ballZone].length > 0
              ? Math.max(...opp.zones[match.ballZone].map((b) => PITCH_CARDS[b.cardId].def ?? 0))
              : 0
          if (zoneAtkPower(match, ps, match.ballZone) + 2 > zoneDefPower(match, opp, match.ballZone, ps) - strippedBonus) {
            return { type: 'play_card', handIndex: advIdx }
          }
        }
        if (!ps.usedBaseAdv && ps.ap >= 1) {
          const curAtk = zoneAtkPower(match, ps, match.ballZone)
          const curDef = zoneDefPower(match, opp, match.ballZone, ps)
          if (curAtk <= curDef) {
            const sh = chooseShoutMove(match, ps, opp, 'attack')
            if (sh) return sh
          } else {
            return { type: 'base_advance' }
          }
        }
      }
    }
  } else {
    // 无球方：先试抢断
    const stIdx = ps.hand.findIndex(
      (id) => (id === 'act_tackle' || id === 'act_press_steal') && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap,
    )
    if (stIdx !== -1 && ps.zones[match.ballZone].length > 0) {
      const cId = ps.hand[stIdx]
      const bonus =
        (cId === 'act_press_steal' ? 5 : 3) +
        (ps.zones[match.ballZone].some((b) => PITCH_CARDS[b.cardId].tags?.includes('steal_1')) ? 1 : 0)
      if (zoneDefPower(match, ps, match.ballZone, opp) + bonus > zoneAtkPower(match, opp, match.ballZone)) {
        return { type: 'play_card', handIndex: stIdx }
      }
    }

    if (!ps.usedBaseSteal && ps.ap >= 1 && ps.zones[match.ballZone].length > 0) {
      const bonus = ps.zones[match.ballZone].some((b) => PITCH_CARDS[b.cardId].tags?.includes('steal_1')) ? 1 : 0
      if (zoneDefPower(match, ps, match.ballZone, opp) + bonus > zoneAtkPower(match, opp, match.ballZone)) {
        return { type: 'base_steal' }
      }
    }

    const defIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      return c.type === 'player' && c.pos === 'DEF' && c.cost <= ps.ap
    })
    if (defIdx !== -1) {
      const canEmpty = ps.zones[myBack].length < PITCH_CARDS_MAX_ZONE_PLAYERS && totalBoardOutfield(ps) < PITCH_CARDS_MAX_BOARD_PLAYERS
      const sub = !canEmpty && ps.zones[myBack].some((b) => b.stamina === 1) ? findSubVictim(ps, myBack, ps.hand[defIdx]) : null
      if (canEmpty || sub) {
        return { type: 'play_card', handIndex: defIdx, zone: myBack, ...(sub ?? {}) }
      }
    }

    if (!ps.trapId) {
      const trIdx = ps.hand.findIndex((id) => PITCH_CARDS[id].type === 'trap' && PITCH_CARDS[id].cost <= ps.ap)
      if (trIdx !== -1) return { type: 'play_card', handIndex: trIdx }
    }

    if (match.ballZone === myBack || ps.coachStyle === 'park_bus') {
      const sh = chooseShoutMove(match, ps, opp, 'defense')
      if (sh) return sh
    }
  }

  // 通用收尾：轮换 / 过牌喊话 / 部署外场球员
  const rotIdx = ps.hand.findIndex((id) => id === 'act_rotate' && effectiveCardCost(ps, opp, PITCH_CARDS[id]) <= ps.ap)
  if (rotIdx !== -1 && (ps.deck.length >= 2 || ps.discard.length >= 2)) {
    return { type: 'play_card', handIndex: rotIdx }
  }

  const drawShout = chooseShoutMove(match, ps, opp, 'draw')
  if (drawShout) return drawShout

  for (let i = 0; i < ps.hand.length; i++) {
    const c = PITCH_CARDS[ps.hand[i]]
    if (c.type !== 'player' || c.pos === 'GK' || c.cost > ps.ap) continue
    const prefs: PitchCardZone[] =
      c.pos === 'FWD' ? [theirBack, 1, myBack] : c.pos === 'MID' ? [1, theirBack, myBack] : [myBack, 1, theirBack]
    for (const z of prefs) {
      const canEmpty = ps.zones[z].length < PITCH_CARDS_MAX_ZONE_PLAYERS && totalBoardOutfield(ps) < PITCH_CARDS_MAX_BOARD_PLAYERS
      const sub = !canEmpty && ps.zones[z].some((b) => b.stamina === 1) ? findSubVictim(ps, z, c.id) : null
      if (canEmpty || sub) {
        return { type: 'play_card', handIndex: i, zone: z, ...(sub ?? {}) }
      }
    }
  }

  return null
}

/** 连续执行完整的一个 AI 回合直至主动结束回合或终场（最多 16 步防死循环）。 */
export function runPitchCardAiTurn(match: PitchCardMatchState, side: PitchCardSide = 1): void {
  for (let step = 0; step < 16; step++) {
    if (match.ended || match.activeSide !== side) return
    const move = chooseNextPitchCardAiMove(match, side)
    if (!move) break
    const res = applyPitchCardMove(match, side, move)
    if (!res.ok) break
  }
  if (!match.ended && match.activeSide === side) {
    applyPitchCardMove(match, side, { type: 'end_turn' })
  }
}
