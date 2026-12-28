import { recordAwardMatch, refreshSeasonHonours } from '../src/game/season-honours.ts'
import { findClassicDerby, isRivalryUnlocked } from '../src/game/rivalry.ts'
import type { AIClubState, AITeam, Fixture, WorldState } from '../src/game/types.ts'
import { awardAISeasonCup, crossCupLowerTierGateReceipt } from '../src/game/season-cup-rewards.ts'
import { recordAIMatchAchievements, syncWorldAIAchievements } from '../src/game/achievements.ts'
import { seasonCupPlayerStats } from '../src/game/season-cup-stats.ts'
import { computeWorldTable } from '../src/game/world.ts'
import { SEASON_CUP_QUALIFICATION_ROUND, advanceSeasonCup, applySeasonCupPlan, completedWorldRound, isPromotionCupId, paysSeasonCupAppearanceGold, planD1PromotionCup, planPromotionCup, planSeasonCups, seasonCupRoundEnvironment, seasonRoundKickoff, syncPromotionPlayoffFromCup, worldRoundsKickedOff, type SeasonCupFixture } from '../src/game/season-cups.ts'
import { aggregateScore } from '../src/game/match/knockout.ts'
import { recordMatchDiscipline } from '../src/game/discipline.ts'
import { splitSeed } from '../src/game/rng.ts'
import { DAY_MS, GAME_DAY_MS } from '../src/game/calendar.ts'
import { LINEUP_LOCK_MS } from '../src/game/season.ts'
import { LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import { RECENT_MATCHES } from '../src/game/transfer-rules.ts'
import { settleCondition } from '../src/game/condition.ts'
import { injuryUntil } from '../src/game/injury.ts'
import { hasPreMatchRotation, repairSuspendedLineup, rotatePreMatch } from '../src/game/pre-match-rotation.ts'
import { aiMatchLineup } from '../src/game/match/setup.ts'
import { leagueRoundEnvironment } from '../src/game/match/official-environment.ts'
import { homeWeatherProtection, seasonMatchEnvironment } from '../src/game/match/environment.ts'
import { chemistryBondSnapshot, chemistrySnapshot, inferPlayerPrimaryRole, pruneChemistry, recordMatchChemistry, sanitizeChemistryLocks } from '../src/game/chemistry.ts'
import type { RoleId } from '../src/game/types.ts'
import { awardStyleImprintXp, ensureAIStyleImprints, STYLE_IMPRINT_SEASON } from '../src/game/style-imprint.ts'
import { FFP_START_SEASON, evaluateClubFfp, ffpDeductionsForTable, isFfpActive, resolveRegisteredIds } from '../src/game/ffp.ts'
import { repairLineup } from '../src/game/squad.ts'
import { superAiShoutSchedule } from '../src/game/super-ai.ts'
import { buildSuperAiAutoSubs, buildSuperAiMatchPlanRules, hardenSuperAiLineup } from '../src/game/super-ai-matchday.ts'
import { normalizeScheduledShouts } from '../src/game/match/shouts.ts'
import { MatchQueue } from './match-queue.ts'
import { emptyMatchBook, matchJobId, matchPublicationAt, seasonCupJobId, type LockedTeam, type MatchBook, type MatchJob, type MatchJobResult } from './match-job.ts'

export type ScheduledWorld = {
  seed: number
  world: WorldState
  teams?: Record<string, AITeam>
  aiClubs?: Record<string, AIClubState>
  owners?: Readonly<Record<string, string>>
  matchBook?: MatchBook
}

export class MatchScheduler {
  private lastChemistryPruneAt = -Infinity

  constructor(
    readonly queue: MatchQueue,
    private readonly shared: ScheduledWorld,
    private readonly teamFor: (id: string) => LockedTeam | null,
    private readonly persist: () => void,
    /** 开发期安全开关：完整接入和迁移验证前不主动改变生产赛程。 */
    private readonly enableSeasonCups = false,
    /** 每场正式赛（联赛 / 赛季杯赛）公布后回调，用于实时累计全服球员跨队生涯数据。 */
    private readonly onMatchPublished?: (record: import('../src/game/types.ts').MatchRecord, job: MatchJob) => void,
    private readonly onDerbyLocked?: (job: MatchJob) => void,
  ) { shared.matchBook ??= emptyMatchBook() }

  /**
   * 这里只入队、同步已公开赛果；无论从 HTTP 还是定时器调用都不执行仿真。
   * 开球后比赛要“直播” 10 分钟（LEAGUE_REALTIME_MS），比分、积分榜、战报都等到这之后才一起公布。
   */
  refresh(now: number): boolean {
    const { world } = this.shared
    let changed = false
    const plan = this.enableSeasonCups ? planSeasonCups(world, this.shared.seed, now) : undefined
    const applicable = !!plan && plan.delayedLeagueRounds.every(round => world.divisions.every(division => division.fixtures.filter(fixture => fixture.round === round).every(fixture => !this.queue.entries.has(matchJobId(world.seasonIndex, division.divisionId!, fixture)))))
    // 当前赛季已过资格轮但剩余日期不足或目标联赛已锁时，不隐藏仍可使用的旧挑战杯。
    if (this.enableSeasonCups && world.seasonCupMode !== 1 && (completedWorldRound(world) < SEASON_CUP_QUALIFICATION_ROUND || applicable)) { world.seasonCupMode = 1; changed = true }
    if (plan && applicable) {
      applySeasonCupPlan(world, plan)
      this.persist()
      changed = true
    }
    if (this.enableSeasonCups) {
      const plannedPostseason = [
        planPromotionCup(world, this.shared.seed, now),
        planD1PromotionCup(world, this.shared.seed, now),
      ].filter((cup): cup is NonNullable<typeof cup> => !!cup)
      if (plannedPostseason.length) {
        if (!world.seasonCups || world.seasonCups.seasonIndex !== world.seasonIndex) {
          world.seasonCups = { version: 1, seasonIndex: world.seasonIndex, qualificationRound: 38, createdAt: now, drawSeed: this.shared.seed, delayedLeagueRounds: [], cups: plannedPostseason }
        } else {
          world.seasonCups.cups.push(...plannedPostseason)
        }
        syncPromotionPlayoffFromCup(world)
        this.persist()
        changed = true
      }
    }
    const round = Math.min(38, Math.max(1, worldRoundsKickedOff(world, now)))
    for (const division of world.divisions) {
      if (division.round !== round) { division.round = round; changed = true }
    }
    if (changed) this.persist()
    const published = this.publishDue(now)
    const cupsPublished = this.publishCupDue(now)
    if (world.seasonIndex >= STYLE_IMPRINT_SEASON) {
      let assigned = false
      for (const [id, team] of Object.entries(this.shared.teams ?? {})) {
        if (!this.shared.owners?.[id] && ensureAIStyleImprints(team.players, world.seasonIndex)) assigned = true
      }
      if (assigned) { this.persist(); changed = true }
    }
    this.prepare(now)
    this.prepareCups(now)
    const caughtUp = world.divisions.every(d => d.fixtures.every(f => f.played || this.fixtureKickoff(d, f) + LEAGUE_REALTIME_MS > now))
    const gameDayMs = world.divisions[0]?.gameDayMs ?? GAME_DAY_MS
    const pruneIntervalMs = Math.min(5 * 60_000, Math.max(1_000, gameDayMs))
    if (caughtUp && (published || cupsPublished || now - this.lastChemistryPruneAt >= pruneIntervalMs || now < this.lastChemistryPruneAt)) {
      this.lastChemistryPruneAt = now
      if (pruneChemistry(this.shared.matchBook!.chemistry, now, gameDayMs)) {
        this.persist()
        changed = true
      }
    }
    return changed || published || cupsPublished
  }

  private fixtureKickoff(division: WorldState['divisions'][number], fixture: Pick<Fixture, 'round' | 'kickoffAt'>): number {
    return Number.isFinite(fixture.kickoffAt) ? fixture.kickoffAt! : seasonRoundKickoff(division, fixture.round)
  }

  private prepare(now: number): void {
    let enqueued = 0
    const { world } = this.shared
    // 停服恢复时先完成每支队更早未赛轮次，再锁下一场，避免同一个球员漏记体能、伤病和停赛；O(N) 预计算各队最早未赛轮次。
    const earliestPendingRound = new Map<string, number>()
    for (const division of world.divisions) {
      for (const fixture of division.fixtures) {
        if (fixture.played) continue
        const prevHome = earliestPendingRound.get(fixture.homeId)
        if (prevHome === undefined || fixture.round < prevHome) earliestPendingRound.set(fixture.homeId, fixture.round)
        const prevAway = earliestPendingRound.get(fixture.awayId)
        if (prevAway === undefined || fixture.round < prevAway) earliestPendingRound.set(fixture.awayId, fixture.round)
      }
    }
    for (const division of world.divisions) for (const fixture of division.fixtures) {
      if (fixture.played) continue
      if (earliestPendingRound.get(fixture.homeId)! < fixture.round || earliestPendingRound.get(fixture.awayId)! < fixture.round) continue
      const kickoffAt = this.fixtureKickoff(division, fixture)
      if (now < kickoffAt - LINEUP_LOCK_MS || this.cupPendingBefore(kickoffAt)) continue
      const id = matchJobId(world.seasonIndex, division.divisionId!, fixture)
      if (this.queue.entries.has(id)) continue
      const home = this.teamFor(fixture.homeId), away = this.teamFor(fixture.awayId)
      if (!home || !away) continue
      const plannedEnv = leagueRoundEnvironment(division, fixture.round)
      const environment = plannedEnv
        ? homeWeatherProtection(plannedEnv, home.weatherStage)
        : seasonMatchEnvironment(
          division.seed,
          world.seasonIndex,
          fixture.round,
          `${fixture.homeId}-${fixture.awayId}`,
          home.weatherStage,
        )
      const job: MatchJob = {
        id, season: world.seasonIndex, divisionId: division.divisionId!, round: fixture.round, legendCoachVersion: 1,
        ...(environment ? { environment } : {}),
        kickoffAt, lockedAt: kickoffAt - LINEUP_LOCK_MS, seed: splitSeed(division.seed, `queued-${fixture.round}-${fixture.homeId}-${fixture.awayId}`),
        gameDayMs: division.gameDayMs, home: structuredClone(home), away: structuredClone(away),
        ...(environment ? { environment } : {}),
      }
      // 锁定到开球还有一段时间：快照里的体能按每小时的恢复结算到开球那一刻。
      for (const locked of [job.home, job.away]) {
        for (const player of locked.team.players) settleCondition(player, kickoffAt, job.gameDayMs, this.shared.matchBook!.conditionAt[player.id])
        // 没有教练的电脑球队（或超过 3 天未上线的 AI 接管球队）：锁定这一刻就按开球时的体能与伤停轮换
        // （体能低于 80 或受伤的先休息、停赛的不排），阵容连同快照一起冻结，战报里记的也是真正上场的名单。
        const ffpEligible = isFfpActive(world.seasonIndex, division.tier)
          && locked.team.players.length > 25
          && locked.ffpMeta?.ffp?.registeredIds?.length
          ? new Set(resolveRegisteredIds(locked.team.players, locked.ffpMeta.ffp.registeredIds, locked.team.lineup, {
            clubId: locked.team.id,
            accountId: locked.ffpMeta?.accountId ?? locked.coachId,
            isAI: !locked.coachId,
          }))
          : undefined
        if (locked.ai || locked.aiTakeover) {
          const injured = new Set(Object.entries(locked.injuries).filter(([, until]) => until > kickoffAt).map(([id]) => id))
          if (locked.superAi || locked.aiTakeover) {
            // 超级AI / 接管AI：保留阵型/职责/战术，执行确定性护栏（伤停/停赛/FFP资格/严重跨位/体能轮换/9人平衡替补）并挂载临场换挡与自动换人。
            const hardened = hardenSuperAiLineup({
              players: locked.team.players,
              lineup: locked.team.lineup,
              kickoffAt,
              gameDayMs: job.gameDayMs,
              restBelow: locked.superAi ? locked.superAi.restBelow : 76,
              injuredIds: injured,
              suspendedIds: new Set(locked.suspended),
              conditionAt: this.shared.matchBook?.conditionAt,
              eligibleIds: ffpEligible,
            })
            const conserve = Boolean(locked.superAi?.conserveStamina)
            locked.team.lineup = {
              ...hardened.lineup,
              matchPlanRules: hardened.lineup.matchPlanRules?.length
                ? hardened.lineup.matchPlanRules
                : buildSuperAiMatchPlanRules(conserve),
            }
            locked.autoSubs = buildSuperAiAutoSubs({
              players: locked.team.players,
              lineup: locked.team.lineup,
              conserveStamina: conserve,
            })
          } else {
            const { restBelow, chase } = locked.ai
              ? this.aiLeagueCeilingPlan(division, locked.team.id, kickoffAt)
              : { restBelow: undefined, chase: undefined }
            const eliteAiTier = locked.ai && (division.tier === 'champions' || division.tier === 'division1')
            const effectiveRestBelow = restBelow ?? (division.tier === 'champions' ? 70 : division.tier === 'division1' ? 75 : undefined)
            locked.team.lineup = aiMatchLineup(locked.team, new Set(locked.suspended), true, injured, true, effectiveRestBelow)
            if (eliteAiTier) {
              // 冠联/精英普通 AI 挂载比分控场计划与严格对位分批换人，避免领先不保体、落后盲目高压及 50 分钟换光 5 人。
              if (!locked.team.lineup.matchPlanRules?.length) {
                locked.team.lineup = {
                  ...locked.team.lineup,
                  matchPlanRules: buildSuperAiMatchPlanRules(false),
                }
              }
              if (!locked.autoSubs) {
                locked.autoSubs = buildSuperAiAutoSubs({
                  players: locked.team.players,
                  lineup: locked.team.lineup,
                  conserveStamina: false,
                })
              }
            }
            if (chase) locked.aiCeilingChase = chase
          }
          if (locked.ai && !locked.aiTakeover) locked.lineupLocked = true
        } else {
          this.rotateCoached(locked, kickoffAt, ffpEligible)
        }
        this.attachLockedChemistry(locked, kickoffAt, job.gameDayMs)
        if (isFfpActive(world.seasonIndex, division.tier) && division.tier) {
          const meta = locked.ffpMeta
          if (ffpEligible) {
            const usedIds = [...locked.team.lineup.starters.map(s => s.playerId), ...locked.team.lineup.bench]
            if (usedIds.some(id => !ffpEligible.has(id))) {
              const registeredPool = locked.team.players.filter(p => ffpEligible.has(p.id))
              if (registeredPool.length >= 11) {
                locked.team.lineup = repairLineup(registeredPool, locked.team.lineup).lineup
              }
            }
          }
          locked.ffpSnapshot = evaluateClubFfp({
            players: locked.team.players,
            tier: meta?.tier ?? division.tier,
            seasonIndex: world.seasonIndex,
            round: fixture.round,
            clubId: locked.team.id,
            accountId: meta?.accountId ?? locked.coachId,
            isAI: !locked.coachId,
            ffp: meta?.ffp ?? this.shared.aiClubs?.[locked.team.id]?.ffp,
            lineup: locked.team.lineup,
          })
        }
        delete locked.ffpMeta
      }
      const superShouts = (['home', 'away'] as const).flatMap((side) => {
        const locked = job[side]
        if (!locked.superAi?.shouts.length) return []
        const onPitch = new Set(locked.team.lineup.starters.map((s) => s.playerId))
        return superAiShoutSchedule(locked.superAi.shouts, side, LOGIC_MATCH_SECONDS, onPitch)
      })
      if (superShouts.length) job.liveShouts = normalizeScheduledShouts([...(job.liveShouts ?? []), ...superShouts])
      if (isRivalryUnlocked(world.seasonIndex)) {
        const label = findClassicDerby(home.team, away.team)?.label
          ?? home.rivals?.find(r => r.opponentId === fixture.awayId)?.label
          ?? away.rivals?.find(r => r.opponentId === fixture.homeId)?.label
        if (label) job.derbyLabel = label
      }
      if (this.queue.enqueue(job, true)) {
        enqueued++
        if (job.derbyLabel && now < kickoffAt) this.onDerbyLocked?.(job)
      }
    }
    if (enqueued > 0) this.queue.flushIndex()
  }

  private publishDue(now: number): boolean {
    const { world } = this.shared
    let published = false
    const roundSet = new Set<number>()
    for (const division of world.divisions) {
      for (const fixture of division.fixtures) {
        if (!fixture.played && this.fixtureKickoff(division, fixture) + LEAGUE_REALTIME_MS <= now) roundSet.add(fixture.round)
      }
    }
    const rounds = [...roundSet].sort((a, b) => a - b)
    for (const round of rounds) {
      if (this.cupPendingBefore(seasonRoundKickoff(world.divisions[0], round))) break
      const pending = world.divisions.flatMap((division) => division.fixtures.filter((fixture) => fixture.round === round && !fixture.played).map((fixture) => ({ division, fixture, id: matchJobId(world.seasonIndex, division.divisionId!, fixture) })))
      // 同轮全部准备好后一次发布，绝不提前泄露某一场结果，也不让后续轮次越过未完成的轮次。
      if (!pending.every((item) => this.queue.publishReady(item.id))) break
      for (const { fixture, id, division } of pending) {
        const { input, result } = this.queue.read(id)
        this.applyEffects(input, result)
        Object.assign(fixture, result.fixture, { played: true })
        if (input.derbyLabel) fixture.derbyLabel = input.derbyLabel
        recordAwardMatch(division, fixture, result.record, input.home.team, input.away.team)
      }
      const names = new Map(world.clubs.map((club) => [club.id, club.name]))
      const deductions = ffpDeductionsForTable(world.ffpDeductionsByClub)
      for (const division of world.divisions) {
        division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, deductions)
        division.finished = division.fixtures.every((fixture) => fixture.played)
        division.champion = division.finished ? division.table[0]?.teamId ?? null : null
        refreshSeasonHonours(division, names)
      }
      syncWorldAIAchievements(world, this.shared.aiClubs, this.shared.teams, now, this.shared.owners)
      // 这是发布事务的提交点：比分、成就与球员状态在同一份原子存档中落盘。
      this.persist()
      this.queue.published(pending.map((item) => item.id))
      published = true
    }
    return published
  }

  /** 只要更早的杯赛尚未公开，不能按旧体能/伤停锁定或发布后面的正式比赛。 */
  private cupPendingBefore(kickoffAt: number): boolean {
    const cups = this.shared.world.seasonCups?.cups ?? []
    return cups.some(cup => cup.dates.some((date, index) => date < kickoffAt && (!cup.rounds[index] || cup.rounds[index].fixtures.some(fixture => !fixture.played))))
  }

  private prepareCups(now: number): void {
    const world = this.shared.world
    const cups = world.seasonCups?.cups ?? []
    for (const cup of cups) {
      const round = cup.rounds.at(-1)
      if (!round || cup.championId || now < round.kickoffAt - LINEUP_LOCK_MS || this.cupPendingBefore(round.kickoffAt)) continue
      // 跨赛事严格按时间顺序；早于本杯赛的联赛必须先公布。
      if (world.divisions.some(division => division.fixtures.some(fixture => !fixture.played && this.fixtureKickoff(division, fixture) < round.kickoffAt))) continue
      for (const fixture of round.fixtures) {
        if (fixture.played) continue
        const id = seasonCupJobId(world.seasonIndex, cup.id, fixture.id)
        if (this.queue.entries.has(id)) continue
        const sourceHome = this.teamFor(fixture.homeId), sourceAway = this.teamFor(fixture.awayId)
        if (!sourceHome || !sourceAway) continue
        const home = structuredClone(sourceHome), away = structuredClone(sourceAway)
        const discipline = this.shared.matchBook!.cupDiscipline?.[cup.id]
        for (const locked of [home, away]) {
          locked.suspended = Object.entries(discipline?.suspensions ?? {}).filter(([, ban]) => ban.matches > 0 && ban.atRound <= round.round).map(([playerId]) => playerId)
          for (const player of locked.team.players) settleCondition(player, round.kickoffAt, world.divisions[0].gameDayMs, this.shared.matchBook!.conditionAt[player.id])
          const clubTier = locked.ffpMeta?.tier ?? world.clubs.find((club) => club.id === locked.team.id)?.tier
          const ffpEligible = isFfpActive(world.seasonIndex, clubTier)
            && locked.team.players.length > 25
            && locked.ffpMeta?.ffp?.registeredIds?.length
            ? new Set(resolveRegisteredIds(locked.team.players, locked.ffpMeta.ffp.registeredIds, locked.team.lineup, {
              clubId: locked.team.id,
              accountId: locked.ffpMeta?.accountId ?? locked.coachId,
              isAI: !locked.coachId,
            }))
            : undefined
          if (locked.ai || locked.aiTakeover) {
            const injured = new Set(Object.entries(locked.injuries).filter(([, until]) => until > round.kickoffAt).map(([playerId]) => playerId))
            if (locked.aiTakeover) {
              const hardened = hardenSuperAiLineup({
                players: locked.team.players,
                lineup: locked.team.lineup,
                kickoffAt: round.kickoffAt,
                gameDayMs: world.divisions[0].gameDayMs,
                restBelow: 76,
                injuredIds: injured,
                suspendedIds: new Set(locked.suspended),
                conditionAt: this.shared.matchBook?.conditionAt,
                eligibleIds: ffpEligible,
              })
              locked.team.lineup = {
                ...hardened.lineup,
                matchPlanRules: hardened.lineup.matchPlanRules?.length
                  ? hardened.lineup.matchPlanRules
                  : buildSuperAiMatchPlanRules(false),
              }
              locked.autoSubs = buildSuperAiAutoSubs({
                players: locked.team.players,
                lineup: locked.team.lineup,
                conserveStamina: false,
              })
            } else {
              const cupAllIn = Boolean(locked.ai && this.aiWantsCupCeiling(locked.team.id, cup.id))
              const eliteAiTier = locked.ai && (clubTier === 'champions' || clubTier === 'division1')
              const effectiveCupRest = cupAllIn ? 62 : (clubTier === 'champions' ? 70 : clubTier === 'division1' ? 75 : undefined)
              locked.team.lineup = aiMatchLineup(locked.team, new Set(locked.suspended), true, injured, false, effectiveCupRest)
              if (eliteAiTier) {
                if (!locked.team.lineup.matchPlanRules?.length) {
                  locked.team.lineup = {
                    ...locked.team.lineup,
                    matchPlanRules: buildSuperAiMatchPlanRules(false),
                  }
                }
                if (!locked.autoSubs) {
                  locked.autoSubs = buildSuperAiAutoSubs({
                    players: locked.team.players,
                    lineup: locked.team.lineup,
                    conserveStamina: false,
                  })
                }
              }
              if (cupAllIn) locked.aiCeilingChase = { cupAllIn: true }
            }
          } else {
            this.rotateCoached(locked, round.kickoffAt, ffpEligible)
          }
          if (ffpEligible) {
            const usedIds = [...locked.team.lineup.starters.map(s => s.playerId), ...locked.team.lineup.bench]
            if (usedIds.some(id => !ffpEligible.has(id))) {
              const registeredPool = locked.team.players.filter(p => ffpEligible.has(p.id))
              if (registeredPool.length >= 11) {
                locked.team.lineup = repairLineup(registeredPool, locked.team.lineup).lineup
              }
            }
          }
          delete locked.ffpMeta
          this.attachLockedChemistry(locked, round.kickoffAt, world.divisions[0].gameDayMs)
        }
        const plannedEnv = seasonCupRoundEnvironment(cup, round.round)
        const environment = plannedEnv
          ? homeWeatherProtection(plannedEnv, home.weatherStage)
          : seasonMatchEnvironment(
            this.shared.seed,
            world.seasonIndex,
            round.round,
            `cup-${cup.id}-${fixture.id}`,
            home.weatherStage,
          )
        const job: MatchJob = {
          id, season: world.seasonIndex, divisionId: `season-cup-${cup.id}`, round: round.round, legendCoachVersion: 1,
          ...(environment ? { environment } : {}),
          competition: {
            kind: 'seasonCup',
            cupId: cup.id,
            fixtureId: fixture.id,
            ...(fixture.stage ? { stage: fixture.stage } : {}),
            ...(fixture.leg ? { leg: fixture.leg } : {}),
            ...(fixture.stage !== 'group' && fixture.leg !== 1 ? { extraTimeVersion: 1 as const } : {}),
            ...(fixture.aggregateOffset ? { aggregateOffset: { ...fixture.aggregateOffset } } : {}),
          },
          kickoffAt: round.kickoffAt, lockedAt: round.kickoffAt - LINEUP_LOCK_MS,
          seed: splitSeed(this.shared.seed, `season-cup-${world.seasonIndex}-${fixture.id}`),
          gameDayMs: world.divisions[0].gameDayMs, home: structuredClone(home), away: structuredClone(away),
          ...(environment ? { environment } : {}),
        }
        this.queue.enqueue(job)
      }
    }
  }

  /** 判断 AI 球队是否因尚未获得该杯赛上限（或传奇杯彩书）而在本杯赛中全力出击。 */
  private aiWantsCupCeiling(clubId: string, cupId: import('../src/game/season-cups.ts').SeasonCupId): boolean {
    const goal = this.shared.aiClubs?.[clubId]?.ceilingGoal
    return Boolean(goal?.bottlenecked && goal.targetCups.includes(cupId))
  }

  /** 为处于上限瓶颈期的 AI 计算联赛当轮的体能轮换阈值与赛中追成就意图（护未解锁的 5/10 连胜、冲 5 球/50 球、为未获杯赛留力）。 */
  private aiLeagueCeilingPlan(
    division: WorldState['divisions'][number],
    clubId: string,
    kickoffAt: number,
  ): { restBelow?: number; chase?: import('../src/game/types.ts').AICeilingChase } {
    const goal = this.shared.aiClubs?.[clubId]?.ceilingGoal
    if (!goal?.bottlenecked) return {}
    const played = division.fixtures
      .filter((f) => f.played && f.score && (f.homeId === clubId || f.awayId === clubId))
      .sort((a, b) => a.round - b.round)
    let streak = 0
    for (let i = played.length - 1; i >= 0; i--) {
      const f = played[i]
      const home = f.homeId === clubId
      const won = home ? f.score!.home > f.score!.away : f.score!.away > f.score!.home
      if (won) streak++
      else break
    }
    const streakProtect = (goal.targetAchievements.includes('feat_league_streak_5') && streak >= 2)
      || (goal.targetAchievements.includes('feat_league_streak_10') && streak >= 4)
    const goalHunt = goal.targetAchievements.includes('feat_five_goals_player')
      || goal.targetAchievements.includes('feat_season_player_50_goals')
    const upcomingTargetCup = goal.targetCups.length > 0 && (this.shared.world.seasonCups?.cups ?? []).some((cup) =>
      goal.targetCups.includes(cup.id) && !cup.championId && cup.rounds.some((r) =>
        r.kickoffAt > kickoffAt && r.kickoffAt <= kickoffAt + DAY_MS
        && r.fixtures.some((f) => !f.played && (f.homeId === clubId || f.awayId === clubId)),
      ),
    )
    const restBelow = streakProtect ? 66 : upcomingTargetCup ? 86 : undefined
    const chase: import('../src/game/types.ts').AICeilingChase | undefined = streakProtect || goalHunt
      ? { ...(streakProtect ? { streakProtect: true } : {}), ...(goalHunt ? { goalHunt: true } : {}) }
      : undefined
    return { restBelow, chase }
  }

  private rotateCoached(locked: LockedTeam, kickoffAt: number, eligibleIds?: ReadonlySet<string>): void {
    const suspended = new Set(locked.suspended)
    const hasSuspendedInLineup = locked.team.lineup.starters.some((s) => suspended.has(s.playerId))
      || locked.team.lineup.bench.some((id) => suspended.has(id))
    const canRotate = hasPreMatchRotation(locked.autoSubs)
    if (!hasSuspendedInLineup && !canRotate) return
    const unavailable = new Set(suspended)
    for (const player of locked.team.players) {
      if (injuryUntil(locked, player, kickoffAt) !== null) unavailable.add(player.id)
    }
    // 比赛引擎会剔除停赛球员。提前按选人范围与轮换白名单修复本场名单，避免建队时退回全队重排拉入未勾选球员或丢失战术配置。
    const lineup = hasSuspendedInLineup
      ? repairSuspendedLineup(locked.team.players, locked.team.lineup, suspended, unavailable, { plan: locked.autoSubs, eligibleIds })
      : locked.team.lineup
    if (!canRotate) {
      locked.team.lineup = lineup
      return
    }
    const rotated = rotatePreMatch(locked.team.players, lineup, locked.autoSubs, unavailable, eligibleIds ? { eligibleIds } : undefined)
    locked.team.lineup = rotated.lineup
    locked.autoSubs = rotated.autoSubs
  }

  private publishCupDue(now: number): boolean {
    const world = this.shared.world
    const cups = world.seasonCups?.cups ?? []
    let published = false
    const dates = [...new Set(cups.flatMap(cup => cup.dates))].filter(date => date + LEAGUE_REALTIME_MS <= now).sort((a, b) => a - b)
    for (const date of dates) {
      if (this.cupPendingBefore(date)) break
      const scheduled = cups.flatMap(cup => {
        const index = cup.dates.indexOf(date)
        if (index < 0) return []
        const round = cup.rounds[index]
        return round ? [{ cup, round }] : []
      })
      if (scheduled.some(({ round }) => round.fixtures.some(fixture => {
        if (fixture.played) return false
        const id = seasonCupJobId(world.seasonIndex, fixture.cupId, fixture.id)
        return !this.queue.publishReady(id) || (this.queue.entries.get(id)?.publishAt ?? 0) > now
      }))) break
      const ready: { fixture: SeasonCupFixture; job: MatchJob; result: MatchJobResult; winner?: string }[] = []
      for (const { round } of scheduled) for (const fixture of round.fixtures) {
        if (fixture.played) continue
        const { input, result } = this.queue.read(seasonCupJobId(world.seasonIndex, fixture.cupId, fixture.id))
        const score = result.record.score
        const shootout = result.record.shootout
        if (fixture.stage === 'group' || fixture.leg === 1) {
          const winner = score.home > score.away ? fixture.homeId : score.away > score.home ? fixture.awayId : undefined
          ready.push({ fixture, job: input, result, winner })
        } else {
          const total = aggregateScore(score, fixture.aggregateOffset)
          if (total.home === total.away && (!shootout || shootout.home === shootout.away)) throw new Error(`杯赛 ${fixture.id} 缺少有效点球结果`)
          const homeWins = total.home > total.away || (total.home === total.away && shootout!.home > shootout!.away)
          ready.push({ fixture, job: input, result, winner: homeWins ? fixture.homeId : fixture.awayId })
        }
      }
      // Also check the persisted result, including after a crash between writing it and the queue index.
      if (ready.some(({ job, result }) => matchPublicationAt(job, result.record) > now)) break
      for (const { fixture, job, result, winner } of ready) {
        this.applyEffects(job, result)
        Object.assign(fixture, { played: true, score: { ...result.record.score }, ...(result.record.shootout ? { shootout: { ...result.record.shootout } } : {}), ...(winner ? { winnerId: winner } : {}), matchId: job.id, scorers: result.fixture.scorers ?? [], assisters: result.fixture.assisters ?? [], playerStats: seasonCupPlayerStats(result.record) })
      }
      for (const { cup } of scheduled) {
        advanceSeasonCup(cup, world.seasonIndex, this.shared.seed)
        if (isPromotionCupId(cup.id)) syncPromotionPlayoffFromCup(world)
        if (cup.championId && !isPromotionCupId(cup.id)) {
          const final = ready.find(item => item.fixture.cupId === cup.id && item.winner === cup.championId)
          const locked = final && (final.job.home.team.id === cup.championId ? final.job.home : final.job.away)
          const ai = locked && !locked.coachId ? this.shared.aiClubs?.[cup.championId] : undefined
          if (ai && final) awardAISeasonCup(ai, cup.id, final.job.id, world.seasonIndex, true)
        }
      }
      if (ready.length) {
        syncWorldAIAchievements(world, this.shared.aiClubs, this.shared.teams, now, this.shared.owners)
        this.persist()
        this.queue.published(ready.map(item => item.job.id))
        published = true
      }
    }
    return published
  }

  private attachLockedChemistry(locked: LockedTeam, at: number, gameDayMs: number): void {
    const ids = [...locked.team.lineup.starters.map(p => p.playerId), ...locked.team.lineup.bench]
    const rolesByPlayer: Record<string, RoleId> = {}
    for (const s of locked.team.lineup.starters) rolesByPlayer[s.playerId] = s.role
    for (const p of locked.team.players) if (!rolesByPlayer[p.id]) rolesByPlayer[p.id] = inferPlayerPrimaryRole(p)
    const store = this.shared.matchBook!.chemistry
    const scores = chemistrySnapshot(store, ids, at, gameDayMs)
    const bonds = chemistryBondSnapshot(store, ids, at, gameDayMs, rolesByPlayer)
    const locks = sanitizeChemistryLocks(locked.chemistryLocks, new Set(ids))
    locked.chemistry = scores
    if (Object.keys(bonds).length) locked.chemistryBonds = bonds
    else delete locked.chemistryBonds
    if (locks) locked.chemistryLocks = locks
    else delete locked.chemistryLocks
    locked.chemistryBondVersion = 1
  }

  private applyEffects(job: MatchJob, result: MatchJobResult): void {
    const book = this.shared.matchBook!
    this.onMatchPublished?.(result.record, job)
    recordMatchChemistry(book, result.record.playerStats, job.kickoffAt, job.gameDayMs, { prune: false })
    const ids = new Set(Object.keys(result.appearances))
    const discipline = job.competition
      ? ((book.cupDiscipline ??= {})[job.competition.cupId] ??= { suspensions: {}, yellowCounts: {} })
      : book
    for (const id of ids) {
      const ban = discipline.suspensions[id]
      if (ban && ban.atRound <= job.round) {
        if (--ban.matches <= 0) delete discipline.suspensions[id]
        else ban.atRound = job.round + 1
      }
      if (!job.competition) book.appearances[id] = [...(book.appearances[id] ?? []), result.appearances[id]].slice(-RECENT_MATCHES)
    }
    recordMatchDiscipline({ ...discipline, season: { round: job.round } }, { log: result.cards })
    for (const [id, until] of Object.entries(result.injuries)) book.injuries[id] = Math.max(book.injuries[id] ?? 0, until)
    // 只合并比赛产生的变化，绝不拿锁定时的整队/整个账号覆盖期间的训练、转会或经营。
    for (const team of Object.values(this.shared.teams ?? {})) for (const player of team.players) {
      if (!ids.has(player.id)) continue
      // 先把休息恢复结算到开球，再扣这场的消耗（踢满 90 分钟 70 点，见 condition.ts）。
      settleCondition(player, job.kickoffAt, job.gameDayMs, book.conditionAt[player.id])
      player.condition = Math.max(1, Math.min(100, (player.condition ?? 100) - (result.conditionLoss[player.id] ?? 0)))
    }
    for (const id of ids) book.conditionAt[id] = job.kickoffAt
    for (const [side, locked] of [['home', job.home], ['away', job.away]] as const) {
      const team = this.shared.teams?.[locked.team.id]
      if (team && !locked.coachId) awardStyleImprintXp(team.players, result.record, side)
      const ai = !locked.coachId ? this.shared.aiClubs?.[locked.team.id] : undefined
      if (!ai) continue
      recordAIMatchAchievements(ai, locked.team.id, result.record, job.kickoffAt)
      if (job.competition && paysSeasonCupAppearanceGold(job.competition)) {
        const oppLocked = side === 'home' ? job.away : job.home
        const ownTier = this.shared.world.clubs.find(c => c.id === locked.team.id)?.tier
        const oppTier = this.shared.world.clubs.find(c => c.id === oppLocked.team.id)?.tier
        const oppAiEcon = this.shared.aiClubs?.[oppLocked.team.id]?.economy
        const oppEcon = oppAiEcon ?? (oppLocked.stadiumStage ? { fans: oppTier === 'champions' ? 150_000 : 50_000, stadium: oppLocked.stadiumStage } : undefined)
        const gateReceipt = crossCupLowerTierGateReceipt({ cupId: job.competition.cupId, ownTier, opponentTier: oppTier, opponentEconomy: oppEcon })
        awardAISeasonCup(ai, job.competition.cupId, job.id, job.season, false, gateReceipt)
      }
    }
  }
}
