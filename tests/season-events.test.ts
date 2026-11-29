import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { caOf } from '../src/game/ca.ts'
import {
  buildCustomEnvironment,
  environmentHudSummary,
  environmentPhysics,
  ENVIRONMENT_PRESETS,
  seasonEnvironmentFor,
} from '../src/game/penalty/environment.ts'
import { ballAt, band, makeShot, resolve, STANDARD } from '../src/game/penalty/practice.ts'
import {
  fkBand,
  FREEKICK_SPOTS,
  makeFreeKickShot,
  resolveFreeKick,
  STANDARD_FK_ABILITY,
} from '../src/game/penalty/freekick.ts'
import {
  computeDraftStandings,
  createDraftCupRun,
  DRAFT_PACK_SIZE,
  DRAFT_POD_SIZE,
  DRAFT_SQUAD_TARGET,
  DRAFT_SWISS_ROUNDS,
  pickDraftCard,
  simulateCurrentSwissRound,
} from '../src/game/events/draft-cup.ts'
import {
  applySeasonEventAction,
  buildPenaltyStageController,
  canPlayerJoinStage,
  EVENT_DAILY_LIMIT,
  eventDailyQuota,
  eventStageStartIssue,
  featuredEventForSeason,
  isSeasonEventsOpen,
  MAX_STAGES_PER_PLAYER,
  PENALTY_EVENT_KEEPER,
  PENALTY_REWARD_BOOKS,
  PENALTY_STAGES,
  playerParticipatedStages,
  STAGE_3_REWARD_COINS,
  STAGE_6_REWARD_COINS,
} from '../src/game/events/season-events.ts'
import { game as uiGame, startOfflineGame } from '../src/ui/state.ts'
import { renderSeasonEvents } from '../src/ui/screens/events.ts'

describe('3D 环境机制与无门将练习模式', () => {
  it('每个赛季固定同一套环境，且强横风、雪地、泥地、暴雨物理效果符合预期', () => {
    expect(seasonEnvironmentFor(3).id).toBe('standard')
    expect(seasonEnvironmentFor(4).id).toBe('sahara')
    expect(seasonEnvironmentFor(5).id).toBe('blizzard')
    expect(seasonEnvironmentFor(6).id).toBe('monsoon')

    const aim = { x: 0, y: 1.3 }
    const calm = makeShot('chip', false, aim, band('chip', STANDARD).center, STANDARD, 101, ENVIRONMENT_PRESETS.standard)
    const sahara = makeShot('chip', false, aim, band('chip', STANDARD, ENVIRONMENT_PRESETS.sahara).center, STANDARD, 101, ENVIRONMENT_PRESETS.sahara)
    // 东北风 18m/s（向左侧 -x 吹偏）：落点明显左移，且轨迹与终局点连续一致
    expect(sahara.target.x).toBeLessThan(calm.target.x - 0.8)
    expect(ballAt(sahara, sahara.time).x).toBeCloseTo(sahara.target.x, 8)

    // 雪地低平球擦地滑窜加速（飞行用时短于泥泞地低平球）
    const lowAim = { x: 1.5, y: 0.28 }
    const snowLow = makeShot('snap', false, lowAim, band('snap', STANDARD, ENVIRONMENT_PRESETS.blizzard).center, STANDARD, 7, ENVIRONMENT_PRESETS.blizzard)
    const mudLow = makeShot('snap', false, lowAim, band('snap', STANDARD, ENVIRONMENT_PRESETS.monsoon).center, STANDARD, 7, ENVIRONMENT_PRESETS.monsoon)
    expect(snowLow.time).toBeLessThan(mudLow.time)

    // 无门将模式：即使门将站在正中也不触发扑救，命中门内必判进球，打门柱仍判门框
    const centerShot = makeShot('push', false, { x: 0, y: 1.1 }, band('push', STANDARD).center, STANDARD, 12)
    expect(['抱住', '挡出']).toContain(resolve(centerShot, null, STANDARD).result)
    expect(resolve(centerShot, null, STANDARD, { keeperless: true }).result).toBe('进球')

    // 独立环境组合：风向、风力、天气、场地可自由搭配且独立生效
    const custom = buildCustomEnvironment({
      windDir: 'E',
      windSpeed: 16,
      weather: 'rain',
      surface: 'snow',
    })
    const customPhys = environmentPhysics(custom)
    expect(customPhys.windX).toBeCloseTo(-16, 6)
    expect(customPhys.windZ).toBeCloseTo(0, 6)
    expect(customPhys.wetGlovePenalty).toBeGreaterThan(0.15)
    expect(customPhys.hiVisBall).toBe(true)
    const hudSummary = environmentHudSummary(custom)
    expect(hudSummary.windText).toBe('东风 16m/s')
    expect(hudSummary.detailText).toBe('倾盆暴雨 · 积雪球场')
  })
})

