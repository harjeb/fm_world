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
  computeDraftStandings,
  createDraftCupRun,
  DRAFT_PACK_SIZE,
  DRAFT_POD_SIZE,
  DRAFT_SQUAD_TARGET,
  DRAFT_SWISS_ROUNDS,
  draftThemeForSeason,
  pickDraftCard,
  simulateCurrentSwissRound,
  startLiveSwissMatch,
} from '../src/game/events/draft-cup.ts'
import {
  applySeasonEventAction,
  buildPenaltyStageController,
  canPlayerJoinStage,
  DRAFT_EVENT_MIN_SEASON,
  DRAFT_RANK_REWARDS,
  DRAFT_REWARD_BOOKS,
  DUPLICATE_ALL_BOOKS_SHOP_POINTS,
  draftEventUnlockAt,
  enabledSeasonEventModesForSeason,
  EVENT_DAILY_LIMIT,
  eventDailyQuota,
  eventStageStartIssue,
  featuredEventForSeason,
  isDraftEventUnlocked,
  isSeasonEventModeEnabled,
  isSeasonEventsOpen,
  MAX_STAGES_PER_PLAYER,
  PENALTY_EVENT_KEEPER,
  PENALTY_REWARD_BOOKS,
  PENALTY_STAGES,
  playerParticipatedStages,
  previewDraftRankReward,
  STAGE_3_REWARD_COINS,
  STAGE_6_REWARD_COINS,
} from '../src/game/events/season-events.ts'
import { addLegendBook, hasLegendBook } from '../src/game/legend-books.ts'
import { shopPointsOf } from '../src/game/shop.ts'
import { game as uiGame, startOfflineGame, ui } from '../src/ui/state.ts'
import { renderSeasonEvents } from '../src/ui/screens/events.ts'
import { renderChallenge } from '../src/ui/screens/challenge.ts'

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

