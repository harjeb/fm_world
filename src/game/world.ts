import type {
  AIClubState,
  AITeam,
  ConferenceId,
  D1PromotionPlayoff,
  DivisionSeasonHonor,
  Fixture,
  GameState,
  Lineup,
  Player,
  PromotionMatch,
  PromotionPlayoff,
  SeasonState,
  SeasonTableRow,
  Tactics,
  TierId,
  WorldClub,
  WorldSeasonSummary,
  WorldState,
} from './types.ts'
import { ALL_ATTRIBUTES } from './types.ts'
import { LEGACY_PLAYER_COUNT, PLAYER_SEEDS, createPlayerFromSeed, seedById } from './data/players.ts'
import { LEGACY_SQUAD_SIZE, buildNameBook, createRandomPlayer, randomSquadPositionTemplate, type SquadName } from './data/random-players.ts'
import { allocateNaturalSquad, neededNaturalPosition } from './natural-positions.ts'
import { DIVISION_IDS, INITIAL_CHAMPIONS_CLUB_IDS, WORLD_CLUB_DEFS, conferenceLabel, conferenceOfDivision, divisionIdForTier, isClubPlayerLocked, pickExpandedZoneClubs, type WorldClubDef } from './data/world-clubs.ts'
export { INITIAL_CHAMPIONS_CLUB_IDS, isClubPlayerLocked }
import { ATTRS_VERSION, NAMES_VERSION, TRAITS_VERSION } from './names.ts'
import { AI_TARGET_SQUAD, FULL_SQUAD, MIN_SQUAD, autoFillLineup, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { applyAITacticsToLineup } from './ai-tactics.ts'
import { inferStyleForInstructions } from './pes/tactics.ts'
import { createAIClub, equipAICards, grantAllAISeasonShopBooks, isRealStar, mergeSignings, registerAIStar, seedAIClubs } from './ai-club.ts'
import { grantAllAISeasonYouth, mergeAIAcademyGraduates } from './ai-academy.ts'
import { ensureAIStyleImprints, STYLE_IMPRINT_SEASON } from './style-imprint.ts'
import { applyAbstractStyleImprint, progressAbstractStyleImprints } from './style-imprint-abstract.ts'
import { ensureClubShirtNumbers, ensureUniqueShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { untrainedPlayer } from './cards.ts'
import { caCeilingOf, caOf } from './ca.ts'
import { bestElevenRating } from './club-rating.ts'
import { attrLimit, mainAttrsFor, playerEmbeddedCeilingBonus } from './scale.ts'
import { derivedRng, splitSeed, hashString } from './rng.ts'
import { simulateAIvsAIState } from './match/setup.ts'
import { emptyAutoSubs } from './match/management.ts'
import { economyOf, payWageBill } from './economy.ts'
import { AVERAGE_ROUND_GAME_DAYS, GAME_DAY_MS, KICKOFF_SCHEDULE, calendarStartForSeason, gameDayOfRound, kickoffAtForRound, latestKickoffAt, roundsKickedOff, seasonEndAt } from './calendar.ts'
import { buildLeagueEnvironmentPlan } from './match/official-environment.ts'
import { recordOfflineMatchPerfs, synthesizeOfflineAbstractMatchPerfs } from './daily-best-xi.ts'
import { ensureAIClubContracts, settleSeasonTransferLedger } from './transfer-contracts-loans.ts'
import { applySatisfactionRenewal, endSatisfactionMembership, pruneSatisfactionMemberships, settleSatisfactionSeasonEnd } from './satisfaction-game.ts'
import { announcePlayerPoolRetirements, announceSeasonRetirements, lockRetiringOffersAndListings, retirementChanceForNextAge } from './retirement.ts'
import { settleStaffSeasonSalaries } from './club-staff.ts'
import { pruneExpiredTycoons, settleTycoonGrants, syncWorldTycoons } from './ai-tycoon.ts'

export const WORLD_ROUNDS = 38
const START_YEAR = 2026

export type WorldSetup = {
  world: WorldState
  playerClub: WorldClub
  freeStars: Player[]
  reserveStars: Player[]
}

export type WorldGame = WorldSetup & {
  playerTeam: AITeam
  aiTeams: AITeam[]
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function makeStars(): Player[] {
  return PLAYER_SEEDS.map(createPlayerFromSeed)
}

function clubDefs(seed: number): WorldClubDef[] {
  // 固定名单，seed 只影响球队实力微调和后续生成球员。
  const rng = derivedRng(seed, 'world-clubs')
  return WORLD_CLUB_DEFS.map((def) => ({
    ...def,
    strength: clamp(def.strength + (rng.chance(0.18) ? 1 : rng.chance(0.18) ? -1 : 0), 1, 5),
  }))
}

function pickPlayerClub(defs: WorldClubDef[], requested?: string): WorldClubDef {
  const d2 = defs.filter((club) => club.tier === 'division2')
  return d2.find((club) => club.id === requested) ?? d2[0]
}

export function createWorld(seed: number, requestedClubId?: string, startedAt = Date.now()): WorldSetup {
  const defs = clubDefs(seed)
  const chosen = pickPlayerClub(defs, requestedClubId)
  const clubs: WorldClub[] = defs.map((def) => ({
    ...def,
    id: def.id === chosen.id ? 'player' : def.id,
    name: def.id === chosen.id ? chosen.name : def.name,
    isPlayer: def.id === chosen.id,
    ...(def.tier === 'champions' ? { playerLocked: true } : {}),
    squadKey: def.id === chosen.id ? def.id : undefined,
    starPlayerIds: [],
  }))
  const allStars = makeStars()
  const used = new Set<string>()
  const starAges: Record<string, number> = {}
  for (const star of allStars) starAges[star.id] = star.age ?? 24
  const foundingStars = allStars.slice(0, LEGACY_PLAYER_COUNT)
  const byQuality = [...foundingStars].sort((a, b) => {
    const ta = seedById(a.seedId)?.tier ?? 0
    const tb = seedById(b.seedId)?.tier ?? 0
    return tb - ta || caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0)
  })
  const topTier = clubs.filter((club) => club.tier === 'champions').sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
  const secondTier = clubs.filter((club) => club.tier === 'division1').sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
  for (const club of [...topTier, ...secondTier]) {
    const target = club.starCount
    let hasGk = false
    for (const star of byQuality) {
      if (club.starPlayerIds.length >= target) break
      if (used.has(star.id)) continue
      if (star.positions.GK > 0 && hasGk) continue
      used.add(star.id)
      club.starPlayerIds.push(star.id)
      hasGk ||= star.positions.GK > 0
    }
  }
  const remaining = foundingStars.filter((star) => !used.has(star.id))
  // 250 人进入自由市场，其余作为未公开的市场储备。
  const freeStars = [...remaining.slice(0, 250), ...allStars.slice(LEGACY_PLAYER_COUNT)]
  const reserveStars = remaining.slice(250)
  const world: WorldState = {
    positionGenerationVersion: 1,
    version: 1,
    seasonIndex: 1,
    seasonStartedAt: startedAt,
    calendarStartAt: startedAt,
    clubs,
    divisions: [],
    playerDivisionId: divisionIdForTier('division2', chosen.conference ?? 'north'),
    starAges,
    history: [],
    kickoffSchedule: KICKOFF_SCHEDULE,
  }
  world.divisions = buildAllDivisions(world, seed, startedAt)
  const playerClub = clubs.find((club) => club.isPlayer)!
  return { world, playerClub, freeStars, reserveStars }
}

/**
 * 双循环随机赛程：
 * - 用每赛季独立种子对球队槽位做 Fisher-Yates 洗牌并随机主客极性，避免队伍不变时跨赛季赛程完全重复；
 * - 底层采用圆桌轮转 + 次循环首轮后置，保证全部球队无 3 连主/3 连客、无背靠背连遇同一对手。
 */
export function buildLeagueFixtures(
  teamIds: readonly string[],
  startedAt: number,
  options: { playerId?: string; shift?: number; seed: number },
): Fixture[] {
  const playerId = options.playerId ?? 'player'
  const shift = options.shift ?? 0
  const rng = derivedRng(options.seed, 'league-fixtures')
  const order = [...teamIds]
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const flipHome = rng.chance(0.5)
  const fixtures: Fixture[] = []
  const matches: { round: number; a: string; b: string }[] = []
  const halfRounds = order.length - 1
  for (let round = 1; round <= halfRounds; round++) {
    for (let index = 0; index < order.length / 2; index++) {
      const a = order[index]
      const b = order[order.length - 1 - index]
      if (a === 'BYE' || b === 'BYE') continue
      // 固定位按轮次奇偶交替，其余配对按槽位奇偶固定，避免轮转抵消导致连续十几轮主/客场。
      const baseHomeFirst = index === 0 ? round % 2 === 0 : index % 2 === 1
      const homeFirst = flipHome ? !baseHomeFirst : baseHomeFirst
      const homeId = homeFirst ? a : b
      const awayId = homeFirst ? b : a
      matches.push({ round, a: homeId, b: awayId })
    }
    const last = order[order.length - 1]
    for (let i = order.length - 1; i > 1; i--) order[i] = order[i - 1]
    order[1] = last
  }
  // 次循环主客场对调并将第 1 轮后移至末轮，消除半程交界处的 3 连主/3 连客且不连遇同一对手。
  const second = matches.map((match) => ({
    round: halfRounds > 1 ? (match.round === 1 ? halfRounds * 2 : halfRounds + match.round - 1) : 2,
    a: match.b,
    b: match.a,
  }))
  const allMatches = [...matches, ...second].sort((x, y) => x.round - y.round)
  for (const match of allMatches) {
    fixtures.push({
      round: match.round,
      homeId: match.a,
      awayId: match.b,
      isPlayer: match.a === playerId || match.b === playerId,
      played: false,
      gameDay: gameDayOfRound(startedAt, match.round, shift),
      kickoffAt: kickoffAtForRound(startedAt, match.round, shift),
    })
  }
  return fixtures
}

export function computeWorldTable(
  ids: string[],
  fixtures: Fixture[],
  names: Map<string, string>,
  deductions?: ReadonlyMap<string, number>,
): SeasonTableRow[] {
  const rows = new Map<string, SeasonTableRow>()
  for (const id of ids) rows.set(id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 })
  for (const fixture of fixtures) {
    if (!fixture.played || !fixture.score) continue
    const home = rows.get(fixture.homeId)
    const away = rows.get(fixture.awayId)
    if (!home || !away) continue
    home.played++
    away.played++
    home.gf += fixture.score.home
    home.ga += fixture.score.away
    away.gf += fixture.score.away
    away.ga += fixture.score.home
    if (fixture.score.home > fixture.score.away) {
      home.won++
      home.points += 3
      away.lost++
    } else if (fixture.score.home < fixture.score.away) {
      away.won++
      away.points += 3
      home.lost++
    } else {
      home.drawn++
      away.drawn++
      home.points++
      away.points++
    }
  }
  if (deductions?.size) {
    for (const row of rows.values()) {
      const cut = Math.min(row.points, Math.max(0, Math.round(deductions.get(row.teamId) ?? 0)))
      if (cut > 0) {
        row.points -= cut
        row.pointsDeducted = cut
      }
    }
  }
  return [...rows.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points
    const gdA = a.gf - a.ga
    const gdB = b.gf - b.ga
    if (gdB !== gdA) return gdB - gdA
    if (b.gf !== a.gf) return b.gf - a.gf
    return (names.get(a.teamId) ?? a.teamId).localeCompare(names.get(b.teamId) ?? b.teamId, 'zh-CN')
  })
}

export function hasDualD1(world: Pick<WorldState, 'divisions' | 'clubs'>): boolean {
  const d1Divs = world.divisions?.filter((division) => division.tier === 'division1') ?? []
  if (d1Divs.length >= 2) return true
  return (world.clubs ?? []).some((club) => club.tier === 'division1' && (club.conference === 'north' || club.conference === 'south'))
}

/** 当前世界先锋联赛（二级）的赛区数量；divisions 尚未挂载时按球队所属赛区兜底。 */
export function division2ZoneCount(world: Pick<WorldState, 'divisions' | 'clubs'>): number {
  const d2Divs = world.divisions?.filter((division) => division.tier === 'division2') ?? []
  if (d2Divs.length > 0) return d2Divs.length
  const d2Confs = new Set((world.clubs ?? []).filter((club) => club.tier === 'division2').map((club) => club.conference ?? 'north'))
  return d2Confs.size
}

/** 二级达到 4 个及以上赛区（或一级已为双区）时启用一级南北双区制（1 冠联 → 2 一级 → N 二级，升级杯升 6 队）。 */
export function shouldUseDualD1(world: Pick<WorldState, 'divisions' | 'clubs'>): boolean {
  if (hasDualD1(world)) return true
  return division2ZoneCount(world) >= 4
}

export function promotionSpotCount(world: Pick<WorldState, 'divisions' | 'clubs'>): number {
  return shouldUseDualD1(world) ? 6 : 3
}

export function buildWorldDivision(
  world: WorldState,
  id: string,
  seed: number,
  startedAt: number,
  index = world.seasonIndex,
): SeasonState {
  const tier: TierId = id === 'champions' ? 'champions' : (id === 'division1' || id.startsWith('d1-')) ? 'division1' : 'division2'
  const conference: ConferenceId | undefined = conferenceOfDivision(id)
  const clubs = world.clubs.filter((club) => divisionIdForTier(club.tier, club.conference) === id)
  const clubIds = clubs.map((club) => club.id)
  const divisionSeed = splitSeed(seed, `division-${id}-${index}`)
  const canonicalIds = [...clubs]
    .sort((a, b) => (a.squadKey ?? a.id).localeCompare(b.squadKey ?? b.id))
    .map((club) => club.id)
  const fixtures = buildLeagueFixtures(canonicalIds, startedAt, {
    playerId: 'player',
    shift: world.clockShift,
    seed: splitSeed(divisionSeed, 'fixtures'),
  })
  const names = new Map(clubs.map((club) => [club.id, club.name]))
  const environmentPlan = buildLeagueEnvironmentPlan({ worldSeed: seed, seasonIndex: index, divisionId: id })
  const season: SeasonState = {
    index,
    round: 1,
    fixtures,
    table: computeWorldTable(clubIds, fixtures, names),
    finished: false,
    champion: null,
    playerFinish: null,
    seed: divisionSeed,
    startedAt,
    gameDayMs: GAME_DAY_MS,
    roundGameDays: AVERAGE_ROUND_GAME_DAYS,
    kickoffSchedule: KICKOFF_SCHEDULE,
    ...(world.clockShift ? { clockShift: world.clockShift } : {}),
    divisionId: id,
    tier,
    conference,
    clubIds,
    ...(environmentPlan ? { environmentPlan } : {}),
  }
  return season
}

/** 现有的赛区 ID：冠军、一级（单区或南北双区）以及二级各赛区。 */
export function divisionIdsOf(world: WorldState): string[] {
  const ids = hasDualD1(world) ? ['champions', 'd1-north', 'd1-south'] : ['champions', 'division1']
  const zones = new Set<string>()
  for (const club of world.clubs.filter((item) => item.tier === 'division2')) {
    zones.add(divisionIdForTier('division2', club.conference))
  }
  for (const id of DIVISION_IDS.slice(2)) ids.push(id)
  for (const id of [...zones].sort()) if (!ids.includes(id)) ids.push(id)
  return ids
}

function buildAllDivisions(world: WorldState, seed: number, startedAt: number): SeasonState[] {
  const result: SeasonState[] = []
  for (const id of divisionIdsOf(world)) {
    const season = buildWorldDivision(world, id, seed, startedAt)
    const playerIn = season.clubIds?.includes('player')
    result.push(season)
    if (playerIn) world.playerDivisionId = id
  }
  return result
}

function starPlayer(id: string, world: WorldState, worldSeed = 0): Player | undefined {
  const seed = seedById(id)
  if (seed) {
    const player = createPlayerFromSeed(seed)
    player.starKey = id
    player.generation = 0
    player.age = world.starAges[id] ?? player.age ?? 24
    return player
  }
  const match = /^regen-(.+)-(\d+)$/.exec(id)
  if (!match) return undefined
  const regenSeed = seedById(match[1])
  const generation = Number(match[2])
  if (!regenSeed || !Number.isInteger(generation) || generation < 1) return undefined
  const regen = makeRegen(createPlayerFromSeed(regenSeed), { generation, seed: worldSeed })
  regen.age = world.starAges[id] ?? 16
  return regen
}

function clubById(world: WorldState, id: string): WorldClub {
  const club = world.clubs.find((item) => item.id === id)
  if (!club) throw new Error(`找不到球队 ${id}`)
  return club
}

const CLUB_INDEX = new Map(WORLD_CLUB_DEFS.map((def, index) => [def.id, index]))
const SQUAD_SIZE = randomSquadPositionTemplate().length
const nameBooks = new Map<string, SquadName[][]>()

/**
 * 这个种子、这个赛季的名册。没有要避开的名字时可以复用，选队预览和真正开局拿到的是同一本。
 * 前 18 个名字用 7 人制时代的同一本名册（已有的人名字不变），11 人制追加的槽位另用一本扩展名册。
 */
function nameBook(seed: number, seasonIndex: number, reserved: Player[] = []): SquadName[][] {
  const build = (): SquadName[][] => {
    const reservedNames = new Set(reserved.flatMap((player) => [player.name, player.enName]))
    const base = buildNameBook(splitSeed(seed, `name-book-${seasonIndex}`), WORLD_CLUB_DEFS.length, LEGACY_SQUAD_SIZE, reservedNames)
    const taken = new Set([...reservedNames, ...base.flat().flatMap((name) => [name.name, name.enName])])
    const extra = buildNameBook(splitSeed(seed, `name-book-ext-${seasonIndex}`), WORLD_CLUB_DEFS.length, SQUAD_SIZE - LEGACY_SQUAD_SIZE, taken, base.map((names) => names.flatMap((name) => [name.family, name.enName.split(' ').at(-1) ?? name.family])))
    return base.map((names, club) => [...names, ...extra[club]])
  }
  if (reserved.length) return build()
  const key = `${seed}|${seasonIndex}`
  let book = nameBooks.get(key)
  if (!book) {
    book = build()
    if (nameBooks.size >= 8) nameBooks.clear()
    nameBooks.set(key, book)
  }
  return book
}

