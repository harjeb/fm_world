import { caOf } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { buildPeakTeam } from './peak.ts'
import { ensurePve } from './pve.ts'
import { SQUAD_LIMIT, joinRoster } from './market.ts'
import { attrLimit, attrRating, attrStorage } from './scale.ts'
import { ALL_ATTRIBUTES, type Attributes, type GameState, type Player } from './types.ts'

/** 第 50 关全明星 Boss 的奖励关。 */
export const PEAK_REWARD_STAGE = 50
/** 第 50 关全明星入队时的起始 CA 上界（高于压缩后最大值 295、低于任意模板原值 486，用于幂等判定）。 */
export const PEAK_REWARD_MAX_START_CA = 297
const PEAK_REWARD_SEED_PREFIX = 'legend-captain-tsubasa-all-stars-'

export type PeakRewardResult = { ok: true; player: Player } | { ok: false; error: string }

export function peakRewardReady(game: GameState): boolean {
  return (game.pve?.peak.cleared ?? 0) >= PEAK_REWARD_STAGE && !game.pve?.peak.reward50
}

/**
 * 计算第 50 关全明星入队时的目标起始 CA（保持关卡 Boss 780 CA 不变，仅压缩入队起跑线）：
 * 大空翼从 1068.8 压至 ~290（看齐普通顶级球星），其余 15 名角色按原有 CA 等比压缩至 203–284 区间。
 */
export function peakRewardStartingCa(template: Pick<Player, 'attrs' | 'positions'>): number {
  const rawCa = caOf(template.attrs, template.positions.GK > 0)
  if (!(rawCa > 0)) return 0
  return Math.min(rawCa, Math.max(203, Math.min(295, 130 + rawCa * 0.15)))
}

/** 按目标起始 CA 与原有属性曲线，计算入队时的起始属性（不改动个人 ceilings 与 1300–1500 PA）。 */
export function scaledPeakRewardAttrs(template: Pick<Player, 'attrs' | 'positions'>): Attributes {
  const gk = template.positions.GK > 0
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

/**
 * 方案 B 存量温和修复：对已领取的第 50 关全明星奖励球员，仅将虚高的 baseAttrs 压缩至新起始 CA 曲线；
 * 已练成的库存卡与当前已装备属性完全保留不动（仅未培养/未装卡的球员同步更新当前 attrs）。
 */
export function repairPeakRewardBaseAttrs(roster: Player[]): boolean {
  let changed = false
  for (const player of roster) {
    if (!player) continue
    const isPeakReward = player.seedId?.startsWith(PEAK_REWARD_SEED_PREFIX)
      || (Boolean(player.id?.startsWith('reward-')) && isTsubasaPlayer(player))
    if (!isPeakReward) continue
    const positions = player.basePositions ?? player.positions
    const gk = positions.GK > 0
    const base = player.baseAttrs ?? player.attrs
    if (!base) continue
    const baseCa = caOf(base, gk)
    if (!(baseCa > PEAK_REWARD_MAX_START_CA)) continue
    const nextBase = scaledPeakRewardAttrs({ attrs: base, positions })
    player.baseAttrs = nextBase
    if (!player.equippedCardId && (player.version ?? 0) === 0) {
      player.attrs = { ...nextBase }
    }
    changed = true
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
 * 入队时保留该角色原有属性分布比例与逐人 PA 上限（1300–1500），起始 CA 压缩至与普通球星同档（约 203–290）。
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
