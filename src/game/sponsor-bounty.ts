import { isLoyalHomegrown } from './ffp.ts'
import type { AIClubState, AITeam, GameState, MatchRecord, Player, TierId, WorldClub, WorldState } from './types.ts'

type DivisionState = WorldState['divisions'][number]

export const SPONSOR_BOUNTY_MIN_SEASON = 7
export const SPONSOR_BOUNTY_TRIGGER_ROUNDS = [3, 9, 15, 21, 27, 33] as const

export type SponsorBountyKind =
  | 'points_sprint'
  | 'clean_sheets'
  | 'goal_rush'
  | 'away_breakthrough'
  | 'youth_showcase'
  | 'giant_killer'

export type SponsorBountyOffer = {
  id: string
  kind: SponsorBountyKind
  sponsorName: string
  title: string
  description: string
  windowRounds: number
  target: number
  rewardGold: number
  rewardFans: number
  difficulty: 'standard' | 'hard'
}

export type SponsorBountyContract = SponsorBountyOffer & {
  seasonIndex: number
  startRound: number
  endRound: number
  progress: number
  /** A required unbeaten match or youth appearance was missed. */
  failedEarly?: boolean
  lastProcessedRound: number
  status: 'active' | 'completed' | 'failed'
  settledRound?: number
}

export type SponsorBountyState = {
  seasonIndex: number
  lastOfferedRound?: number
  /** 玩家主动点击「暂不接单」的触发轮次；同批窗口内不再反复弹出。 */
  declinedRound?: number
  offers: SponsorBountyOffer[]
  active?: SponsorBountyContract
  history: SponsorBountyContract[]
}

const SPONSOR_BRANDS = [
  '星曜航空',
  '绿茵能量饮',
  '北极星运动科技',
  '金盾金融集团',
  '远航轮胎',
  '极光数字传媒',
  '巅峰腕表',
  '领航新能源汽车',
] as const

const TIER_REWARDS: Record<TierId, { goldMin: number; goldMax: number; fansMin: number; fansMax: number }> = {
  division2: { goldMin: 150_000, goldMax: 300_000, fansMin: 800, fansMax: 1500 },
  division1: { goldMin: 450_000, goldMax: 850_000, fansMin: 1500, fansMax: 3000 },
  champions: { goldMin: 1_200_000, goldMax: 2_200_000, fansMin: 3000, fansMax: 6000 },
}

type BountyTemplate = {
  kind: SponsorBountyKind
  title: string
  description: string
  windowRounds: number
  target: number
  difficulty: 'standard' | 'hard'
  rewardWeight: number
}

const BOUNTY_TEMPLATES: readonly BountyTemplate[] = [
  {
    kind: 'points_sprint',
    title: '抢分冲刺',
    description: '接下来 3 轮联赛累计拿到至少 7 分',
    windowRounds: 3,
    target: 7,
    difficulty: 'hard',
    rewardWeight: 0.85,
  },
  {
    kind: 'clean_sheets',
    title: '铁血防线',
    description: '接下来 4 轮联赛至少完成 2 场零封',
    windowRounds: 4,
    target: 2,
    difficulty: 'hard',
    rewardWeight: 0.9,
  },
  {
    kind: 'goal_rush',
    title: '火力全开',
    description: '接下来 3 轮联赛累计打进至少 6 球',
    windowRounds: 3,
    target: 6,
    difficulty: 'standard',
    rewardWeight: 0.55,
  },
  {
    kind: 'away_breakthrough',
    title: '客场破冰',
    description: '接下来 4 轮联赛赢下至少 1 场客场胜利',
    windowRounds: 4,
    target: 1,
    difficulty: 'standard',
    rewardWeight: 0.45,
  },
  {
    kind: 'youth_showcase',
    title: '青春风暴',
    description: '接下来 3 轮联赛每场保持不败，且每场至少 1 名 U21 或本队青训球员出场满 45 分钟',
    windowRounds: 3,
    target: 3,
    difficulty: 'standard',
    rewardWeight: 0.6,
  },
  {
    kind: 'giant_killer',
    title: '豪门阻击',
    description: '接下来 4 轮联赛面对积分榜前 6 球队保持不败（至少 1 场）',
    windowRounds: 4,
    target: 1,
    difficulty: 'hard',
    rewardWeight: 1.0,
  },
]

