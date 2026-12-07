import { caCeilingOf, caOf } from './ca.ts'
import { clubCeilingBonus } from './cup-rewards.ts'
import { CEILING_BREAK_GOLD_BONUS } from './data/legend-skills.ts'
import { buildTsubasaCeilings, buildTsubasaStartingAttrs, tsubasaProfileFor } from './data/peak-boss-teams.ts'
import { PEAK_SKILLS } from './data/peak-skills.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { legendValue } from './legend-bonus.ts'
import { legendCoachCeilingBonus, legendCoachClubId } from './legend-coaches.ts'
import { buildPeakTeam } from './peak.ts'
import { ensurePve } from './pve.ts'
import { SQUAD_LIMIT, joinRoster } from './market.ts'
import { attrHardLimit, attrLimit, attrRating, attrStorage, mainAttrsFor, MAX_TOTAL_CEILING_BONUS, playerEmbeddedCeilingBonus } from './scale.ts'
import { ALL_ATTRIBUTES, type AttrKey, type Attributes, type GameState, type PeakSkillId, type Player, type SkillId, type SkillTier } from './types.ts'

/** 第 50 关全明星 Boss 的奖励关。 */
export const PEAK_REWARD_STAGE = 50
/** 第 50 关全明星入队时的起始 CA 上下界（大空翼 270，门将 236–246，其余角色 220–268）。 */
export const PEAK_REWARD_MIN_START_CA = 220
export const PEAK_REWARD_MAX_START_CA = 270.5
const PEAK_REWARD_SEED_PREFIX = 'legend-captain-tsubasa-all-stars-'

export type PeakRewardResult = { ok: true; player: Player } | { ok: false; error: string }

export function peakRewardReady(game: GameState): boolean {
  return (game.pve?.peak.cleared ?? 0) >= PEAK_REWARD_STAGE && !game.pve?.peak.reward50
}

/**
 * 计算第 50 关全明星入队时的目标起始 CA（保持关卡 Boss 780 CA 不变，仅平衡入队起跑线）：
 * 大空翼降至 270，核心外场王牌紧贴大空翼（265–268），门将压至 236–246，其余角色统一平衡在 220–258 区间。
 */
export function peakRewardStartingCa(template: Pick<Player, 'attrs' | 'positions'> & { enName?: string }): number {
  const profile = tsubasaProfileFor(template.enName)
  if (profile) return profile.startCa
  const rawCa = caOf(template.attrs, template.positions.GK > 0)
  if (!(rawCa > 0)) return 0
  return Math.min(rawCa, Math.max(PEAK_REWARD_MIN_START_CA, Math.min(270, 145 + rawCa * 0.14)))
}

/** 按重设后的角色画像与目标起始 CA，计算入队时的起始属性（保留 5 星级有形上限，不改 Boss 780 CA）。 */
export function scaledPeakRewardAttrs(template: Pick<Player, 'attrs' | 'positions'> & { enName?: string }): Attributes {
  const gk = template.positions.GK > 0
  const curated = buildTsubasaStartingAttrs(template.enName, gk)
  if (curated) return curated
  const rawCa = caOf(template.attrs, gk)
  const targetCa = peakRewardStartingCa(template)
  const scale = rawCa > 0 && targetCa < rawCa ? Math.sqrt(targetCa / rawCa) : 1
  const attrs = { ...template.attrs }
  for (const key of ALL_ATTRIBUTES) {
    const cap = attrLimit(key, gk)
    if (cap === 0 || !(attrs[key] > 0)) {
      attrs[key] = 0
      continue
    }
    const nextRating = attrRating(key, attrs[key], gk) * scale
    attrs[key] = Math.round(Math.min(cap, Math.max(0, attrStorage(key, nextRating, gk))) * 10) / 10
  }
  return attrs
}

function attrsDiffer(a: Attributes, b: Attributes): boolean {
  return ALL_ATTRIBUTES.some((key) => Math.abs((a[key] ?? 0) - (b[key] ?? 0)) > 0.2)
}

export function peakSkillPairBonuses(skills: readonly SkillId[] | undefined): Partial<Record<AttrKey, number>> {
  const bonuses: Partial<Record<AttrKey, number>> = {}
  for (const skill of skills ?? []) {
    const def = PEAK_SKILLS[skill as PeakSkillId]
    if (!def) continue
    for (const attr of def.pair) bonuses[attr] = (bonuses[attr] ?? 0) + def.ceiling
  }
  return bonuses
}