function teamFromClub(world: WorldState, club: WorldClub, seed: number, playerTeam?: { roster: Player[]; lineup: Lineup }, book = nameBook(seed, world.seasonIndex), aiClubs?: Record<string, AIClubState>): AITeam {
  if (club.isPlayer && playerTeam) {
    return {
      ...club,
      players: playerTeam.roster,
      lineup: playerTeam.lineup,
      playerNames: club.starPlayerIds.map((id) => world.starAges[id] ? seedById(id)?.name ?? id : id),
    }
  }
  // 玩家已经签下的球星不会再出现在这支队，哪怕旧存档的名单还没清掉他。
  const held = new Set((playerTeam?.roster ?? []).map((player) => player.id))
  const stars = club.starPlayerIds.filter((id) => !held.has(id)).map((id) => starPlayer(id, world, seed)).filter((p): p is Player => !!p)
  const byPosition = new Map<string, Player[]>()
  for (const star of stars) {
    const pos = (['GK', 'CB', 'W', 'CM', 'ST'] as const).find((p) => star.positions[p] >= 70) ?? (star.positions.GK > 0 ? 'GK' : 'CM')
    byPosition.set(pos, [...(byPosition.get(pos) ?? []), star])
  }
  const players: Player[] = []
  const template = randomSquadPositionTemplate()
  const modern = world.positionGenerationVersion === 1
  const natural = modern ? allocateNaturalSquad(stars, splitSeed(seed, `positions-${club.squadKey ?? club.id}`)) : undefined
  const squadKey = club.squadKey ?? club.id
  const names = book[CLUB_INDEX.get(squadKey) ?? hashString(squadKey) % book.length]
  for (let slot = 0; slot < template.length; slot++) {
    const position = template[slot]
    const star = natural ? natural.stars.get(slot) : byPosition.get(position)?.shift()
    if (star) players.push(star)
    else {
      players.push(createRandomPlayer({
        seed: splitSeed(seed, `club-${squadKey}-${world.seasonIndex}-${slot}`),
        position,
        modernPositions: modern,
        detailedPosition: natural?.positions[slot],
        tier: club.strength >= 5 ? 4 : club.strength >= 3 ? 3 : 2,
        fixedName: names[slot],
        idPrefix: `${club.id}-${slot + 1}`,
      }))
    }
  }
  // 电脑球队练出来的卡和签下的人在这里并进名单：评分更高的卡才会被换上。
  const ai = aiClubs?.[squadKey]
  const squad = ai && !club.isPlayer ? mergeSignings(ai, mergeAIAcademyGraduates(ai, players)) : players
  if (!club.isPlayer && world.seasonIndex >= STYLE_IMPRINT_SEASON) {
    for (let i = 0; i < squad.length; i++) squad[i] = applyAbstractStyleImprint(world, { ...squad[i] })
    ensureAIStyleImprints(squad, world.seasonIndex)
  }
  if (ai) equipAICards(ai, squad, club.isPlayer ? squadKey : club.id)
  ensureUniqueShirtNumbers(squad, { allowZero: !!club.isPlayer })
  const lineup = autoFillLineup(squad, club.formationId, club.tactics)
  if (!club.isPlayer) {
    applyAITacticsToLineup(lineup, {
      players: squad,
      clubStyle: club.style,
      seedTactics: club.tactics,
      strength: club.strength,
      tier: club.tier,
    })
  }
  const check = validateLineup(squad, lineup)
  if (!check.valid) throw new Error(`球队 ${club.name} 阵容不合法：${check.errors.join('；')}`)
  return { ...club, players: squad, lineup, playerNames: stars.map((star) => star.name) }
}

export function buildWorldDivisionTeams(
  world: WorldState,
  divisionId: string,
  seed: number,
  playerTeam?: { roster: Player[]; lineup: Lineup; reserved?: Player[] },
  aiClubs?: Record<string, AIClubState>,
): { playerTeam: AITeam; aiTeams: AITeam[] } {
  const division = world.divisions.find((item) => item.divisionId === divisionId)
  if (!division?.clubIds) throw new Error('联赛分区不存在')
  const clubIds = division.clubIds
  const book = nameBook(seed, world.seasonIndex, [...(playerTeam?.roster ?? []), ...(playerTeam?.reserved ?? [])])
  const teams = clubIds.map((id) => world.transferTeams?.[id] ?? teamFromClub(world, clubById(world, id), seed, playerTeam, book, aiClubs))
  const player = teams.find((team) => team.isPlayer)
  if (!player) throw new Error('玩家球队不在当前联赛')
  return { playerTeam: player, aiTeams: teams.filter((team) => !team.isPlayer) }
}

function createWorldGameFromSetup(setup: WorldSetup, seed: number, startedAt: number, clubName?: string, aiClubs?: Record<string, AIClubState>, shared = false): GameState {
  const playerClub = setup.playerClub
  if (clubName) playerClub.name = clubName
  const division = setup.world.divisions.find((item) => item.divisionId === setup.world.playerDivisionId)!
  const playerTeam = teamFromClub(setup.world, playerClub, seed)
  const playerRoster = playerTeam.players
  ensureUniqueShirtNumbers(playerRoster)
  const playerLineup = playerTeam.lineup
  const check = validateLineup(playerRoster, playerLineup)
  if (!check.valid) throw new Error(`初始阵容不合法：${check.errors.join('；')}`)
  const aiTeams = (division.clubIds ?? [])
    .filter((id) => id !== 'player')
    .map((id) => teamFromClub(setup.world, clubById(setup.world, id), seed, undefined, undefined, aiClubs))
  const game: GameState = {
    version: 3,
    createdAt: startedAt,
    seed,
    clubName: playerTeam.name,
    roster: playerRoster,
    lineup: playerLineup,
    autoSubs: emptyAutoSubs(),
    training: {},
    candidates: {},
    cards: [],
    namesVersion: NAMES_VERSION,
    traitsVersion: TRAITS_VERSION,
    attrsVersion: ATTRS_VERSION,
    season: division,
    aiTeams,
    aiClubs,
    freeStars: setup.freeStars,
    reserveStars: setup.reserveStars,
    matchHistory: [],
    challengeHistory: [],
    ui: { screen: 'home' },
    world: setup.world,
    suspensions: {},
    yellowCounts: {},
    settings: { offside: true },
  }
  for (const player of playerRoster) {
    player.contract = { clubId: 'player', wage: wageForPlayer(player), expiresSeason: division.index + 3 }
  }
  economyOf(game)
  if (!shared && setup.world.retirementAnnouncedSeason !== division.index) {
    announceSeasonRetirements(game)
  }
  return game
}

const TEST_WORLD_CACHE_MAX = 4
const testWorldGameCache = new Map<string, GameState>()
const isVitestWorldEnv = (): boolean => Boolean((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST)

export function createWorldGame(seed?: number, requestedClubId?: string, clubName?: string, startedAt = latestKickoffAt(Date.now())): GameState {
  const worldSeed = seed ?? Math.floor(Math.random() * 0x7fffffff)
  const cacheKey = seed !== undefined && isVitestWorldEnv()
    ? `${worldSeed}|${requestedClubId ?? ''}|${clubName ?? ''}|${startedAt}`
    : null
  if (cacheKey) {
    const cached = testWorldGameCache.get(cacheKey)
    if (cached) return structuredClone(cached)
  }
  const setup = createWorld(worldSeed, requestedClubId, startedAt)
  const aiClubs = seedAIClubs(setup.world, worldSeed)
  const game = createWorldGameFromSetup(setup, worldSeed, startedAt, clubName, aiClubs)
  const teams = Object.fromEntries(game.aiTeams.map((team) => [team.id, team]))
  grantAllAISeasonYouth(setup.world, teams, aiClubs, worldSeed, game.freeStars, {
    rememberGraduates: true,
    reservedNames: [
      ...nameBook(worldSeed, setup.world.seasonIndex).flatMap((names) => names.flatMap(({ name, enName }) => [name, enName])),
      ...[...game.roster, ...(game.reserveStars ?? [])].flatMap((player) => [player.name, player.enName]),
    ],
  })
  ensurePve(game)
  ensureAchievements(game)
  syncWorldAIAchievements(setup.world, aiClubs, teams, startedAt)
  if (cacheKey) {
    if (testWorldGameCache.size >= TEST_WORLD_CACHE_MAX) {
      const oldest = testWorldGameCache.keys().next().value
      if (oldest !== undefined) testWorldGameCache.delete(oldest)
    }
    testWorldGameCache.set(cacheKey, structuredClone(game))
  }
  return game
}

export type ClubPreview = {
  id: string
  name: string
  enName?: string
  conference: ConferenceId
  color: string
  formationId: WorldClub['formationId']
  roster: Player[]
  lineup: Lineup
}

/**
 * 选队界面用：这个种子下每支二级球队开局的名单。
 * 和 createWorldGame(seed, id) 实际拿到的完全一样（有测试保证），只是不用把整个世界建 40 遍。
 */
export function previewD2Clubs(seed: number): ClubPreview[] {
  const { world } = createWorld(seed)
  return world.clubs.filter((club) => club.tier === 'division2').map((club) => {
    const squadKey = club.squadKey ?? club.id
    const team = teamFromClub(world, { ...club, id: 'player', squadKey, isPlayer: true, starPlayerIds: [] }, seed)
    return {
      id: squadKey,
      name: club.name,
      enName: club.enName,
      conference: club.conference ?? 'north',
      color: club.color,
      formationId: club.formationId,
      roster: team.players,
      lineup: team.lineup,
    }
  })
}

const transferCache = new WeakMap<GameState, { world: WorldState; season: number; count: number; generation: number; clubs: GameState['aiClubs']; teams: Record<string, AITeam> }>()

/** 单机世界转会名单；本赛区和已修改的卖方始终优先。 */
export function worldTransferTeams(game: GameState): AITeam[] {
  const world = game.world
  if (!world || game.shared) return game.aiTeams
  let cached = transferCache.get(game)
  if (!cached || cached.world !== world || cached.season !== world.seasonIndex || cached.count !== world.clubs.length || cached.generation !== (world.positionGenerationVersion ?? 0) || cached.clubs !== game.aiClubs) {
    cached = { world, season: world.seasonIndex, count: world.clubs.length, generation: world.positionGenerationVersion ?? 0, clubs: game.aiClubs, teams: buildOwnerlessTeams(world, game.seed) }
    transferCache.set(game, cached)
  }
  const result: AITeam[] = []
  const seen = new Set([...game.roster, ...game.freeStars, ...(game.market?.listings.map((listing) => listing.player) ?? [])].map((p) => p.id))
  const local = new Map(game.aiTeams.map((team) => [team.id, team]))
  // 权威名单先占用 ID，生成名单不能与之冲突。
  const clubs = world.clubs.filter((club) => !club.isPlayer && club.id !== 'player')
  clubs.sort((a, b) => Number(!!local.get(b.id) || !!world.transferTeams?.[b.id]) - Number(!!local.get(a.id) || !!world.transferTeams?.[a.id]))
  for (const club of clubs) {
    const localTeam = local.get(club.id)
    const saved = world.transferTeams?.[club.id]
    let team = localTeam ?? saved ?? cached.teams[club.id]
    if (!team) continue
    if (!localTeam && game.aiClubs?.[club.id]) {
      // 电脑球队按轮签人/培养；名单快照仍需合并实时账本，但不能在渲染时修改存档。
      team = structuredClone(team)
      const state = game.aiClubs[club.id]
      team.players = mergeSignings(state, saved ? team.players : mergeAIAcademyGraduates(state, team.players))
      equipAICards(structuredClone(game.aiClubs[club.id]), team.players, club.squadKey ?? club.id)
      ensureUniqueShirtNumbers(team.players, { allowZero: false })
      team.lineup = repairLineup(team.players, team.lineup).lineup
    }
    const authoritative = !!localTeam || !!saved
    const players = team.players.filter((p) => !seen.has(p.id) && (authoritative || !team.starPlayerIds.includes(p.id) || club.starPlayerIds.includes(p.id)))
    if (!localTeam && world.seasonIndex >= STYLE_IMPRINT_SEASON) {
      for (let i = 0; i < players.length; i++) {
        const player = applyAbstractStyleImprint(world, players[i])
        players[i] = player.styleImprint ? player : { ...player }
      }
      ensureAIStyleImprints(players, world.seasonIndex)
    }
    for (const p of players) seen.add(p.id)
    if (players.length === team.players.length) result.push(players.some((p, i) => p !== team!.players[i]) ? { ...team, players } : team)
    else {
      const ids = new Set(players.map((p) => p.id))
      const lineup = repairLineup(players, team.lineup).lineup
      result.push({ ...team, players, lineup, starPlayerIds: team.starPlayerIds.filter((id) => ids.has(id)), playerNames: team.playerNames.filter((name) => players.some((p) => p.name === name)) })
    }
  }
  return result
}

const ownerlessCache = new Map<string, { clubCount: number; teams: Record<string, AITeam> }>()

/**
 * buildOwnerlessTeams 的带缓存版本：友谊赛列表要一次拿到 80 支球队的名单，
 * 同一赛季内重复调用不必每次重新生成 1400 名球员。
 */
export function cachedOwnerlessTeams(world: WorldState, seed: number, aiClubs?: Record<string, AIClubState>): Record<string, AITeam> {
  const key = `${seed}|${world.seasonIndex}|${world.clubs.length}|${aiClubs ? Object.keys(aiClubs).length : 0}|positions:${world.positionGenerationVersion ?? 0}`
  const hit = ownerlessCache.get(key)
  if (hit) return world.transferTeams ? { ...hit.teams, ...world.transferTeams } : hit.teams
  const teams = buildOwnerlessTeams(world, seed, aiClubs)
  if (ownerlessCache.size >= 4) ownerlessCache.clear()
  ownerlessCache.set(key, { clubCount: world.clubs.length, teams })
  return world.transferTeams ? { ...teams, ...world.transferTeams } : teams
}

/** 为服务器世界生成全部球队的同一套球员名单；同一赛季只生成一次并持久化。 */
export function buildOwnerlessTeams(world: WorldState, seed: number, aiClubs?: Record<string, AIClubState>): Record<string, AITeam> {
  const book = nameBook(seed, world.seasonIndex)
  return Object.fromEntries(world.clubs.map((club) => [club.id, teamFromClub(world, club, seed, undefined, book, aiClubs)]))
}

/**
 * 换季重建全服无主 AI 球队：
 * - 保留上赛季未退役、未被真人签走、未在自由市场的原班主力（含已练过卡的随机球员与上季签入的球员）；
 * - 按 `club.starPlayerIds` 同步退役和转会后的球星归属，并用新生成替补补齐至 25 人（至少 2 门将）；
 * - 通过 owner 优先匹配重新装备 `aiClubs[id].cards`，避免换季重置掉 AI 一整个赛季的培养成果。
 */
export function rolloverOwnerlessTeams(
  nextWorld: WorldState,
  seed: number,
  previousTeams: Record<string, AITeam>,
  aiClubs?: Record<string, AIClubState>,
  excludedPlayerIds: ReadonlySet<string> = new Set(),
  skipClubIds: ReadonlySet<string> = new Set(),
): Record<string, AITeam> {
  const freshTeams = buildOwnerlessTeams(nextWorld, seed)
  const out: Record<string, AITeam> = {}
  const claimedIds = new Set<string>(excludedPlayerIds)
  const buildAITeam = (club: WorldClub, players: Player[], signingFilter?: (player: Player) => boolean, rebuildAcademy = false): AITeam => {
    const ai = aiClubs?.[club.squadKey ?? club.id]
    const mergeSource = ai && signingFilter && ai.signings.length
      ? { ...ai, signings: ai.signings.filter(signingFilter) }
      : ai
    const base = ai && rebuildAcademy ? mergeAIAcademyGraduates(ai, players, signingFilter) : players
    const squad = mergeSource ? mergeSignings(mergeSource, base) : base
    if (ai) equipAICards(ai, squad, club.squadKey ?? club.id)
    ensureUniqueShirtNumbers(squad, { allowZero: false })
    const lineup = autoFillLineup(squad, club.formationId, club.tactics)
    applyAITacticsToLineup(lineup, {
      players: squad,
      clubStyle: club.style,
      seedTactics: club.tactics,
      strength: club.strength,
      tier: club.tier,
    })
    const check = validateLineup(squad, lineup)
    if (!check.valid) throw new Error(`球队 ${club.name} 阵容不合法：${check.errors.join('；')}`)
    const squadById = new Map(squad.map((p) => [p.id, p]))
    const starNames = club.starPlayerIds.map((id) => squadById.get(id)?.name ?? seedById(id)?.name).filter((name): name is string => !!name)
    return { ...club, players: squad, lineup, playerNames: starNames }
  }

  for (const club of nextWorld.clubs) {
    const fresh = freshTeams[club.id]
    if (skipClubIds.has(club.id)) {
      out[club.id] = fresh
      continue
    }
    const claimedBeforeClub = new Set(claimedIds)
    const targetStars = new Set(club.starPlayerIds)
    const allowSigning = (p: Player) => !claimedBeforeClub.has(p.id) && (!isRealStar(p) || targetStars.has(p.id))
    const prev = previousTeams[club.id]
    if (!prev?.players?.length) {
      const available = fresh.players.filter((p) => !claimedIds.has(p.id))
      out[club.id] = buildAITeam(club, available.length >= AI_TARGET_SQUAD ? available : fresh.players, allowSigning, true)
      for (const p of out[club.id].players) claimedIds.add(p.id)
      continue
    }
    const kept: Player[] = []
    const keptIds = new Set<string>()
    const keptNames = new Set<string>()
    const addPlayer = (player: Player) => {
      if (keptIds.has(player.id) || claimedIds.has(player.id)) return
      const copy = structuredClone(player)
      copy.condition = 100
      copy.energy = 100
      delete copy.recoveryAt
      delete copy.energyAt
      delete copy.unhappy
      if (copy.starKey && nextWorld.starAges[copy.id] !== undefined) copy.age = nextWorld.starAges[copy.id]
      kept.push(copy)
      keptIds.add(copy.id)
      keptNames.add(copy.enName)
      claimedIds.add(copy.id)
    }

    for (const player of prev.players) {
      if (claimedIds.has(player.id)) continue
      const isStar = Boolean(player.starKey || player.era !== 'random')
      if (isStar && !targetStars.has(player.id)) continue
      addPlayer(player)
    }
    for (const starId of club.starPlayerIds) {
      if (keptIds.has(starId) || claimedIds.has(starId)) continue
      const star = starPlayer(starId, nextWorld, seed)
      if (star) addPlayer(star)
    }

    const freshRandoms = fresh.players.filter((p) => p.era === 'random' && !p.starKey && !keptIds.has(p.id) && !claimedIds.has(p.id) && !keptNames.has(p.enName))
    const gkCount = () => kept.filter((p) => p.positions.GK > 0).length
    for (const filler of freshRandoms) {
      if (gkCount() >= 2) break
      if (filler.positions.GK > 0) addPlayer(filler)
    }
    for (const filler of freshRandoms) {
      if (kept.length >= AI_TARGET_SQUAD) break
      addPlayer(filler)
    }
    while (kept.length > 29) {
      const dropIndex = kept.reduce((worst, candidate, index) => {
        if (candidate.starKey || candidate.era !== 'random') return worst
        if (candidate.positions.GK > 0 && gkCount() <= 2) return worst
        if (worst < 0) return index
        return caOf(candidate.attrs, candidate.positions.GK > 0) < caOf(kept[worst].attrs, kept[worst].positions.GK > 0) ? index : worst
      }, -1)
      if (dropIndex < 0) break
      kept.splice(dropIndex, 1)
    }
    out[club.id] = buildAITeam(club, kept, allowSigning)
    for (const p of out[club.id].players) claimedIds.add(p.id)
  }
  return out
}

export type StarReconcileResult = {
  syncedClubStars: number
  recoveredStars: number
  totalPresent: number
  totalSeeds: number
}

function starKeyOf(player: Pick<Player, 'id' | 'seedId' | 'starKey'>): string | undefined {
  if (player.starKey) return player.starKey
  if (player.seedId && seedById(player.seedId)) return player.seedId
  if (seedById(player.id)) return player.id
  return undefined
}

/**
 * Synchronize and recover the real-star registry without duplicating signings or reincarnations.
 * 1. 将无主 AI 现役名单中的真实球星同步回 club.starPlayerIds / team.starPlayerIds / world.starAges，
 *    避免 AI 通过竞拍/自由市场/挖人购入的球星在跨季滚动时被误清；
 * 2. 统计所有玩家名单、AI 名单、市场池与储备池中现存球星的 starKey（含退役重生）；
 * 3. 若有真实球星因历史换季漏记而完全失踪，按原版补回市场池/储备池。
 */
export function reconcileWorldStars(input: {
  world: WorldState
  teams?: Readonly<Record<string, AITeam>>
  humanRosters?: readonly (readonly Player[])[]
  marketPool: Player[]
  reserveStars: Player[]
  owners?: Readonly<Record<string, string>>
  /** 单机模式仅加载玩家所在赛区的 teams，其他赛区俱乐部以 club.starPlayerIds 为准。 */
  allowUnloadedClubStars?: boolean
  /** 默认 true；设为 false 时仅同步 AI 队内现役球星归属，不向市场/储备池补回失踪球星。 */
  recoverMissing?: boolean
  /** 若指定，新增的扩展球星（fm27 / fm_legends）会打上最早可见刷新日，等到下一次 22:30 刷新再按轮换分批挂牌。 */
  newStarAvailableDay?: number
}): StarReconcileResult {
  const {
    world,
    teams,
    humanRosters = [],
    marketPool,
    reserveStars,
    owners = {},
    allowUnloadedClubStars = false,
    recoverMissing = true,
    newStarAvailableDay,
  } = input
  const presentKeys = new Set<string>()
  const humanStarIds = new Set<string>()
  const humanStarKeys = new Set<string>()

  for (const roster of humanRosters) {
    for (const player of roster) {
      if (!isRealStar(player)) continue
      humanStarIds.add(player.id)
      const key = starKeyOf(player)
      if (key) {
        humanStarKeys.add(key)
        presentKeys.add(key)
      }
    }
  }

  let syncedClubStars = 0
  if (teams) {
    for (const club of world.clubs) {
      if (club.isPlayer || owners[club.id]) continue
      const team = teams[club.id]
      if (!team) continue
      const liveIds = new Set(team.players.map((p) => p.id))
      const validIds = club.starPlayerIds.filter((id) => liveIds.has(id) && !humanStarIds.has(id))
      if (validIds.length !== club.starPlayerIds.length) {
        club.starPlayerIds = validIds
        team.starPlayerIds = [...validIds]
        syncedClubStars++
      }
      for (const player of team.players) {
        if (!isRealStar(player)) continue
        const key = starKeyOf(player)
        if (humanStarIds.has(player.id) || (key && humanStarKeys.has(key))) continue
        if (registerAIStar(world, club.id, team, player)) syncedClubStars++
        if (key) presentKeys.add(key)
      }
    }
  }

  if (allowUnloadedClubStars) {
    for (const club of world.clubs) {
      if (club.isPlayer || owners[club.id]) continue
      if (teams && teams[club.id]) continue
      for (const id of club.starPlayerIds) {
        if (humanStarIds.has(id)) continue
        const key = seedById(id)?.id ?? (id.startsWith('regen-') ? id.replace(/^regen-/, '').replace(/-\d+$/, '') : undefined)
        if (key) presentKeys.add(key)
      }
    }
  }

  let marketStarCount = 0
  for (const player of marketPool) {
    if (!isRealStar(player)) continue
    marketStarCount++
    const key = starKeyOf(player)
    if (key) presentKeys.add(key)
  }
  for (const player of reserveStars) {
    if (!isRealStar(player)) continue
    const key = starKeyOf(player)
    if (key) presentKeys.add(key)
  }

  let recoveredStars = 0
  if (recoverMissing) {
    for (const seed of PLAYER_SEEDS) {
      if (presentKeys.has(seed.id)) continue
      const newMarketStar = (seed.source === 'fm27' || seed.source === 'fm_legends') && !Object.hasOwn(world.starAges, seed.id)
      const recovered = createPlayerFromSeed(seed)
      world.starAges[recovered.id] = recovered.age ?? 24
      if (newMarketStar) {
        // New stars use the regular listing rotation, without replacing existing market players.
        if (newStarAvailableDay !== undefined) recovered.marketAvailableDay = newStarAvailableDay
        marketPool.push(recovered)
        marketStarCount++
      } else {
        // 补回或转生缺失球星直接进入自由市场，不再因市场超过 250 人而滞留后备池。
        recovered.releasedToMarket = true
        marketPool.push(recovered)
        marketStarCount++
      }
      presentKeys.add(seed.id)
      recoveredStars++
    }
  }

  return {
    syncedClubStars,
    recoveredStars,
    totalPresent: presentKeys.size,
    totalSeeds: PLAYER_SEEDS.length,
  }
}

/** 用于服务器共享世界的无主世界：保留 80 支原始球队，不替换玩家球队。 */
export function createOwnerlessWorld(seed: number, startedAt = Date.now()): { world: WorldState; freeStars: Player[]; reserveStars: Player[] } {
  const setup = createWorld(seed, undefined, startedAt)
  const club = setup.playerClub
  const def = WORLD_CLUB_DEFS.find((item) => item.tier === 'division2' && item.name === club.name && item.conference === club.conference)
  if (def) {
    const oldId = club.id
    club.id = def.id
    club.isPlayer = false
    for (const division of setup.world.divisions) {
      division.clubIds = (division.clubIds ?? []).map((id) => id === oldId ? def.id : id)
      division.table = division.table.map((row) => row.teamId === oldId ? { ...row, teamId: def.id } : row)
      if (division.champion === oldId) division.champion = def.id
      for (const fixture of division.fixtures) {
        if (fixture.homeId === oldId) fixture.homeId = def.id
        if (fixture.awayId === oldId) fixture.awayId = def.id
        fixture.isPlayer = false
      }
    }
    setup.world.playerDivisionId = divisionIdForTier(def.tier, def.conference)
  }
  return { world: setup.world, freeStars: setup.freeStars, reserveStars: setup.reserveStars }
}

export const EXPAND_TACTICS = [
  { attack: 'balanced', passing: 'mixed', tempo: 'normal', line: 'mid', press: 'mid' },
  { attack: 'wing', passing: 'direct', tempo: 'fast', line: 'high', press: 'high' },
  { attack: 'middle', passing: 'short', tempo: 'slow', line: 'mid', press: 'mid' },
  { attack: 'balanced', passing: 'direct', tempo: 'normal', line: 'low', press: 'mid' },
  { attack: 'middle', passing: 'short', tempo: 'normal', line: 'mid', press: 'low' },
] as const

const DEFAULT_LEGACY_EXPANDED_TACTICS: Tactics = EXPAND_TACTICS[0]

function sameTactics(a: Tactics | undefined, b: Tactics | undefined): boolean {
  if (!a || !b) return a === b
  return a.attack === b.attack
    && a.passing === b.passing
    && a.tempo === b.tempo
    && a.line === b.line
    && a.press === b.press
}

/**
 * 迁移 v0.4.18 之前扩区生成的 d2z* 球队：旧版把全区 `club.tactics` 统一写死为默认均衡。
 * 若整个扩展赛区所有球队仍是同一份默认战术，则按确定性洗牌补齐 5 档多样化基底战术，
 * 并同步更新无主 AI 球队的 `team.tactics` 与阵容战术画像（真人执教球队的阵容不动）。幂等。
 */
export function migrateLegacyExpandedTactics(
  world: WorldState,
  seed: number,
  options?: { teams?: Record<string, AITeam>; owners?: Record<string, string> },
): boolean {
  const byZone = new Map<string, WorldClub[]>()
  for (const club of world.clubs) {
    if (!club.id.startsWith('d2z') || !club.conference) continue
    const list = byZone.get(club.conference) ?? []
    list.push(club)
    byZone.set(club.conference, list)
  }
  let changed = false
  for (const [conference, zoneClubs] of byZone) {
    if (zoneClubs.length < 2) continue
    if (!zoneClubs.every((club) => sameTactics(club.tactics, DEFAULT_LEGACY_EXPANDED_TACTICS))) continue
    const sorted = [...zoneClubs].sort((a, b) => a.id.localeCompare(b.id))
    const pool = Array.from({ length: sorted.length }, (_, index) => ({ ...EXPAND_TACTICS[index % EXPAND_TACTICS.length] }))
    const rng = derivedRng(seed, 'migrate-expanded-tactics', conference)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.int(i + 1)
      const tmp = pool[i]
      pool[i] = pool[j]
      pool[j] = tmp
    }
    for (let i = 0; i < sorted.length; i++) {
      const club = sorted[i]
      club.tactics = { ...pool[i] }
      const team = options?.teams?.[club.id]
      const owned = !!options?.owners?.[club.id]
      if (team && !owned) {
        team.tactics = { ...club.tactics }
        if (team.players?.length && team.lineup) refreshAILineup(team)
      }
    }
    changed = true
  }
  return changed
}