export function isSponsorBountyUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= SPONSOR_BOUNTY_MIN_SEASON
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function roundToStep(value: number, step: number): number {
  return Math.round(value / step) * step
}

function ensureBountyState(game: GameState, seasonIndex: number): SponsorBountyState {
  if (!game.sponsorBounty) {
    game.sponsorBounty = { seasonIndex, offers: [], history: [] }
  } else if (game.sponsorBounty.seasonIndex !== seasonIndex) {
    game.sponsorBounty = {
      seasonIndex,
      offers: [],
      history: (game.sponsorBounty.history ?? []).slice(-12),
    }
  }
  return game.sponsorBounty
}

function currentLeagueRound(game: GameState): number {
  const base = Math.max(1, game.season.round ?? 1)
  const fixtures = game.season.fixtures ?? []
  const currentFixture = fixtures.find((f) => f.isPlayer && f.round === base)
  if (currentFixture?.played) {
    const nextUnplayed = fixtures
      .filter((f) => f.isPlayer && !f.played && f.round > base)
      .reduce((min, f) => Math.min(min, f.round), Infinity)
    if (Number.isFinite(nextUnplayed)) return nextUnplayed
    return base + 1
  }
  return base
}

function qualifiesForYouthShowcase(game: GameState, player: Player): boolean {
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  return (player.age ?? 99) <= 21 || isLoyalHomegrown(player, clubId)
}

function templateEligible(game: GameState, tpl: BountyTemplate, fromRound: number): boolean {
  const maxRound = Math.max(38, game.season.fixtures.reduce((m, f) => Math.max(m, f.round), 0))
  if (fromRound + tpl.windowRounds - 1 > maxRound) return false
  const upcoming = game.season.fixtures.filter(
    (f) => f.isPlayer && !f.played && f.round >= fromRound && f.round < fromRound + tpl.windowRounds,
  )
  if (tpl.kind === 'away_breakthrough') {
    return upcoming.some((f) => f.awayId === 'player')
  }
  if (tpl.kind === 'giant_killer') {
    const top6 = new Set(game.season.table.slice(0, 6).map((r) => r.teamId))
    return upcoming.some((f) => {
      const opp = f.homeId === 'player' ? f.awayId : f.homeId
      return top6.has(opp)
    })
  }
  if (tpl.kind === 'youth_showcase') {
    return game.roster.some(p => qualifiesForYouthShowcase(game, p))
  }
  return true
}

function buildOffer(
  tpl: BountyTemplate,
  tier: TierId,
  seasonIndex: number,
  triggerRound: number,
  seedNum: number,
  slot: number,
): SponsorBountyOffer {
  const range = TIER_REWARDS[tier] ?? TIER_REWARDS.division2
  const jitter = ((seedNum >>> (slot * 5)) % 11) / 100 // 0.00 - 0.10
  const weight = Math.min(1, Math.max(0, tpl.rewardWeight * 0.88 + jitter))
  const rewardGold = roundToStep(range.goldMin + (range.goldMax - range.goldMin) * weight, 10_000)
  const rewardFans = roundToStep(range.fansMin + (range.fansMax - range.fansMin) * weight, 100)
  const sponsorName = SPONSOR_BRANDS[(seedNum + slot * 3) % SPONSOR_BRANDS.length]
  return {
    id: `sb-s${seasonIndex}-r${triggerRound}-${tpl.kind}`,
    kind: tpl.kind,
    sponsorName,
    title: tpl.title,
    description: tpl.description,
    windowRounds: tpl.windowRounds,
    target: tpl.target,
    rewardGold,
    rewardFans,
    difficulty: tpl.difficulty,
  }
}

