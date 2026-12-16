import { PITCH_CARDS } from './cards.ts'
import {
  applyPitchCardMove,
  computeShotPower,
  effectiveCardCost,
  enemyGoalZone,
  goalLineDefense,
  isT1NoShot,
  nextZoneTowardGoal,
  ownBackZone,
  pickBestShooter,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  totalBoardOutfield,
  zonePower,
} from './engine.ts'
import type { PitchCardId, PitchCardMatchState, PitchCardSide, PitchCardZone } from './types.ts'

function findCardIndex(hand: readonly PitchCardId[], id: PitchCardId): number {
  return hand.indexOf(id)
}

function findBestOutfieldToDeploy(
  match: PitchCardMatchState,
  side: PitchCardSide,
  targetZone: PitchCardZone,
  preferPos?: 'DEF' | 'MID' | 'FWD',
): number {
  const ps = match.sides[side]
  let bestIdx = -1
  let bestScore = -999
  for (let i = 0; i < ps.hand.length; i++) {
    const c = PITCH_CARDS[ps.hand[i]]
    if (c.type !== 'player' || c.pos === 'GK') continue
    if (effectiveCardCost(c) > ps.ap) continue
    let score = (c.power ?? 0) * 3 + (c.stamina ?? 2)
    if (c.tags?.includes('enter_draw')) score += 4
    if (c.tags?.includes('zone_aura_1')) score += 3
    if (targetZone === ownBackZone(side) && c.pos === 'DEF') {
      score += c.tags?.includes('guard_2') ? 6 : 4
    }
    if (targetZone === enemyGoalZone(side) && c.pos === 'FWD') score += 4
    if (preferPos && c.pos === preferPos) score += 3
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

function tryDeployToZone(
  match: PitchCardMatchState,
  side: PitchCardSide,
  handIndex: number,
  zone: PitchCardZone,
): boolean {
  const ps = match.sides[side]
  if (handIndex < 0 || handIndex >= ps.hand.length) return false
  const card = PITCH_CARDS[ps.hand[handIndex]]
  if (card.type !== 'player' || card.pos === 'GK') return false

  const zoneFull = ps.zones[zone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
  const boardFull = totalBoardOutfield(ps) >= PITCH_CARDS_MAX_BOARD_PLAYERS
  if (!zoneFull && !boardFull) {
    return applyPitchCardMove(match, side, { type: 'play_card', handIndex, zone }).ok
  }

  // 只换下残血或战力更低的旧球员，避免空转浪费牌
  const searchZones: PitchCardZone[] = zoneFull ? [zone] : [0, 1, 2]
  let victim: { z: PitchCardZone; uid: number; score: number } | null = null
  for (const sz of searchZones) {
    for (const bp of ps.zones[sz]) {
      const def = PITCH_CARDS[bp.cardId]
      const val = (def.power ?? 0) * 2 + bp.stamina * 3
      if (!victim || val < victim.score) {
        victim = { z: sz, uid: bp.uid, score: val }
      }
    }
  }
  const incomingVal = (card.power ?? 0) * 2 + (card.stamina ?? 2) * 3
  if (!victim || incomingVal <= victim.score) return false
  return applyPitchCardMove(match, side, {
    type: 'play_card',
    handIndex,
    zone,
    subVictimZone: victim.z,
    subVictimUid: victim.uid,
  }).ok
}

export function runPitchCardAiTurn(match: PitchCardMatchState, side: PitchCardSide): void {
  let guard = 0
  while (!match.ended && match.activeSide === side && guard < 18) {
    guard++
    const ps = match.sides[side]
    const opp = match.sides[side === 0 ? 1 : 0]
    const gZone = enemyGoalZone(side)
    const bZone = ownBackZone(side)
    let acted = false

    // 1. 升级更强门将（白3 → 蓝4 → 紫6）
    const curGk = PITCH_CARDS[ps.gkId]
    const betterGkIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      if (c.type !== 'player' || c.pos !== 'GK') return false
      if (effectiveCardCost(c) > ps.ap) return false
      return (c.save ?? 0) > (curGk.save ?? 0)
    })
    if (betterGkIdx !== -1 && (ps.coachStyle === 'park_bus' || match.ballOwner !== side || ps.ap >= 4)) {
      if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: betterGkIdx }).ok) continue
    }

    // 2. 体力恢复喊话（场上有受伤球员时优先过牌回体）
    const injured = [0, 1, 2].some((z) => ps.zones[z as PitchCardZone].some((p) => p.stamina < p.maxStamina))
    if (injured) {
      const restIdx = findCardIndex(ps.hand, 'sh_rest')
      if (restIdx !== -1 && effectiveCardCost(PITCH_CARDS.sh_rest) <= ps.ap) {
        if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: restIdx }).ok) continue
      }
    }

    // 3. 我方持球：优先斩杀射门 -> 喊话补伤害 -> 推进
    if (match.ballOwner === side) {
      // 3a. 紫卡《吹风机逆转》或《场边鼓励》：1 费白嫖全队加成 + 抽牌，有球且准备进攻直接打
      for (const shId of ['sh_berate', 'sh_encourage'] as const) {
        const sIdx = findCardIndex(ps.hand, shId)
        if (sIdx !== -1 && effectiveCardCost(PITCH_CARDS[shId]) <= ps.ap && !isT1NoShot(match, side)) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: sIdx }).ok) {
            acted = true
            break
          }
        }
      }
      if (acted) continue

      // 3b. 球在敌方后场：若无射手先空降前锋，然后射门！
      if (match.ballZone === gZone && !isT1NoShot(match, side)) {
        if (ps.zones[gZone].length === 0) {
          const fwdIdx = findBestOutfieldToDeploy(match, side, gZone, 'FWD')
          if (fwdIdx !== -1 && tryDeployToZone(match, side, fwdIdx, gZone)) continue
        }

        if (ps.zones[gZone].length > 0) {
          // 若蓝卡点燃斗志能帮当前最佳射门刚好破门，先喊话
          const fireIdx = findCardIndex(ps.hand, 'sh_fireup')
          if (fireIdx !== -1 && ps.ap >= effectiveCardCost(PITCH_CARDS.sh_fireup) + 1) {
            const sh = pickBestShooter(ps, gZone, 0)!
            const ignoreB = Boolean(PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
            const curDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            const basePwr = computeShotPower(ps, gZone, sh, 0)
            if (basePwr <= curDef && basePwr + 2 > curDef) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: fireIdx }).ok) continue
            }
          }

          // 依次尝试：紫卡倒钩 -> 蓝卡传中 -> 白卡贴地斩 -> 基础射门
          const shotActions: { id: PitchCardId; bonus: number }[] = [
            { id: 'act_bicycle', bonus: 5 },
            { id: 'act_cross', bonus: 3 },
            { id: 'act_lowshot', bonus: 2 },
          ]
          for (const sa of shotActions) {
            const idx = findCardIndex(ps.hand, sa.id)
            if (idx === -1 || effectiveCardCost(PITCH_CARDS[sa.id]) > ps.ap) continue
            const sh = pickBestShooter(ps, gZone, sa.bonus)!
            const ignoreB = Boolean(PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
            const pwr = computeShotPower(ps, gZone, sh, sa.bonus)
            const gDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            if (pwr > gDef) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: idx }).ok) {
                acted = true
                break
              }
            }
          }
          if (acted) continue

          if (!ps.usedBaseShot && ps.ap >= 1) {
            const sh = pickBestShooter(ps, gZone, 0)!
            const ignoreB = Boolean(PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
            const pwr = computeShotPower(ps, gZone, sh, 0)
            const gDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            if (pwr > gDef) {
              if (applyPitchCardMove(match, side, { type: 'base_shot' }).ok) continue
            }
          }
        }
      }

      // 3c. 球在中场：30 米超级重炮直接轰门！
      if (match.ballZone === 1 && !isT1NoShot(match, side)) {
        const lsIdx = findCardIndex(ps.hand, 'act_longshot')
        if (lsIdx !== -1 && effectiveCardCost(PITCH_CARDS.act_longshot) <= ps.ap) {
          if (ps.zones[1].length === 0) {
            const mIdx = findBestOutfieldToDeploy(match, side, 1, 'MID')
            if (mIdx !== -1 && ps.ap >= effectiveCardCost(PITCH_CARDS[ps.hand[mIdx]]) + 2) {
              if (tryDeployToZone(match, side, mIdx, 1)) continue
            }
          }
          if (ps.zones[1].length > 0) {
            const sh = pickBestShooter(ps, 1, 5, { longshot: true })!
            const pwr = computeShotPower(ps, 1, sh, 5, { longshot: true })
            const gDef = goalLineDefense(match, opp, { longshot: true, ignoreBlockers: true })
            if (pwr > gDef) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: lsIdx }).ok) continue
            }
          }
        }
      }

      // 3d. 穿透传球（手术刀直塞 / 防反长传）直接送入敌方禁区
      if (!isT1NoShot(match, side)) {
        if (match.ballZone === 1) {
          const thrIdx = findCardIndex(ps.hand, 'act_through')
          if (thrIdx !== -1 && effectiveCardCost(PITCH_CARDS.act_through) <= ps.ap && ps.zones[1].length > 0) {
            if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: thrIdx }).ok) continue
          }
        }
        if (match.ballZone === bZone) {
          const clIdx = findCardIndex(ps.hand, 'act_counter_long')
          if (clIdx !== -1 && effectiveCardCost(PITCH_CARDS.act_counter_long) <= ps.ap && ps.zones[bZone].length > 0) {
            if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: clIdx }).ok) continue
          }
        }
      }

      // 3e. 常规推进（基础推进 / 二过一 / 先补人再推）
      if (match.ballZone !== gZone && !(isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === gZone)) {
        if (ps.zones[match.ballZone].length === 0) {
          const depIdx = findBestOutfieldToDeploy(match, side, match.ballZone)
          if (depIdx !== -1 && tryDeployToZone(match, side, depIdx, match.ballZone)) continue
        }
        if (ps.zones[match.ballZone].length > 0) {
          const myAtk = zonePower(match, ps, match.ballZone, 'attack')
          const oppDef = zonePower(match, opp, match.ballZone, 'defend')
          if (myAtk > oppDef && !ps.usedBaseAdv && ps.ap >= 1) {
            if (applyPitchCardMove(match, side, { type: 'base_advance' }).ok) continue
          }
          const otIdx = findCardIndex(ps.hand, 'act_onetwo')
          if (otIdx !== -1 && effectiveCardCost(PITCH_CARDS.act_onetwo) <= ps.ap && myAtk + 2 > oppDef) {
            if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: otIdx }).ok) continue
          }
          if (myAtk <= oppDef && ps.zones[match.ballZone].length < PITCH_CARDS_MAX_ZONE_PLAYERS) {
            const addIdx = findBestOutfieldToDeploy(match, side, match.ballZone)
            if (addIdx !== -1 && tryDeployToZone(match, side, addIdx, match.ballZone)) continue
          }
        }
      }
    } else {
      // 4. 无球防守：先看能否抢断夺权
      if (ps.zones[match.ballZone].length === 0) {
        const depIdx = findBestOutfieldToDeploy(match, side, match.ballZone, match.ballZone === bZone ? 'DEF' : 'MID')
        if (depIdx !== -1 && tryDeployToZone(match, side, depIdx, match.ballZone)) continue
      }
      if (ps.zones[match.ballZone].length > 0) {
        const mySteal = zonePower(match, ps, match.ballZone, 'steal')
        const oppHold = zonePower(match, opp, match.ballZone, 'defend')
        if (mySteal > oppHold && !ps.usedBaseSteal && ps.ap >= 1) {
          if (applyPitchCardMove(match, side, { type: 'base_steal' }).ok) continue
        }
        const tkIdx = findCardIndex(ps.hand, 'act_tackle')
        if (tkIdx !== -1 && effectiveCardCost(PITCH_CARDS.act_tackle) <= ps.ap && mySteal + 2 > oppHold) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: tkIdx }).ok) continue
        }
      }
    }

    // 5. 剩余 AP 按教练流派部署球员站场
    const preferredZones: PitchCardZone[] =
      ps.coachStyle === 'park_bus'
        ? [bZone, 1, gZone]
        : ps.coachStyle === 'high_press'
          ? [gZone, 1, bZone]
          : [1, bZone, gZone]

    for (const tz of preferredZones) {
      if (ps.zones[tz].length >= PITCH_CARDS_MAX_ZONE_PLAYERS) continue
      const preferPos = tz === bZone ? 'DEF' : tz === gZone ? 'FWD' : 'MID'
      const pIdx = findBestOutfieldToDeploy(match, side, tz, preferPos)
      if (pIdx !== -1 && tryDeployToZone(match, side, pIdx, tz)) {
        acted = true
        break
      }
    }
    if (acted) continue

    // 若还有闲置 1 AP 且手上有补水/鼓励，顺手过牌
    for (const shId of ['sh_encourage', 'sh_rest'] as const) {
      const sIdx = findCardIndex(ps.hand, shId)
      if (sIdx !== -1 && effectiveCardCost(PITCH_CARDS[shId]) <= ps.ap) {
        if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: sIdx }).ok) {
          acted = true
          break
        }
      }
    }
    if (acted) continue

    break
  }

  if (!match.ended && match.activeSide === side) {
    applyPitchCardMove(match, side, { type: 'end_turn' })
  }
}
