import { PITCH_CARDS } from './cards.ts'
import {
  applyPitchCardMove,
  computeShotPower,
  defenderGuardValue,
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
    if (effectiveCardCost(c) > ps.ap) continue
    let score = (c.power ?? 0) * 3 + (c.stamina ?? 2)
    if (c.tags?.includes('enter_draw')) score += 4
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

    // 1. 升级更强门将
    const curGk = PITCH_CARDS[ps.gkId]
    let bestGkIdx = -1
    let bestGkSave = curGk.save ?? 2
    for (let i = 0; i < ps.hand.length; i++) {
      const c = PITCH_CARDS[ps.hand[i]]
      if (c.type !== 'player' || c.pos !== 'GK') continue
      if (effectiveCardCost(c) > ps.ap) continue
      if ((c.save ?? 0) > bestGkSave) {
        bestGkSave = c.save ?? 0
        bestGkIdx = i
      }
    }
    if (bestGkIdx !== -1 && (ps.coachStyle === 'park_bus' || match.ballOwner !== side || ps.ap >= 4)) {
      if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: bestGkIdx }).ok) continue
    }

    // 2. 场上球员受伤时，优先用纯恢复/过牌喊话
    const injured = [0, 1, 2].some((z) => ps.zones[z as PitchCardZone].some((p) => p.stamina < p.maxStamina))
    if (injured) {
      const healShoutIdx = ps.hand.findIndex((id) => {
        const c = PITCH_CARDS[id]
        return c.type === 'shout' && Boolean(c.shoutEffect?.heal) && !c.shoutEffect?.powerBonus && effectiveCardCost(c) <= ps.ap
      })
      if (healShoutIdx !== -1) {
        if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: healShoutIdx }).ok) continue
      }
    }

    // 3. 我方持球：喊话爆发 -> 斩杀射门 -> 中场远射 -> 穿透直传 -> 常规推进
    if (match.ballOwner === side) {
      // 3a. 带抽牌的强力进攻喊话（如奇迹之夜/吹风机/点燃斗志/场边鼓励）
      if (!isT1NoShot(match, side)) {
        const boostDrawShouts = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(({ c }) => c.type === 'shout' && (c.shoutEffect?.powerBonus ?? 0) > 0 && (c.shoutEffect?.draw ?? 0) > 0 && effectiveCardCost(c) <= ps.ap)
          .sort((a, b) => (b.c.shoutEffect?.powerBonus ?? 0) - (a.c.shoutEffect?.powerBonus ?? 0))
        if (boostDrawShouts.length > 0) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: boostDrawShouts[0].i }).ok) continue
        }
      }

      // 3b. 球在敌方后场：若无射手先空降前锋，然后尝试任意射门动作卡或基础射门破门
      if (match.ballZone === gZone && !isT1NoShot(match, side)) {
        if (ps.zones[gZone].length === 0) {
          const fwdIdx = findBestOutfieldToDeploy(match, side, gZone, 'FWD')
          if (fwdIdx !== -1 && tryDeployToZone(match, side, fwdIdx, gZone)) continue
        }

        if (ps.zones[gZone].length > 0) {
          // 若纯进攻喊话（无抽牌）能补足破门缺口，先喊话
          const pureBoostShouts = ps.hand
            .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
            .filter(({ c }) => c.type === 'shout' && (c.shoutEffect?.powerBonus ?? 0) > 0 && !(c.shoutEffect?.draw) && effectiveCardCost(c) + 1 <= ps.ap)
            .sort((a, b) => (b.c.shoutEffect?.powerBonus ?? 0) - (a.c.shoutEffect?.powerBonus ?? 0))
          if (pureBoostShouts.length > 0) {
            const sh = pickBestShooter(ps, gZone, 0)!
            const ignoreB = Boolean(PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
            const curDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            const basePwr = computeShotPower(ps, gZone, sh, 0)
            if (basePwr <= curDef && basePwr + (pureBoostShouts[0].c.shoutEffect?.powerBonus ?? 0) > curDef) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: pureBoostShouts[0].i }).ok) continue
            }
          }

          // 按射门动作卡总收益从高到低寻找能破门的射门卡
          const shotCards = ps.hand
            .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
            .filter(
              ({ c }) =>
                c.type === 'action' &&
                c.actionEffect?.kind === 'shot' &&
                !c.actionEffect.fromMidfield &&
                effectiveCardCost(c) <= ps.ap,
            )
            .sort((a, b) => {
              const ea = a.c.actionEffect as { kind: 'shot'; bonus: number; ignoreBlockers?: boolean }
              const eb = b.c.actionEffect as { kind: 'shot'; bonus: number; ignoreBlockers?: boolean }
              return (eb.bonus + (eb.ignoreBlockers ? 2 : 0)) - (ea.bonus + (ea.ignoreBlockers ? 2 : 0))
            })

          for (const { i, c } of shotCards) {
            const eff = c.actionEffect as { kind: 'shot'; bonus: number; ignoreBlockers?: boolean }
            const sh = pickBestShooter(ps, gZone, eff.bonus)!
            const ignoreB = Boolean(eff.ignoreBlockers || PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
            const pwr = computeShotPower(ps, gZone, sh, eff.bonus)
            const gDef = goalLineDefense(match, opp, { ignoreBlockers: ignoreB })
            if (pwr > gDef) {
              if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: i }).ok) {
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

      // 3c. 球在中场：任意中场远射动作卡（如 30 米超级重炮 / 禁区外冷射）
      if (match.ballZone === 1 && !isT1NoShot(match, side)) {
        const longShots = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'action' &&
              c.actionEffect?.kind === 'shot' &&
              Boolean(c.actionEffect.fromMidfield) &&
              effectiveCardCost(c) <= ps.ap,
          )
          .sort((a, b) => {
            const ea = a.c.actionEffect as { kind: 'shot'; bonus: number }
            const eb = b.c.actionEffect as { kind: 'shot'; bonus: number }
            return eb.bonus - ea.bonus
          })
        if (longShots.length > 0) {
          if (ps.zones[1].length === 0) {
            const mIdx = findBestOutfieldToDeploy(match, side, 1, 'MID')
            if (mIdx !== -1 && ps.ap >= effectiveCardCost(PITCH_CARDS[ps.hand[mIdx]]) + effectiveCardCost(longShots[0].c)) {
              if (tryDeployToZone(match, side, mIdx, 1)) continue
            }
          }
          if (ps.zones[1].length > 0) {
            for (const { i, c } of longShots) {
              const eff = c.actionEffect as { kind: 'shot'; bonus: number; ignoreBlockers?: boolean }
              const sh = pickBestShooter(ps, 1, eff.bonus, { longshot: true })!
              const ignoreB = Boolean(eff.ignoreBlockers || PITCH_CARDS[sh.cardId].tags?.includes('ignore_blockers'))
              const pwr = computeShotPower(ps, 1, sh, eff.bonus, { longshot: true })
              const gDef = goalLineDefense(match, opp, { longshot: true, ignoreBlockers: ignoreB })
              if (pwr > gDef) {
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

      // 3d. 穿透直传（上帝视角直塞 / 手术刀直塞 / 防反长传 / 高空长传）
      if (!isT1NoShot(match, side) && match.ballZone !== gZone && ps.zones[match.ballZone].length > 0) {
        const directIdx = ps.hand.findIndex((id) => {
          const c = PITCH_CARDS[id]
          if (c.type !== 'action' || c.actionEffect?.kind !== 'direct_pass') return false
          if (effectiveCardCost(c) > ps.ap) return false
          const fz = c.actionEffect.fromZone
          return fz === 'any' || (fz === 'mid' && match.ballZone === 1) || (fz === 'back' && match.ballZone === bZone)
        })
        if (directIdx !== -1) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: directIdx }).ok) continue
        }
      }

      // 3e. 常规推进（基础推进 / 任意 advance 动作卡 / 先补人再推）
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
          const advCard = ps.hand
            .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
            .filter(
              ({ c }) =>
                c.type === 'action' &&
                c.actionEffect?.kind === 'advance' &&
                effectiveCardCost(c) <= ps.ap &&
                myAtk + c.actionEffect.bonus > oppDef,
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
      // 4. 无球防守：抢断夺权（基础逼抢 / 任意 steal 动作卡）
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
        const stealCard = ps.hand
          .map((id, i) => ({ i, c: PITCH_CARDS[id] }))
          .filter(
            ({ c }) =>
              c.type === 'action' &&
              c.actionEffect?.kind === 'steal' &&
              effectiveCardCost(c) <= ps.ap &&
              mySteal + c.actionEffect.bonus > oppHold,
          )
          .sort((a, b) => (b.c.actionEffect as { bonus: number }).bonus - (a.c.actionEffect as { bonus: number }).bonus)[0]
        if (stealCard) {
          if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: stealCard.i }).ok) continue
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

    // 闲置 AP 优先使用带抽牌的喊话过牌
    const drawShoutIdx = ps.hand.findIndex((id) => {
      const c = PITCH_CARDS[id]
      return c.type === 'shout' && (c.shoutEffect?.draw ?? 0) > 0 && effectiveCardCost(c) <= ps.ap
    })
    if (drawShoutIdx !== -1) {
      if (applyPitchCardMove(match, side, { type: 'play_card', handIndex: drawShoutIdx }).ok) continue
    }

    break
  }

  if (!match.ended && match.activeSide === side) {
    applyPitchCardMove(match, side, { type: 'end_turn' })
  }
}
