import { AI_SQUAD_LIMIT, isRealStar } from './ai-club.ts'
import { untrainedPlayer } from './cards.ts'
import { createRandomPlayer } from './data/random-players.ts'
import { MAX_FACILITY_STAGE } from './economy.ts'
import { FFP_START_SEASON, breakYouthLoyalty } from './ffp.ts'
import { neededNaturalPosition } from './natural-positions.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { initialDisplayCA } from './rating.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { refreshAILineup } from './squad.ts'
import { aiUntouchableIds } from './transfer-rules.ts'
import { POSITIONS, type AIClubState, type AITeam, type MarketReport, type Player, type WorldClub, type WorldState } from './types.ts'
import { youthStars } from './youth-rating.ts'
import { S4_YOUTH_COMPENSATION_SEASON, capYouthTrainingCeilings } from './youth.ts'

/** 换位用系统回购价（原始身价的九成），成交后球员继续在自由市场上流通。 */
const ACADEMY_SALE_RATIO = 0.9

/**
 * 与玩家青训同一套星级/CA 标尺：
 * - S1–S4：25 级满设施稳定 232–238（5.0★）；
 * - S5 起取消满设施每季保底 5.0★，满级常规 205–222，仅 ~9% 概率偶发 225–234 罕见天才，防止 AI 阵中全员小人替代真球星。
 */
export function aiAcademyBaseCa(academyStage: number, roll: number, seasonIndex = 1): number {
  const stage = Number.isFinite(academyStage) ? Math.min(MAX_FACILITY_STAGE, Math.max(1, Math.round(academyStage))) : 1
  if (seasonIndex >= FFP_START_SEASON && stage === MAX_FACILITY_STAGE) {
    if (roll >= 0.91) {
      const t = (roll - 0.91) / 0.09
      return 225 + t * 9
    }
    return 205 + (roll / 0.91) * 17
  }
  const center = stage === MAX_FACILITY_STAGE ? 235 : 193 + (stage - 1) * 1.45
  return center + (roll - 0.5) * 6
}

/** 从单机精简账本补回异区青训球员。只恢复仍属于这支队的快照，不对名单重复发人。 */
export function mergeAIAcademyGraduates(state: AIClubState, players: Player[], allowed: (player: Player) => boolean = () => true): Player[] {
  if (!state.academyGraduates?.length) return players
  const squad = [...players]
  const ids = new Set(players.map((player) => player.id))
  for (const player of state.academyGraduates) {
    if (ids.has(player.id) || !allowed(player)) continue
    if (squad.length >= AI_SQUAD_LIMIT) {
      // 生成名单里的普通填充球员不是新签约，可以少生成几名给真实存档球员留位。
      const keepers = squad.filter((p) => p.positions.GK > 0).length
      const filler = squad.filter((p) => !isRealStar(p) && !p.youthOrigin?.aiIntake
        && (p.positions.GK <= 0 || player.positions.GK > 0 || keepers > 2))
        .sort((a, b) => initialDisplayCA(a) - initialDisplayCA(b) || a.id.localeCompare(b.id))[0]
      if (!filler) continue
      const slot = squad.indexOf(filler)
      squad[slot] = structuredClone(player)
    } else squad.push(structuredClone(player))
    ids.add(player.id)
  }
  return squad
}

