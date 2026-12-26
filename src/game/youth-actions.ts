import type { GameState, Player } from './types.ts'
import { DETAILED_POSITIONS, type DETAILED_POSITION_LABELS } from './detailed-positions.ts'
import { seasonEndAt } from './calendar.ts'
import { isYouthRegionUnlocked } from './youth-regions.ts'
import { S4_YOUTH_COMPENSATION_ID, isYouthTrainee, refreshYouthIntake, settleYouth, validYouthPlan, youthPlayer, YOUTH_CAPACITY, YOUTH_INTAKE_KEEP, YOUTH_INVESTIGATION_MS, YOUTH_WAGE, YOUTH_WEEK_MS, type YouthPlan } from './youth.ts'
import { SQUAD_LIMIT } from './market.ts'
import { MIN_SQUAD, repairLineup, validateLineup } from './squad.ts'
import { sanitizeAutoSubPlan } from './match/management.ts'
import { lineupLockState } from './season.ts'
import { buyYouthGuidance, type YouthGuidanceId } from './youth-guidance.ts'
import { ensureClubShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { endSatisfactionMembership, ensureSatisfaction } from './satisfaction-game.ts'
import { PLAYER_SEEDS } from './data/players.ts'
import { LEGEND_TEAMS } from './data/legend-teams.ts'
import { legendCupRosterNames } from './data/legend-cup-teams.ts'
import { PEAK_STAGES } from './data/peak-stages.generated.ts'
import { worldTransferTeams } from './world.ts'

export type YouthAction = { action: 'plan' | 'recruit_position' | 'refresh_intake' | 'investigate' | 'end_investigation' | 'sign' | 'call_up' | 'return' | 'promote' | 'release' | 'rename' | 'buy_guidance'; playerId?: string; name?: string; plan?: YouthPlan; position?: keyof typeof DETAILED_POSITION_LABELS; guidanceId?: YouthGuidanceId; ticketOnly?: boolean }
export type YouthOutcome = { ok: boolean; error?: string }
const fail = (error: string): YouthOutcome => ({ ok: false, error })

export const YOUTH_NAME_MAX = 8

function youthCustomName(raw: unknown): string | null {
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}]/u.test(raw)) return null
  const name = raw.normalize('NFC').trim().replace(/ +/g, ' ')
  return [...name].length <= YOUTH_NAME_MAX && /[\p{L}\p{N}]/u.test(name) && /^[\p{L}\p{M}\p{N} .·'’\-]+$/u.test(name) ? name : null
}

function playerNameKey(name: string): string {
  return name.normalize('NFKD').toLowerCase().replace(/(\p{Script=Latin})\p{M}+/gu, '$1').replace(/[\p{P}\s]/gu, '')
}

let reservedPlayerNames: Set<string> | undefined
function knownPlayerName(key: string): boolean {
  if (!reservedPlayerNames) {
    const names = new Set<string>()
    const add = (name: string, enName: string) => {
      names.add(playerNameKey(name))
      names.add(playerNameKey(enName))
    }
    for (const { name, enName } of PLAYER_SEEDS) add(name, enName)
    for (const team of [...LEGEND_TEAMS, ...PEAK_STAGES.map(stage => stage.team)]) {
      for (const [name, enName] of team.players) add(name, enName)
    }
    for (const [name, enName] of legendCupRosterNames()) add(name, enName)
    reservedPlayerNames = names
  }
  return reservedPlayerNames.has(key)
}

export function* clubPlayersForYouthNaming(game: Pick<GameState, 'roster' | 'youth'>): IterableIterator<Player> {
  yield* game.roster
  if (!game.youth) return
  for (const member of game.youth.members) yield member.player
  for (const candidate of game.youth.scoutReport?.candidates ?? []) yield candidate.player
  if (game.youth.scoutInvestigation?.retained) yield game.youth.scoutInvestigation.retained.player
  for (const candidate of game.youth.intake.candidates) {
    if (!game.youth.intake.signed.includes(candidate.player.id)) yield candidate.player
  }
}

function youthNameTaken(game: GameState, player: Player, name: string, otherPlayers?: Iterable<Player>): boolean {
  const key = playerNameKey(name)
  const matches = (other: Player) => playerNameKey(other.name) === key || playerNameKey(other.enName) === key
  const matchesOther = (other: Player) => other.id !== player.id && matches(other)
  if (knownPlayerName(key)) return true
  for (const other of clubPlayersForYouthNaming(game)) if (matchesOther(other)) return true
  if (otherPlayers) for (const other of otherPlayers) if (matches(other)) return true
  return game.freeStars.some(matchesOther) || !!game.reserveStars?.some(matchesOther)
    || !!game.market?.listings.some(listing => matchesOther(listing.player))
    || worldTransferTeams(game).some(team => team.players.some(matchesOther))
}