/** 每批悬赏的接单有效跨度：覆盖整个 6 轮（约 24 小时）直到下一批触发轮到来，避免夜间生成、白天过期。 */
export const SPONSOR_BOUNTY_OFFER_WINDOW_ROUNDS = 6

/**
 * 在 S7+ 的触发轮次（第 3/9/15/21/27/33 轮）生成 2 选 1 赞助商短期悬赏邀约。
 * 每批邀约在整个 6 轮周期（约 24 小时）内持续可接，直至玩家接单、主动暂不接单或进入下一批触发轮。
 */
export function ensureSponsorBountyOffers(game: GameState, completedRound?: number): SponsorBountyOffer[] {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isSponsorBountyUnlocked(seasonIndex) || game.season.finished) return []
  const state = ensureBountyState(game, seasonIndex)
  if (state.active) return state.offers

  const refRound = completedRound !== undefined ? completedRound + 1 : currentLeagueRound(game)
  const maxRound = Math.max(38, game.season.fixtures.reduce((m, f) => Math.max(m, f.round), 0))
  // 找到当前所处的 6 轮周期对应的触发轮次（如 R3..R8 -> 3，R9..R14 -> 9，保证全天 24 小时可见）
  const triggerRound = [...SPONSOR_BOUNTY_TRIGGER_ROUNDS]
    .reverse()
    .find((r) => refRound >= r && refRound < r + SPONSOR_BOUNTY_OFFER_WINDOW_ROUNDS)
  if (!triggerRound) {
    state.offers = []
    return state.offers
  }
  const settledThisBatch = state.history.some((item) => item.id.startsWith(`sb-s${seasonIndex}-r${triggerRound}-`))
  if (state.declinedRound === triggerRound || settledThisBatch) {
    state.offers = []
    return state.offers
  }
  if (state.lastOfferedRound === triggerRound && state.offers.length > 0) {
    // 赛季末若剩余轮次不足以完成某份旧邀约，过滤掉无法完赛的选项
    const stillValid = state.offers.filter((offer) => refRound + offer.windowRounds - 1 <= maxRound)
    if (stillValid.length !== state.offers.length) state.offers = stillValid
    return state.offers
  }

  const eligible = BOUNTY_TEMPLATES.filter((tpl) => templateEligible(game, tpl, refRound))
  const fallback = BOUNTY_TEMPLATES.slice(0, 3).filter((tpl) => refRound + tpl.windowRounds - 1 <= maxRound)
  const pool = eligible.length >= 2 ? eligible : eligible.length > 0 ? eligible : fallback
  if (!pool.length) {
    state.offers = []
    state.lastOfferedRound = triggerRound
    return state.offers
  }
  const tier = game.season.tier ?? 'division2'
  const baseSeed = hashSeed(`${game.seed}:${game.clubName}:s${seasonIndex}:r${triggerRound}`)

  // 确定性挑选 2 个不重复合约（尽量一标准一高难）
  const shuffled = [...pool].sort((a, b) => {
    const ha = hashSeed(`${baseSeed}:${a.kind}`)
    const hb = hashSeed(`${baseSeed}:${b.kind}`)
    return ha - hb
  })
  const first = shuffled[0]
  const second = shuffled.find((t) => t.kind !== first.kind && t.difficulty !== first.difficulty)
    ?? shuffled.find((t) => t.kind !== first.kind)
  const picked = second ? [first, second] : [first]

  state.offers = picked.map((tpl, idx) => buildOffer(tpl, tier, seasonIndex, triggerRound, baseSeed, idx))
  state.lastOfferedRound = triggerRound
  return state.offers
}