export function grantAISeasonYouth(
  club: Pick<WorldClub, 'id' | 'name' | 'starPlayerIds'>,
  team: AITeam | undefined,
  state: AIClubState,
  world: Pick<WorldState, 'seasonIndex' | 'seasonStartedAt'>,
  seed: number,
  pool: Player[],
  names: Set<string>,
  rememberGraduates = false,
): { graduate: Player; sale?: MarketReport } | undefined {
  const { seasonIndex, seasonStartedAt: at } = world
  if ((state.academyIntakeSeason ?? 0) >= seasonIndex || (!team && !rememberGraduates)) return undefined
  const roster = team?.players ?? []
  const starters = new Set(team?.lineup.starters.map(({ playerId }) => playerId))
  const untouchables = aiUntouchableIds({ players: roster })
  const outgoing = roster.length >= AI_SQUAD_LIMIT
    ? roster.filter((player) => !starters.has(player.id) && !untouchables.has(player.id))
      .sort((a, b) => Number(isRealStar(a)) - Number(isRealStar(b)) || initialDisplayCA(a) - initialDisplayCA(b) || a.id.localeCompare(b.id))[0]
    : undefined
  if (roster.length >= AI_SQUAD_LIMIT && (!outgoing || pool.some((player) => player.id === outgoing.id))) return undefined

  const key = `ai-academy-${club.id}-s${seasonIndex}`
  const rng = derivedRng(seed, key)
  // 满编时补同一大位置，特别是不能卖掉替补门将却只添一名前锋。
  const basePositions = outgoing && (outgoing.basePositions ?? outgoing.positions)
  const position = basePositions
    ? basePositions.GK > 0 ? 'GK' : [...POSITIONS].sort((a, b) => basePositions[b] - basePositions[a])[0]
    : rng.pick(POSITIONS)
  // S4 的新秀保底为 5 星，直接替代这一季的常规提拔，不多占一份名单名额。
  const stage = seasonIndex === S4_YOUTH_COMPENSATION_SEASON ? MAX_FACILITY_STAGE : state.economy.academy
  const targetBaseCa = aiAcademyBaseCa(stage, rng.float(), seasonIndex)
  const graduate = createRandomPlayer({
    seed: splitSeed(seed, key), position, detailedPosition: neededNaturalPosition(roster, position, splitSeed(seed, `${key}-position`)),
    tier: targetBaseCa >= 230 ? 4 : targetBaseCa >= 210 ? 3 : 2, targetBaseCa, usedNames: names, idPrefix: key,
  })
  graduate.age = 16
  graduate.youthOrigin = {
    ...(seasonIndex >= 7 && targetBaseCa <= 220 ? { talentSeason: seasonIndex, talentWindow: 1 } : {}),
    club: club.name,
    enrolledAt: at,
    promotedAt: at,
    transferAfter: at,
    attrBalanceVersion: 1,
    originClubId: club.id,
    continuousClubLoyalty: true,
    aiIntake: { clubId: club.id, seasonIndex, stars: youthStars(initialDisplayCA(graduate)) },
  }
  capYouthTrainingCeilings(graduate, targetBaseCa)

  let sale: MarketReport | undefined
  if (team) {
    if (outgoing) {
      const slot = roster.indexOf(outgoing)
      // 无 owner 的旧卡按槽位匹配，先清掉这格，不能被新苗子继承。
      delete state.cards[String(slot)]
      state.signings = state.signings.filter((player) => player.id !== outgoing.id)
      team.starPlayerIds = team.starPlayerIds.filter((id) => id !== outgoing.id)
      club.starPlayerIds = club.starPlayerIds.filter((id) => id !== outgoing.id)
      team.playerNames = team.playerNames.filter((name) => name !== outgoing.name)
      const listed = untrainedPlayer(outgoing)
      breakYouthLoyalty(listed)
      delete listed.contract
      delete listed.marketDay
      delete listed.unhappy
      listed.releasedToMarket = true
      const value = basePlayerMarketValue(listed, seasonIndex)
      const amount = Math.round(value * ACADEMY_SALE_RATIO)
      state.economy.balance += amount
      pool.push(listed)
      sale = { playerId: outgoing.id, playerName: outgoing.name, age: outgoing.age, club: '自由市场', seller: club.name, kind: 'listing', value, amount, at }
      team.players = roster.map((player, index) => index === slot ? graduate : player)
    } else team.players = [...roster, graduate]
    refreshAILineup(team)
  }
  if (rememberGraduates) {
    state.academyGraduates = (team?.players ?? [graduate]).filter((p) => p.youthOrigin?.aiIntake).map((p) => structuredClone(untrainedPlayer(p)))
  }
  state.academyIntakeSeason = seasonIndex
  return { graduate, sale }
}

/** 新世界、赛季开幕以及 S4 补发用；每队每季只提拔一次。 */
export function grantAllAISeasonYouth(
  world: WorldState,
  teams: Readonly<Record<string, AITeam>>,
  aiClubs: Readonly<Record<string, AIClubState>>,
  seed: number,
  pool: Player[],
  options: { owners?: Readonly<Record<string, string>>; rememberGraduates?: boolean; reservedNames?: Iterable<string>; onIntake?: (clubId: string) => void } = {},
): { clubId: string; report: MarketReport }[] {
  const names = new Set(options.reservedNames)
  for (const roster of [pool, ...Object.values(teams).map((team) => team.players)]) {
    for (const player of roster) {
      names.add(player.name)
      names.add(player.enName)
      names.add(`姓:${player.enName.split(' ').at(-1) ?? player.enName}`)
    }
  }
  const sales: { clubId: string; report: MarketReport }[] = []
  for (const club of world.clubs) {
    if (club.isPlayer || options.owners?.[club.id]) continue
    const state = aiClubs[club.id]
    if (!state) continue
    const result = grantAISeasonYouth(club, teams[club.id], state, world, seed, pool, names, options.rememberGraduates)
    if (result) options.onIntake?.(club.id)
    if (result?.sale) sales.push({ clubId: club.id, report: result.sale })
  }
  return sales
}