describe('3D 任意球实验室：人墙起跳/卧草、钻墙底与后点配合破门', () => {
  it('贴地冷射可钻过起跳人墙脚下，但会被站立人墙或卧草球员拦截', () => {
    const spot = FREEKICK_SPOTS.arc_center
    const aim = { x: -0.9, y: 0.22 }
    const b = fkBand('low_drive', STANDARD_FK_ABILITY)
    const low = makeFreeKickShot(spot, 'low_drive', 'straight', aim, b.center, STANDARD_FK_ABILITY, 88)

    const vsJump = resolveFreeKick(low, null, STANDARD_FK_ABILITY, { wallAction: 'jump', keeperless: true })
    expect(vsJump.underWall).toBe(true)
    expect(vsJump.result).toBe('进球')

    const vsStand = resolveFreeKick(low, null, STANDARD_FK_ABILITY, { wallAction: 'stand', keeperless: true })
    expect(vsStand.result).toBe('人墙挡出')

    const vsLie = resolveFreeKick(low, null, STANDARD_FK_ABILITY, { wallAction: 'lie', keeperless: true })
    expect(vsLie.result).toBe('卧草封出')
  })

  it('远端挑传后点可触发队友争顶配合破门', () => {
    const spot = FREEKICK_SPOTS.far_flank
    const strongTeam = { ...STANDARD_FK_ABILITY, passing: 0.85, vision: 0.85, teammateOffBall: 0.88, teammateHeading: 0.9, teammateStrength: 0.85 }
    const b = fkBand('loft_pass', strongTeam)
    const pass = makeFreeKickShot(spot, 'loft_pass', 'left_mid', { x: 0, y: 1.3 }, b.center, strongTeam, 55)
    const out = resolveFreeKick(pass, null, strongTeam, { wallAction: 'jump', keeperless: true, seed: 3 })
    expect(out.headerContact).toBeTruthy()
    expect(out.result).toBe('配合破门')
  })
})