/** 把共享球队当前生效的阵型与战术摘要同步到 `WorldClub`，供跨赛区友谊赛列表展示（不覆盖建队基底 `club.tactics`）。 */
export function syncClubLiveTactics(
  club: WorldClub,
  team: Pick<AITeam, 'formationId' | 'tactics' | 'lineup'> | undefined,
): boolean {
  const lineup = team?.lineup
  if (!lineup) return false
  const nextFormation = lineup.formationId ?? team.formationId ?? club.formationId
  const nextTactics: Tactics = { ...lineup.tactics }
  const nextStyle = lineup.tacticalInstructions
    ? inferStyleForInstructions(lineup.tacticalInstructions, lineup.tacticalStyle).styleId
    : lineup.tacticalStyle
  let changed = false
  if (club.liveFormationId !== nextFormation) {
    club.liveFormationId = nextFormation
    changed = true
  }
  if (!sameTactics(club.liveTactics, nextTactics)) {
    club.liveTactics = nextTactics
    changed = true
  }
  if (club.liveTacticalStyle !== nextStyle) {
    if (nextStyle === undefined) delete club.liveTacticalStyle
    else club.liveTacticalStyle = nextStyle
    changed = true
  }
  return changed
}

/** 批量同步所有俱乐部的实时阵型与战术摘要。 */
export function syncAllClubLiveTactics(world: WorldState, teams: Record<string, AITeam> | undefined): boolean {
  if (!teams) return false
  let changed = false
  for (const club of world.clubs) {
    if (syncClubLiveTactics(club, teams[club.id])) changed = true
  }
  return changed
}

/**
 * 二级联赛满员后开一个新赛区：20 支真实低级别球队、同样的双循环赛程。
 * 只在服务器注册或预览空位时按需调用。
 */
export function expandWorldConference(world: WorldState, seed: number): { conference: ConferenceId; divisionId: string } {
  const used = new Set(world.clubs.flatMap((club) => [club.name, club.initialName ?? club.name]))
  let zoneNo = 3
  while (world.clubs.some((club) => club.conference === `zone${zoneNo}`)) zoneNo++
  const conference: ConferenceId = `zone${zoneNo}`
  const rng = derivedRng(seed, 'world-expand', zoneNo)
  const identities = pickExpandedZoneClubs(zoneNo, used, 20)
  const created: WorldClub[] = identities.map(([name, enName, color], index) => ({
    id: `d2z${zoneNo}_${String(index + 1).padStart(2, '0')}`,
    name,
    enName,
    short: name.slice(0, 2),
    color,
    accent: '#0f172a',
    style: '先锋联赛球队。',
    formationId: rng.pick(['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-1-4-1', '3-4-3', '4-1-2-1-2'] as const),
    tactics: { ...rng.pick(EXPAND_TACTICS) },
    strength: index < 5 ? 3 : index < 14 ? 2 : 1,
    playerNames: [],
    tier: 'division2',
    conference,
    starPlayerIds: [],
    starCount: 0,
  }))
  world.clubs.push(...created)
  const divisionId = divisionIdForTier('division2', conference)
  const division = buildWorldDivision(world, divisionId, splitSeed(seed, `zone-${zoneNo}`), world.seasonStartedAt, world.seasonIndex)
  // 扩区后的联赛必须继承全服统一的赛程时钟与已经公布的顺延时间。
  const prior = world.divisions[0]
  if (prior) {
    division.gameDayMs = prior.gameDayMs
    division.roundGameDays = prior.roundGameDays
    division.kickoffSchedule = prior.kickoffSchedule
    for (const fixture of division.fixtures) {
      const reference = prior.fixtures.find((item) => item.round === fixture.round)
      if (reference) { fixture.kickoffAt = reference.kickoffAt; fixture.gameDay = reference.gameDay }
    }
  }
  world.divisions.push(division)
  return { conference, divisionId }
}

/**
 * 给新账号挑一支没人执教的球队。
 *
 * 规则：只在二级联赛找空位；二级满了就开一个新赛区（返回 undefined，让调用方先 expandWorldConference）。
 * `aliveAccountIds` 用来剔除「owner 指向已删除账号」的僵尸归属：这类球队视为空位。
 */
export function pickFreeClubForNewAccount(
  world: WorldState,
  owners: Record<string, string>,
  aliveAccountIds?: Iterable<string>,
): WorldClub | undefined {
  const alive = aliveAccountIds ? new Set(aliveAccountIds) : undefined
  const taken = new Set(
    Object.entries(owners)
      .filter(([, accountId]) => !alive || alive.has(accountId))
      .map(([clubId]) => clubId),
  )
  return world.clubs.find((club) => club.tier === 'division2' && !isClubPlayerLocked(club) && !taken.has(club.id))
}

/** 球队席位统计，用于给前端提示「还有几个空位」（不含初始冠军联赛锁定球队）。 */
export function worldSlots(
  world: WorldState,
  owners: Record<string, string>,
  aliveAccountIds?: Iterable<string>,
): { total: number; taken: number; free: number } {
  const selectableIds = new Set(world.clubs.filter((club) => !isClubPlayerLocked(club)).map((club) => club.id))
  const total = selectableIds.size
  const alive = aliveAccountIds ? new Set(aliveAccountIds) : undefined
  const taken = new Set(
    Object.entries(owners)
      .filter(([clubId, accountId]) => selectableIds.has(clubId) && (!alive || alive.has(accountId)))
      .map(([clubId]) => clubId),
  ).size
  return { total, taken, free: total - taken }
}

export type WorldForClubReadOnlyCache = {
  divisions: ReadonlyArray<SeasonState>
  /** 每个赛区已冻结的规范赛程数组（用于按索引共享非本队 90% 赛程对象）。 */
  divisionFixtures?: ReadonlyArray<ReadonlyArray<Fixture>>
  /** 冻结的规范俱乐部列表（每账号仅克隆自己的 1 支俱乐部为 player，其余 99% 共享引用）。 */
  clubs?: ReadonlyArray<WorldClub>
  /** 冻结的历季世界摘要（readOnly 模式下各账号共享同一只读数组）。 */
  history?: WorldState['history']
  /** 冻结的已剔除自由市场球员的 starAges 映射。 */
  starAges?: Record<string, number>
  dailyBestXI?: WorldState['dailyBestXI']
  seasonCups?: WorldState['seasonCups']
  seasonCupHistory?: WorldState['seasonCupHistory']
}