export function acceptSponsorBounty(
  game: GameState,
  offerId: string,
): { ok: true; contract: SponsorBountyContract } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isSponsorBountyUnlocked(seasonIndex)) {
    return { ok: false, error: '赞助商短期悬赏将在第 7 赛季开放。' }
  }
  const state = ensureBountyState(game, seasonIndex)
  if (state.active) {
    return { ok: false, error: '当前已有执行中的赞助商悬赏合约。' }
  }
  const offer = ensureSponsorBountyOffers(game).find((item) => item.id === offerId)
  if (!offer) {
    return { ok: false, error: '该悬赏邀约已失效或不存在。' }
  }
  const startRound = currentLeagueRound(game)
  const contract: SponsorBountyContract = {
    ...offer,
    seasonIndex,
    startRound,
    endRound: startRound + offer.windowRounds - 1,
    progress: 0,
    lastProcessedRound: startRound - 1,
    status: 'active',
  }
  state.active = contract
  state.offers = []
  return { ok: true, contract }
}

export function declineSponsorBounty(game: GameState): { ok: true } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isSponsorBountyUnlocked(seasonIndex)) return { ok: true }
  const state = ensureBountyState(game, seasonIndex)
  const refRound = currentLeagueRound(game)
  const activeTrigger = state.lastOfferedRound
    ?? [...SPONSOR_BOUNTY_TRIGGER_ROUNDS]
      .reverse()
      .find((r) => refRound >= r && refRound < r + SPONSOR_BOUNTY_OFFER_WINDOW_ROUNDS)
  if (activeTrigger !== undefined) {
    state.lastOfferedRound = activeTrigger
    state.declinedRound = activeTrigger
  }
  state.offers = []
  return { ok: true }
}

export type SponsorBountyRoundEvent = {
  completed?: SponsorBountyContract
  failed?: SponsorBountyContract
}

function youthPlayedHalf(game: GameState, isHome: boolean, stats?: MatchRecord['playerStats']): boolean {
  const side = isHome ? 'home' : 'away'
  return !!stats?.some(stat => {
    if (stat.side !== side || !(stat.minutes >= 45)) return false
    const id = stat.sourceId ?? stat.playerId.replace(/^(home|away):/, '')
    const player = game.roster.find(p => p.id === id)
    return player && qualifiesForYouthShowcase(game, player)
  })
}

/**
 * 每轮联赛结束后推进进行中的赞助商悬赏合约，并在触发轮次生成新邀约。
 * 幂等：同一轮次不会重复累计或重复发奖。
 */
export function advanceSponsorBountyOnRound(
  game: GameState,
  input: {
    round: number
    scored: number
    conceded: number
    isHome: boolean
    stats?: MatchRecord['playerStats']
    opponentRank: number | null
    onReward?: (gold: number, fans: number) => void
  },
): SponsorBountyRoundEvent {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isSponsorBountyUnlocked(seasonIndex)) return {}
  const state = ensureBountyState(game, seasonIndex)
  const active = state.active
  const result: SponsorBountyRoundEvent = {}

  if (active && active.status === 'active' && input.round >= active.startRound && input.round > active.lastProcessedRound) {
    const won = input.scored > input.conceded
    const drawn = input.scored === input.conceded
    const unbeaten = won || drawn
    const points = won ? 3 : drawn ? 1 : 0

    switch (active.kind) {
      case 'points_sprint':
        active.progress += points
        break
      case 'clean_sheets':
        if (input.conceded === 0) active.progress += 1
        break
      case 'goal_rush':
        active.progress += Math.max(0, input.scored)
        break
      case 'away_breakthrough':
        if (!input.isHome && won) active.progress += 1
        break
      case 'youth_showcase':
        if (unbeaten && youthPlayedHalf(game, input.isHome, input.stats)) active.progress += 1
        else active.failedEarly = true
        break
      case 'giant_killer':
        if (input.opponentRank !== null && input.opponentRank <= 6) {
          if (unbeaten) active.progress += 1
          else active.failedEarly = true
        }
        break
    }
    active.lastProcessedRound = input.round

    const reachedTarget = active.kind === 'giant_killer'
      ? (!active.failedEarly && active.progress >= active.target && input.round >= active.endRound)
      : active.progress >= active.target

    if (active.failedEarly) {
      active.status = 'failed'
      active.settledRound = input.round
      state.history = [...state.history, { ...active }].slice(-12)
      state.active = undefined
      result.failed = active
    } else if (reachedTarget) {
      active.status = 'completed'
      active.settledRound = input.round
      if (input.onReward) {
        input.onReward(active.rewardGold, active.rewardFans)
      } else if (game.economy) {
        if (Number.isSafeInteger(game.economy.balance + active.rewardGold)) {
          game.economy.balance += active.rewardGold
        }
        game.economy.fans = Math.max(0, game.economy.fans + active.rewardFans)
      }
      state.history = [...state.history, { ...active }].slice(-12)
      state.active = undefined
      result.completed = active
    } else if (input.round >= active.endRound) {
      active.status = 'failed'
      active.settledRound = input.round
      state.history = [...state.history, { ...active }].slice(-12)
      state.active = undefined
      result.failed = active
    }
  }

  // 若当前无进行中合约，检查下一轮是否到达触发轮次
  ensureSponsorBountyOffers(game, input.round)
  return result
}