export function effectiveMainCaps(
  personalCeilings: Attributes,
  gk: boolean,
  clubAndCoachBonus: number,
  holder: {
    skills?: readonly SkillId[]
    skillTiers?: Partial<Record<SkillId, SkillTier>>
    attrBreakthroughCounts?: Partial<Record<AttrKey, number>>
    attrBreakthroughBonus?: Partial<Record<AttrKey, number>>
  },
  playerMeta?: Pick<Player, 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
): Partial<Record<AttrKey, number>> {
  const peakBonuses = peakSkillPairBonuses(holder.skills)
  const ceilingBreakBonus = legendValue(
    { skills: [...(holder.skills ?? [])], skillTiers: holder.skillTiers },
    'lg_ceiling_break',
    CEILING_BREAK_GOLD_BONUS,
  )
  const globalBonus = Math.max(0, clubAndCoachBonus) + ceilingBreakBonus
  const caps: Partial<Record<AttrKey, number>> = {}
  for (const key of mainAttrsFor(gk)) {
    const hard = attrHardLimit(key, gk)
    const raw = personalCeilings[key]
    const personal = Number.isFinite(raw) && raw > 0 ? Math.min(raw, hard) : hard
    const embedded = playerEmbeddedCeilingBonus(playerMeta ?? holder, key, personal)
    const baseCap = Math.max(0, personal - embedded)
    const totalBonus = Math.min(MAX_TOTAL_CEILING_BONUS, globalBonus + embedded + (peakBonuses[key] ?? 0))
    caps[key] = Math.min(hard, baseCap + totalBonus)
  }
  return caps
}

/** 任意球员单项主属性在「全来源上限奖励合计封顶 +500」规则下的绝对合法上限（用于全服旧卡倒扣夹回）。 */
export function maxTotalMainCaps(
  player: Pick<Player, 'ceilings' | 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
  gk: boolean,
): Partial<Record<AttrKey, number>> {
  const caps: Partial<Record<AttrKey, number>> = {}
  for (const key of mainAttrsFor(gk)) {
    const hard = attrHardLimit(key, gk)
    const raw = player.ceilings?.[key]
    const personal = Number.isFinite(raw) && raw > 0 ? Math.min(raw, hard) : hard
    const embedded = playerEmbeddedCeilingBonus(player, key, personal)
    const baseCap = Math.max(0, personal - embedded)
    caps[key] = Math.min(hard, baseCap + MAX_TOTAL_CEILING_BONUS)
  }
  return caps
}

export function clampMainAttrsToCaps(attrs: Attributes, gk: boolean, caps: Partial<Record<AttrKey, number>>): boolean {
  let changed = false
  for (const key of mainAttrsFor(gk)) {
    const cap = caps[key]
    if (cap === undefined) continue
    const next = Math.round(cap * 10) / 10
    if ((attrs[key] ?? 0) > next + 1e-6) {
      attrs[key] = next
      changed = true
    }
  }
  return changed
}

function syncCandidateCeilingsAndClamp(
  target: { attrs: Attributes; ceilings?: Attributes; pa?: number; skills?: readonly SkillId[]; skillTiers?: Partial<Record<SkillId, SkillTier>> },
  player: Player,
  gk: boolean,
  bonus: number,
  syncCeilings: boolean,
  onlySkill?: SkillId,
): boolean {
  let changed = false
  if (syncCeilings) {
    const mainKeys = mainAttrsFor(gk)
    const peakBonuses = peakSkillPairBonuses(target.skills)
    const nextCeil = { ...player.ceilings }
    for (const key of mainKeys) {
      if (peakBonuses[key]) nextCeil[key] = Math.min(attrHardLimit(key, gk), nextCeil[key] + peakBonuses[key]!)
    }
    if (!target.ceilings || attrsDiffer(target.ceilings, nextCeil)) {
      target.ceilings = nextCeil
      changed = true
    }
    if (Math.abs((target.pa ?? 0) - player.pa) > 0.2) {
      target.pa = player.pa
      changed = true
    }
  }
  if (!onlySkill || target.skills?.includes(onlySkill)) {
    const caps = effectiveMainCaps(player.ceilings, gk, bonus, target, player)
    if (clampMainAttrsToCaps(target.attrs, gk, caps)) changed = true
  }
  return changed
}