describe('2D 星秀轮抽杯：八人传包选满 20 人（CA 800–1400）与 4 轮瑞士轮', () => {
  it('1 玩家 + 7 AI 每包 12 人先选 1 人传余包，选满 20 人后全员 CA 在 800–1400 且完成瑞士轮', () => {
    const now = Date.UTC(2026, 10, 24, 4)
    const game = createWorldGame(9123, undefined, '轮抽测试队', now)
    const draft = createDraftCupRun(game)
    expect(draft.seats).toHaveLength(DRAFT_POD_SIZE)
    expect(draft.seatPacks[0]).toHaveLength(DRAFT_PACK_SIZE)

    for (let step = 1; step <= DRAFT_SQUAD_TARGET; step++) {
      const currentPack = draft.seatPacks[0]
      const expectedLen = DRAFT_PACK_SIZE - ((step - 1) % 10)
      expect(currentPack).toHaveLength(expectedLen)
      // On pick 1, pick a GK if present to ensure smooth coverage; otherwise pick highest CA
      const chosen =
        step === 1 ? (currentPack.find((c) => c.positions.GK > 0) ?? currentPack[0]) : currentPack[0]
      const res = pickDraftCard(draft, chosen.id)
      expect(res.ok).toBe(true)
    }

    expect(draft.phase).toBe('swiss')
    expect(draft.swissRound).toBe(1)
    for (const seat of draft.seats) {
      expect(seat.players).toHaveLength(DRAFT_SQUAD_TARGET)
      expect(seat.lineup.starters).toHaveLength(11)
      for (const p of seat.players) {
        const ca = caOf(p.attrs, p.positions.GK > 0)
        expect(ca).toBeGreaterThanOrEqual(795)
        expect(ca).toBeLessThanOrEqual(1405)
        expect(p.skills.length).toBeGreaterThanOrEqual(2)
      }
    }

    // Play all 4 Swiss rounds and verify unique pairings & standings
    const seenPairs = new Set<string>()
    for (let r = 1; r <= DRAFT_SWISS_ROUNDS; r++) {
      const roundFixtures = draft.fixtures.filter((f) => f.round === r)
      expect(roundFixtures).toHaveLength(4)
      for (const f of roundFixtures) {
        const key = [f.homeId, f.awayId].sort().join('|')
        expect(seenPairs.has(key)).toBe(false)
        seenPairs.add(key)
      }
      expect(simulateCurrentSwissRound(game, draft).ok).toBe(true)
    }
    expect(draft.phase).toBe('finished')
    const table = computeDraftStandings(draft)
    expect(table).toHaveLength(8)
    expect(table.every((r) => r.played === DRAFT_SWISS_ROUNDS)).toBe(true)
    // Player's Swiss matches generated 2D playback records without touching main club roster
    expect(game.challengeHistory.filter((rec) => rec.cupId === 'season-event-draft')).toHaveLength(DRAFT_SWISS_ROUNDS)
  })
})

