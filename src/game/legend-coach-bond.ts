/**
 * 传奇教练的「执教磨合」：内部平衡机制，对玩家完全不公开。
 *
 * 严禁在任何 UI（教练面板、球员详情、战报、聊天卡片等）、解说日志、Agent API、MCP
 * 或 changelog 中展示、提示或泄露该机制及其倍率（见仓库协作规范）。本文件不导出任何
 * 供界面渲染使用的文案；比赛内的生效倍率在 MatchRatings.eff 里按主属性计算。
 *
 * 规则（仅比赛内生效，绝不改动存档 Player.attrs、显示 CA、培养卡、转会身价或工资）：
 * 1. 有传奇教练（legendCoachForClub）的球队，每个赛季与队内 22 岁以下（age < 22）、
 *    综合评分（caOf）最高的最多 3 名一线队正式球员建立磨合（不足 3 人则有多少算多少；
 *    同分按稳定 id 排序；不含未入队青训）。
 * 2. 名单按赛季评选：换到下一赛季时按新赛季阵容重新评选；赛季中途卖出/解约/转会离队
 *    的球员立即失去磨合（不带到新俱乐部，原队对其也不再生效），空出的名额要等下个
 *    赛季重新评选时才会补上。
 * 3. 比赛中这几名球员的全部主属性（isMainAttr）有效值 × COACH_BOND_ATTR_MULTIPLIER，
 *    且允许突破常规评分上限（MAX_ATTR_RATING），上限同步放大同样的倍率。
 *
 * 名单评选结果（designation）缓存在球队（AITeam.coachBond）或玩家存档（GameState.coachBond）
 * 上，按赛季号失效重算；服务器锁定比赛输入时把已解析的名单快照进 MatchJob，保证预计算
 * 与直播重算逐位一致。
 */
import { caOf } from './ca.ts'
import { legendCoachForClub } from './legend-coaches.ts'
import type { Player } from './types.ts'
import { isYouthTrainee } from './youth.ts'

/** 磨合只覆盖 22 岁以下（age < 22）的一线队球员。 */
export const COACH_BOND_MAX_AGE = 22
/** 每支球队每个赛季最多与几名球员建立磨合。 */
export const COACH_BOND_MAX_PLAYERS = 3
/** 比赛中磨合球员主属性有效值的放大倍率（可突破 MAX_ATTR_RATING）。 */
export const COACH_BOND_ATTR_MULTIPLIER = 1.25

/** 一支球队某个赛季的磨合名单（内部机制，不对外展示）。 */
export type CoachBondDesignation = {
  season: number
  ids: string[]
}

/** 按评选规则挑出本赛季的磨合球员：非青训临时征召、age < 22、caOf 降序、同分按稳定 id 升序，最多 3 名。 */
export function pickCoachBondIds(players: readonly Player[] | undefined): string[] {
  if (!players?.length) return []
  return [...players]
    .filter((player) => !isYouthTrainee(player) && (player.age ?? 24) < COACH_BOND_MAX_AGE)
    .sort((a, b) =>
      caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0)
      || a.id.localeCompare(b.id),
    )
    .slice(0, COACH_BOND_MAX_PLAYERS)
    .map((player) => player.id)
}

/**
 * 读取一支球队本赛季的磨合名单：
 * - 球队没有传奇教练、或赛季号无效时恒为空（不写缓存）；
 * - 缓存过期（新赛季第一次使用）时按当前阵容重算并写回 holder，之后整个赛季保持不变；
 * - 名单里的球员只要已经不在当前阵容（卖出/解约/转会离队），立即被剔除。
 */
export function coachBondIdsFor(
  clubId: string | null | undefined,
  holder: { coachBond?: CoachBondDesignation } | undefined,
  players: readonly Player[] | undefined,
  season: number,
): string[] {
  if (!legendCoachForClub(clubId) || !Number.isFinite(season) || season < 1) return []
  let ids = holder?.coachBond?.season === season ? holder.coachBond.ids : undefined
  if (!ids) {
    ids = pickCoachBondIds(players)
    if (holder && !Object.isFrozen(holder) && Object.isExtensible(holder)) holder.coachBond = { season, ids: [...ids] }
  }
  const inSquad = new Set((players ?? []).map((player) => player.id))
  return ids.filter((id) => inSquad.has(id))
}
