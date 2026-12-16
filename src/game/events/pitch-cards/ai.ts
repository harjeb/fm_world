import { PITCH_CARDS } from './cards.ts'
import {
  applyPitchCardMove,
  computeShotPower,
  defenderGuardValue,
  effectiveCardCost,
  enemyGoalZone,
  goalLineDefense,
  hasActivePlayerInZone,
  isT1NoShot,
  nextZoneTowardGoal,
  ownBackZone,
  pickBestShooter,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  shooterIgnoresBlockers,
  totalBoardOutfield,
  zonePower,
} from './engine.ts'
import type { PitchCardMatchState, PitchCardSide, PitchCardZone } from './types.ts'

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
    if (effectiveCardCost(c, ps) > ps.ap) continue
    let score = (c.power ?? 0) * 3 + (c.stamina ?? 2)
    if (c.tags?.includes('ironman')) score += 3
    if (c.tags?.includes('enter_draw')) score += 4
    if (c.tags?.includes('enter_ap_1') || c.tags?.includes('enter_discount_1')) score += 4
    if (c.tags?.includes('enter_lock') || c.tags?.includes('enter_pull') || c.tags?.includes('enter_finish_tired')) score += 4
    if (c.tags?.includes('enter_sap') || c.tags?.includes('enter_move_ally')) score += 3
    if (c.tags?.includes('enter_boost_2')) score += 4
    else if (c.tags?.includes('enter_boost_1')) score += 2
    if (c.tags?.includes('zone_aura_2')) score += 5
    else if (c.tags?.includes('zone_aura_1')) score += 3
    if (targetZone === ownBackZone(side) && c.pos === 'DEF') {
      score += defenderGuardValue(c) * 3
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

  const searchZones: PitchCardZone[] = zoneFull ? [zone] : [0, 1, 2]
  let victim: { z: PitchCardZone; uid: number; score: number } | null = null
  for (const sz of searchZones) {
    for (const bp of ps.zones[sz]) {
      const def = PITCH_CARDS[bp.cardId]
      const val = (bp.locked ? 0 : (def.power ?? 0) * 2) + bp.stamina * 3 + (bp.shield ? 2 : 0)
      if (!victim || val < victim.score) {
        victim = { z: sz, uid: bp.uid, score: val }
      }
    }
  }
  const incomingVal = (card.power ?? 0) * 2 + (card.stamina ?? 2) * 3 + (card.tags?.includes('ironman') ? 2 : 0)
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
  while (!match.ended && match.activeSide === side && guard < 20) {
    guard++
    const ps = match.sides[side]
    const opp = match.sides[side === 0 ? 1 : 0]
    const gZone = enemyGoalZone(side)
    const bZone = ownBackZone(side)
    let acted = false

    // 0. 净赚 AP 或减费连招喊话（撞墙配合 / 流畅传导），有后续手牌直接优先触发
    const tempoShoutIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      if (c.type !== 'shout' || !c.shoutEffect) return false
      const cost = effectiveCardCost(c, ps)
      if (cost > ps.ap) return false
      return (c.shoutEffect.gainAp ?? 0) > cost || ((c.shoutEffect.nextCardDiscount ?? 0) > 0 && ps.hand.length >= 2)
    })
    if (tempoShoutIdx !== -1) {
      if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: tempoShoutIdx }).ok) continue
    }

    // 1. 危急解围：球在己方后场且由对手控球（或可用长传解围直抵敌方禁区）时，不比大小直接大脚解围！
    if (match.ballZone === bZone && hasActivePlayerInZone(ps, bZone)) {
      const clearIdx = ps.hand.findIndex((id) => {
        const c = PITCH_CARDS[id]
        if (c.type !== 'action' || c.actionEffect?.kind !== 'clear_ball') return false
        if (effectiveCardCost(c, ps) > ps.ap) return false
        return match.ballOwner !== side || (Boolean(c.actionEffect.toEnemyGoal) && !isT1NoShot(match, side))
      })
      if (clearIdx !== -1) {
        if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: clearIdx }).ok) continue
      }
    }

    // 2. 控制与清障：贴身盯防锁死对手核心 / 持续施压斩杀 1 体能残血 / 调虎离山拉后卫 / 踩单车晃倒
    if (totalBoardOutfield(opp) > 0) {
      const hasTiredEnemy = [0, 1, 2].some((z) => opp.zones[z as PitchCardZone].some((bp) => bp.stamina === 1))
      if (hasTiredEnemy) {
        const finIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          return c.type === 'shout' && Boolean(c.shoutEffect?.finishTired) && effectiveCardCost(c, ps) <= ps.ap
        })
        if (finIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: finIdx }).ok) continue
      }

      const hasUnlockedEnemy = [0, 1, 2].some((z) => opp.zones[z as PitchCardZone].some((bp) => !bp.locked))
      if (hasUnlockedEnemy) {
        const lockIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          return c.type === 'shout' && Boolean(c.shoutEffect?.lockEnemy) && effectiveCardCost(c, ps) <= ps.ap
        })
        if (lockIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: lockIdx }).ok) continue
      }

      if (opp.zones[ownBackZone(opp.side)].length > 0 && match.ballOwner === side) {
        const pullIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          return c.type === 'action' && c.actionEffect?.kind === 'pull_enemy_out' && effectiveCardCost(c, ps) <= ps.ap
        })
        if (pullIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: pullIdx }).ok) continue
      }

      const sapIdx = ps.hand.findIndex((id) => {
        const c = PITCH_CARDS[id]
        return c.type === 'action' && c.actionEffect?.kind === 'sap_stamina' && effectiveCardCost(c, ps) <= ps.ap
      })
      if (sapIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: sapIdx }).ok) continue
    }

    // 3. 升级更强门将
    const curGk = PITCH_CARDS[ps.gkId]
    let bestGkIdx = -1
    let bestGkSave = curGk.save ?? 2
    for (let i = 0; i < ps.hand.length; i++) {
      const c = PITCH_CARDS[ps.hand[i]]
      if (c.type !== 'player' || c.pos !== 'GK') continue
      if (effectiveCardCost(c, ps) > ps.ap) continue
      if ((c.save ?? 0) > bestGkSave) {
        bestGkSave = c.save ?? 0
        bestGkIdx = i
      }
    }
    if (bestGkIdx !== -1 && (ps.coachStyle === 'park_bus' || match.ballOwner !== side || ps.ap >= 4)) {
      if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: bestGkIdx }).ok) continue
    }

    // 4. 场上球员受伤时，优先用纯恢复/护盾喊话
    const injured = [0, 1, 2].some((z) => ps.zones[z as PitchCardZone].some((p) => p.stamina < p.maxStamina))
    if (injured) {
      const healShoutIdx = ps.hand.findIndex((id) => {
        const c = PITCH_CARDS[id]
        return (
          c.type === 'shout' &&
          Boolean(c.shoutEffect?.heal) &&
          !c.shoutEffect?.powerBonus &&
          !c.shoutEffect?.lockEnemy &&
          effectiveCardCost(c, ps) <= ps.ap
        )
      })
      if (healShoutIdx !== -1) {
        if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: healShoutIdx }).ok) continue
      }
    }

    // 5. 我方持球：喊话爆发 -> 前插突击 -> 斩杀射门 -> 中场远射 -> 穿透直传 -> 常规推进
    if (match.ballOwner === side) {
      // 5a. 带抽牌的强力进攻喊话
      if (!isT1NoShot(match, side)) {
        const boostDrawShouts = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'shout' &&
              (c.shoutEffect?.powerBonus ?? 0) > 0 &&
              (c.shoutEffect?.draw ?? 0) > 0 &&
              effectiveCardCost(c, ps) <= ps.ap,
          )
          .sort((a, b) => (b.c.shoutEffect?.powerBonus ?? 0) - (a.c.shoutEffect?.powerBonus ?? 0))
        if (boostDrawShouts.length > 0) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: boostDrawShouts[0].i }).ok) continue
        }
      }

      // 5b. 球在敌方后场：若无射手先用前插突击或部署前锋，然后射门！
      if (match.ballZone === gZone && !isT1NoShot(match, side)) {
        if (!hasActivePlayerInZone(ps, gZone)) {
          if (ps.zones[1].length > 0) {
            const moveIdx = ps.hand.findIndex((id) => {
              const c = PITCH_CARDS[id]
              return c.type === 'action' && c.actionEffect?.kind === 'move_ally_forward' && effectiveCardCost(c, ps) <= ps.ap
            })
            if (moveIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: moveIdx }).ok) continue
          }
          const fwdIdx = findBestOutfieldToDeploy(match, side, gZone, 'FWD')
          if (fwdIdx !== -1 && tryDeployToZone(match, side, fwdIdx, gZone)) continue
        }

        if (hasActivePlayerInZone(ps, gZone)) {
          const shotCards = ps.hand
            .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
            .filter(
              ({ c }) =>
                c.type === 'action' &&
                c.actionEffect?.kind === 'shot' &&
                (!c.actionEffect.fromMidfield || Boolean(c.actionEffect.anyAttackZone)) &&
                effectiveCardCost(c, ps) <= ps.ap,
            )
            .sort((a, b) => {
              const ea = a.c.actionEffect as { bonus: number; ignoreBlockers?: boolean; coinInstantGoal?: boolean; coinBonus?: number }
              const eb = b.c.actionEffect as { bonus: number; ignoreBlockers?: boolean; coinInstantGoal?: boolean; coinBonus?: number }
              const va = ea.bonus + (ea.ignoreBlockers ? 2 : 0) + (ea.coinInstantGoal ? 4 : 0) + (ea.coinBonus ?? 0) * 0.5
              const vb = eb.bonus + (eb.ignoreBlockers ? 2 : 0) + (eb.coinInstantGoal ? 4 : 0) + (eb.coinBonus ?? 0) * 0.5
              return vb - va
            })

          for (const { i, c } of shotCards) {
            const eff = c.actionEffect as {
              bonus: number
              ignoreBlockers?: boolean
              coinInstantGoal?: boolean
              coinBonus?: number
              coinIgnoreBlockers?: boolean
            }
            const sh = pickBestShooter(ps, gZone, eff.bonus)!
            const ignoreB = Boolean(eff.ignoreBlockers || shooterIgnoresBlockers(ps, gZone, sh))
            const pwr = computeShotPower(ps, gZone, sh, eff.bonus)
            const gDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            const coinUpside =
              Boolean(eff.coinInstantGoal) ||
              (Boolean(eff.coinBonus) &&
                pwr + (eff.coinBonus ?? 0) > goalLineDefense(match, opp, { ignoreBlockers: Boolean(eff.coinIgnoreBlockers || ignoreB) }))
            if (pwr > gDef || coinUpside) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: i }).ok) {
                acted = true
                break
              }
            }
          }
          if (acted) continue

          if (!ps.usedBaseShot && ps.ap >= 1) {
            const sh = pickBestShooter(ps, gZone, 0)!
            const ignoreB = shooterIgnoresBlockers(ps, gZone, sh)
            const pwr = computeShotPower(ps, gZone, sh, 0)
            const gDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            const coinTag = PITCH_CARDS[sh.cardId].tags?.includes('coin_shot_3') && pwr + 3 > gDef
            if (pwr > gDef || coinTag) {
              if (applyPitchCardMove(match, side, { type: 'base_shot' }).ok) continue
            }
          }
        }
      }

      // 5c. 球在中场：中场远射（30 米超级重炮 / 大力蒙一脚）
      if (match.ballZone === 1 && !isT1NoShot(match, side)) {
        const longShots = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'action' &&
              c.actionEffect?.kind === 'shot' &&
              (Boolean(c.actionEffect.fromMidfield) || Boolean(c.actionEffect.anyAttackZone)) &&
              effectiveCardCost(c, ps) <= ps.ap,
          )
          .sort((a, b) => {
            const ea = a.c.actionEffect as { bonus: number; coinInstantGoal?: boolean }
            const eb = b.c.actionEffect as { bonus: number; coinInstantGoal?: boolean }
            return (eb.bonus + (eb.coinInstantGoal ? 4 : 0)) - (ea.bonus + (ea.coinInstantGoal ? 4 : 0))
          })
        if (longShots.length > 0) {
          if (!hasActivePlayerInZone(ps, 1)) {
            const mIdx = findBestOutfieldToDeploy(match, side, 1, 'MID')
            if (mIdx !== -1 && ps.ap >= effectiveCardCost(PITCH_CARDS[ps.hand[mIdx]], ps) + effectiveCardCost(longShots[0].c, ps)) {
              if (tryDeployToZone(match, side, mIdx, 1)) continue
            }
          }
          if (hasActivePlayerInZone(ps, 1)) {
            for (const { i, c } of longShots) {
              const eff = c.actionEffect as { bonus: number; ignoreBlockers?: boolean; coinInstantGoal?: boolean }
              const sh = pickBestShooter(ps, 1, eff.bonus, { longshot: true })!
              const ignoreB = Boolean(eff.ignoreBlockers || shooterIgnoresBlockers(ps, 1, sh))
              const pwr = computeShotPower(ps, 1, sh, eff.bonus, { longshot: true })
              const gDef = goalLineDefense(match, opp, { longshot: true, ignoreBlockers: ignoreB })
              if (pwr > gDef || eff.coinInstantGoal) {
                if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: i }).ok) {
                  acted = true
                  break
                }
              }
            }
            if (acted) continue
          }
        }
      }

      // 5d. 穿透直传（上帝视角直塞 / 手术刀直塞）
      if (!isT1NoShot(match, side) && match.ballZone !== gZone && hasActivePlayerInZone(ps, match.ballZone)) {
        const directIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          if (c.type !== 'action' || c.actionEffect?.kind !== 'direct_pass') return false
          if (effectiveCardCost(c, ps) > ps.ap) return false
          const fz = c.actionEffect.fromZone
          return fz === 'any' || (fz === 'mid' && match.ballZone === 1) || (fz === 'back' && match.ballZone === bZone)
        })
        if (directIdx !== -1) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: directIdx }).ok) continue
        }
      }

      // 5e. 常规推进（优先以多打少跳过对抗 / 基础推进 / 推进动作卡 / 补人）
      if (match.ballZone !== gZone && !(isT1NoShot(match, side) && nextZoneTowardGoal(side, match.ballZone) === gZone)) {
        if (!hasActivePlayerInZone(ps, match.ballZone)) {
          const depIdx = findBestOutfieldToDeploy(match, side, match.ballZone)
          if (depIdx !== -1 && tryDeployToZone(match, side, depIdx, match.ballZone)) continue
        }
        if (hasActivePlayerInZone(ps, match.ballZone)) {
          const myAtk = zonePower(match, ps, match.ballZone, 'attack')
          const oppDef = zonePower(match, opp, match.ballZone, 'defend')
          const activeCnt = ps.zones[match.ballZone].filter((bp) => !bp.locked).length
          if (myAtk > oppDef && !ps.usedBaseAdv && ps.ap >= 1) {
            if (applyPitchCardMove(match, side, { type: 'base_advance' }).ok) continue
          }
          const advCard = ps.hand
            .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
            .filter(
              ({ c }) =>
                c.type === 'action' &&
                c.actionEffect?.kind === 'advance' &&
                effectiveCardCost(c, ps) <= ps.ap &&
                (myAtk + c.actionEffect.bonus > oppDef || (Boolean(c.actionEffect.outnumberSkip) && activeCnt >= 2)),
            )
            .sort((a, b) => (b.c.actionEffect as { bonus: number }).bonus - (a.c.actionEffect as { bonus: number }).bonus)[0]
          if (advCard) {
            if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: advCard.i }).ok) continue
          }
          if (myAtk <= oppDef && ps.zones[match.ballZone].length < PITCH_CARDS_MAX_ZONE_PLAYERS) {
            const addIdx = findBestOutfieldToDeploy(match, side, match.ballZone)
            if (addIdx !== -1 && tryDeployToZone(match, side, addIdx, match.ballZone)) continue
          }
        }
      }
    } else {
      // 6. 无球防守：抢断夺权（基础逼抢 / 反击号角等快反抢断）
      if (!hasActivePlayerInZone(ps, match.ballZone)) {
        const depIdx = findBestOutfieldToDeploy(match, side, match.ballZone, match.ballZone === bZone ? 'DEF' : 'MID')
        if (depIdx !== -1 && tryDeployToZone(match, side, depIdx, match.ballZone)) continue
      }
      if (hasActivePlayerInZone(ps, match.ballZone)) {
        const mySteal = zonePower(match, ps, match.ballZone, 'steal')
        const oppHold = zonePower(match, opp, match.ballZone, 'defend')
        // 若有快反抢断动作卡且稳赢，优先用动作卡直接断球快反！
        const fastSteal = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'action' &&
              c.actionEffect?.kind === 'steal' &&
              Boolean(c.actionEffect.fastBreak) &&
              effectiveCardCost(c, ps) <= ps.ap &&
              mySteal + c.actionEffect.bonus > oppHold,
          )[0]
        if (fastSteal && applyPitchCardMove(match, side, { type: 'play_card', handIndex: fastSteal.i }).ok) continue

        if (mySteal > oppHold && !ps.usedBaseSteal && ps.ap >= 1) {
          if (applyPitchCardMove(match, side, { type: 'base_steal' }).ok) continue
        }
        const stealCard = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'action' &&
              c.actionEffect?.kind === 'steal' &&
              effectiveCardCost(c, ps) <= ps.ap &&
              mySteal + c.actionEffect.bonus > oppHold,
          )
          .sort((a, b) => (b.c.actionEffect as { bonus: number }).bonus - (a.c.actionEffect as { bonus: number }).bonus)[0]
        if (stealCard && applyPitchCardMove(match, side, { type: 'play_card', handIndex: stealCard.i }).ok) continue
      }
    }

    // 7. 剩余 AP 按教练流派部署球员站场，或用前插动作调整走位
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

    const moveAllyIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      return c.type === 'action' && c.actionEffect?.kind === 'move_ally_forward' && effectiveCardCost(c, ps) <= ps.ap
    })
    if (moveAllyIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: moveAllyIdx }).ok) continue

    const drawShoutIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      return c.type === 'shout' && (c.shoutEffect?.draw ?? 0) > 0 && effectiveCardCost(c, ps) <= ps.ap
    })
    if (drawShoutIdx !== -1 && applyPitchCardMove(match, side, { type: 'play_card', handIndex: drawShoutIdx }).ok) continue

    break
  }

  if (!match.ended && match.activeSide === side) {
    applyPitchCardMove(match, side, { type: 'end_turn' })
  }
}