function ensureAIBountyState(state: AIClubState, seasonIndex: number): SponsorBountyState {
  if (!state.sponsorBounty) {
    state.sponsorBounty = { seasonIndex, offers: [], history: [] }
  } else if (state.sponsorBounty.seasonIndex !== seasonIndex) {
    state.sponsorBounty = {
      seasonIndex,
      offers: [],
      history: (state.sponsorBounty.history ?? []).slice(-12),
    }
  }
  return state.sponsorBounty
}

function aiTemplateEligible(
  clubId: string,
  team: AITeam | undefined,
  division: DivisionState,
  tpl: BountyTemplate,
  fromRound: number,
): boolean {
  const maxRound = Math.max(38, division.fixtures.reduce((m, f) => Math.max(m, f.round), 0))
  if (fromRound + tpl.windowRounds - 1 > maxRound) return false
  const upcoming = division.fixtures.filter(
    (f) => !f.played && (f.homeId === clubId || f.awayId === clubId) && f.round >= fromRound && f.round < fromRound + tpl.windowRounds,
  )
  if (tpl.kind === 'away_breakthrough') {
    return upcoming.some((f) => f.awayId === clubId)
  }
  if (tpl.kind === 'giant_killer') {
    const top6 = new Set(division.table.slice(0, 6).map((r) => r.teamId))
    return upcoming.some((f) => {
      const opp = f.homeId === clubId ? f.awayId : f.homeId
      return top6.has(opp)
    })
  }
  if (tpl.kind === 'youth_showcase') {
    return Boolean(team?.players.some((p) => (p.age ?? 99) <= 21 || isLoyalHomegrown(p, clubId)))
  }
  return true
}