describe('赛季活动中心：S3 开放门禁、每日限次、角色限 3 关、3/6 关首通奖金与第 9 关单个彩书大奖', () => {
  it('S3 前不开放，S3 后按北京时间每日 4 次限额扣次，角色限 3 关，通关发金币并仅领 1 本彩书', () => {
    const now = Date.UTC(2026, 10, 24, 4)
    const game = createWorldGame(9124, undefined, '活动测试队', now)
    expect(isSeasonEventsOpen(game)).toBe(false)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1 }, now).ok).toBe(false)
    game.season.index = 2
    expect(isSeasonEventsOpen(game)).toBe(false)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1 }, now).ok).toBe(false)

    game.season.index = 3
    expect(isSeasonEventsOpen(game)).toBe(true)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'freekick', stage: 1 }, now).ok).toBe(false)
    expect(applySeasonEventAction(game, { action: 'draft_start' }, now).ok).toBe(false)
    const startBalance = game.economy!.balance
    const p1 = game.roster.find((p) => !p.positions.GK)!
    const p2 = game.roster.filter((p) => !p.positions.GK)[1]!

    expect(PENALTY_REWARD_BOOKS).toHaveLength(1)
    const keeper = game.roster.find((p) => p.positions.GK)!
    const next = (playerId = p1.id, stage = 2) => applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage, playerId }, now)
    expect(next()).toEqual({ ok: false, error: '请先通关前置关卡' })
    expect(next(keeper.id, 1)).toEqual({ ok: false, error: '请选择可出战的外场主罚球员' })
    expect(next(PENALTY_EVENT_KEEPER.id, 1).ok).toBe(false)
    expect(next(p1.id, NaN).ok).toBe(false)
    expect(eventDailyQuota(game, now).remaining).toBe(EVENT_DAILY_LIMIT)

    for (let i = 0; i < EVENT_DAILY_LIMIT; i++) {
      expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1, playerId: p1.id }, now).ok).toBe(true)
    }
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1, playerId: p1.id }, now).ok).toBe(false)

    // Next Beijing day: p1 participates in stages 1..3 (hit 3-stage cap), must swap on stage 4
    const day2 = now + 24 * 60 * 60 * 1000
    for (const st of [1, 2, 3]) {
      expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: st, playerId: p1.id }, day2).ok).toBe(true)
      expect(applySeasonEventAction(game, { action: 'clear_stage', mode: 'penalty', stage: st, playerId: p1.id }, day2).ok).toBe(true)
    }
    expect(eventDailyQuota(game, day2).remaining).toBe(1)
    expect(applySeasonEventAction(game, { action: 'clear_stage', mode: 'penalty', stage: 3, playerId: p1.id }, day2)).toEqual({ ok: true, autoCoins: 0 })
    expect(eventDailyQuota(game, day2).remaining).toBe(1)
    expect(eventStageStartIssue(game, 'penalty', 4, p2.id, day2)).toBeUndefined()
    expect(playerParticipatedStages(game.seasonEvents!.penalty, p1.id)).toEqual([1, 2, 3])
    expect(canPlayerJoinStage(game.seasonEvents!.penalty, p1.id, 4)).toBe(false)
    expect(MAX_STAGES_PER_PLAYER).toBe(3)

    const capped = applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 4, playerId: p1.id }, day2)
    expect(capped.ok).toBe(false)
    expect(capped.error).toContain('3 关')

    // Swapping to p2 succeeds for stage 4 and remaining stages
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 4, playerId: p2.id }, day2).ok).toBe(true)
    for (let st = 4; st <= 9; st++) {
      const pid = st <= 6 ? p2.id : game.roster.filter((p) => !p.positions.GK)[2]!.id
      expect(applySeasonEventAction(game, { action: 'clear_stage', mode: 'penalty', stage: st, playerId: pid }, day2).ok).toBe(true)
    }
    expect(game.economy!.balance).toBe(startBalance + STAGE_3_REWARD_COINS + STAGE_6_REWARD_COINS)
    expect(eventDailyQuota(game, day2).remaining).toBe(0)

    // Grand clear gives 1 single rainbow book (and rejects duplicate claim or other books)
    expect(applySeasonEventAction(game, { action: 'claim_book', mode: 'penalty', bookId: 'lg_chip' }, day2).ok).toBe(false)
    const bookId = PENALTY_REWARD_BOOKS[0]
    expect(applySeasonEventAction(game, { action: 'claim_book', mode: 'penalty', bookId }, day2).ok).toBe(true)
    expect(game.legendBooks?.some((b) => b.id === bookId && b.tier === 'rainbow')).toBe(true)
    expect(applySeasonEventAction(game, { action: 'claim_book', mode: 'penalty', bookId }, day2).ok).toBe(false)
  })

  it('活动页精简少文字，不包含“仅点球”“无门将空门大目标”“三选一”等提示', () => {
    for (const s of [3, 4, 5, 6]) {
      expect(featuredEventForSeason(s)).toBe('penalty')
    }
    expect(PENALTY_STAGES).toHaveLength(9)

    for (const st of [3, 8, 9]) {
      let cleared = false
      const ctrl = buildPenaltyStageController(st, ENVIRONMENT_PRESETS.standard, () => {
        cleared = true
      })
      expect(ctrl.role).toBe('kick')
      const needed = st === 8 ? 3 : st === 9 ? 4 : 2
      for (let i = 0; i < needed; i++) {
        const step = ctrl.onAttempt({
          result: '进球',
          defend: false,
          kick: 'push',
          outside: false,
          aim: { x: 2.2, y: 0.7 },
          landing: { x: 2.2, y: 0.7 },
        })
        if (i < needed - 1) {
          expect(step.finished).toBe(false)
          expect(step.nextRole).toBe('kick')
        } else {
          expect(step.finished).toBe(true)
          expect(step.passed).toBe(true)
        }
      }
      expect(cleared).toBe(true)
    }

    startOfflineGame()
    uiGame.season.index = 3
    const html = renderSeasonEvents()
    expect(html).toContain('十二码之夜')
    expect(html).toContain('彩书 ×1')
    expect(html).toContain('每人限 3 关')
    expect(html).toContain(PENALTY_EVENT_KEEPER.name)
    expect(html).not.toContain('data-event-mode="freekick"')
    expect(html).not.toContain('data-event-mode="draft"')
    expect(html).not.toContain('仅点球')
    expect(html).not.toContain('无门将空门大目标')
    expect(html).not.toContain('彩书三选一')
    expect(html).not.toContain('攻守换位')
    expect(html).not.toContain('一射一扑')
    expect(html).not.toContain('攻守交替')
  })
})
