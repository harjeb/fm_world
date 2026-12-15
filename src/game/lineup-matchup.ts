import { FORMATIONS } from './data/formations.ts'
import { FULL_BACK_DEPTH } from './data/roles.ts'
import { instructionsFromLegacyTactics } from './pes/tactics.ts'
import { slotPosition } from './squad.ts'
import type { ElevenFormationId, Lineup } from './types.ts'

type Matchup = {
  formation: ElevenFormationId
  style: string
  reason: string
  advice: string
}

/** 教练根据首发站位、职责和开场指令给出一条对位提醒；不参与比赛结算。 */
export function lineupMatchup(lineup: Lineup): Matchup | null {
  const formation = FORMATIONS[lineup.formationId]
  if (!formation || formation.legacy) return null
  const { defense, possession, advanced } = lineup.tacticalInstructions ?? instructionsFromLegacyTactics(lineup.tactics)
  const shape = formation.slots.filter(slot => slot.position !== 'GK').map(slot => ({
    ...slotPosition(lineup, slot),
    role: lineup.starters.find(starter => starter.slotId === slot.id)?.role ?? slot.defaultRole,
  }))

  if (defense.line === 'high' || (defense.engagement === 'high' && defense.intensity === 'high')) {
    return {
      formation: '5-3-2',
      style: '低位直传反击',
      reason: defense.line === 'high'
        ? '我方防线靠前，对手断球后能直传找双前锋，打防线身后的空当。'
        : '我方前场上抢时，对手能直传越过逼抢；边路球员若跟着压上，双前锋就有空当可跑。',
      advice: defense.line === 'high'
        ? '先把防线下调一档，减少被直传打身后的空间。'
        : '让一侧边路球员站得更靠后，留人保护身后。',
    }
  }

  const flanks = [shape.filter(p => p.y < 0.24), shape.filter(p => p.y > 0.76)]
  const exposedFlank = flanks.some(flank => {
    const hasCover = flank.some(p => p.x < FULL_BACK_DEPTH && (p.role === 'w_back' || p.role === 'w_cover_back' || p.role === 'w_wingback' || p.role === 'w_support'))
    return !hasCover || flank.length < 2
  })
  if (exposedFlank || advanced?.defense?.width === 'narrow') {
    return {
      formation: '4-3-3',
      style: '双翼齐飞',
      reason: exposedFlank
        ? '我方有一侧缺少回防接应，对手边锋和边后卫可以二打一，争取下底传中。'
        : '我方防守收得窄，对手可以绕开中路，在两侧从容接球和传中。',
      advice: exposedFlank
        ? '在薄弱一侧留一个边路球员靠后，再安排一人协助回防。'
        : '把无球宽度调回正常，不让对手轻松换边。',
    }
  }

  const centralMidfielders = shape.filter(p => p.x >= 0.30 && p.x <= 0.60 && p.y >= 0.24 && p.y <= 0.76)
  if (centralMidfielders.length <= 2) {
    return {
      formation: '4-2-3-1',
      style: '中路控球',
      reason: '我方中路接应点少，对手双后腰加前腰容易在中场形成多打少。',
      advice: '让一名前锋回撤接应，或增加一个中场接应点。',
    }
  }

  if (possession.focus === 'middle' || possession.width === 'narrow') {
    return {
      formation: '5-3-2',
      style: '低位密集防守',
      reason: '我方进攻集中在中路，对手三中卫加三中场能堵住禁区前的传球线路。',
      advice: '把进攻宽度拉开，先从边路调动防线，再找中路空当。',
    }
  }

  if (possession.passing === 'direct') {
    return {
      formation: '4-1-4-1',
      style: '中位守形',
      reason: '我方倾向直传，但对手防线不轻易前压，身后空间少，单后腰还能争抢第二落点。',
      advice: '减少连续直传，安排一名中场靠近前锋接第二点。',
    }
  }

  return {
    formation: '4-3-3',
    style: '高位压迫',
    reason: possession.passing === 'short'
      ? '我方依赖后场短传，对手三名前锋同时封住接球线路时，容易在本方半场丢球。'
      : '对手三名前锋如果封住我方后场出球线路，容易迫使后卫仓促向前传球。',
    advice: '让一名中场回撤接应；如果短传线路都被封住，就把球转到另一侧。',
  }
}