function reconcilePlayerBuilds(
  game: GameState,
  player: Player,
  gk: boolean,
  clubBonus: number,
  coachBonus: number,
  syncCandidateCeilings: boolean,
  onlySkill?: SkillId,
): boolean {
  let changed = false
  const totalClubBonus = clubBonus + coachBonus
  const maxCaps = maxTotalMainCaps(player, gk)
  const matchesFilter = (skills?: readonly SkillId[]) => !onlySkill || Boolean(skills?.includes(onlySkill))
  for (const card of game.cards ?? []) {
    if (card.playerId !== player.id) continue
    if (matchesFilter(card.skills)) {
      if (clampMainAttrsToCaps(card.attrs, gk, effectiveMainCaps(player.ceilings, gk, totalClubBonus, card, player))) {
        changed = true
      }
    } else if (clampMainAttrsToCaps(card.attrs, gk, maxCaps)) {
      changed = true
    }
  }
  const session = game.training?.[player.id]
  if (session?.candidate) {
    const sessionBonus = (typeof session.cupCeilingBonus === 'number' && Number.isFinite(session.cupCeilingBonus) ? Math.max(0, session.cupCeilingBonus) : clubBonus)
      + legendCoachCeilingBonus(session.legendCoachClubId)
    if (syncCandidateCeilingsAndClamp(session.candidate, player, gk, sessionBonus, syncCandidateCeilings, onlySkill)) {
      changed = true
    }
    if (clampMainAttrsToCaps(session.candidate.attrs, gk, maxCaps)) changed = true
  }
  const pending = game.candidates?.[player.id]
  if (pending) {
    if (syncCandidateCeilingsAndClamp(pending, player, gk, totalClubBonus, syncCandidateCeilings, onlySkill)) {
      changed = true
    }
    if (clampMainAttrsToCaps(pending.attrs, gk, maxCaps)) changed = true
  }
  const equipped = player.equippedCardId
    ? (game.cards ?? []).find((card) => card.id === player.equippedCardId && card.playerId === player.id)
    : undefined
  if (equipped) {
    if (attrsDiffer(player.attrs, equipped.attrs)) {
      player.attrs = { ...equipped.attrs }
      changed = true
    }
  } else if ((player.version ?? 0) > 0) {
    if (matchesFilter(player.skills)) {
      if (clampMainAttrsToCaps(player.attrs, gk, effectiveMainCaps(player.ceilings, gk, totalClubBonus, player, player))) {
        changed = true
      }
    } else if (clampMainAttrsToCaps(player.attrs, gk, maxCaps)) {
      changed = true
    }
  }
  return changed
}

/**
 * 存量全明星平衡修复：
 * - 将第 50 关全明星的 baseAttrs 同步至新 220–270 平衡画像；
 * - 将旧版全满/虚高个人上限（如大空翼 7×1500 / PA 1500）同步至新 5 星有形上限（保留单属性突破卡超出 1500 的加成）；
 * - 传入 `game` 时，同步把该球员所有已培养库存卡、进行中培养候选与现役装备属性按新有效上限（含奖杯、成就、传奇教练及技能上限加成）夹回合法上限。
 * 严格幂等：重复调用不会产生额外改动。
 */
export function repairPeakRewardBaseAttrs(roster: Player[], game?: GameState): boolean {
  let changed = false
  const clubBonus = game ? clubCeilingBonus(game) : 0
  const coachBonus = game ? legendCoachCeilingBonus(legendCoachClubId(game)) : 0
  for (const player of roster) {
    if (!player) continue
    const isPeakReward = player.seedId?.startsWith(PEAK_REWARD_SEED_PREFIX)
      || (Boolean(player.id?.startsWith('reward-')) && isTsubasaPlayer(player))
    if (!isPeakReward) continue
    const positions = player.basePositions ?? player.positions
    const gk = positions.GK > 0
    const base = player.baseAttrs ?? player.attrs
    if (!base) continue
    const curatedBase = buildTsubasaStartingAttrs(player.enName, gk)
    const curatedCeilings = buildTsubasaCeilings(player.enName, gk)
    if (curatedBase && curatedCeilings) {
      if (attrsDiffer(base, curatedBase)) {
        player.baseAttrs = { ...curatedBase }
        if (!player.equippedCardId && (player.version ?? 0) === 0) {
          player.attrs = { ...curatedBase }
        }
        changed = true
      }
      const targetPa = Math.round(caCeilingOf(curatedCeilings, gk) * 10) / 10
      const mainKeys = mainAttrsFor(gk)
      const isLegacyAllMax = mainKeys.every((key) => (player.ceilings?.[key] ?? 0) >= 1499)
      const isLegacyPa = Number.isFinite(player.pa) && Math.abs(player.pa - targetPa) > 1
      if (isLegacyAllMax || isLegacyPa) {
        const nextCeilings = { ...curatedCeilings }
        for (const key of mainKeys) {
          // 保留玩家已投入的单属性突破卡（超出 1500 基础顶格的部分）
          const breakthroughExtra = Math.max(0, (player.ceilings?.[key] ?? 0) - 1500)
          if (breakthroughExtra > 0) {
            nextCeilings[key] = Math.min(attrHardLimit(key, gk), Math.round((nextCeilings[key] + breakthroughExtra) * 10) / 10)
          }
        }
        player.ceilings = nextCeilings
        player.pa = targetPa
        changed = true
      }

      if (game && reconcilePlayerBuilds(game, player, gk, clubBonus, coachBonus, true)) {
        changed = true
      }
      continue
    }
    const baseCa = caOf(base, gk)
    if (!(baseCa > PEAK_REWARD_MAX_START_CA)) continue
    const nextBase = scaledPeakRewardAttrs({ attrs: base, positions, enName: player.enName })
    player.baseAttrs = nextBase
    if (!player.equippedCardId && (player.version ?? 0) === 0) {
      player.attrs = { ...nextBase }
    }
    changed = true
  }
  return changed
}