/** 共享世界只保存真实球队 ID；账号存档把自己执教的球队映射为 player。 */
export function worldForClub(base: WorldState, clubId: string, readOnly?: WorldForClubReadOnlyCache): WorldState {
  if (readOnly) {
    const ownIndex = base.divisions.findIndex((item) => item.clubIds?.includes(clubId))
    if (ownIndex < 0) throw new Error('找不到球队所在赛区')
    const ownDivision = divisionForClub(base, clubId, readOnly.divisionFixtures?.[ownIndex])
    let clubs: WorldClub[]
    if (readOnly.clubs && readOnly.clubs.length === base.clubs.length) {
      let foundOwn = false
      clubs = readOnly.clubs.map((item) => {
        if (item.id !== clubId) return item
        foundOwn = true
        const own = structuredClone(item)
        own.squadKey = own.id
        own.id = 'player'
        own.isPlayer = true
        return own
      })
      if (!foundOwn) throw new Error('找不到球队')
    } else {
      clubs = structuredClone(base.clubs)
      const club = clubs.find((item) => item.id === clubId)
      if (!club) throw new Error('找不到球队')
      club.squadKey = club.id
      club.id = 'player'
      club.isPlayer = true
    }
    const mapPlayoff = (source: WorldState['promotionPlayoff']) => {
      if (!source) return undefined
      const playoff = structuredClone(source)
      playoff.teams = playoff.teams.map((id) => id === clubId ? 'player' : id)
      playoff.promoted = playoff.promoted.map((id) => id === clubId ? 'player' : id)
      if (playoff.runnerUps) playoff.runnerUps = playoff.runnerUps.map((id) => id === clubId ? 'player' : id)
      for (const match of playoff.matches) {
        if (match.homeId === clubId) match.homeId = 'player'
        if (match.awayId === clubId) match.awayId = 'player'
      }
      if (playoff.d1Playoff) {
        playoff.d1Playoff.teams = [
          playoff.d1Playoff.teams[0] === clubId ? 'player' : playoff.d1Playoff.teams[0],
          playoff.d1Playoff.teams[1] === clubId ? 'player' : playoff.d1Playoff.teams[1],
        ]
        if (playoff.d1Playoff.winnerId === clubId) playoff.d1Playoff.winnerId = 'player'
        for (const match of playoff.d1Playoff.matches) {
          if (match.homeId === clubId) match.homeId = 'player'
          if (match.awayId === clubId) match.awayId = 'player'
        }
      }
      return playoff
    }
    return {
      ...base,
      clubs,
      starAges: readOnly.starAges ?? { ...base.starAges },
      history: readOnly.history ?? structuredClone(base.history),
      divisions: base.divisions.map((_, index) => (index === ownIndex ? ownDivision : readOnly.divisions[index])),
      ...(readOnly.dailyBestXI !== undefined ? { dailyBestXI: readOnly.dailyBestXI } : {}),
      ...(readOnly.seasonCups !== undefined ? { seasonCups: readOnly.seasonCups } : {}),
      ...(readOnly.seasonCupHistory !== undefined ? { seasonCupHistory: readOnly.seasonCupHistory } : {}),
      ...(base.promotionPlayoff ? { promotionPlayoff: mapPlayoff(base.promotionPlayoff) } : {}),
      ...(base.lastPromotionPlayoff ? { lastPromotionPlayoff: mapPlayoff(base.lastPromotionPlayoff) } : {}),
      ...(base.transferTeams ? { transferTeams: structuredClone(base.transferTeams) } : {}),
      playerDivisionId: ownDivision.divisionId ?? base.playerDivisionId,
    }
  }
  const world = structuredClone(base)
  const club = clubById(world, clubId)
  const division = world.divisions.find((item) => item.clubIds?.includes(clubId))
  if (!division) throw new Error('找不到球队所在赛区')
  for (const item of world.divisions) {
    delete item.awardRace
    item.clubIds = (item.clubIds ?? []).map((id) => id === clubId ? 'player' : id)
    item.table = item.table.map((row) => row.teamId === clubId ? { ...row, teamId: 'player' } : row)
    if (item.champion === clubId) item.champion = 'player'
    for (const fixture of item.fixtures) {
      if (fixture.homeId === clubId) fixture.homeId = 'player'
      if (fixture.awayId === clubId) fixture.awayId = 'player'
      fixture.isPlayer = fixture.homeId === 'player' || fixture.awayId === 'player'
    }
  }
  for (const playoff of [world.promotionPlayoff, world.lastPromotionPlayoff]) {
    if (!playoff) continue
    playoff.teams = playoff.teams.map((id) => id === clubId ? 'player' : id)
    playoff.promoted = playoff.promoted.map((id) => id === clubId ? 'player' : id)
    if (playoff.runnerUps) playoff.runnerUps = playoff.runnerUps.map((id) => id === clubId ? 'player' : id)
    for (const match of playoff.matches) {
      if (match.homeId === clubId) match.homeId = 'player'
      if (match.awayId === clubId) match.awayId = 'player'
    }
    if (playoff.d1Playoff) {
      playoff.d1Playoff.teams = [
        playoff.d1Playoff.teams[0] === clubId ? 'player' : playoff.d1Playoff.teams[0],
        playoff.d1Playoff.teams[1] === clubId ? 'player' : playoff.d1Playoff.teams[1],
      ]
      if (playoff.d1Playoff.winnerId === clubId) playoff.d1Playoff.winnerId = 'player'
      for (const match of playoff.d1Playoff.matches) {
        if (match.homeId === clubId) match.homeId = 'player'
        if (match.awayId === clubId) match.awayId = 'player'
      }
    }
  }
  club.squadKey = club.id
  club.id = 'player'
  club.isPlayer = true
  world.playerDivisionId = division.divisionId ?? world.playerDivisionId
  return world
}

/** 把结算后的账号世界还原为服务器稳定球队 ID。 */
export function ownerlessWorldFromClub(base: WorldState, clubId: string): WorldState {
  const world = structuredClone(base)
  const club = clubById(world, 'player')
  club.id = clubId
  club.isPlayer = false
  delete club.squadKey
  for (const division of world.divisions) {
    division.clubIds = division.clubIds?.map((id) => id === 'player' ? clubId : id)
    division.table = division.table.map((row) => row.teamId === 'player' ? { ...row, teamId: clubId } : row)
    if (division.champion === 'player') division.champion = clubId
    for (const fixture of division.fixtures) {
      if (fixture.homeId === 'player') fixture.homeId = clubId
      if (fixture.awayId === 'player') fixture.awayId = clubId
      fixture.isPlayer = false
    }
  }
  for (const playoff of [world.promotionPlayoff, world.lastPromotionPlayoff]) {
    if (!playoff) continue
    playoff.teams = playoff.teams.map((id) => id === 'player' ? clubId : id)
    playoff.promoted = playoff.promoted.map((id) => id === 'player' ? clubId : id)
    if (playoff.runnerUps) playoff.runnerUps = playoff.runnerUps.map((id) => id === 'player' ? clubId : id)
    for (const match of playoff.matches) {
      if (match.homeId === 'player') match.homeId = clubId
      if (match.awayId === 'player') match.awayId = clubId
    }
    if (playoff.d1Playoff) {
      playoff.d1Playoff.teams = [
        playoff.d1Playoff.teams[0] === 'player' ? clubId : playoff.d1Playoff.teams[0],
        playoff.d1Playoff.teams[1] === 'player' ? clubId : playoff.d1Playoff.teams[1],
      ]
      if (playoff.d1Playoff.winnerId === 'player') playoff.d1Playoff.winnerId = clubId
      for (const match of playoff.d1Playoff.matches) {
        if (match.homeId === 'player') match.homeId = clubId
        if (match.awayId === 'player') match.awayId = clubId
      }
    }
  }
  for (const entry of world.history) {
    entry.promotions = entry.promotions.map((id) => id === 'player' ? clubId : id)
    entry.relegations = entry.relegations.map((id) => id === 'player' ? clubId : id)
    if (entry.championsTop4) entry.championsTop4 = entry.championsTop4.map((id) => id === 'player' ? clubId : id)
    if (entry.divisions) {
      for (const honor of Object.values(entry.divisions)) {
        if (honor.championId === 'player') honor.championId = clubId
        honor.promotions = honor.promotions.map((id) => id === 'player' ? clubId : id)
        honor.relegations = honor.relegations.map((id) => id === 'player' ? clubId : id)
      }
    }
  }
  return world
}

function d2ZonePrefix(divisionId: string): string | null {
  if (divisionId === 'd2-north') return 'd2n_'
  if (divisionId === 'd2-south') return 'd2s_'
  const m = /^d2-zone(\d+)$/.exec(divisionId)
  return m ? `d2z${m[1]}_` : null
}

/**
 * 读取指定联赛/赛区在某历史赛季的冠军与升降级荣誉；
 * 对尚未写入 `entry.divisions` 的旧版历史（如首季升级杯后），按战绩与附加赛快照幂等推算。
 */
export function divisionHonorFor(
  world: Pick<WorldState, 'clubs' | 'promotionPlayoff' | 'lastPromotionPlayoff'>,
  entry: WorldSeasonSummary,
  divisionId: string,
): DivisionSeasonHonor | null {
  if (entry.divisions) return entry.divisions[divisionId] ?? null

  const playerClub = world.clubs.find((c) => c.id === 'player')
  const canonicalId = (id: string) => (id === 'player' ? (playerClub?.squadKey ?? id) : id)
  const clubNameOf = (id: string) => {
    const cid = canonicalId(id)
    return world.clubs.find((c) => c.id === id || c.id === cid || c.squadKey === cid)?.name ?? id
  }

  if (divisionId === 'champions') {
    return {
      championId: entry.championsTop4?.[0],
      champion: entry.champion,
      promotions: [],
      relegations: entry.relegations.slice(0, 3),
    }
  }

  if (divisionId === 'division1') {
    if (entry.promotions.length < 3) return null
    const champId = entry.promotions[0]
    return {
      championId: champId,
      champion: clubNameOf(champId),
      promotions: entry.promotions.slice(0, 3),
      relegations: entry.relegations.length >= 6 ? entry.relegations.slice(3, 6) : [],
    }
  }

  const prefix = d2ZonePrefix(divisionId)
  if (!prefix) return null
  const playoff = [world.lastPromotionPlayoff, world.promotionPlayoff]
    .find((p): p is PromotionPlayoff => !!p && p.seasonIndex === entry.seasonIndex)
  if (!playoff) return null

  const inZone = (id: string) => canonicalId(id).startsWith(prefix)
  const zoneTeams = playoff.teams.filter(inZone)
  if (!zoneTeams.length) return null

  const qualIds = new Set(
    playoff.matches
      .filter((m) => m.stage === 'qualifier')
      .flatMap((m) => [canonicalId(m.homeId), canonicalId(m.awayId)]),
  )
  const zoneChamp = zoneTeams.find((id) => !qualIds.has(canonicalId(id))) ?? zoneTeams[0]
  return {
    championId: canonicalId(zoneChamp),
    champion: clubNameOf(zoneChamp),
    promotions: playoff.promoted.filter(inZone).map(canonicalId),
    relegations: [],
  }
}

/** 为旧版 world.history 幂等补全各联赛/赛区的历届荣誉快照。 */
export function ensureWorldHistoryDivisions(world: WorldState): boolean {
  let changed = false
  const candidateIds = [...new Set(['champions', 'division1', ...world.divisions.map((d) => d.divisionId).filter((id): id is string => !!id)])]
  for (const entry of world.history ?? []) {
    if (entry.divisions) continue
    const divisions: Record<string, DivisionSeasonHonor> = {}
    for (const divId of candidateIds) {
      const honor = divisionHonorFor(world, entry, divId)
      if (honor) divisions[divId] = honor
    }
    if (Object.keys(divisions).length > 0) {
      entry.divisions = divisions
      changed = true
    }
  }
  return changed
}


/* ---------- 射手榜 / 助攻榜 ---------- */

export type LeaderRow = { playerId: string; name: string; teamId: string; goals: number; assists: number }

const SQUAD_TEMPLATE = randomSquadPositionTemplate()
/** 谁更可能进球/助攻：越靠前越吃球权。 */
const SCORER_WEIGHT: Record<string, number> = { ST: 6, W: 4, CM: 2, CB: 1, GK: 0.15 }
const ASSIST_WEIGHT: Record<string, number> = { ST: 3, W: 5, CM: 4, CB: 1.5, GK: 0.1 }

function weightedSlot(rng: ReturnType<typeof derivedRng>, weights: Record<string, number>): number {
  let total = 0
  for (const position of SQUAD_TEMPLATE) total += weights[position] ?? 0
  if (total <= 0) return 0
  let roll = rng.float() * total
  for (let slot = 0; slot < SQUAD_TEMPLATE.length; slot++) {
    roll -= weights[SQUAD_TEMPLATE[slot]] ?? 0
    if (roll <= 0) return slot
  }
  return 0
}

/**
 * 其他联赛只保存比分，没有逐场球员数据；用同一份名单簿确定性地派进球和助攻，
 * 这样射手榜上的名字和真正生成的名单一致，读档也不会变。
 */
export function abstractTally(
  seed: number,
  seasonIndex: number,
  homeId: string,
  awayId: string,
  score: { home: number; away: number },
  matchSeed: number,
): { scorers: NonNullable<Fixture['scorers']>; assisters: NonNullable<Fixture['assisters']> } {
  const rng = derivedRng(matchSeed, 'abstract-tally')
  const book = nameBook(seed, seasonIndex)
  const lookup = (clubId: string, slot: number) => {
    const names = book[CLUB_INDEX.get(clubId) ?? hashString(clubId) % book.length]
    return { playerId: `${clubId}-${slot + 1}`, name: names?.[slot]?.name ?? `${clubId}-${slot + 1}`, teamId: clubId }
  }
  const collect = (clubId: string, count: number, weights: Record<string, number>, key: 'goals' | 'assists') => {
    const rows = new Map<string, { playerId: string; name: string; teamId: string; goals: number; assists: number }>()
    for (let index = 0; index < Math.max(0, count); index++) {
      const ref = lookup(clubId, weightedSlot(rng, weights))
      const row = rows.get(ref.playerId) ?? { playerId: ref.playerId, name: ref.name, teamId: clubId, goals: 0, assists: 0 }
      row[key]++
      rows.set(ref.playerId, row)
    }
    return [...rows.values()]
  }
  const scorers = [...collect(homeId, score.home, SCORER_WEIGHT, 'goals'), ...collect(awayId, score.away, SCORER_WEIGHT, 'goals')]
    .map((row) => ({ playerId: row.playerId, name: row.name, teamId: row.teamId, goals: row.goals }))
  const assisters = [...collect(homeId, score.home, ASSIST_WEIGHT, 'assists'), ...collect(awayId, score.away, ASSIST_WEIGHT, 'assists')]
    .map((row) => ({ playerId: row.playerId, name: row.name, teamId: row.teamId, assists: row.assists }))
  return { scorers, assisters }
}

/** 一个联赛的射手榜或助攻榜；只统计已经踢完的比赛。 */
export function divisionLeaders(
  division: { fixtures: Fixture[] },
  kind: 'goals' | 'assists',
  limit = 5,
  currentClubOf?: (playerId: string) => string | undefined,
): LeaderRow[] {
  const rows = new Map<string, LeaderRow & { latestRound: number }>()
  for (const fixture of division.fixtures) {
    if (!fixture.played) continue
    const roundNo = fixture.round ?? 0
    if (kind === 'goals') {
      for (const scorer of fixture.scorers ?? []) {
        const teamId = scorer.teamId ?? fixture.homeId
        const existing = rows.get(scorer.playerId)
        if (!existing) {
          rows.set(scorer.playerId, { playerId: scorer.playerId, name: scorer.name, teamId, goals: scorer.goals, assists: 0, latestRound: roundNo })
        } else {
          existing.goals += scorer.goals
          if (roundNo >= existing.latestRound) {
            existing.teamId = teamId
            existing.name = scorer.name
            existing.latestRound = roundNo
          }
        }
      }
    } else {
      for (const assister of fixture.assisters ?? []) {
        const teamId = assister.teamId ?? fixture.homeId
        const existing = rows.get(assister.playerId)
        if (!existing) {
          rows.set(assister.playerId, { playerId: assister.playerId, name: assister.name, teamId, goals: 0, assists: assister.assists, latestRound: roundNo })
        } else {
          existing.assists += assister.assists
          if (roundNo >= existing.latestRound) {
            existing.teamId = teamId
            existing.name = assister.name
            existing.latestRound = roundNo
          }
        }
      }
    }
  }
  const list: LeaderRow[] = [...rows.values()]
    .filter((row) => (kind === 'goals' ? row.goals : row.assists) > 0)
    .map(({ latestRound: _latestRound, ...row }) => {
      const liveClub = currentClubOf?.(row.playerId)
      return liveClub ? { ...row, teamId: liveClub } : row
    })
  list.sort((a, b) => (kind === 'goals' ? b.goals - a.goals || b.assists - a.assists : b.assists - a.assists || b.goals - a.goals) || a.name.localeCompare(b.name, 'zh-CN'))
  return list.slice(0, limit)
}

/** 由共享世界快照接管一支空位球队；优先二级，满员后可接管更高级别。 */
export function createWorldGameFromWorld(
  base: WorldState,
  clubId: string,
  seed: number,
  startedAt: number,
  freeStars: Player[],
  reserveStars: Player[],
  clubName?: string,
  readOnly?: WorldForClubReadOnlyCache,
): GameState {
  const world = worldForClub(base, clubId, readOnly)
  const club = clubById(world, 'player')
  const game = createWorldGameFromSetup({
    world,
    playerClub: club,
    freeStars: structuredClone(freeStars),
    reserveStars: structuredClone(reserveStars),
  // 联机账号的电脑球队以服务器为准，不在这里另算一份（传空对象表示“由服务器推进”）。
  }, seed, startedAt, clubName, {}, true)
  game.shared = true
  return game
}

/** 新开赛区在赛季中途创建时，立即把全服已公布完的轮次抽象补算完，避免产生过期比赛任务或卡住杯赛抽签。 */
export function catchUpExpandedDivision(
  world: WorldState,
  division: SeasonState,
  throughRound: number,
  seed = world.seasonStartedAt,
): void {
  const completed = Math.min(38, Math.max(0, throughRound))
  const clubs = new Map(world.clubs.map((club) => [club.id, club]))
  for (const fixture of division.fixtures) {
    if (fixture.round > completed || fixture.played) continue
    const home = clubs.get(fixture.homeId)
    const away = clubs.get(fixture.awayId)
    if (!home || !away) continue
    const matchSeed = splitSeed(division.seed, `ownerless-${fixture.round}-${fixture.homeId}-${fixture.awayId}`)
    const score = abstractScore(home, away, matchSeed)
    fixture.score = score
    fixture.played = true
    fixture.autoSimulated = true
    const tally = abstractTally(seed, world.seasonIndex, fixture.homeId, fixture.awayId, score, matchSeed)
    fixture.scorers = tally.scorers
    fixture.assisters = tally.assisters
  }
  const names = new Map(division.clubIds?.map((id) => [id, clubs.get(id)?.name ?? id]) ?? [])
  division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, ffpDeductionsForTable(world.ffpDeductionsByClub))
  division.round = world.divisions[0]?.round ?? Math.min(38, Math.max(1, completed))
  division.finished = division.fixtures.every((fixture) => fixture.played)
  if (division.finished) division.champion = division.table[0]?.teamId ?? null
}

/** 服务器共享世界按现实时间抽象推进；返回是否有变化。 */
export function advanceOwnerlessWorld(world: WorldState, now = Date.now(), ownedClubs: ReadonlySet<string> = new Set(), seed = world.seasonStartedAt): boolean {
  // 无主球队也在本轮固定开球时刻结算，不等下一轮，更不等新教练注册。
  const completed = Math.min(38, Math.max(0, roundsKickedOff(world.seasonStartedAt, now, world.clockShift)))
  let changed = false
  const clubs = new Map(world.clubs.map((club) => [club.id, club]))
  for (const division of world.divisions) {
    for (const fixture of division.fixtures) {
      if (fixture.round > completed || fixture.played || ownedClubs.has(fixture.homeId) || ownedClubs.has(fixture.awayId)) continue
      const home = clubs.get(fixture.homeId)
      const away = clubs.get(fixture.awayId)
      if (!home || !away) continue
      const matchSeed = splitSeed(division.seed, `ownerless-${fixture.round}-${fixture.homeId}-${fixture.awayId}`)
      const score = abstractScore(home, away, matchSeed)
      fixture.score = score
      fixture.played = true
      fixture.autoSimulated = true
      const tally = abstractTally(seed, world.seasonIndex, fixture.homeId, fixture.awayId, score, matchSeed)
      fixture.scorers = tally.scorers
      fixture.assisters = tally.assisters
      changed = true
    }
    const names = new Map(division.clubIds?.map((id) => [id, clubs.get(id)?.name ?? id]) ?? [])
    division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, ffpDeductionsForTable(world.ffpDeductionsByClub))
    const nextRound = Math.min(38, Math.max(1, completed))
    if (division.round !== nextRound) changed = true
    division.round = nextRound
    division.finished = division.fixtures.every((fixture) => fixture.played)
    if (division.finished) division.champion = division.table[0]?.teamId ?? null
  }
  return changed
}

export function d2ClubChoices(): { id: string; name: string; enName?: string; conference: ConferenceId }[] {
  return WORLD_CLUB_DEFS.filter((club) => club.tier === 'division2').map((club) => ({ id: club.id, name: club.name, enName: club.enName, conference: club.conference ?? 'north' }))
}