/** Called only on authoritative state online. All changes are synchronous and persisted atomically by the caller. */
export function applyYouthAction(game: GameState, raw: unknown, now = Date.now(), locked = false, otherPlayers?: Iterable<Player>): YouthOutcome {
  if (!raw || typeof raw !== 'object') return fail('青训操作无效')
  const body = raw as YouthAction
  if (body.action === 'buy_guidance') {
    if (body.ticketOnly === true && (body.guidanceId !== 'elite' || (game.youthEliteGuidanceTickets ?? 0) <= 0)) return fail('没有免费青训特级指导券')
    return buyYouthGuidance(game, body.guidanceId, body.playerId, now)
  }
  if (!['plan', 'recruit_position', 'refresh_intake', 'investigate', 'end_investigation', 'sign', 'call_up', 'return', 'promote', 'release', 'rename'].includes(body.action)) return fail('不支持的青训操作')
  settleYouth(game, now)
  const youth = game.youth!
  if (body.action === 'refresh_intake') {
    if ((game.youthRefreshTickets ?? 0) <= 0) return fail('没有青训招募刷新券')
    if (youth.intake.signed.length >= YOUTH_INTAKE_KEEP) return fail('本期签约名额已用完')
    refreshYouthIntake(game)
    game.youthRefreshTickets!--
    return { ok: true }
  }
  if (body.action === 'recruit_position') {
    if (!body.position || !DETAILED_POSITIONS.includes(body.position)) return fail('目标位置无效')
    youth.recruitPosition = body.position
    return { ok: true }
  }
  if (typeof body.playerId !== 'string' || !body.playerId) return fail('请选择青训球员')
  const report = isYouthRegionUnlocked(game.world?.seasonIndex ?? game.season.index) ? youth.scoutReport : undefined
  const investigation = report && youth.scoutInvestigation
  if (body.action === 'investigate') {
    if (investigation) return fail('请先签入或放弃正在调查的球员')
    if (!report?.candidates.some(m => m.player.id === body.playerId)) return fail('请选择本期报告中的球员')
    youth.scoutInvestigation = { playerId: body.playerId, period: report.period, readyAt: now + YOUTH_INVESTIGATION_MS }
    return { ok: true }
  }
  if (body.action === 'end_investigation') {
    if (investigation?.playerId !== body.playerId) return fail('未找到对应的调查')
    delete youth.scoutInvestigation
    return { ok: true }
  }
  if (body.action === 'sign') {
    if (youth.intake.signed.includes(body.playerId)) return fail('已经签下这名青年')
    const retained = investigation?.retained?.player.id === body.playerId ? investigation.retained : undefined
    const prospect = retained ?? report?.candidates.find(c => c.player.id === body.playerId)
    const candidate = prospect ?? youth.intake.candidates.find(c => c.player.id === body.playerId)
    if (!candidate) return fail('候选人不存在或本期招募已结束')
    const isS4Compensation = candidate.compensationId === S4_YOUTH_COMPENSATION_ID
    if (!prospect && !isS4Compensation && youth.intake.signed.length >= YOUTH_INTAKE_KEEP) return fail('本期签约名额已用完')
    if (youth.members.length >= YOUTH_CAPACITY) return fail('青训营已满，请先提拔或解约')
    const member = structuredClone(candidate)
    member.enrolledAt = member.settledAt = now
    member.plans = [{ at: now, plan: { ...member.plan } }]
    member.player.recoveryAt = now
    member.player.youthOrigin = { ...member.player.youthOrigin, club: game.clubName, enrolledAt: now, transferAfter: now + YOUTH_WEEK_MS, attrBalanceVersion: 1 }
    if (prospect && report) {
      member.joinedSeason = game.season.index
      member.endsAt = Math.max(now, seasonEndAt(game.season.startedAt, game.season.clockShift ?? 0)) + (18 - member.initialAge) * YOUTH_WEEK_MS
      if (retained || investigation?.period === report.period) delete youth.scoutInvestigation
      if (!retained) {
        report.signedName = member.player.name
        report.candidates = []
      }
    } else if (isS4Compensation) {
      member.joinedSeason = game.season.index
      // 18 岁只培养至签入当季结束。若赛季延迟切换，仍留一个非零周期完成结业。
      member.endsAt = Math.max(now + 1, seasonEndAt(game.season.startedAt, game.season.clockShift ?? 0))
      youth.intake.candidates = youth.intake.candidates.filter(c => c !== candidate)
    } else youth.intake.signed.push(body.playerId)
    youth.members.push(member)
    return { ok: true }
  }
  const member = youth.members.find(m => m.player.id === body.playerId)
  if (!member) return fail(body.action === 'rename' ? '只能给在营青训球员改名，正式提拔后不可再改名' : '球员不在青训营')
  const player = youthPlayer(game, member)
  if (!isYouthTrainee(player) || !isYouthTrainee(member.player)) return fail('球员已正式提拔，不可再调整青训资料')
  const customName = body.action === 'rename' || (body.action === 'promote' && body.name !== undefined)
    ? youthCustomName(body.name)
    : undefined
  if (customName === null) return fail(`名字需为 1–${YOUTH_NAME_MAX} 个字，只能使用文字、数字、空格、短横线、撇号、点或间隔号`)
  if (customName !== undefined && customName !== player.name && youthNameTaken(game, player, customName, otherPlayers)) {
    return fail('该球员姓名已存在，请换一个名字')
  }
  const rename = (name: string) => {
    for (const item of [member.player, player]) {
      item.name = name
      item.youthOrigin!.customName = true
    }
  }
  if (body.action === 'rename' && customName !== undefined) {
    rename(customName)
    return { ok: true }
  }
  if (body.action === 'plan') {
    if (now >= member.endsAt) return fail('已结束青训成长，请考虑正式提拔')
    if (!validYouthPlan(player, body.plan)) return fail('培养方案无效：门将与外场位置不能互转')
    member.plan = { ...body.plan }
    // Only the next unstarted period changes; no retroactive redistribution or reroll.
    const effectiveAt = member.settledAt + (now > member.settledAt ? 24 * 60 * 60_000 : 0)
    member.plans = member.plans.filter(p => p.at < effectiveAt)
    member.plans.push({ at: effectiveAt, plan: { ...body.plan } })
    return { ok: true }
  }
  if (game.activeMatch || locked || lineupLockState(game, now).locked) return fail('比赛进行中或阵容已锁定，暂不能调整青训名单')
  if (body.action === 'call_up' || body.action === 'promote') {
    if (body.action === 'call_up' && member.calledUp) return fail('已临时征召')
    if (!member.calledUp && game.roster.length >= SQUAD_LIMIT) return fail(`一线队已达 ${SQUAD_LIMIT} 人上限`)
    if (!member.calledUp) {
      if (game.roster.some(p => p.id === player.id)) return fail('球员已在一线队，请刷新')
      game.roster.push(player)
      ensureClubShirtNumbers(game)
      member.calledUp = true
    }
    player.contract = { clubId: 'player', wage: YOUTH_WAGE, expiresSeason: game.season.index + Math.max(3, 20 - (player.age ?? 18)) }
    if (body.action === 'promote') {
      if (customName !== undefined) rename(customName)
      player.youthOrigin!.promotedAt = now
      if (player.youthOrigin!.talentCohort && (player.age ?? 0) >= 16 && (player.age ?? 0) <= 19 && member.ceiling <= 220) {
        player.youthOrigin!.talentSeason = game.season.index
        player.youthOrigin!.talentWindow = game.season.round <= 19 ? 1 : 2
      }
      player.youthOrigin!.transferAfter = Math.max(player.youthOrigin!.transferAfter, now + YOUTH_WEEK_MS)
      player.youthOrigin!.development = {
        targetCa: member.ceiling,
        initialCa: member.initialCa,
        speed: member.speed,
        endsAt: member.endsAt,
        settledAt: member.settledAt,
        periods: member.growth.length,
        plan: { ...member.plan },
        seed: game.seed,
      }
      youth.members = youth.members.filter(m => m !== member)
      if (game.satisfaction) ensureSatisfaction(game)
    }
    return { ok: true }
  }
  if (member.calledUp) {
    const roster = game.roster.filter(p => p.id !== player.id)
    if (roster.length < MIN_SQUAD) return fail(`一线队至少需要保留 ${MIN_SQUAD} 人`)
    const repaired = repairLineup(roster, game.lineup)
    if (!validateLineup(roster, repaired.lineup).valid) return fail('离队后无法组成合法阵容')
    game.roster = roster
    game.lineup = repaired.lineup
    if (game.autoSubs) game.autoSubs = sanitizeAutoSubPlan(roster, game.lineup, game.autoSubs)
    member.calledUp = false
    member.player = player
    delete player.contract
  } else if (body.action === 'return') return fail('球员目前就在青训营')
  if (body.action === 'release') {
    // No currency/cards/materials/free-market entry and no automatic replacement.
    archiveDepartingLegend(game, player, 'departed', now)
    endSatisfactionMembership(game, player.id)
    youth.members = youth.members.filter(m => m !== member)
  }
  return { ok: true }
}