/** 为 AI / 超级 AI 俱乐部生成与玩家完全同权的 S7+ 赞助商短期悬赏邀约（2 选 1）。 */
export function ensureAISponsorBountyOffers(input: {
  state: AIClubState
  club: Pick<WorldClub, 'id' | 'tier'>
  team?: AITeam
  division: DivisionState
  seasonIndex: number
  seed: number
  completedRound: number
}): SponsorBountyOffer[] {
  const { state, club, team, division, seasonIndex, seed, completedRound } = input
  if (!isSponsorBountyUnlocked(seasonIndex) || division.finished) return []
  const bounty = ensureAIBountyState(state, seasonIndex)
  if (bounty.active) return bounty.offers

  const refRound = Math.max(1, completedRound + 1)
  const maxRound = Math.max(38, division.fixtures.reduce((m, f) => Math.max(m, f.round), 0))
  const triggerRound = [...SPONSOR_BOUNTY_TRIGGER_ROUNDS]
    .reverse()
    .find((r) => refRound >= r && refRound < r + SPONSOR_BOUNTY_OFFER_WINDOW_ROUNDS)
  if (!triggerRound) {
    bounty.offers = []
    return bounty.offers
  }
  const settledThisBatch = bounty.history.some((item) => item.id.startsWith(`sb-s${seasonIndex}-r${triggerRound}-`))
  if (bounty.declinedRound === triggerRound || settledThisBatch) {
    bounty.offers = []
    return bounty.offers
  }
  if (bounty.lastOfferedRound === triggerRound && bounty.offers.length > 0) {
    const stillValid = bounty.offers.filter((offer) => refRound + offer.windowRounds - 1 <= maxRound)
    if (stillValid.length !== bounty.offers.length) bounty.offers = stillValid
    return bounty.offers
  }

  const eligible = BOUNTY_TEMPLATES.filter((tpl) => aiTemplateEligible(club.id, team, division, tpl, refRound))
  const fallback = BOUNTY_TEMPLATES.slice(0, 3).filter((tpl) => refRound + tpl.windowRounds - 1 <= maxRound)
  const pool = eligible.length >= 2 ? eligible : eligible.length > 0 ? eligible : fallback
  if (!pool.length) {
    bounty.offers = []
    bounty.lastOfferedRound = triggerRound
    return bounty.offers
  }
  const tier = club.tier ?? 'division2'
  const baseSeed = hashSeed(`${seed}:${club.id}:s${seasonIndex}:r${triggerRound}`)
  const shuffled = [...pool].sort((a, b) => hashSeed(`${baseSeed}:${a.kind}`) - hashSeed(`${baseSeed}:${b.kind}`))
  const first = shuffled[0]
  const second = shuffled.find((t) => t.kind !== first.kind && t.difficulty !== first.difficulty)
    ?? shuffled.find((t) => t.kind !== first.kind)
  const picked = second ? [first, second] : [first]

  bounty.offers = picked.map((tpl, idx) => buildOffer(tpl, tier, seasonIndex, triggerRound, baseSeed, idx))
  bounty.lastOfferedRound = triggerRound
  return bounty.offers
}

/** AI / 超级 AI 接下指定悬赏合约。 */
export function acceptAISponsorBounty(
  state: AIClubState,
  offerId: string,
  seasonIndex: number,
  startRound: number,
): SponsorBountyContract | undefined {
  if (!isSponsorBountyUnlocked(seasonIndex)) return undefined
  const bounty = ensureAIBountyState(state, seasonIndex)
  if (bounty.active) return undefined
  const offer = bounty.offers.find((item) => item.id === offerId)
  if (!offer) return undefined
  const contract: SponsorBountyContract = {
    ...offer,
    seasonIndex,
    startRound,
    endRound: startRound + offer.windowRounds - 1,
    progress: 0,
    lastProcessedRound: startRound - 1,
    status: 'active',
  }
  bounty.active = contract
  bounty.offers = []
  return contract
}

/** 按球队当前积分榜位次与奖励性价比，为 AI 自动二选一挑出最合适的悬赏。 */
export function pickBestAISponsorBounty(
  offers: readonly SponsorBountyOffer[],
  clubRank?: number,
  totalClubs?: number,
): SponsorBountyOffer | undefined {
  if (!offers.length) return undefined
  const topHalf = clubRank !== undefined && totalClubs ? clubRank <= Math.ceil(totalClubs / 2) : true
  const score = (offer: SponsorBountyOffer): number => {
    const kindBias = topHalf
      ? ({ points_sprint: 1.2, goal_rush: 1.15, away_breakthrough: 1.1, clean_sheets: 1.0, giant_killer: 0.95, youth_showcase: 0.75 }[offer.kind] ?? 1)
      : ({ away_breakthrough: 1.15, clean_sheets: 1.05, giant_killer: 1.0, goal_rush: 0.95, youth_showcase: 0.85, points_sprint: 0.75 }[offer.kind] ?? 1)
    return offer.rewardGold * kindBias
  }
  return [...offers].sort((a, b) => score(b) - score(a))[0]
}