export {
  CONTRACT_RENEWAL_MAX_YEARS,
  CONTRACT_RENEWAL_MIN_YEARS,
  RENEWAL_WAGE_CAP,
  SQUAD_WAGE_SCALE,
  STAR_WAGE_FLOOR,
  STAR_WAGE_MULTIPLIER,
  WAGE_CAP,
  YOUTH_FIRST_RENEWAL_DISCOUNT,
  isPlayerAutoRenew,
  preferredRenewalYears,
  previewContractRenewal,
  recalibrateRenewedContractWages,
  repairInflatedContractWages,
  setPlayerAutoRenew,
  wageForPlayer,
  worldWageBill,
  type ContractRenewalPreview,
} from './wages.ts'
import { isPlayerAutoRenew, previewContractRenewal, wageForPlayer, worldWageBill } from './wages.ts'

export function syncPlayerDivision(game: GameState): void {
  if (!game.world) return
  const division = game.world.divisions.find((item) => item.divisionId === game.world!.playerDivisionId)
  if (!division) return
  const ids = game.season.clubIds ?? ['player', ...game.aiTeams.map((team) => team.id)]
  const names = new Map(ids.map((id) => [id, game.world!.clubs.find((club) => club.id === id)?.name ?? id]))
  const squadKey = game.world.clubs.find((c) => c.id === 'player')?.squadKey
  const table = computeWorldTable(
    ids,
    game.season.fixtures,
    names,
    ffpDeductionsForTable(game.world.ffpDeductionsByClub, squadKey, game.ffp?.pointsDeducted),
  )
  game.season.table = table
  game.season.finished = game.season.fixtures.every((fixture) => fixture.played)
  game.season.champion = game.season.finished ? (table[0]?.teamId ?? null) : null
  game.season.playerFinish = game.season.finished ? table.findIndex((row) => row.teamId === 'player') + 1 : null
  division.fixtures = game.season.fixtures
  division.table = table
  division.finished = game.season.finished
  division.champion = game.season.champion
  division.playerFinish = game.season.playerFinish
  division.round = game.season.round
  // 单机旧存档/世界赛区共用同一份 38 轮排期；只在赛季号一致时从世界赛区补，不回溯已赛轮次。
  if (division.environmentPlan && division.environmentPlan.seasonIndex === game.season.index
    && game.season.environmentPlan !== division.environmentPlan) {
    game.season.environmentPlan = division.environmentPlan
  }
  syncBoardLockState(game)
  if (game.season.finished) refreshOffseasonBoardPreview(game)
}

export function simulateOtherDivisions(game: GameState, throughRound: number, seed = game.seed, now = Date.now()): void {
  if (!game.world) return
  const clubs = new Map(game.world.clubs.map((club) => [club.id, club]))
  let abstractSquads: Map<string, AITeam> | undefined
  const withImprints = !game.shared && game.world.seasonIndex >= STYLE_IMPRINT_SEASON
  for (const division of game.world.divisions) {
    if (division.divisionId === game.world.playerDivisionId) continue
    for (const fixture of division.fixtures) {
      if (fixture.round > throughRound || fixture.played) continue
      const home = clubs.get(fixture.homeId)
      const away = clubs.get(fixture.awayId)
      if (!home || !away) continue
      const matchSeed = splitSeed(division.seed, `abstract-${fixture.round}-${fixture.homeId}-${fixture.awayId}`)
      const score = abstractScore(home, away, matchSeed)
      if (withImprints) {
        abstractSquads ??= new Map(worldTransferTeams(game).map(team => [team.id, team]))
        for (const club of [home, away]) {
          const team = abstractSquads.get(club.id)
          if (team) progressAbstractStyleImprints(game.world, team, fixture.round)
        }
      }
      fixture.score = score
      fixture.played = true
      const tally = abstractTally(seed, game.world.seasonIndex, fixture.homeId, fixture.awayId, score, matchSeed)
      fixture.scorers = tally.scorers
      fixture.assisters = tally.assisters
      if (!game.shared) {
        const book = nameBook(seed, game.world.seasonIndex)
        recordOfflineMatchPerfs(
          game.world,
          synthesizeOfflineAbstractMatchPerfs(game.world, division, fixture, matchSeed, (clubId) => {
            const entries = book[CLUB_INDEX.get(clubId) ?? hashString(clubId) % book.length] ?? []
            return entries.map((entry) => entry.name)
          }),
        )
      }
    }
    const names = new Map(division.clubIds?.map((id) => [id, clubs.get(id)?.name ?? id]) ?? [])
    division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, ffpDeductionsForTable(game.world.ffpDeductionsByClub))
    const playedRounds = division.fixtures.reduce((max, fixture) => fixture.played ? Math.max(max, fixture.round) : max, 0)
    division.round = Math.min(38, playedRounds + 1)
    division.finished = division.fixtures.every((fixture) => fixture.played)
    if (division.finished) division.champion = division.table[0]?.teamId ?? null
  }
  if (!game.shared) syncWorldAIAchievements(game.world, game.aiClubs, Object.fromEntries(game.aiTeams.map((team) => [team.id, team])), now)
}

function poisson(rng: ReturnType<typeof derivedRng>, lambda: number): number {
  const limit = Math.exp(-lambda)
  let product = 1
  let count = 0
  do {
    count++
    product *= rng.float()
  } while (product > limit && count < 10)
  return count - 1
}

function abstractScore(home: WorldClub, away: WorldClub, seed: number): { home: number; away: number } {
  const rng = derivedRng(seed, 'abstract-score')
  const diff = home.strength - away.strength
  const homeXg = clamp(1.35 + diff * 0.22, 0.3, 3.2)
  const awayXg = clamp(1.15 - diff * 0.18, 0.25, 2.9)
  return { home: poisson(rng, homeXg), away: poisson(rng, awayXg) }
}

function tableOf(world: WorldState, divisionId: string, teamId: string): SeasonTableRow {
  const table = world.divisions.find((division) => division.divisionId === divisionId)?.table ?? []
  return table.find((row) => row.teamId === teamId) ?? { teamId, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 }
}

/** 二级每个赛区的前三名进入升级杯。 */
function playoffSeed(world: WorldState): { teams: string[]; champions: string[]; others: string[]; byZone: string[][] } {
  const zones = world.divisions
    .filter((division) => division.tier === 'division2')
    .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  const champions: string[] = []
  const others: string[] = []
  const byZone: string[][] = []
  for (const zone of zones) {
    const top = zone.table.slice(0, 3).map((row) => row.teamId)
    byZone.push(top)
    if (top[0]) champions.push(top[0])
    if (top[1]) others.push(top[1])
    if (top[2]) others.push(top[2])
  }
  return { teams: [...champions, ...others], champions, others, byZone }
}

function penaltyWinner(homeId: string, awayId: string, seed: number): { home: number; away: number } {
  const rng = derivedRng(seed, 'penalty-shootout')
  let home = 0, away = 0
  for (let i = 0; i < 5; i++) {
    if (rng.chance(0.72)) home++
    if (rng.chance(0.72)) away++
  }
  while (home === away) {
    if (rng.chance(0.72)) home++
    if (rng.chance(0.72)) away++
  }
  return { home, away }
}

function simulatePlayoffMatch(
  game: GameState,
  homeId: string,
  awayId: string,
  stage: PromotionMatch['stage'],
  index: number,
  options?: { allowDraw?: boolean; aggregateOffset?: { home: number; away: number } },
): PromotionMatch {
  const world = game.world!
  const home = clubById(world, homeId)
  const away = clubById(world, awayId)
  const playerTeam = homeId === 'player' ? { roster: game.roster, lineup: game.lineup } : awayId === 'player' ? { roster: game.roster, lineup: game.lineup } : undefined
  const h = homeId === 'player' ? teamFromClub(world, home, splitSeed(world.seasonStartedAt, `playoff-${homeId}`), playerTeam) : game.aiTeams.find((team) => team.id === homeId) ?? world.transferTeams?.[homeId] ?? teamFromClub(world, home, splitSeed(world.seasonStartedAt, `playoff-${homeId}`))
  const a = awayId === 'player' ? teamFromClub(world, away, splitSeed(world.seasonStartedAt, `playoff-${awayId}`), playerTeam) : game.aiTeams.find((team) => team.id === awayId) ?? world.transferTeams?.[awayId] ?? teamFromClub(world, away, splitSeed(world.seasonStartedAt, `playoff-${awayId}`))
  const knockout = !options?.allowDraw
  const state = simulateAIvsAIState(
    h,
    a,
    splitSeed(game.seed, `playoff-${world.seasonIndex}-${stage}-${homeId}-${awayId}`),
    undefined,
    undefined,
    undefined,
    undefined,
    true,
    undefined,
    undefined,
    undefined,
    world.seasonIndex,
    knockout ? { knockout: true, shootoutOffset: options?.aggregateOffset, extraTimeVersion: 1 } : undefined,
  )
  const score = { home: state.score.home, away: state.score.away }
  let shootout: { home: number; away: number } | undefined = state.shootout
    ? { home: state.shootout.home, away: state.shootout.away }
    : undefined
  if (knockout && !shootout) {
    const totalHome = score.home + (options?.aggregateOffset?.home ?? 0)
    const totalAway = score.away + (options?.aggregateOffset?.away ?? 0)
    if (totalHome === totalAway) shootout = penaltyWinner(homeId, awayId, splitSeed(game.seed, `playoff-pens-${index}`))
  }
  return { id: `po-${stage}-${index}`, stage, homeId, awayId, score, ...(shootout ? { shootout } : {}) }
}

/** 精英联赛双区第 2 名主客场两回合附加赛（单机/兜底结算）：常规赛成绩较优者先客后主，两回合总比分战平先踢加时、仍平点球决胜。 */
function runD1PromotionPlayoff(game: GameState): D1PromotionPlayoff | undefined {
  const world = game.world!
  const d1Divisions = world.divisions
    .filter((division) => division.tier === 'division1')
    .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  if (d1Divisions.length < 2) return undefined
  const seconds = d1Divisions
    .map((div) => div.table[1])
    .filter((row): row is SeasonTableRow => !!row)
    .sort((a, b) => b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.teamId.localeCompare(b.teamId, 'en'))
  if (seconds.length < 2) return undefined
  const leg1HomeId = seconds[1].teamId
  const leg1AwayId = seconds[0].teamId
  const leg1 = simulatePlayoffMatch(game, leg1HomeId, leg1AwayId, 'd1-leg1', 1, { allowDraw: true })
  const offset = { home: leg1.score!.away, away: leg1.score!.home }
  const leg2 = simulatePlayoffMatch(game, leg1AwayId, leg1HomeId, 'd1-leg2', 2, { aggregateOffset: offset })
  const leg2HomeAgg = leg2.score!.home + offset.home
  const leg2AwayAgg = leg2.score!.away + offset.away
  const leg2HomeWins = leg2HomeAgg > leg2AwayAgg || (leg2HomeAgg === leg2AwayAgg && (leg2.shootout?.home ?? 0) > (leg2.shootout?.away ?? 0))
  return {
    teams: [leg1HomeId, leg1AwayId],
    matches: [leg1, leg2],
    winnerId: leg2HomeWins ? leg1AwayId : leg1HomeId,
    finished: true,
  }
}

function winnerOf(match: PromotionMatch): string {
  if (match.shootout) return match.shootout.home > match.shootout.away ? match.homeId : match.awayId
  return (match.score?.home ?? 0) >= (match.score?.away ?? 0) ? match.homeId : match.awayId
}

function loserOf(match: PromotionMatch): string {
  return winnerOf(match) === match.homeId ? match.awayId : match.homeId
}

/** 小组循环：人少时这就是一轮瑞士轮，按积分、净胜球、进球排，返回完整排名。 */
function groupRanking(game: GameState, teams: string[], groups: string[][], index: number, matches: PromotionMatch[] = []): string[] {
  const rows = new Map<string, { id: string; points: number; gf: number; ga: number }>()
  for (const id of teams) rows.set(id, { id, points: 0, gf: 0, ga: 0 })
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      const match = simulatePlayoffMatch(game, teams[i], teams[j], 'group', groups.length * 100 + index * 10 + i * 3 + j)
      groups[index].push(match.id)
      matches.push(match)
      const home = rows.get(teams[i])!
      const away = rows.get(teams[j])!
      const homeGoals = match.score?.home ?? 0
      const awayGoals = match.score?.away ?? 0
      home.gf += homeGoals
      home.ga += awayGoals
      away.gf += awayGoals
      away.ga += homeGoals
      if (match.shootout) {
        // 小组赛也要分胜负：点球赢的拿 2 分，输的 1 分，避免三队同分时全靠净胜球。
        if (match.shootout.home > match.shootout.away) { home.points += 2; away.points += 1 }
        else { away.points += 2; home.points += 1 }
      } else if (homeGoals > awayGoals) home.points += 3
      else if (homeGoals < awayGoals) away.points += 3
      else { home.points += 1; away.points += 1 }
    }
  }
  return [...rows.values()]
    .sort((a, b) => b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.id.localeCompare(b.id))
    .map((row) => row.id)
}

/**
 * 升级杯：每个二级赛区的第 1 名轮空，2/3 名先加赛；
 * 出线的人和轮空的人随机分成两组踢循环（瑞士轮），小组第一直接升级；
 * 两个小组第二再踢一轮，胜者拿到第三个升级名额。
 */
function runPromotionPlayoff(game: GameState): PromotionPlayoff {
  const world = game.world!
  const spots = promotionSpotCount(world)
  const matches: PromotionMatch[] = []
  if (spots === 6) {
    const zones = world.divisions
      .filter((division) => division.tier === 'division2')
      .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
    const rankedByZone = zones.map((zone) => zone.table.map((row) => ({ id: row.teamId, row })))
    const compareRow = (a: { id: string; row: SeasonTableRow }, b: { id: string; row: SeasonTableRow }) =>
      b.row.points - a.row.points || (b.row.gf - b.row.ga) - (a.row.gf - a.row.ga) || b.row.gf - a.row.gf || a.id.localeCompare(b.id)
    const byes: string[] = []
    const pairs: [string, string][] = []
    const zCount = zones.length
    if (zCount === 4) {
      for (const list of rankedByZone) {
        if (list[0]) byes.push(list[0].id)
        if (list[1]) byes.push(list[1].id)
        if (list[2] && list[3]) pairs.push([list[2].id, list[3].id])
      }
    } else if (zCount === 5) {
      const thirds: { id: string; row: SeasonTableRow }[] = []
      for (const list of rankedByZone) {
        if (list[0]) byes.push(list[0].id)
        if (list[1]) byes.push(list[1].id)
        if (list[2]) thirds.push(list[2])
      }
      thirds.sort(compareRow)
      if (thirds.length >= 4) {
        pairs.push([thirds[0].id, thirds[3].id], [thirds[1].id, thirds[2].id])
      }
    } else if (zCount === 6) {
      for (const list of rankedByZone) {
        if (list[0]) byes.push(list[0].id)
        if (list[1] && list[2]) pairs.push([list[1].id, list[2].id])
      }
    } else if (zCount < 12) {
      const seconds: { id: string; row: SeasonTableRow }[] = []
      for (const list of rankedByZone) {
        if (list[0]) byes.push(list[0].id)
        if (list[1]) seconds.push(list[1])
      }
      seconds.sort(compareRow)
      const needPairs = Math.max(0, 12 - byes.length)
      const picked = seconds.slice(0, needPairs * 2)
      for (let i = 0; i < needPairs && i * 2 + 1 < picked.length; i++) {
        pairs.push([picked[i].id, picked[picked.length - 1 - i].id])
      }
    } else {
      const firsts = rankedByZone.map((list) => list[0]).filter((item): item is { id: string; row: SeasonTableRow } => !!item).sort(compareRow)
      const byeCount = Math.max(0, 24 - firsts.length)
      byes.push(...firsts.slice(0, byeCount).map((item) => item.id))
      const needPairs = Math.max(0, 12 - byeCount)
      const rest = firsts.slice(byeCount, byeCount + needPairs * 2)
      for (let i = 0; i < needPairs && i * 2 + 1 < rest.length; i++) {
        pairs.push([rest[i].id, rest[rest.length - 1 - i].id])
      }
    }
    const teams = [...byes, ...pairs.flat()]
    const qualified = [...byes]
    pairs.forEach(([homeId, awayId], index) => {
      const match = simulatePlayoffMatch(game, homeId, awayId, 'qualifier', index)
      matches.push(match)
      qualified.push(winnerOf(match))
    })
    const rng = derivedRng(splitSeed(game.seed, `playoff-groups-${world.seasonIndex}`), 'groups')
    const shuffled = [...qualified]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const other = rng.int(i + 1)
      ;[shuffled[i], shuffled[other]] = [shuffled[other], shuffled[i]]
    }
    const groupTeams = [shuffled.slice(0, 4), shuffled.slice(4, 8), shuffled.slice(8, 12)].filter((g) => g.length > 0)
    const groups: string[][] = groupTeams.map(() => [])
    const rankings = groupTeams.map((list, index) => groupRanking(game, list, groups, index, matches))
    const winners = rankings.map((list) => list[0]).filter((id): id is string => !!id)
    const crossPairs: [string, string][] = []
    if (rankings.length === 3) {
      const pairings: [number, number][] = [[0, 1], [1, 2], [2, 0]]
      for (const [gA, gB] of pairings) {
        if (rankings[gA]?.[1] && rankings[gB]?.[2]) crossPairs.push([rankings[gA][1], rankings[gB][2]])
      }
    }
    const runnerUps = crossPairs.flat()
    const playoffWinners: string[] = []
    crossPairs.forEach(([hId, aId], idx) => {
      const match = simulatePlayoffMatch(game, hId, aId, 'final', 500 + idx)
      matches.push(match)
      playoffWinners.push(winnerOf(match))
    })
    const promoted = [...new Set([...winners, ...playoffWinners])].slice(0, 6)
    const d1Playoff = hasDualD1(world) ? runD1PromotionPlayoff(game) : undefined
    return {
      seasonIndex: world.seasonIndex,
      teams,
      matches,
      promoted,
      finished: true,
      groups,
      runnerUps,
      ...(d1Playoff ? { d1Playoff } : {}),
    }
  }

  const seed = playoffSeed(world)
  const qualified: string[] = [...seed.champions]
  // 每个赛区的 2/3 名加赛一轮。
  seed.byZone.forEach((zone, index) => {
    if (zone.length < 3) return
    const match = simulatePlayoffMatch(game, zone[1], zone[2], 'qualifier', index)
    matches.push(match)
    qualified.push(winnerOf(match))
  })
  const rng = derivedRng(splitSeed(game.seed, `playoff-groups-${world.seasonIndex}`), 'groups')
  const shuffled = [...qualified]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const other = rng.int(i + 1)
    ;[shuffled[i], shuffled[other]] = [shuffled[other], shuffled[i]]
  }
  const half = Math.ceil(shuffled.length / 2)
  const groupTeams = [shuffled.slice(0, half), shuffled.slice(half)].filter((group) => group.length > 0)
  const groups: string[][] = groupTeams.map(() => [])
  const rankings = groupTeams.map((teams, index) => groupRanking(game, teams, groups, index, matches))
  const winners = rankings.map((list) => list[0]).filter((id): id is string => !!id)
  const runnerUps = rankings.map((list) => list[1]).filter((id): id is string => !!id)
  let runnerUpWinner: string | undefined
  if (runnerUps.length > 0) {
    const runnerGroups: string[][] = [[]]
    runnerUpWinner = groupRanking(game, runnerUps, runnerGroups, 0, matches)[0]
  }
  const promoted = [...winners, ...(runnerUpWinner ? [runnerUpWinner] : [])].filter((id): id is string => !!id)
  const d1Playoff = hasDualD1(world) ? runD1PromotionPlayoff(game) : undefined
  return {
    seasonIndex: world.seasonIndex,
    teams: seed.teams,
    matches,
    promoted: promoted.slice(0, 3),
    finished: true,
    groups,
    runnerUps,
    ...(d1Playoff ? { d1Playoff } : {}),
  }
}