describe('2D 星秀轮抽杯（S4+ TCG 活动）：八人传包选满 20 人（CA 800–1400）与 4 轮瑞士轮', () => {
  it('1 玩家 + 7 AI 每包 12 人先选 1 人传余包，选满 20 人后全员 CA 在 800–1400 且完成瑞士轮', () => {
    const now = Date.UTC(2026, 10, 24, 4)
    const game = createWorldGame(9123, undefined, '轮抽测试队', now)
    game.season.index = DRAFT_EVENT_MIN_SEASON
    expect(draftThemeForSeason(4).id).toBe('all_star')
    expect(draftThemeForSeason(5).id).toBe('u20_storm')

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

describe('赛季活动中心：已移除任意球活动，S3 为点球、S4 起切换为 TCG 星秀轮抽杯', () => {
  it('S3 前不开放，S3 开放点球并拒绝任意球/TCG，S4 起切换为 TCG 轮抽并拒绝点球/任意球', () => {
    const now = Date.UTC(2026, 10, 24, 4)
    const game = createWorldGame(9124, undefined, '活动测试队', now)
    expect(isSeasonEventsOpen(game)).toBe(false)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1 }, now).ok).toBe(false)
    game.season.index = 2
    expect(isSeasonEventsOpen(game)).toBe(false)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1 }, now).ok).toBe(false)

    // S3：仅点球活动「十二码之夜」
    game.season.index = 3
    expect(isSeasonEventsOpen(game)).toBe(true)
    expect(enabledSeasonEventModesForSeason(3)).toEqual(['penalty'])
    expect(isSeasonEventModeEnabled('penalty', 3)).toBe(true)
    expect(isSeasonEventModeEnabled('draft', 3)).toBe(false)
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

    // S4（下赛季）：自动切换为 TCG 星秀轮抽杯，不再允许点球/任意球活动，首轮免费开抽
    game.season.index = 4
    expect(featuredEventForSeason(4)).toBe('draft')
    expect(enabledSeasonEventModesForSeason(4)).toEqual(['draft'])
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'penalty', stage: 1, playerId: p1.id }, day2).ok).toBe(false)
    expect(applySeasonEventAction(game, { action: 'start_stage', mode: 'freekick', stage: 1, playerId: p1.id }, day2).ok).toBe(false)
    expect(applySeasonEventAction(game, { action: 'draft_start' }, day2).ok).toBe(true)
    expect(game.seasonEvents?.draft?.phase).toBe('drafting')
    expect(game.seasonEvents?.draft?.themeId).toBe('all_star')
    const firstCardId = game.seasonEvents!.draft!.seatPacks[0][0].id
    expect(applySeasonEventAction(game, { action: 'draft_pick', cardId: firstCardId }, day2).ok).toBe(true)
    expect(game.seasonEvents!.draft!.seats[0].players).toHaveLength(1)
  })

  it('routes S3 penalties, S4 draft, S5 classic and S6 ranked Pitch Cards', () => {
    expect(featuredEventForSeason(3)).toBe('penalty')
    expect(featuredEventForSeason(4)).toBe('draft')
    expect(featuredEventForSeason(5)).toBe('classic')
    expect(featuredEventForSeason(6)).toBe('pitch_cards')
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
    const s3Html = renderSeasonEvents()
    expect(s3Html).toContain('十二码之夜')
    expect(s3Html).toContain('彩书 ×1')
    expect(s3Html).toContain('每人限 3 关')
    expect(s3Html).toContain(PENALTY_EVENT_KEEPER.name)
    expect(s3Html).not.toContain('任意球实验室')
    expect(s3Html).not.toContain('data-event-mode="freekick"')
    expect(s3Html).not.toContain('data-event-mode="draft"')

    uiGame.season.index = 4
    const s4Html = renderSeasonEvents()
    expect(s4Html).toContain('星秀轮抽杯')
    expect(s4Html).toContain('全明星王牌池')
    expect(s4Html).toContain('data-action="draft-start-new"')
    expect(s4Html).not.toContain('任意球实验室')
    expect(s4Html).not.toContain('十二码之夜')
    uiGame.season.index = 6
    expect(renderSeasonEvents()).toContain('data-mode="ranked"')
  })

  it('S4 提前换季但未到开赛时间时，星秀轮抽杯保持锁定并在到达 seasonStartedAt 时解锁', () => {
    const preKickoffNow = Date.UTC(2026, 11, 5, 10, 10)
    const s4KickoffAt = Date.UTC(2026, 11, 5, 14, 0)
    const game = createWorldGame(9126, undefined, '锁定测试队', preKickoffNow)
    game.season.index = 4
    game.world!.seasonIndex = 4
    game.world!.seasonStartedAt = s4KickoffAt

    expect(draftEventUnlockAt(game)).toBe(s4KickoffAt)
    expect(isDraftEventUnlocked(game, preKickoffNow)).toBe(false)
    const blocked = applySeasonEventAction(game, { action: 'draft_start' }, preKickoffNow)
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('12/05 22:00')
    expect(blocked.error).toContain('解锁')

    startOfflineGame()
    uiGame.season.index = 4
    uiGame.world!.seasonIndex = 4
    uiGame.world!.seasonStartedAt = Date.now() + 2 * 60 * 60_000
    const lockedEventsHtml = renderSeasonEvents()
    expect(lockedEventsHtml).toContain('正式解锁')
    expect(lockedEventsHtml).not.toContain('data-action="draft-start-new"')
    const lockedChallengeHtml = renderChallenge()
    expect(lockedChallengeHtml).toContain('正式解锁')
    expect(lockedChallengeHtml).not.toContain('打开星秀轮抽杯')

    expect(isDraftEventUnlocked(game, s4KickoffAt)).toBe(true)
    expect(applySeasonEventAction(game, { action: 'draft_start' }, s4KickoffAt).ok).toBe(true)
  })

  it('星秀轮抽杯按赛季最高名次差额补领：无差额时拒绝领奖、全拥有彩书折算计入 pointsDelta、UI 展示差额与去向', () => {
    const now = Date.UTC(2026, 11, 6, 4)
    startOfflineGame()
    uiGame.season.index = DRAFT_EVENT_MIN_SEASON
    if (uiGame.world) {
      uiGame.world.seasonIndex = DRAFT_EVENT_MIN_SEASON
      uiGame.world.seasonStartedAt = now - 60_000
    }

    /** 构造一轮已完赛且玩家精确落在指定名次（1..8）的瑞士轮状态。 */
    const setupFinishedRank = (targetRank: number) => {
      const draft = createDraftCupRun(uiGame)
      draft.phase = 'finished'
      draft.swissRound = DRAFT_SWISS_ROUNDS
      draft.rewardClaimed = false
      // 通过构造 4 轮积分（高于玩家 targetRank-1 支全胜 4 场，玩家胜 2 场，低于玩家的全负），保证精确排位
      const seats = draft.seats
      const higherCount = targetRank - 1
      const otherIds = seats.slice(1).map((s) => s.id)
      const winners = new Set(otherIds.slice(0, higherCount))
      draft.fixtures = []
      for (let r = 1; r <= DRAFT_SWISS_ROUNDS; r++) {
        // 构造本轮 4 场：让 winners 永远 5:0 赢，玩家对非 winners 赢、对 winners 输，其余非 winners 0:5 输
        // 最简单确定性方案：直接按排名给各队分配确定比分
        const ordered = [
          ...otherIds.slice(0, higherCount),
          'player',
          ...otherIds.slice(higherCount),
        ]
        // 第 r 轮用轮转配对：前 4 对后 4 或邻近配对，只要排名靠前者总赢且净胜球递减即可
        for (let i = 0; i < 4; i++) {
          const topIdx = i
          const botIdx = 7 - i
          draft.fixtures.push({
            id: `r${r}-m${i}`,
            round: r,
            homeId: ordered[topIdx],
            awayId: ordered[botIdx],
            played: true,
            // 排名越靠前，进球越多、失球越少，确保 8 队严格按 ordered 顺序排列
            score: { home: 9 - topIdx, away: 0 },
          })
        }
      }
      // 额外微调：对后 4 名（idx 4..7）而言，idx 4 需要排在 idx 5..7 前面；上面 botIdx 分别是 7,6,5,4 失球分别是 9,8,7,6，
      // 因此 idx 4 净胜球 -6 > idx 5 (-7) > idx 6 (-8) > idx 7 (-9)，严格单调！
      expect(winners.size).toBe(higherCount)
      uiGame.seasonEvents = {
        version: 1,
        seasonIndex: DRAFT_EVENT_MIN_SEASON,
        dailyAttempts: { day: 1, used: 0 },
        penalty: { cleared: 0 },
        ...(uiGame.seasonEvents ?? {}),
        draft,
      }
      expect(computeDraftStandings(draft).find((r) => r.isPlayer)?.rank).toBe(targetRank)
    }

    // 1) 首轮第 4 名：正常领取 500,000 金币 + 140 点券
    setupFinishedRank(4)
    const bal0 = uiGame.economy!.balance
    const pts0 = shopPointsOf(uiGame)
    const htmlRank4 = renderSeasonEvents()
    expect(htmlRank4).toContain('本轮实际可领')
    expect(htmlRank4).toContain('500,000 金币')
    expect(htmlRank4).toContain('+140 商店点券')

    const claim1 = applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now)
    expect(claim1).toEqual({ ok: true, moneyDelta: DRAFT_RANK_REWARDS[4].money, pointsDelta: DRAFT_RANK_REWARDS[4].shopPoints })
    expect(uiGame.economy!.balance).toBe(bal0 + DRAFT_RANK_REWARDS[4].money)
    expect(shopPointsOf(uiGame)).toBe(pts0 + DRAFT_RANK_REWARDS[4].shopPoints)
    // 同轮重复领奖被拒
    expect(applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now).ok).toBe(false)

    // 2) 第 2 轮开新轮但只拿到第 5 名（低名次、rewardClaimed=false）：不能再返回 ok:true + 0，直接拒绝且按钮禁用
    setupFinishedRank(5)
    expect(previewDraftRankReward(uiGame, 5).hasAnyReward).toBe(false)
    const htmlRank5 = renderSeasonEvents()
    expect(htmlRank5).toContain('本季同档/更高奖励已领')
    expect(htmlRank5).toContain('data-action="draft-claim-reward" disabled')
    const balBeforeNoDelta = uiGame.economy!.balance
    const ptsBeforeNoDelta = shopPointsOf(uiGame)
    const claimNoDelta = applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now)
    expect(claimNoDelta.ok).toBe(false)
    expect(claimNoDelta.error).toContain('第 4 名')
    expect(uiGame.economy!.balance).toBe(balBeforeNoDelta)
    expect(shopPointsOf(uiGame)).toBe(ptsBeforeNoDelta)
    expect(uiGame.seasonEvents!.draft!.rewardClaimed).toBe(false)

    // 3) 第 3 轮冲上第 2 名：可补领差额（+400,000 金币 / +100 点券）+ 自选彩书；同时验证已拥有旧选中项自动回退
    addLegendBook(uiGame, 'lg_calm_mind', 'rainbow')
    ui.draftChosenBookId = 'lg_calm_mind'
    setupFinishedRank(2)
    const htmlRank2 = renderSeasonEvents()
    expect(htmlRank2).toContain('补领名次差额奖励')
    expect(htmlRank2).toContain('400,000 金币')
    expect(htmlRank2).toContain('+100 商店点券')
    expect(htmlRank2).toMatch(/<option value="lg_vision_master" selected /)
    const claim2 = applySeasonEventAction(uiGame, { action: 'draft_claim_reward', bookId: 'lg_vision_master' }, now)
    expect(claim2).toEqual({
      ok: true,
      moneyDelta: DRAFT_RANK_REWARDS[2].money - DRAFT_RANK_REWARDS[4].money,
      pointsDelta: DRAFT_RANK_REWARDS[2].shopPoints - DRAFT_RANK_REWARDS[4].shopPoints,
      bookId: 'lg_vision_master',
    })
    expect(hasLegendBook(uiGame, 'lg_vision_master', 'rainbow')).toBe(true)

    // 4) 第 4 轮登顶第 1 名：彩书本季已领，仅补领第 1 与第 2 名差额（+300,000 金币 / +80 点券），不要求选书
    setupFinishedRank(1)
    const preview1 = previewDraftRankReward(uiGame, 1)
    expect(preview1.canClaimBook).toBe(false)
    expect(preview1.moneyDelta).toBe(DRAFT_RANK_REWARDS[1].money - DRAFT_RANK_REWARDS[2].money)
    expect(preview1.totalPointsDelta).toBe(DRAFT_RANK_REWARDS[1].shopPoints - DRAFT_RANK_REWARDS[2].shopPoints)
    const claim3 = applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now)
    expect(claim3).toEqual({
      ok: true,
      moneyDelta: DRAFT_RANK_REWARDS[1].money - DRAFT_RANK_REWARDS[2].money,
      pointsDelta: DRAFT_RANK_REWARDS[1].shopPoints - DRAFT_RANK_REWARDS[2].shopPoints,
    })

    // 5) 第 5 轮再次第 1 名：已拿过最高名次全部奖励，拒绝重复领取
    setupFinishedRank(1)
    const claimRepeatTop = applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now)
    expect(claimRepeatTop.ok).toBe(false)
    expect(claimRepeatTop.error).toContain('第 1 名')

    // 6) 新存档 3 本彩书全拥有时首轮第 1 名：折算 +300 点券纳入 pointsDelta，UI 不再渲染全禁用下拉框
    startOfflineGame()
    uiGame.season.index = DRAFT_EVENT_MIN_SEASON
    if (uiGame.world) {
      uiGame.world.seasonIndex = DRAFT_EVENT_MIN_SEASON
      uiGame.world.seasonStartedAt = now - 60_000
    }
    for (const id of DRAFT_REWARD_BOOKS) addLegendBook(uiGame, id, 'rainbow')
    setupFinishedRank(1)
    const allOwnedHtml = renderSeasonEvents()
    expect(allOwnedHtml).not.toContain('id="draft-reward-book"')
    expect(allOwnedHtml).toContain(`+${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 商店点券`)
    const ptsBeforeAllOwned = shopPointsOf(uiGame)
    const claimAllOwned = applySeasonEventAction(uiGame, { action: 'draft_claim_reward' }, now)
    expect(claimAllOwned).toEqual({
      ok: true,
      moneyDelta: DRAFT_RANK_REWARDS[1].money,
      pointsDelta: DRAFT_RANK_REWARDS[1].shopPoints + DUPLICATE_ALL_BOOKS_SHOP_POINTS,
      bookFallbackPoints: DUPLICATE_ALL_BOOKS_SHOP_POINTS,
    })
    expect(shopPointsOf(uiGame)).toBe(ptsBeforeAllOwned + DRAFT_RANK_REWARDS[1].shopPoints + DUPLICATE_ALL_BOOKS_SHOP_POINTS)
    ui.draftChosenBookId = null
  })

  it('同赛季重开星秀轮抽杯后，瑞士轮战报 recordKey 含当次 seed，不生成重复 id', () => {
    const now = Date.UTC(2026, 10, 24, 4)
    const game = createWorldGame(9988, undefined, '轮抽去重测试队', now)
    game.season.index = DRAFT_EVENT_MIN_SEASON
    if (game.world) {
      game.world.seasonIndex = DRAFT_EVENT_MIN_SEASON
      game.world.seasonStartedAt = now - 60_000
    }

    const pickAll = (draft: NonNullable<NonNullable<typeof game.seasonEvents>['draft']>) => {
      for (let step = 1; step <= DRAFT_SQUAD_TARGET; step++) {
        const currentPack = draft.seatPacks[0]
        const chosen = step === 1 ? (currentPack.find((c) => c.positions.GK > 0) ?? currentPack[0]) : currentPack[0]
        expect(pickDraftCard(draft, chosen.id).ok).toBe(true)
      }
    }

    // 第 1 次开启并完整模拟 4 轮
    expect(applySeasonEventAction(game, { action: 'draft_start' }, now).ok).toBe(true)
    const seed1 = game.seasonEvents!.draft!.seed
    pickAll(game.seasonEvents!.draft!)
    for (let r = 1; r <= DRAFT_SWISS_ROUNDS; r++) {
      expect(simulateCurrentSwissRound(game, game.seasonEvents!.draft!).ok).toBe(true)
    }

    // 同赛季相同时间戳立即重开第 2 次并跑完 3 轮 + 第 4 轮走 live 开球，校验种子与 recordKey 互不重复
    expect(applySeasonEventAction(game, { action: 'draft_start' }, now).ok).toBe(true)
    const seed2 = game.seasonEvents!.draft!.seed
    expect(seed2).not.toBe(seed1)
    pickAll(game.seasonEvents!.draft!)
    for (let r = 1; r <= DRAFT_SWISS_ROUNDS - 1; r++) {
      expect(simulateCurrentSwissRound(game, game.seasonEvents!.draft!).ok).toBe(true)
    }
    const liveFixture = game.seasonEvents!.draft!.fixtures.find(
      (f) => f.round === 4 && (f.homeId === 'player' || f.awayId === 'player'),
    )!
    expect(startLiveSwissMatch(game, game.seasonEvents!.draft!, now + 1000).ok).toBe(true)
    expect(game.activeMatch?.context.recordKey).toBe(`draft-${DRAFT_EVENT_MIN_SEASON}-${seed2}-${liveFixture.id}`)

    const ids = game.challengeHistory.map((rec) => rec.id)
    expect(ids).toHaveLength(DRAFT_SWISS_ROUNDS + DRAFT_SWISS_ROUNDS - 1)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