/**
 * 全服存量超限卡夹回（涵盖《上限突破》+50/+70 与全部上限奖励 +500 统一封顶）：
 * - 携带 `lg_ceiling_break` 的卡按当前俱乐部有效上限夹回；
 * - 所有球员的库存卡、进行中培养候选、待确认候选与现役球员，超过「基础个人上限 + 500」的旧卡一律倒扣夹回；
 * - 同步现役装备属性，严格幂等。
 */
export function reconcileCeilingBreakCards(game: GameState): boolean {
  let changed = false
  const clubBonus = clubCeilingBonus(game)
  const coachBonus = legendCoachCeilingBonus(legendCoachClubId(game))
  for (const player of game.roster ?? []) {
    if (!player) continue
    const gk = (player.basePositions ?? player.positions).GK > 0
    if (reconcilePlayerBuilds(game, player, gk, clubBonus, coachBonus, false, 'lg_ceiling_break')) {
      changed = true
    }
  }
  return changed
}

function rewardId(): string {
  const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined
  if (cryptoApi?.randomUUID) return `reward-${cryptoApi.randomUUID()}`
  return `reward-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 第 50 关胜利后从全明星名单选 1 人入队。
 * 入队时使用重设后的角色画像与 5 星级有形上限（无全满 1500），起始 CA 统一平衡在 220–270（大空翼 270，门将 236–246）。
 */
export function claimPeakReward(game: GameState, templateId: string): PeakRewardResult {
  ensurePve(game)
  const peak = game.pve!.peak
  if (peak.cleared < PEAK_REWARD_STAGE) return { ok: false, error: `通关第 ${PEAK_REWARD_STAGE} 关后才能领取` }
  if (peak.reward50) return { ok: false, error: '第 50 关全明星奖励已经领取过了' }
  if (game.roster.length >= SQUAD_LIMIT) return { ok: false, error: `阵容已满（${SQUAD_LIMIT} 人），请先裁掉一名球员` }

  let team
  try {
    team = buildPeakTeam(PEAK_REWARD_STAGE)
  } catch {
    return { ok: false, error: '全明星数据尚未加载，请重新进入巅峰之路' }
  }
  const template = team.players.find((player) => player.id === templateId)
  if (!template) return { ok: false, error: '这名球员不在第 50 关全明星名单里' }
  if (game.roster.some((player) => player.seedId === template.id)) return { ok: false, error: '阵容里已经有这名球员了' }

  const player = structuredClone(template)
  const startAttrs = scaledPeakRewardAttrs(template)
  player.id = rewardId()
  player.seedId = template.id
  player.age = 18
  player.height = player.height || 180
  player.attrs = startAttrs
  player.baseAttrs = { ...startAttrs }
  player.condition = 100
  player.energy = 100
  player.history = undefined
  delete player.contract
  delete player.equippedCardId
  delete player.starKey
  joinRoster(game, player)

  peak.reward50 = {
    claimedAt: Date.now(),
    playerId: player.id,
    templateId: template.id,
    name: player.name,
    ca: caOf(player.attrs, player.positions.GK > 0),
    pa: player.pa,
  }
  return { ok: true, player }
}