/** 常规赛结束就先把升级杯踢完，让赛后那 12 个游戏日里有比赛可看。 */
export function ensurePromotionPlayoff(game: GameState): PromotionPlayoff | undefined {
  const world = game.world
  if (!world) return undefined
  if (world.promotionPlayoff?.seasonIndex === world.seasonIndex) return world.promotionPlayoff
  const zones = world.divisions.filter((division) => division.tier === 'division2')
  if (!zones.length) return undefined
  if (!world.divisions.every((division) => division.fixtures.every((fixture) => fixture.played))) return undefined
  if (world.divisions.some((division) => !division.table.length)) return undefined
  const playoff = runPromotionPlayoff(game)
  world.promotionPlayoff = playoff
  return playoff
}

function assignRelegatedToD2(world: WorldState, relegated: string[], current: Map<string, WorldClub>): void {
  const confs = [...new Set(world.clubs.filter((club) => club.tier === 'division2').map((club) => club.conference ?? 'north'))]
  const counts = new Map<ConferenceId, number>()
  for (const conf of confs) {
    counts.set(conf, world.clubs.filter((club) => club.tier === 'division2' && (club.conference ?? 'north') === conf).length)
  }
  for (const id of relegated) {
    const conf = confs.reduce((best, item) => (counts.get(item) ?? 0) < (counts.get(best) ?? 0) ? item : best, confs[0] ?? 'north')
    counts.set(conf, (counts.get(conf) ?? 0) + 1)
    const club = current.get(id)
    if (club) {
      club.tier = 'division2'
      club.conference = conf
    }
  }
}

function addExpansionClubs(
  world: WorldState,
  seed: number,
  tier: 'division1' | 'division2',
  count: number,
  conferencePicker: (index: number) => ConferenceId | undefined,
): WorldClub[] {
  if (count <= 0) return []
  const usedNames = new Set(world.clubs.flatMap((club) => [club.name, club.initialName ?? club.name]))
  const existingIds = new Set(world.clubs.map((club) => club.id))
  const rng = derivedRng(seed, `expand-${tier}-${world.seasonIndex}`, count)
  const identities = pickExpandedZoneClubs(tier === 'division1' ? 19 : 23, usedNames, count)
  let nextNum = tier === 'division1' ? 21 : 1
  const created: WorldClub[] = identities.map(([name, enName, color], index) => {
    let id = ''
    do {
      id = tier === 'division1' ? `d1_${String(nextNum).padStart(2, '0')}` : `d2z99_${String(nextNum).padStart(2, '0')}`
      nextNum++
    } while (existingIds.has(id))
    existingIds.add(id)
    const strength = tier === 'division1' ? (index < 5 ? 4 : index < 13 ? 3 : 2) : (index < 1 ? 3 : 2)
    return {
      id,
      name,
      initialName: name,
      enName,
      short: name.slice(0, 2),
      color,
      accent: '#0f172a',
      style: tier === 'division1' ? '精英联赛球队。' : '先锋联赛球队。',
      formationId: rng.pick(['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-1-4-1', '3-4-3', '4-1-2-1-2'] as const),
      tactics: { ...rng.pick(EXPAND_TACTICS) },
      strength,
      playerNames: [],
      tier,
      conference: conferencePicker(index),
      starPlayerIds: [],
      starCount: tier === 'division1' ? (strength >= 3 ? 2 : 1) : 0,
    }
  })
  world.clubs.push(...created)
  return created
}

function seedNewExpansionStars(world: WorldState, game: GameState, created: WorldClub[]): void {
  if (!created.length) return
  const used = new Set(world.clubs.flatMap((club) => club.starPlayerIds))
  for (const club of created) {
    const target = club.starCount
    let hasGk = false
    while (club.starPlayerIds.length < target) {
      const source = game.reserveStars?.find((p) => !used.has(p.id) && !!seedById(p.id) && !(hasGk && p.positions.GK > 0))
        ?? game.freeStars.find((p) => !used.has(p.id) && !!seedById(p.id) && !(hasGk && p.positions.GK > 0))
      if (!source) break
      used.add(source.id)
      club.starPlayerIds.push(source.id)
      hasGk ||= source.positions.GK > 0
      world.starAges[source.id] = source.age ?? 24
      if (game.reserveStars?.some((p) => p.id === source.id)) {
        game.reserveStars = game.reserveStars.filter((p) => p.id !== source.id)
      } else {
        game.freeStars = game.freeStars.filter((p) => p.id !== source.id)
      }
    }
  }
}

/** 从 S5 开始，每个赛季开赛前对同级别多赛区（精英双区 / 先锋各区）按球队 CA 排序并蛇形平均分配。 */
export const CONFERENCE_REBALANCE_START_SEASON = 5

function conferenceSortKey(conf: ConferenceId): number {
  if (conf === 'north') return 0
  if (conf === 'south') return 1
  const match = /^zone(\d+)$/.exec(conf)
  return match ? Number(match[1]) : 999
}

/**
 * 按球队 CA 从高到低排序后，用蛇形分配（0..k-1、k-1..0 交替）平均分配到指定赛区列表，
 * 确保同级别各区队数均衡且整体 CA 实力分布尽量一致。
 */
export function rebalanceTierConferences(
  world: WorldState,
  tier: 'division1' | 'division2',
  conferences: readonly ConferenceId[],
  clubRatingsById?: Readonly<Record<string, number>>,
): boolean {
  const uniqueConfs = [...new Set(conferences)].sort((a, b) => conferenceSortKey(a) - conferenceSortKey(b))
  if (uniqueConfs.length < 2) return false
  const tierClubs = world.clubs.filter((club) => club.tier === tier)
  if (tierClubs.length < 2) return false
  const directRating = (club: WorldClub): number | undefined => {
    const bySquad = club.squadKey ? clubRatingsById?.[club.squadKey] : undefined
    if (typeof bySquad === 'number' && Number.isFinite(bySquad)) return bySquad
    const byId = clubRatingsById?.[club.id]
    if (typeof byId === 'number' && Number.isFinite(byId)) return byId
    return undefined
  }
  const known = tierClubs.map(directRating).filter((value): value is number => value !== undefined)
  const avgKnown = known.length > 0 ? known.reduce((sum, v) => sum + v, 0) / known.length : 0
  const effectiveRating = (club: WorldClub): number => {
    const exact = directRating(club)
    if (exact !== undefined) return exact
    return avgKnown > 0 ? avgKnown * (0.85 + 0.05 * club.strength) : club.strength * 2000
  }
  const stableId = (club: WorldClub) => club.squadKey ?? club.id
  const sorted = [...tierClubs].sort((a, b) =>
    (effectiveRating(b) - effectiveRating(a))
    || (b.strength - a.strength)
    || stableId(a).localeCompare(stableId(b)),
  )
  const k = uniqueConfs.length
  sorted.forEach((club, index) => {
    const row = Math.floor(index / k)
    const col = index % k
    const slot = row % 2 === 0 ? col : (k - 1 - col)
    club.conference = uniqueConfs[slot]
  })
  return true
}

/** 对当前世界中所有包含多个分区的级别（双区精英联赛 + 多区先锋联赛）执行按 CA 排序后的均衡重排。 */
export function rebalanceWorldConferencesByCA(
  world: WorldState,
  clubRatingsById?: Readonly<Record<string, number>>,
  dualD1 = hasDualD1(world),
): boolean {
  let changed = false
  if (dualD1) {
    if (rebalanceTierConferences(world, 'division1', ['north', 'south'], clubRatingsById)) changed = true
  }
  const d2Confs = [...new Set(
    world.clubs
      .filter((club) => club.tier === 'division2')
      .map((club) => club.conference ?? 'north'),
  )]
  if (d2Confs.length >= 2) {
    if (rebalanceTierConferences(world, 'division2', d2Confs, clubRatingsById)) changed = true
  }
  return changed
}

function collectWorldRebalanceRatings(
  game: GameState,
  provided?: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = { ...(provided ?? {}) }
  const world = game.world
  if (!world) return out
  const playerClub = world.clubs.find((club) => club.id === 'player')
  if (game.roster?.length) {
    const playerRating = bestElevenRating(game.roster, game.cards)
    if (out.player === undefined) out.player = playerRating
    if (playerClub?.squadKey && out[playerClub.squadKey] === undefined) out[playerClub.squadKey] = playerRating
  }
  for (const team of game.aiTeams ?? []) {
    if (team?.players?.length && out[team.id] === undefined) {
      out[team.id] = bestElevenRating(team.players)
    }
  }
  for (const [id, team] of Object.entries(world.transferTeams ?? {})) {
    if (team?.players?.length && out[id] === undefined) {
      out[id] = bestElevenRating(team.players)
    }
  }
  const missingClub = world.clubs.some((club) =>
    (club.tier === 'division1' || club.tier === 'division2')
    && out[club.squadKey ?? club.id] === undefined
    && out[club.id] === undefined,
  )
  if (missingClub && !game.shared) {
    const ownerless = cachedOwnerlessTeams(world, game.seed, game.aiClubs)
    for (const [id, team] of Object.entries(ownerless)) {
      if (team?.players?.length && out[id] === undefined) {
        out[id] = bestElevenRating(team.players)
      }
    }
  }
  return out
}

function assignDualD1Conferences(world: WorldState, incoming: WorldClub[], fullRebalance: boolean): void {
  const allD1 = world.clubs.filter((club) => club.tier === 'division1')
  if (fullRebalance) {
    const sorted = [...allD1].sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))
    sorted.forEach((club, index) => {
      // 蛇形均衡分入南北两区，保证每区恰好 20 队且实力均衡
      const pair = Math.floor(index / 2)
      club.conference = (index % 2 === 0 ? pair % 2 === 0 : pair % 2 === 1) ? 'north' : 'south'
    })
    return
  }
  let northCount = allD1.filter((club) => club.conference === 'north' && !incoming.includes(club)).length
  let southCount = allD1.filter((club) => club.conference === 'south' && !incoming.includes(club)).length
  for (const club of incoming) {
    if (northCount <= southCount) {
      club.conference = 'north'
      northCount++
    } else {
      club.conference = 'south'
      southCount++
    }
  }
}

function promoteAndRelegate(game: GameState, clubRatingsById?: Readonly<Record<string, number>>): { promoted: string[]; relegated: string[] } {
  const world = game.world!
  const current = new Map(world.clubs.map((club) => [club.id, club]))
  const resolveClub = (id: string) => current.get(id) ?? world.clubs.find((club) => club.squadKey === id)
  ensureWorldHistoryDivisions(world)
  const champions = world.divisions.find((division) => division.divisionId === 'champions')!
  const d1Divisions = world.divisions
    .filter((division) => division.tier === 'division1')
    .sort((a, b) => (a.divisionId ?? '').localeCompare(b.divisionId ?? ''))
  const dualNow = d1Divisions.length >= 2
  const dualNext = shouldUseDualD1(world)
  // 附加赛已完赛时直接沿用实时升级杯/季后赛结果；未完赛则回退兜底结算。
  const playoff = world.promotionPlayoff?.seasonIndex === world.seasonIndex && world.promotionPlayoff.finished && world.promotionPlayoff.promoted.length > 0
    ? world.promotionPlayoff
    : runPromotionPlayoff(game)
  world.promotionPlayoff = playoff

  const champsBottom = champions.table.slice(-3).map((row) => row.teamId)
  let d1Top: string[]
  let d1Bottom: string[]
  if (dualNow) {
    // 一级群英/豪强双区：两区冠军直接升冠联；两区第 2 名通过主客场两回合附加赛决出第 3 席
    const firsts = d1Divisions.map((div) => div.table[0]?.teamId).filter((id): id is string => !!id)
    const resolveId = (id: string) => resolveClub(id)?.id ?? id
    const d1Cup = world.seasonCups?.seasonIndex === world.seasonIndex
      ? world.seasonCups.cups.find((cup) => cup.id === 'd1-promotion')
      : undefined
    let d1Playoff = playoff.d1Playoff
    if (!d1Playoff?.finished || !d1Playoff.winnerId) {
      if (d1Cup?.championId && d1Cup.entrants.length >= 2) {
        d1Playoff = {
          teams: [resolveId(d1Cup.entrants[0]), resolveId(d1Cup.entrants[1])],
          matches: d1Cup.rounds.flatMap((round) => round.fixtures.map((fixture) => ({
            id: fixture.id,
            stage: (round.leg === 1 ? 'd1-leg1' : 'd1-leg2') as 'd1-leg1' | 'd1-leg2',
            homeId: resolveId(fixture.homeId),
            awayId: resolveId(fixture.awayId),
            ...(fixture.played && fixture.score ? { score: { ...fixture.score } } : {}),
            ...(fixture.played && fixture.shootout ? { shootout: { ...fixture.shootout } } : {}),
          }))),
          winnerId: resolveId(d1Cup.championId),
          finished: true,
        }
      } else {
        d1Playoff = runD1PromotionPlayoff(game)
      }
      if (d1Playoff) playoff.d1Playoff = d1Playoff
    }
    const d1Winner = d1Playoff?.winnerId ? resolveId(d1Playoff.winnerId) : undefined
    d1Top = [...firsts, ...(d1Winner ? [d1Winner] : [])].slice(0, 3)
    d1Bottom = d1Divisions.flatMap((div) => div.table.slice(-3).map((row) => row.teamId))
  } else {
    const d1 = d1Divisions[0] ?? world.divisions.find((division) => division.divisionId === 'division1')!
    d1Top = d1.table.slice(0, 3).map((row) => row.teamId)
    d1Bottom = d1.table.slice(-3).map((row) => row.teamId)
  }

  const promoted = playoff.promoted.map((id) => resolveClub(id)?.id ?? id)
  const incomingD1: WorldClub[] = []
  for (const id of champsBottom) {
    const club = resolveClub(id)
    if (club) {
      club.tier = 'division1'
      club.conference = undefined
      // 任何从冠军联赛降级的球队永久锁定，即使后续降到先锋联赛也不开放新玩家选择
      club.playerLocked = true
      incomingD1.push(club)
    }
  }
  for (const id of d1Top) {
    const club = resolveClub(id)
    if (club) {
      club.tier = 'champions'
      club.conference = undefined
    }
  }
  for (const id of promoted) {
    const club = resolveClub(id)
    if (club) {
      club.tier = 'division1'
      club.conference = undefined
      incomingD1.push(club)
    }
  }
  assignRelegatedToD2(world, d1Bottom, current)

  if (dualNext) {
    // 一级单区扩充至南北双区（40 队）时，补充缺口 AI 球队并补齐二级各区至恰好 20 队
    const d1CurrentCount = world.clubs.filter((club) => club.tier === 'division1').length
    const d1Missing = Math.max(0, 40 - d1CurrentCount)
    if (d1Missing > 0) {
      const addedD1 = addExpansionClubs(world, game.seed, 'division1', d1Missing, () => undefined)
      seedNewExpansionStars(world, game, addedD1)
      incomingD1.push(...addedD1)
      for (const c of addedD1) current.set(c.id, c)
    }
    const d2Confs = [...new Set(world.clubs.filter((club) => club.tier === 'division2').map((club) => club.conference ?? 'north'))]
    for (const conf of d2Confs) {
      const count = world.clubs.filter((club) => club.tier === 'division2' && (club.conference ?? 'north') === conf).length
      if (count < 20) {
        const addedD2 = addExpansionClubs(world, splitSeed(game.seed, `d2-refill-${conf}`), 'division2', 20 - count, () => conf)
        for (const c of addedD2) current.set(c.id, c)
      }
    }
  }
  if (world.seasonIndex + 1 >= CONFERENCE_REBALANCE_START_SEASON) {
    rebalanceWorldConferencesByCA(world, clubRatingsById, dualNext)
  } else if (dualNext) {
    assignDualD1Conferences(world, incomingD1, !dualNow)
  }
  const championsTop4 = champions.table.slice(0, 4).map((row) => row.teamId)
  const canonId = (id: string) => resolveClub(id)?.squadKey ?? resolveClub(id)?.id ?? id
  const divisionHonors: Record<string, DivisionSeasonHonor> = {}
  for (const div of world.divisions) {
    const divId = div.divisionId
    if (!divId) continue
    const rawChampId = div.champion ?? div.table[0]?.teamId ?? ''
    const champClub = rawChampId ? resolveClub(rawChampId) : undefined
    const championId = rawChampId ? canonId(rawChampId) : undefined
    const champion = rawChampId
      ? (rawChampId === 'player' ? game.clubName : (champClub?.name ?? rawChampId))
      : ''
    const memberSet = new Set([...(div.clubIds ?? []), ...div.table.map((row) => row.teamId)].map(canonId))
    const promotions =
      div.tier === 'champions'
        ? []
        : div.tier === 'division1'
          ? d1Top.map(canonId).filter((id) => memberSet.has(id))
          : promoted.map(canonId).filter((id) => memberSet.has(id))
    const relegations =
      div.tier === 'champions'
        ? champsBottom.map(canonId).filter((id) => memberSet.has(id))
        : div.tier === 'division1'
          ? d1Bottom.map(canonId).filter((id) => memberSet.has(id))
          : []
    divisionHonors[divId] = {
      ...(championId ? { championId } : {}),
      champion,
      promotions,
      relegations,
    }
  }
  world.history.push({
    seasonIndex: world.seasonIndex,
    champion: current.get(champions.champion ?? '')?.name ?? champions.champion ?? '',
    promotions: [...d1Top, ...promoted],
    relegations: [...champsBottom, ...d1Bottom],
    championsTop4,
    divisions: divisionHonors,
  })
  world.promotedToChampionsIds = d1Top.map(canonId)
  world.relegatedClubIds = [...champsBottom, ...d1Bottom].map(canonId)
  return { promoted, relegated: [...champsBottom, ...d1Bottom] }
}