/** 推进 AI 俱乐部每轮赞助商悬赏进度并自动发奖 / 生成并接取新一批悬赏（与玩家规则完全一致）。 */
export function advanceAISponsorBountyOnRound(input: {
  state: AIClubState
  club: Pick<WorldClub, 'id' | 'tier'>
  team?: AITeam
  division: DivisionState
  seasonIndex: number
  seed: number
  round: number
  scored: number
  conceded: number
  isHome: boolean
  stats?: MatchRecord['playerStats']
  opponentRank: number | null
  clubRank?: number
  autoAccept?: boolean
}): SponsorBountyRoundEvent {
  const { state, club, team, division, seasonIndex, seed, round, scored, conceded, isHome, stats, opponentRank, clubRank, autoAccept = true } = input
  if (!isSponsorBountyUnlocked(seasonIndex)) return {}
  const bounty = ensureAIBountyState(state, seasonIndex)
  const active = bounty.active
  const result: SponsorBountyRoundEvent = {}

  if (active && active.status === 'active' && round >= active.startRound && round > active.lastProcessedRound) {
    const won = scored > conceded
    const drawn = scored === conceded
    const unbeaten = won || drawn
    const points = won ? 3 : drawn ? 1 : 0

    switch (active.kind) {
      case 'points_sprint':
        active.progress += points
        break
      case 'clean_sheets':
        if (conceded === 0) active.progress += 1
        break
      case 'goal_rush':
        active.progress += Math.max(0, scored)
        break
      case 'away_breakthrough':
        if (!isHome && won) active.progress += 1
        break
      case 'youth_showcase': {
        const side = isHome ? 'home' : 'away'
        const hasYouth = stats?.length
          ? stats.some((st) => {
              if (st.side !== side || !(st.minutes >= 45)) return false
              const pid = st.sourceId ?? st.playerId.replace(/^(home|away):/, '')
              const p = team?.players.find((x) => x.id === pid)
              return Boolean(p && ((p.age ?? 99) <= 21 || isLoyalHomegrown(p, club.id)))
            })
          : Boolean(team?.lineup.starters.some((s) => {
              const p = team.players.find((x) => x.id === s.playerId)
              return Boolean(p && ((p.age ?? 99) <= 21 || isLoyalHomegrown(p, club.id)))
            }))
        if (unbeaten && hasYouth) active.progress += 1
        else active.failedEarly = true
        break
      }
      case 'giant_killer':
        if (opponentRank !== null && opponentRank <= 6) {
          if (unbeaten) active.progress += 1
          else active.failedEarly = true
        }
        break
    }
    active.lastProcessedRound = round

    const reachedTarget = active.kind === 'giant_killer'
      ? (!active.failedEarly && active.progress >= active.target && round >= active.endRound)
      : active.progress >= active.target

    if (active.failedEarly) {
      active.status = 'failed'
      active.settledRound = round
      bounty.history = [...bounty.history, { ...active }].slice(-12)
      bounty.active = undefined
      result.failed = active
    } else if (reachedTarget) {
      active.status = 'completed'
      active.settledRound = round
      if (Number.isSafeInteger(state.economy.balance + active.rewardGold)) {
        state.economy.balance += active.rewardGold
      }
      state.economy.fans = Math.max(0, state.economy.fans + active.rewardFans)
      bounty.history = [...bounty.history, { ...active }].slice(-12)
      bounty.active = undefined
      result.completed = active
    } else if (round >= active.endRound) {
      active.status = 'failed'
      active.settledRound = round
      bounty.history = [...bounty.history, { ...active }].slice(-12)
      bounty.active = undefined
      result.failed = active
    }
  }

  const offers = ensureAISponsorBountyOffers({ state, club, team, division, seasonIndex, seed, completedRound: round })
  if (autoAccept && !bounty.active && offers.length > 0) {
    const picked = pickBestAISponsorBounty(offers, clubRank, division.clubIds?.length)
    if (picked) acceptAISponsorBounty(state, picked.id, seasonIndex, round + 1)
  }
  return result
}