function retireAndRegen(game: GameState): void {
  const world = game.world!
  const all = new Map<string, Player>()
  for (const p of game.freeStars) all.set(p.id, p)
  for (const p of game.reserveStars ?? []) all.set(p.id, p)
  for (const team of game.aiTeams) for (const p of team.players) all.set(p.id, p)
  for (const p of game.roster) all.set(p.id, p)
  const rng = derivedRng(game.seed, 'retirement', world.seasonIndex)
  const announcedForSeason = world.retirementAnnouncedSeason === world.seasonIndex
  const retired: Player[] = []
  for (const player of all.values()) {
    if (player.youthOrigin && player.youthOrigin.promotedAt === undefined) continue
    player.age = (player.age ?? 24) + 1
    if (player.starKey) world.starAges[player.id] = player.age
    const nextAge = player.age
    const alreadyAnnounced = typeof player.retiringSeason === 'number' && player.retiringSeason <= world.seasonIndex
    const chance = retirementChanceForNextAge(nextAge)
    const shouldRetire = alreadyAnnounced
      || chance >= 1
      || (!announcedForSeason && derivedRng(game.seed, 'retirement-announce', world.seasonIndex, player.id).chance(chance))
    if (shouldRetire) retired.push(player)
  }
  // 其他级别联赛的球星也要老化；他们不在当前阵容中，只保留年龄/归属信息。
  for (const id of Object.keys(world.starAges)) {
    if (all.has(id)) continue
    const age = world.starAges[id]
    const nextAge = age + 1
    const chance = retirementChanceForNextAge(nextAge)
    if (rng.chance(chance)) {
      world.starAges[id] = nextAge
      const original = starPlayer(id, world, game.seed)
      for (const club of world.clubs) club.starPlayerIds = club.starPlayerIds.filter((starId) => starId !== id)
      delete world.starAges[id]
      if (original?.starKey) {
        const regen = makeRegen(original, { seed: game.seed })
        world.starAges[regen.id] = 16
        game.freeStars.push(regen)
      }
    } else world.starAges[id] = nextAge
  }
  for (const player of retired) {
    const key = player.starKey
    if (game.roster.some((p) => p.id === player.id)) {
      archiveDepartingLegend(game, player, 'retired')
    }
    game.roster = game.roster.filter((p) => p.id !== player.id)
    endSatisfactionMembership(game, player.id)
    for (const team of game.aiTeams) {
      team.players = team.players.filter((p) => p.id !== player.id)
      team.starPlayerIds = team.starPlayerIds.filter((id) => id !== player.id)
    }
    game.freeStars = game.freeStars.filter((p) => p.id !== player.id)
    game.reserveStars = (game.reserveStars ?? []).filter((p) => p.id !== player.id)
    for (const club of world.clubs) club.starPlayerIds = club.starPlayerIds.filter((id) => id !== player.id)
    delete world.starAges[player.id]
    if (key) {
      const regen = makeRegen(player, { seed: game.seed })
      world.starAges[regen.id] = 16
      game.freeStars.push(regen)
    }
  }
  // 玩家阵容被退役/到期清空时补齐青年球员。
  ensurePlayerSquad(game, rng)
}

export const REGEN_BASE_CA_DELTA = 5
export const REGEN_BASE_CA_MAX = 300
export const REGEN_CEILING_DELTA = 100
export const REGEN_CEILING_MAX = 1485
export const REGEN_PA_DELTA = 5

/**
 * 为退役球星生成 16 岁重生白板：
 * - 真实球星始终从原版 0 代种子重建（非种子球星还原未练卡原始底板并剥离突破上限），不跨代漂移，也不继承前代卡属性/学卡技能/路线烙印/突破加成；
 * - 基础 CA 在原版 ±5 内随机（封顶 300），按二次方等比例缩放基础属性；
 * - 主属性上限独立在原版 ±100 内随机（封顶 1485、不低于自身新基础属性），1–20 无形属性上限保持原样；
 * - 潜力 `pa` 在原版 ±5 内随机（落在新基础 CA 与新上限 CA 之间）。
 */
export function makeRegen(player: Player, options?: { generation?: number; seed?: number }): Player {
  const regenMatch = !player.starKey ? /^regen-(.+)-(\d+)$/.exec(player.id) : null
  const starKey = player.starKey
    ?? seedById(player.seedId)?.id
    ?? seedById(player.id)?.id
    ?? (regenMatch ? seedById(regenMatch[1])?.id : undefined)
  const seed = starKey ? seedById(starKey) : undefined
  const generation = options?.generation ?? ((player.generation ?? 0) + 1)
  const regen = seed ? createPlayerFromSeed(seed) : untrainedPlayer(structuredClone(player))
  const isGk = regen.positions.GK > 0

  regen.id = `regen-${starKey ?? player.id}-${generation}`
  regen.seedId = seed?.id ?? player.seedId
  if (starKey) regen.starKey = starKey
  regen.age = 16
  regen.generation = generation
  regen.condition = 100
  regen.energy = 100
  // 新一代是另一个人：彻底清空合同、培养卡、技能卡、突破记录与状态残留。
  regen.version = 0
  delete regen.contract
  delete regen.equippedCardId
  delete regen.routeId
  delete regen.styleImprint
  delete regen.history
  delete regen.baseSkills
  delete regen.baseSkillTiers
  delete regen.routeId
  delete regen.valuationSince
  delete regen.retiringSeason
  delete regen.unhappy
  delete regen.marketDay
  delete regen.releasedToMarket
  delete regen.energyAt
  delete regen.recoveryAt

  if (!seed && (player.attrBreakthroughCounts || player.attrBreakthroughBonus)) {
    for (const key of mainAttrsFor(isGk)) {
      const bonus = playerEmbeddedCeilingBonus(player, key, regen.ceilings[key])
      if (bonus > 0) {
        regen.ceilings[key] = Math.max(
          regen.baseAttrs[key],
          Math.round((regen.ceilings[key] - bonus) * 10) / 10,
        )
      }
    }
  }
  for (const grant of regen.talentGrants ?? []) {
    for (const key of Object.keys(grant.main) as (keyof Player['ceilings'])[]) {
      regen.ceilings[key] = Math.max(regen.baseAttrs[key], regen.ceilings[key] - (grant.main[key] ?? 0))
    }
  }
  delete regen.talentGrants
  delete regen.talentWatch
  delete regen.attrBreakthroughCounts
  delete regen.attrBreakthroughBonus

  regen.basePositions = { ...regen.positions }
  regen.baseDetailedPositions = regen.detailedPositions ? { ...regen.detailedPositions } : undefined
  regen.basePersonality = { ...regen.personality }

  const rng = derivedRng(options?.seed ?? 0, 'regen-v2', starKey ?? player.id, generation)
  const origBaseCa = caOf(regen.baseAttrs, isGk)
  const caDelta = Math.round((rng.float() * 2 - 1) * REGEN_BASE_CA_DELTA * 10) / 10
  const caUpper = Math.min(REGEN_BASE_CA_MAX, origBaseCa + REGEN_BASE_CA_DELTA)
  const caLower = Math.min(caUpper, Math.max(1, origBaseCa - REGEN_BASE_CA_DELTA))
  const targetBaseCa = Math.min(caUpper, Math.max(caLower, origBaseCa + caDelta))
  if (origBaseCa > 0) {
    const scale = Math.sqrt(targetBaseCa / origBaseCa)
    for (const key of ALL_ATTRIBUTES) {
      const limit = attrLimit(key, isGk)
      if (limit > 0) {
        regen.baseAttrs[key] = Math.min(limit, Math.round(regen.baseAttrs[key] * scale * 10) / 10)
      } else {
        regen.baseAttrs[key] = 0
      }
    }
    const scaledCa = caOf(regen.baseAttrs, isGk)
    if (scaledCa > caUpper) {
      const trim = Math.sqrt(Math.max(0.01, caUpper - 0.05) / scaledCa)
      for (const key of ALL_ATTRIBUTES) {
        if (attrLimit(key, isGk) > 0) {
          regen.baseAttrs[key] = Math.floor(regen.baseAttrs[key] * trim * 10) / 10
        }
      }
    } else if (scaledCa < caLower) {
      const bump = Math.sqrt(Math.min(caUpper - 0.01, caLower + 0.05) / Math.max(0.01, scaledCa))
      for (const key of ALL_ATTRIBUTES) {
        const limit = attrLimit(key, isGk)
        if (limit > 0) {
          regen.baseAttrs[key] = Math.min(limit, Math.ceil(regen.baseAttrs[key] * bump * 10) / 10)
        }
      }
    }
  }
  regen.attrs = { ...regen.baseAttrs }

  for (const key of mainAttrsFor(isGk)) {
    const ceilingDelta = Math.round((rng.float() * 2 - 1) * REGEN_CEILING_DELTA * 10) / 10
    regen.ceilings[key] = Math.min(
      REGEN_CEILING_MAX,
      Math.max(regen.baseAttrs[key], Math.round((regen.ceilings[key] + ceilingDelta) * 10) / 10),
    )
  }

  const actualBaseCa = caOf(regen.attrs, isGk)
  const ceilingCa = caCeilingOf(regen.ceilings, isGk)
  const paDelta = Math.round((rng.float() * 2 - 1) * REGEN_PA_DELTA * 10) / 10
  const maxPa = Math.max(actualBaseCa, ceilingCa - 0.05)
  regen.pa = Math.round(Math.max(actualBaseCa, Math.min(maxPa, regen.pa + paDelta)) * 10) / 10
  return regen
}

function ensurePlayerSquad(game: GameState, rng: ReturnType<typeof derivedRng>): void {
  const used = new Set(game.roster.flatMap((p) => [p.name, p.enName]))
  let slot = 0
  while (game.roster.length < FULL_SQUAD) {
    const template = randomSquadPositionTemplate()
    const position = template[slot % template.length]
    const player = createRandomPlayer({ seed: rng.int(0x7fffffff), position, detailedPosition: neededNaturalPosition(game.roster, position, game.seed + slot), tier: 2, usedNames: used, idPrefix: `youth-${game.season.index}-${slot}` })
    player.age = 16 + rng.int(5)
    player.contract = { clubId: 'player', wage: wageForPlayer(player), expiresSeason: game.season.index + 3 }
    game.roster.push(player)
    slot++
  }
  ensureClubShirtNumbers(game)
  const repaired = repairLineup(game.roster, game.lineup)
  if (repaired.changed && validateLineup(game.roster, repaired.lineup).valid) game.lineup = repaired.lineup
}

function expireContracts(game: GameState, nextSeasonIndex?: number, nextTier?: TierId): void {
  if (!game.world) return
  const index = game.world.seasonIndex
  const targetSeason = nextSeasonIndex ?? index + 1
  const targetTier = nextTier ?? game.season?.tier ?? 'division2'
  const nextIsFfp = isFfpActive(targetSeason, targetTier)
  const bosmanLeaving = new Set(
    (game.transferLedger?.preContracts ?? [])
      .filter((pre) => pre.fromClubId === 'player' && pre.arrivesSeason <= targetSeason)
      .map((pre) => pre.playerId),
  )
  const isExpiring = (player: Player): boolean => {
    if (player.youthOrigin && player.youthOrigin.promotedAt === undefined) return false
    if (bosmanLeaving.has(player.id)) return false
    return Boolean(player.contract && player.contract.clubId === 'player' && player.contract.expiresSeason <= index)
  }

  // 1) 自动续约（默认开启）：到期球员优先按常规续约定价（3–5 年）自动续约；
  //    S5 起全级别归口 FFP 后不再受旧董事会硬工资帽拦截，S2–S4 仍遵循旧硬帽（按战力优先）。
  const initialNonExpiring = game.roster.filter((player) => !isExpiring(player))
  const autoRenewCandidates = game.roster
    .filter((player) => isExpiring(player) && isPlayerAutoRenew(player))
    .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
  if (autoRenewCandidates.length > 0 && !initialNonExpiring.some((player) => player.positions.GK > 0)) {
    const gkIndex = autoRenewCandidates.findIndex((player) => player.positions.GK > 0)
    if (gkIndex > 0) {
      const [topGk] = autoRenewCandidates.splice(gkIndex, 1)
      autoRenewCandidates.unshift(topGk)
    }
  }
  for (const player of autoRenewCandidates) {
    const preview = previewContractRenewal(game, player)
    if (!preview.canRenew) continue
    if (!nextIsFfp && !checkWageCapForRenewal(game, player.id, preview.demandedWage).ok) continue
    player.contract = {
      ...(player.contract ?? {}),
      clubId: 'player',
      wage: preview.demandedWage,
      expiresSeason: preview.nextExpiresSeason,
      renewals: (player.contract?.renewals ?? 0) + 1,
      lastRenewedSeason: index,
      lastRenewedRound: game.season?.round ?? WORLD_ROUNDS,
    }
    applySatisfactionRenewal(game, player, `auto-renew:${index}:${player.id}:${player.contract.renewals}`)
    delete player.unhappy
  }

  // 2) 剩余仍到期的球员（已关闭自动续约、转会请求拒续或 S2–S4 受旧硬帽限制）：保底留满 18 人，其余进入自由市场。
  const keptNonExpiring = game.roster.filter((player) => !isExpiring(player))
  const expiringCandidates = game.roster.filter(isExpiring)
  const protectedIds = new Set<string>()
  const needProtect = Math.max(0, MIN_SQUAD - keptNonExpiring.length)
  if (needProtect > 0 && expiringCandidates.length > 0) {
    // 集中到期触发保底 18 人时，优先保住最强主力（若未到期阵容里无门将，先保住最强门将 1 名）。
    const byStrength = [...expiringCandidates].sort(
      (a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0),
    )
    const hasKeptGk = keptNonExpiring.some((player) => player.positions.GK > 0)
    if (!hasKeptGk) {
      const topGk = byStrength.find((player) => player.positions.GK > 0)
      if (topGk) protectedIds.add(topGk.id)
    }
    for (const player of byStrength) {
      if (protectedIds.size >= needProtect) break
      protectedIds.add(player.id)
    }
  }
  const expired: Player[] = []
  game.roster = game.roster.filter((player) => {
    if (!isExpiring(player)) return true
    if (protectedIds.has(player.id)) {
      player.contract!.expiresSeason = index + 2
      return true
    }
    archiveDepartingLegend(game, player, 'departed')
    player.contract = undefined
    breakYouthLoyalty(player)
    delete player.valuationSince
    endSatisfactionMembership(game, player.id)
    expired.push(player)
    return false
  })
  game.freeStars.push(...expired)
  ensurePlayerSquad(game, derivedRng(game.seed, 'contract-youth', index))
}

function payWorldWages(game: GameState, round: number): number {
  if (!game.world || game.world.seasonIndex <= 1) return 0 // 首个赛季由董事会承担工资
  // 先补欠薪再发本轮的，钱不够的记成欠薪（见 economy.ts）。
  return payWageBill(economyOf(game), worldWageBill(game))
}

import { archivePastCups } from './pve-season.ts'
import { ensurePve } from './pve.ts'
import { ensureAchievements, syncWorldAIAchievements } from './achievements.ts'
import { capturePreFfpWages, checkWageCapForRenewal, evaluateAndRollBoardSeason, oldBoardContextFromSeason, oldBoardContextFromWorld, refreshOffseasonBoardPreview, syncBoardLockState } from './board.ts'
import { breakYouthLoyalty, ffpDeductionsForTable, isFfpActive, migrateYouthLoyalty, rollFfpForNextSeason } from './ffp.ts'

/** 换季跳过休赛期游戏日时，按跳过的毫秒数推进伤病恢复（不改动默契时钟，避免跨赛季清零）。 */
export function healInjuriesByMs(injuries: GameState['injuries'], deltaMs: number, now: number): void {
  if (!injuries || !(deltaMs > 0)) return
  for (const [key, until] of Object.entries(injuries)) {
    if (!Number.isFinite(until)) continue
    if (until - deltaMs <= now) delete injuries[key]
    else injuries[key] = until - deltaMs
  }
}

export function advanceWorldSeason(
  game: GameState,
  now = Date.now(),
  protectedClubs: ReadonlySet<string> = new Set(),
  fillMarket = true,
  observer?: { onTeamsRolled?: (teams: Record<string, AITeam>) => void; clubRatingsById?: Readonly<Record<string, number>> },
): { ok: boolean; error?: string; survivedAITeams?: Record<string, AITeam> } {
  if (!game.world) return { ok: false, error: '世界数据不存在' }
  if (game.activeMatch || !game.season.finished) return { ok: false, error: '赛季尚未结束或比赛进行中' }
  syncPlayerDivision(game)
  simulateOtherDivisions(game, 38, game.seed, now)
  const allFinished = game.world.divisions.every((division) => division.fixtures.every((fixture) => fixture.played))
  if (!allFinished) return { ok: false, error: '其他联赛尚未结束' }
  const oldBoardContext = oldBoardContextFromSeason(game.season, game.world)
  const previousBoardWages = capturePreFfpWages(game)
  const oldSeason = game.season
  const oldPlayerTier = game.world.clubs.find((club) => club.id === 'player')?.tier ?? oldSeason.tier
  const rebalanceRatings = game.world.seasonIndex + 1 >= CONFERENCE_REBALANCE_START_SEASON
    ? collectWorldRebalanceRatings(game, observer?.clubRatingsById)
    : undefined
  ;(game.seasonHistory ??= []).push(game.season)
  promoteAndRelegate(game, rebalanceRatings)
  const nextPlayerTier = game.world.clubs.find((club) => club.id === 'player')?.tier ?? oldPlayerTier
  const tierRank = (tier: TierId | undefined): number => tier === 'champions' ? 3 : tier === 'division1' ? 2 : 1
  settleSatisfactionSeasonEnd(game, {
    season: oldSeason.index,
    competitionId: 'league',
    rank: oldBoardContext.finish,
    promoted: oldBoardContext.finish === null ? null : tierRank(nextPlayerTier) > tierRank(oldPlayerTier),
    relegated: oldBoardContext.finish === null ? null : tierRank(nextPlayerTier) < tierRank(oldPlayerTier),
  })
  if (fillMarket && !game.shared) {
    // 跨区转会过的名单是权威的；未加载球队仅让精简的青训名册过一岁。
    const local = new Set(game.aiTeams.map((team) => team.id))
    const remote = Object.values(game.world.transferTeams ?? {}).filter((team) => !local.has(team.id)).map(team =>
      game.world!.abstractStyleImprints ? { ...team, players: team.players.map(p => applyAbstractStyleImprint(game.world!, p)) } : team)
    if (remote.length) game.aiTeams = [...game.aiTeams, ...remote]
    const loaded = new Set(game.aiTeams.map((team) => team.id))
    for (const [clubId, ai] of Object.entries(game.aiClubs ?? {})) {
      if (loaded.has(clubId) || !ai.academyGraduates?.length) continue
      ai.academyGraduates = ai.academyGraduates
        .map((player) => ({ ...player, age: (player.age ?? 16) + 1 }))
        .filter((player) => player.age < 40)
    }
  }
  retireAndRegen(game)
  expireContracts(game, game.world.seasonIndex + 1, nextPlayerTier)
  settleSeasonTransferLedger({
    game,
    nextSeasonIndex: game.world.seasonIndex + 1,
    aiTeams: game.aiTeams,
    aiClubs: game.aiClubs,
    world: game.world,
    nextTier: nextPlayerTier,
  })
  // 在重建新赛季赛区名单前先快照经 retireAndRegen 老化/退役后的全部 AI 原班名单：
  // 联机全服换季需要完整保留所有级别（冠联/精英/先锋）的 AI 培养成果，单机换季也需保留本分区存量 AI 阵容。
  const survivedAITeams: Record<string, AITeam> = Object.fromEntries(
    (game.aiTeams ?? []).map((team) => [team.id, team]),
  )
  // 自由市场保持至少 250 人；不足时从储备补入。
  while (fillMarket && game.freeStars.length < 250 && (game.reserveStars?.length ?? 0) > 0) game.freeStars.push(game.reserveStars!.shift()!)
  const world = game.world
  // 赛季按日历排期开始，而不是等到有人点“下一赛季”：赛后那 12 个游戏日照样留给附加赛。新赛季接在上赛季结束处，游戏内日期直接跳到下一年 11/01。
  const scheduledStart = seasonEndAt(world.seasonStartedAt, world.clockShift)
  const previousCalendarStart = world.calendarStartAt ?? world.seasonStartedAt
  if (world.seasonCups) {
    ;(world.seasonCupHistory ??= []).push(world.seasonCups)
    delete world.seasonCups
  }
  // 跨赛区卖方快照只代表上一赛季；新赛季按现有世界数据重新生成，已签走的球星不会留在原队。
  delete world.transferTeams
  delete world.newsEditions
  delete world.dailyBestXIPerf
  delete world.ffpDeductionsByClub
  world.seasonIndex++
  world.positionGenerationVersion = 1
  world.seasonStartedAt = Math.min(now, scheduledStart) > 0 ? scheduledStart : now
  const nextCalendarStart = calendarStartForSeason(world.seasonStartedAt, world.seasonIndex)
  const offseasonDelta = Math.max(0, previousCalendarStart - nextCalendarStart)
  world.calendarStartAt = Math.min(previousCalendarStart, nextCalendarStart)
  healInjuriesByMs(game.injuries, offseasonDelta, now)
  world.lastPromotionPlayoff = world.promotionPlayoff
  world.promotionPlayoff = undefined
  let playerDivision = divisionIdForTier(clubById(world, 'player').tier, clubById(world, 'player').conference)
  world.playerDivisionId = playerDivision
  world.divisions = buildAllDivisions(world, splitSeed(game.seed, `world-season-${world.seasonIndex}`), world.seasonStartedAt)
  playerDivision = world.playerDivisionId
  const next = world.divisions.find((division) => division.divisionId === playerDivision)!
  game.season = next
  if (fillMarket) {
    const teamSeed = splitSeed(game.seed, `world-teams-${world.seasonIndex}`)
    const nextAiIds = new Set((next.clubIds ?? []).filter((id) => id !== 'player'))
    const excluded = new Set<string>([
      ...game.roster.map((p) => p.id),
      ...game.freeStars.map((p) => p.id),
      ...(game.market?.listings.map((listing) => listing.player.id) ?? []),
    ])
    const aiClubs = (game.aiClubs ??= seedAIClubs(world, game.seed))
    for (const club of world.clubs) {
      if (!club.isPlayer) aiClubs[club.id] ??= createAIClub(club, splitSeed(game.seed, `ai-club-${club.id}`))
    }
    const skipIds = new Set(world.clubs.filter((club) => club.isPlayer || protectedClubs.has(club.id)).map((club) => club.id))
    const rolledTeams = rolloverOwnerlessTeams(world, teamSeed, survivedAITeams, aiClubs, excluded, skipIds)
    observer?.onTeamsRolled?.(rolledTeams)
    ensureAIClubContracts(Object.values(rolledTeams), world.clubs, world.seasonIndex, game.seed)
    if (!game.shared) {
      const owners = Object.fromEntries([...protectedClubs].map((id) => [id, id]))
      const sales = grantAllAISeasonYouth(world, rolledTeams, aiClubs, game.seed, game.freeStars, {
        owners, rememberGraduates: true,
        reservedNames: [...game.roster, ...(game.reserveStars ?? [])].flatMap((player) => [player.name, player.enName]),
      })
      for (const { clubId } of sales) {
        if (!nextAiIds.has(clubId)) (world.transferTeams ??= {})[clubId] = rolledTeams[clubId]
      }
      if (sales.length) game.transferNews = [...sales.map(({ report }) => report).reverse(), ...(game.transferNews ?? [])].slice(0, 30)
    }
    if (!game.shared && world.seasonIndex >= STYLE_IMPRINT_SEASON) {
      // Re-materialized stars/signings retain the ledger; generated players no longer in the world do not bloat saves.
      const ledger: NonNullable<WorldState['abstractStyleImprints']> = {}
      for (const team of Object.values(rolledTeams)) {
        if (nextAiIds.has(team.id)) continue
        ensureAIStyleImprints(team.players, world.seasonIndex)
        for (const player of team.players) if (player.styleImprint) ledger[player.id] = { ...player.styleImprint }
      }
      world.abstractStyleImprints = ledger
    }
    game.aiTeams = (next.clubIds ?? [])
      .filter((id) => id !== 'player')
      .map((id) => rolledTeams[id])
      .filter((team): team is AITeam => !!team)
  }
  // 签入的人已经并进新赛季名单，账本不再重复合并；同时按新赛季级别发放商店技能书并核对球星守恒。
  for (const state of Object.values(game.aiClubs ?? {})) state.signings = []
  grantAllAISeasonShopBooks(world, game.aiClubs, game.seed)
  if (!game.shared) syncWorldAIAchievements(world, game.aiClubs, Object.fromEntries(game.aiTeams.map((team) => [team.id, team])), now)
  game.reserveStars ??= []
  if (fillMarket) {
    reconcileWorldStars({
      world,
      teams: Object.fromEntries(game.aiTeams.map((t) => [t.id, t])),
      humanRosters: [game.roster],
      marketPool: game.freeStars,
      reserveStars: game.reserveStars,
      allowUnloadedClubStars: true,
    })
  }
  game.clubName = clubById(world, 'player').name
  const repaired = repairLineup(game.roster, game.lineup)
  if (repaired.changed && validateLineup(game.roster, repaired.lineup).valid) game.lineup = repaired.lineup
  game.economy = economyOf(game)
  settleStaffSeasonSalaries(game, world.seasonIndex)
  if (game.aiClubs) {
    pruneExpiredTycoons(game.aiClubs, world.seasonIndex)
    if (!game.shared) settleTycoonGrants(game.aiClubs, world.seasonIndex, protectedClubs)
    syncWorldTycoons(world, game.aiClubs, protectedClubs)
  }
  game.economy.lastIncomeRound = 0
  migrateYouthLoyalty(game)
  const playerSquadKey = world.clubs.find((c) => c.id === 'player')?.squadKey ?? 'player'
  game.ffp = rollFfpForNextSeason(game.ffp, world.seasonIndex, Boolean(world.promotedToChampionsIds?.includes(playerSquadKey))).next
  if (previousBoardWages) game.ffp.previousBoardWages = previousBoardWages
  for (const [cid, state] of Object.entries(game.aiClubs ?? {})) {
    state.ffp = rollFfpForNextSeason(state.ffp, world.seasonIndex, Boolean(world.promotedToChampionsIds?.includes(cid))).next
  }
  const boardRoll = evaluateAndRollBoardSeason(game, oldBoardContext)
  if (boardRoll.evaluation) {
    settleSatisfactionSeasonEnd(game, {
      season: oldSeason.index,
      competitionId: 'league',
      rank: oldBoardContext.finish,
      promoted: oldBoardContext.finish === null ? null : tierRank(nextPlayerTier) > tierRank(oldPlayerTier),
      relegated: oldBoardContext.finish === null ? null : tierRank(nextPlayerTier) < tierRank(oldPlayerTier),
      boardGrade: boardRoll.evaluation.grade,
      boardEventId: `board:${oldSeason.index}:${boardRoll.evaluation.grade}`,
    })
  }
  if (game.market) { game.market.lastSettledRound = 0; for (const listing of game.market.listings) listing.listedRound = 1 }
  // 赛季结束换季时回满全部球员体能
  for (const player of game.roster) {
    player.condition = 100
    delete player.recoveryAt
  }
  for (const team of game.aiTeams ?? []) {
    for (const player of team.players) {
      player.condition = 100
      delete player.recoveryAt
    }
  }
  announceSeasonRetirements(game, { force: true })
  lockRetiringOffersAndListings(game, now)
  ensurePve(game)
  return { ok: true, survivedAITeams }
}

function divisionForClub(base: WorldState, clubId: string, frozenFixtures?: ReadonlyArray<Fixture>): SeasonState {
  const source = base.divisions.find((item) => item.clubIds?.includes(clubId))
  if (!source) throw new Error('找不到球队所在赛区')
  if (frozenFixtures && frozenFixtures.length === source.fixtures.length) {
    const { fixtures: _omit, awardRace: _race, clubIds, table, champion, ...rest } = source
    const fixtures: Fixture[] = frozenFixtures.map((fixture) => {
      if (fixture.homeId !== clubId && fixture.awayId !== clubId) {
        return !fixture.isPlayer ? fixture : { ...fixture, isPlayer: false }
      }
      const own = structuredClone(fixture)
      if (own.homeId === clubId) own.homeId = 'player'
      if (own.awayId === clubId) own.awayId = 'player'
      own.isPlayer = true
      if (own.scorers) own.scorers = own.scorers.map((item) => ({ ...item, teamId: item.teamId === clubId ? 'player' : item.teamId }))
      if (own.assisters) own.assisters = own.assisters.map((item) => ({ ...item, teamId: item.teamId === clubId ? 'player' : item.teamId }))
      return own
    })
    return {
      ...structuredClone(rest),
      clubIds: (clubIds ?? []).map((id) => id === clubId ? 'player' : id),
      table: table.map((row) => row.teamId === clubId ? { ...row, teamId: 'player' } : { ...row }),
      champion: champion === clubId ? 'player' : champion,
      fixtures,
    }
  }
  const division = structuredClone(source)
  delete division.awardRace
  division.clubIds = (division.clubIds ?? []).map((id) => id === clubId ? 'player' : id)
  division.table = division.table.map((row) => row.teamId === clubId ? { ...row, teamId: 'player' } : row)
  if (division.champion === clubId) division.champion = 'player'
  for (const fixture of division.fixtures) {
    if (fixture.homeId === clubId) fixture.homeId = 'player'
    if (fixture.awayId === clubId) fixture.awayId = 'player'
    fixture.isPlayer = fixture.homeId === 'player' || fixture.awayId === 'player'
  }
  return division
}

/* 同一轮全服结算后，只在服务器上给各教练结算个人阵容与合同；世界赛程直接引用全服快照。 */
export function advanceSharedAccountSeason(
  game: GameState,
  oldWorld: WorldState,
  nextWorld: WorldState,
  clubId: string,
  teams: Record<string, AITeam>,
  options?: { deferWorldHydration?: boolean; deferBoardRoll?: boolean; deferMissingLoanOut?: boolean },
): void {
  const previousDivision = divisionForClub(oldWorld, clubId)
  const oldPlayerTier = oldWorld.clubs.find((club) => club.id === clubId)?.tier ?? previousDivision.tier
  const nextPlayerTier = nextWorld.clubs.find((club) => club.id === clubId)?.tier ?? oldPlayerTier
  game.season = previousDivision
  const previousBoardWages = capturePreFfpWages(game)
  const previousRank = previousDivision.playerFinish
    ?? (() => {
      const index = previousDivision.table.findIndex((row) => row.teamId === 'player')
      return index >= 0 ? index + 1 : null
    })()
  if (previousRank !== null) previousDivision.playerFinish = previousRank
  ;(game.seasonHistory ??= []).push(previousDivision)
  const tierRank = (tier: TierId | undefined): number => tier === 'champions' ? 3 : tier === 'division1' ? 2 : 1
  settleSatisfactionSeasonEnd(game, {
    season: previousDivision.index,
    competitionId: 'league',
    rank: previousRank,
    promoted: previousRank === null ? null : tierRank(nextPlayerTier) > tierRank(oldPlayerTier),
    relegated: previousRank === null ? null : tierRank(nextPlayerTier) < tierRank(oldPlayerTier),
  })
  const personalWorld: WorldState = {
    ...oldWorld,
    divisions: [],
    clubs: oldWorld.clubs.map((club) => ({
      ...club,
      ...(club.id === clubId ? { id: 'player', squadKey: club.id, isPlayer: true } : {}),
      starPlayerIds: [...club.starPlayerIds],
    })),
    starAges: Object.fromEntries(game.roster.filter((player) => player.starKey).map((player) => [player.id, player.age ?? 24])),
  }
  const rosterSeed = splitSeed(game.seed, `club-${clubId}-retirement`)
  const personal: GameState = {
    ...game,
    seed: rosterSeed,
    world: personalWorld,
    roster: structuredClone(game.roster),
    lineup: structuredClone(game.lineup),
    ...(game.hallOfFame ? { hallOfFame: structuredClone(game.hallOfFame) } : {}),
    aiTeams: [],
    freeStars: [],
    reserveStars: [],
  }
  retireAndRegen(personal)
  game.roster = personal.roster
  game.lineup = personal.lineup
  if (personal.hallOfFame) game.hallOfFame = personal.hallOfFame
  game.freeStars.push(...personal.freeStars)
  game.world = personalWorld
  expireContracts(game, nextWorld.seasonIndex, nextPlayerTier)
  announcePlayerPoolRetirements(game.roster, rosterSeed, nextWorld.seasonIndex)
  lockRetiringOffersAndListings(game)
  settleSeasonTransferLedger({
    game,
    nextSeasonIndex: nextWorld.seasonIndex,
    aiTeams: Object.values(teams),
    aiClubs: game.aiClubs,
    world: personalWorld,
    nextTier: nextPlayerTier,
    deferMissingLoanOut: options?.deferMissingLoanOut,
  })
  const previousCalendarStart = oldWorld.calendarStartAt ?? oldWorld.seasonStartedAt
  const nextCalendarStart = nextWorld.calendarStartAt ?? nextWorld.seasonStartedAt
  healInjuriesByMs(game.injuries, Math.max(0, previousCalendarStart - nextCalendarStart), nextWorld.seasonStartedAt)
  if (options?.deferWorldHydration) {
    const nextDivision = nextWorld.divisions.find((division) => division.clubIds?.includes(clubId))
    if (!nextDivision) throw new Error('找不到球队所在赛区')
    // 仅提供 evaluateAndRollBoardSeason / archivePastCups 所需的轻量只读视图；完整 world/aiTeams 由全服提交阶段逐账号生成。
    game.world = {
      ...nextWorld,
      clubs: nextWorld.clubs.map((club) => club.id === clubId ? { ...club, id: 'player', squadKey: club.id, isPlayer: true } : club),
    }
    game.season = {
      ...nextDivision,
      clubIds: (nextDivision.clubIds ?? []).map((id) => id === clubId ? 'player' : id),
      table: [],
      fixtures: [],
    }
    game.aiTeams = []
  } else {
    game.world = worldForClub(nextWorld, clubId)
    game.season = game.world.divisions.find((division) => division.clubIds?.includes('player'))!
    game.aiTeams = (game.season.clubIds ?? []).filter((id) => id !== 'player').map((id) => structuredClone(teams[id]))
  }
  game.economy = economyOf(game)
  settleStaffSeasonSalaries(game, nextWorld.seasonIndex)
  if (game.aiClubs) {
    pruneExpiredTycoons(game.aiClubs, nextWorld.seasonIndex)
    syncWorldTycoons(nextWorld, game.aiClubs)
  }
  game.economy.lastIncomeRound = 0
  migrateYouthLoyalty(game)
  game.ffp = rollFfpForNextSeason(game.ffp, nextWorld.seasonIndex, Boolean(nextWorld.promotedToChampionsIds?.includes(clubId))).next
  if (previousBoardWages) game.ffp.previousBoardWages = previousBoardWages
  if (!options?.deferBoardRoll) {
    const boardRoll = evaluateAndRollBoardSeason(game, oldBoardContextFromWorld(oldWorld, clubId), teams)
    if (boardRoll.evaluation) {
      settleSatisfactionSeasonEnd(game, {
        season: previousDivision.index,
        competitionId: 'league',
        rank: previousRank,
        promoted: previousRank === null ? null : tierRank(nextPlayerTier) > tierRank(oldPlayerTier),
        relegated: previousRank === null ? null : tierRank(nextPlayerTier) < tierRank(oldPlayerTier),
        boardGrade: boardRoll.evaluation.grade,
        boardEventId: `board:${previousDivision.index}:${boardRoll.evaluation.grade}`,
      })
    }
  }
  if (game.market) { game.market.lastSettledRound = 0; for (const listing of game.market.listings) listing.listedRound = 1 }
  // 赛季结束换季时回满全部球员体能
  for (const player of game.roster) {
    player.condition = 100
    delete player.recoveryAt
  }
  pruneSatisfactionMemberships(game)
  archivePastCups(game)
}

/** 旧世界没有 calendarStartAt 或换季未跳年份：按当前赛季开始时间反推游戏第一天，保证第 N 赛季从当年 11/01 起算。 */
export function ensureWorldCalendar(world: WorldState): boolean {
  const index = Math.max(1, world.seasonIndex)
  const start = world.seasonStartedAt || Date.now()
  const expected = calendarStartForSeason(start, index)
  if (!Number.isFinite(world.calendarStartAt) || (world.calendarStartAt ?? 0) <= 0 || world.calendarStartAt! > expected) {
    world.calendarStartAt = expected
    return true
  }
  return false
}

export function worldDivisionLabel(_world: WorldState, divisionId: string): string {
  if (divisionId === 'champions') return '冠军联赛'
  if (divisionId === 'division1') return '精英联赛'
  if (divisionId.startsWith('d1-')) return `精英联赛 · ${conferenceLabel(conferenceOfDivision(divisionId) ?? 'north', 'division1')}`
  return `先锋联赛 · ${conferenceLabel(conferenceOfDivision(divisionId) ?? 'north')}`
}

export function worldTierLabel(tier: TierId): string {
  return tier === 'champions' ? '冠军联赛' : tier === 'division1' ? '精英联赛' : '先锋联赛'
}

export { payWorldWages }
