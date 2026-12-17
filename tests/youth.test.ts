import { beforeAll, describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { ALL_ATTRIBUTES, type GameState, type MatchRecord, type PlayerMatchStats } from '../src/game/types.ts'
import { DAY_MS, seasonEndAt } from '../src/game/calendar.ts'
import { attrLimit, MAIN_FIELD_ATTRS, MAIN_GK_ATTRS } from '../src/game/scale.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import { ensureYouth, growYouthAttributes, pendingYouthDowntimeCompensation, publicYouthOrigin, recordYouthMatch, recoverLegacyPromotedYouthDevelopment, repairLegacyYouthAttributes, scaleYouthAttributes, settleAIYouthGrowth, settleYouth, shiftYouthClock, validYouthPlan, YOUTH_DOWNTIME_COMPENSATION, YOUTH_DOWNTIME_COMPENSATION_ID, S4_YOUTH_COMPENSATION_ID, YOUTH_INTAKE_SIZE, YOUTH_TIERS, YOUTH_WEEK_MS, youthCA, youthDailyRoll, youthMatchFactor, youthPerformanceBonus, youthPlayer, youthView } from '../src/game/youth.ts'
import { youthStars } from '../src/game/youth-rating.ts'
import { preserveYouthState } from '../src/game/youth-authority.ts'
import { startTraining } from '../src/game/actions.ts'
import { equipCard } from '../src/game/cards.ts'
import { listPlayer, releasePlayer, SQUAD_LIMIT } from '../src/game/market.ts'
import { caOf } from '../src/game/ca.ts'
import { upgradeNames } from '../src/game/names.ts'
import { youthGuidanceIssue } from '../src/game/youth-guidance.ts'
import { joinAIClub } from '../src/game/transfers.ts'
import { offerLoanOutToAI } from '../src/game/transfer-contracts-loans.ts'
import { releaseDepthSurplus, runAIClubs } from '../src/game/ai-club.ts'

const NOW = Date.UTC(2026, 10, 18, 1)
let base: GameState
beforeAll(() => { base = createWorldGame(84502, undefined, '青训测试', NOW) })
function fixture(): GameState {
  const game = structuredClone(base)
  game.season.fixtures.forEach(f => { f.played = true })
  game.season.finished = false
  ensureYouth(game, NOW)
  return game
}
function record(game: GameState, at: number, minutes = 90, rating = 7, id = 'youth-match'): MatchRecord {
  return { id, createdAt: at, isLeague: true, playerStats: [{ sourceId: game.youth!.members[0].player.id, minutes, rating, goals: 0, assists: 0, tackles: 0, interceptions: 0, saves: 0 }] } as MatchRecord
}

it('在营与临时征召可改名，正式提拔时最后一次改名，提拔后固定', () => {
  let game = fixture()
  const member = game.youth!.members[0]
  const playerId = member.player.id
  const apply = (action: string, name?: unknown) => applyYouthAction(game, { action, playerId, name }, NOW)
  const originalEnName = member.player.enName
  for (const bad of ['', '  ', '汉'.repeat(9), '<script>', '无\n效', 123, null]) expect(apply('rename', bad).ok).toBe(false)
  expect(apply('rename', '汉'.repeat(8)).ok).toBe(true)
  expect(apply('rename', '  林  小风  ').ok).toBe(true)
  expect(member.player.name).toBe('林 小风')
  const occupied = game.roster[0].number
  member.player.number = occupied
  expect(apply('call_up').ok).toBe(true)
  expect(game.roster.at(-1)?.number).not.toBe(occupied)
  expect(game.roster[0].number).toBe(occupied)
  game = JSON.parse(JSON.stringify(game)) as GameState
  expect(apply('rename', '林风').ok).toBe(true)
  expect(game.youth!.members[0].player.name).toBe('林风')
  expect(game.roster.at(-1)?.name).toBe('林风')
  expect(apply('return').ok).toBe(true)
  expect(game.youth!.members[0].player.name).toBe('林风')
  expect(apply('promote', '<invalid>').ok).toBe(false)
  expect(game.roster.some(p => p.id === playerId)).toBe(false)
  expect(apply('promote', '林晓风').ok).toBe(true)
  expect(apply('rename', '不能改').ok).toBe(false)
  expect(game.roster.at(-1)).toMatchObject({ id: playerId, name: '林晓风', enName: originalEnName, youthOrigin: { customName: true, promotedAt: NOW } })

  game.namesVersion = 0
  expect(upgradeNames(game)).toBe(true)
  expect(game.roster.at(-1)?.name).toBe('林晓风')
  const save = structuredClone(game)
  save.roster.at(-1)!.name = '绕过改名'
  expect(preserveYouthState(game, save, NOW)).toBeNull()
  expect(save.roster.at(-1)?.name).toBe('林晓风')
})

it('青训改名与提拔改名均拒绝已有球员姓名，但允许保留自己的名字', () => {
  const game = fixture()
  const youth = game.youth!
  const member = youth.members[0]
  const playerId = member.player.id
  const original = member.player.name
  game.roster[0].name = '一队旧名'
  youth.members[1].player.name = '在营旧名'
  youth.intake.candidates.push({ ...member, player: { ...member.player, id: 'name-test-candidate', name: '候选旧名' } })
  game.freeStars.push({ ...member.player, id: 'name-test-market', name: '市场旧名' })
  ;(game.reserveStars ??= []).push({ ...member.player, id: 'name-test-reserve', name: '后备旧名' })
  game.aiTeams.find(team => !team.isPlayer && team.players.length)!.players[0].name = '电脑旧名'
  const apply = (action: string, name?: string) => applyYouthAction(game, { action, playerId, name }, NOW)

  for (const name of ['一队旧名', '在营旧名', '候选旧名', '市场旧名', '后备旧名', '电脑旧名', '梅·西', 'ＰｅＬｅ', '大空翼']) {
    expect(apply('rename', name), name).toMatchObject({ ok: false, error: expect.stringContaining('已存在') })
  }
  expect(apply('promote', '在营旧名')).toMatchObject({ ok: false, error: expect.stringContaining('已存在') })
  expect(member.player.name).toBe(original)
  expect(game.roster.some(player => player.id === playerId)).toBe(false)
  expect(apply('rename', '陆家小乔')).toEqual({ ok: true })
  expect(apply('call_up')).toEqual({ ok: true })
  expect(apply('rename', '陆家小乔')).toEqual({ ok: true })
  expect(apply('promote')).toEqual({ ok: true })
  expect(game.roster.find(player => player.id === playerId)?.name).toBe('陆家小乔')
})

describe('青训生成与招募', () => {
  it('旧档初始化一次，免费六人、位置覆盖、年龄与真实 CA 范围正确', () => {
    const game = fixture()
    const original = structuredClone(game.youth)
    expect(ensureYouth(game, NOW + DAY_MS)).toBe(false)
    expect(game.youth).toEqual(original)
    expect(game.youth!.members).toHaveLength(6)
    expect(game.youth!.members.map(m => m.plan.position)).toEqual(['GK', 'CB', 'LB', 'CMF', 'RWF', 'CF'])
    for (const member of game.youth!.members) {
      const p = member.player
      expect(p.age).toBeGreaterThanOrEqual(14)
      expect(p.age).toBeLessThanOrEqual(18)
      expect(youthCA(p)).toBeGreaterThanOrEqual(60 - 1e-8)
      expect(youthCA(p)).toBeLessThanOrEqual(145 + 1e-8)
      expect(caOf(p.attrs, p.positions.GK > 0)).toBeCloseTo(member.initialCa, 8)
      expect(member.ceiling).toBeGreaterThan(member.initialCa)
      expect(member.ceiling).toBeGreaterThanOrEqual(YOUTH_TIERS[member.tier].min)
      expect(member.ceiling).toBeLessThanOrEqual(YOUTH_TIERS[member.tier].max)
      expect(p.youthOrigin?.club).toBe('青训测试')
      expect(game.roster.some(p => p.id === member.player.id)).toBe(false)
    }
    expect(YOUTH_TIERS.genius).toMatchObject({ min: 230, max: 240 })
    expect(YOUTH_TIERS.excellent).toMatchObject({ min: 210, max: 230 })
    expect(YOUTH_TIERS.promising).toMatchObject({ min: 200, max: 220 })
    expect(YOUTH_TIERS.ordinary).toMatchObject({ min: 190, max: 210 })
  })
  it('普通苗子新上限约200；旧队员与候选人一次性上调，不重抽、不改当前属性', () => {
    const game = fixture()
    const member = game.youth!.members[0]
    member.tier = 'ordinary'
    member.ceiling = 177.5
    delete member.balanceVersion
    const before = structuredClone(member.player)
    const candidate = structuredClone(member)
    candidate.player.id = 'legacy-candidate'
    candidate.ceiling = 195
    game.youth!.intake.candidates.push(candidate)
    settleYouth(game, NOW)
    expect(YOUTH_TIERS.ordinary).toMatchObject({ min: 190, max: 210 })
    expect(member.ceiling).toBe(200)
    expect(candidate.ceiling).toBe(210)
    expect(member.player).toEqual(before)
    expect(member.balanceVersion).toBe(2)
    settleYouth(game, NOW)
    expect(member.ceiling).toBe(200)
    expect(candidate.ceiling).toBe(210)
    const view = youthView(game, NOW)!
    expect(view.members[0]).toHaveProperty('abilityStars')
    expect(view.members[0]).toHaveProperty('potentialStars')
    expect(view.members[0]).not.toHaveProperty('ceiling')
    expect(view.members[0]).not.toHaveProperty('currentCA')
    expect(view.members[0]).not.toHaveProperty('initialCA')
  })

  it('同一种子生成一致；每周固定候选人、免费留两人，解约不补人不返资源', () => {
    const game = fixture(), other = fixture()
    expect(game.youth).toEqual(other.youth)
    const coins = game.economy!.balance
    expect(applyYouthAction(game, { action: 'recruit_position', position: 'DMF' }, NOW).ok).toBe(true)
    settleYouth(game, NOW + YOUTH_WEEK_MS)
    const batch = structuredClone(game.youth!.intake.candidates)
    expect(batch).toHaveLength(5)
    expect(batch[0].plan.position).toBe('DMF')
    settleYouth(game, NOW + YOUTH_WEEK_MS)
    expect(game.youth!.intake.candidates).toEqual(batch)
    expect(applyYouthAction(game, { action: 'sign', playerId: batch[0].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    expect(applyYouthAction(game, { action: 'sign', playerId: batch[0].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(false)
    expect(applyYouthAction(game, { action: 'sign', playerId: batch[1].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    expect(game.youth!.members).toHaveLength(8)
    expect(applyYouthAction(game, { action: 'sign', playerId: batch[2].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(false)
    expect(applyYouthAction(game, { action: 'release', playerId: batch[0].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    expect(applyYouthAction(game, { action: 'sign', playerId: batch[2].player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(false)
    expect(game.economy!.balance).toBe(coins)
    expect(game.freeStars.some(p => p.id === batch[0].player.id)).toBe(false)
    expect(game.youth!.members).toHaveLength(7)
  })

  it('青训设施 LV1–LV5 按阶梯提升每期 4.5★+、第 2 名 4.5★+、5.0★ 与 14–15 岁黄金苗子概率（顶级设施 5★ 约 5%、4.5★+ 约 80%）', () => {
    const N = 800
    const stats = (stage: number) => {
      let has40 = 0, has45 = 0, two45 = 0, has50 = 0, max45Count = 0
      let goldenCount = 0, goldenYoung = 0, goldenCeilingSum = 0, goldenMin = Infinity, goldenMax = -Infinity
      let star45Min = Infinity, star45Max = -Infinity
      const game: GameState = {
        ...base,
        seed: 10000 + stage * 97,
        roster: [],
        freeStars: [],
        reserveStars: [],
        aiTeams: [],
        world: undefined,
        matchHistory: [],
        challengeHistory: [],
        youth: undefined,
        season: { ...base.season, fixtures: [] },
        economy: { ...base.economy!, academy: stage },
      }
      ensureYouth(game, NOW)
      game.youth!.members = []
      for (let p = 1; p <= N; p++) {
        settleYouth(game, NOW + p * YOUTH_WEEK_MS)
        const cands = game.youth!.intake.candidates
        const stars = cands.map(c => youthStars(c.ceiling))
        const count45 = stars.filter(s => s >= 4.5).length
        const count50 = stars.filter(s => s >= 5).length
        if (stars.some(s => s >= 4)) has40++
        if (count45 >= 1) has45++
        if (count45 >= 2) two45++
        if (count50 >= 1) has50++
        if (count45 > max45Count) max45Count = count45
        for (const c of cands) {
          const s = youthStars(c.ceiling)
          if (s >= 5) {
            goldenCount++
            if (c.initialAge <= 15) goldenYoung++
            goldenCeilingSum += c.ceiling
            goldenMin = Math.min(goldenMin, c.ceiling)
            goldenMax = Math.max(goldenMax, c.ceiling)
          } else if (s === 4.5) {
            star45Min = Math.min(star45Min, c.ceiling)
            star45Max = Math.max(star45Max, c.ceiling)
          }
        }
      }
      return {
        has40: has40 / N, has45: has45 / N, two45: two45 / N, has50: has50 / N, max45Count,
        goldenCount, goldenYoungRate: goldenCount ? goldenYoung / goldenCount : 0,
        goldenAvgCeiling: goldenCount ? goldenCeilingSum / goldenCount : 0,
        goldenMin, goldenMax, star45Min, star45Max,
      }
    }

    const lv1 = stats(1)
    const lv2 = stats(10)
    const lv3 = stats(11)
    const lv4 = stats(16)
    const lv5 = stats(25)

    // LV1–LV5：100% 保底 4.0★+，每期 4.5★+ 最多 2 名防通胀
    for (const lv of [lv1, lv2, lv3, lv4, lv5]) {
      expect(lv.has40).toBe(1)
      expect(lv.max45Count).toBeLessThanOrEqual(2)
      expect(lv.star45Min).toBeGreaterThanOrEqual(220)
      expect(lv.star45Max).toBeLessThan(230)
    }
    // 4.5★+ 概率按设施阶梯递增：20% → 35% → 50% → 65% → 80%
    expect(lv1.has45).toBeGreaterThan(0.14)
    expect(lv1.has45).toBeLessThan(0.26)
    expect(lv2.has45).toBeGreaterThan(0.29)
    expect(lv2.has45).toBeLessThan(0.41)
    expect(lv3.has45).toBeGreaterThan(0.43)
    expect(lv3.has45).toBeLessThan(0.57)
    expect(lv4.has45).toBeGreaterThan(0.58)
    expect(lv4.has45).toBeLessThan(0.72)
    expect(lv5.has45).toBeGreaterThan(0.74)
    expect(lv5.has45).toBeLessThan(0.86)
    expect(lv1.has45).toBeLessThan(lv2.has45)
    expect(lv2.has45).toBeLessThan(lv3.has45)
    expect(lv3.has45).toBeLessThan(lv4.has45)
    expect(lv4.has45).toBeLessThan(lv5.has45)

    // LV5 顶级设施：5.0★ 约 5%，第 2 名 4.5★+ 约 16%
    expect(lv1.has50).toBeLessThan(0.03)
    expect(lv5.has50).toBeGreaterThan(0.025)
    expect(lv5.has50).toBeLessThan(0.085)
    expect(lv3.two45).toBeLessThan(lv4.two45)
    expect(lv4.two45).toBeLessThan(lv5.two45)
    expect(lv5.two45).toBeGreaterThan(0.11)
    expect(lv5.two45).toBeLessThan(0.22)

    // LV5 满级黄金苗子：CA 上限 230–240（最高 240）且更易刷出 14–15 岁
    expect(lv5.goldenMin).toBeGreaterThanOrEqual(230)
    expect(lv5.goldenMax).toBeLessThanOrEqual(240)
    expect(lv5.goldenAvgCeiling).toBeGreaterThan(232)
    expect(lv5.goldenAvgCeiling).toBeLessThan(238)
    expect(lv5.goldenYoungRate).toBeGreaterThan(0.65)
  })

  it('联机账号下期招募一次性发放服务器宕机 5★ 补偿（17岁、初始CA 230/4★、上限CA 268/5★、按「下期重点」给位置，一周满潜且不重复）', () => {
    for (const focusPos of ['AMF', 'GK', 'CF'] as const) {
      const game = fixture()
      game.shared = true
      game.economy!.academy = 1
      expect(pendingYouthDowntimeCompensation(game)).toBe(true)
      expect(applyYouthAction(game, { action: 'recruit_position', position: focusPos }, NOW).ok).toBe(true)

      const intakeAt = NOW + YOUTH_WEEK_MS
      settleYouth(game, intakeAt)
      expect(pendingYouthDowntimeCompensation(game)).toBe(false)
      expect(game.youth!.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID]).toBe(true)

      const comp = game.youth!.intake.candidates[0]
      expect(comp.compensationId).toBe(YOUTH_DOWNTIME_COMPENSATION_ID)
      expect(comp.plan.position).toBe(focusPos)
      expect(comp.player.age).toBe(YOUTH_DOWNTIME_COMPENSATION.age)
      expect(comp.initialAge).toBe(17)
      expect(comp.tier).toBe('genius')
      expect(comp.initialCa).toBeCloseTo(230, 5)
      expect(youthCA(comp.player)).toBeCloseTo(230, 5)
      expect(youthStars(youthCA(comp.player))).toBe(5)
      expect(comp.ceiling).toBe(268)
      expect(youthStars(comp.ceiling)).toBe(5)
      expect(comp.player.pa).toBeGreaterThanOrEqual(268)
      const gk = focusPos === 'GK'
      expect(comp.player.positions.GK > 0).toBe(gk)
      for (const key of ALL_ATTRIBUTES) {
        expect(comp.player.baseAttrs[key]).toBeLessThanOrEqual(attrLimit(key, gk) + 1e-9)
      }

      // 签入并测试无比赛 + LV1 设施下一周（含晚签 1 天仅剩 6 天场景）满潜到 268（5.0★）
      expect(applyYouthAction(game, { action: 'sign', playerId: comp.player.id }, intakeAt).ok).toBe(true)
      const signed = game.youth!.members.find(m => m.player.id === comp.player.id)!
      expect(signed.compensationId).toBe(YOUTH_DOWNTIME_COMPENSATION_ID)
      // 模拟下赛季完整 7 天与晚签 1 天（6 天）成长
      signed.endsAt = intakeAt + 7 * DAY_MS
      settleYouth(game, intakeAt + 7 * DAY_MS)
      expect(youthCA(signed.player)).toBeCloseTo(268, 5)
      expect(youthStars(youthCA(signed.player))).toBe(5)

      // 下一周再次刷新招募：不再重复发放宕机补偿
      settleYouth(game, intakeAt + 2 * YOUTH_WEEK_MS)
      expect(game.youth!.intake.candidates.some(c => c.compensationId === YOUTH_DOWNTIME_COMPENSATION_ID)).toBe(false)
    }

    // 单机离线存档不触发联机宕机补偿
    const offline = fixture()
    expect(pendingYouthDowntimeCompensation(offline)).toBe(false)
    settleYouth(offline, NOW + YOUTH_WEEK_MS)
    expect(offline.youth!.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID]).toBeUndefined()
    expect(offline.youth!.intake.candidates.some(c => c.compensationId === YOUTH_DOWNTIME_COMPENSATION_ID)).toBe(false)
  })
})

it('S4 联机五星补偿不覆盖上一批、不占招募名额，刷新与重载不重发', () => {
  let game = fixture()
  game.shared = true
  game.season.index = 3
  game.economy!.academy = 1
  game.youth!.recruitPosition = 'GK'
  const pendingS4 = () => game.youth!.intake.candidates.find(candidate => candidate.compensationId === S4_YOUTH_COMPENSATION_ID)
  const rollover = NOW + YOUTH_WEEK_MS
  settleYouth(game, rollover)
  expect(pendingS4()).toBeUndefined()
  expect(game.youth!.intake.candidates[0].compensationId).toBe(YOUTH_DOWNTIME_COMPENSATION_ID)
  const original = structuredClone(game.youth!.intake)
  game.season.index = 4
  settleYouth(game, rollover)
  const s4 = pendingS4()!
  expect(s4.plan.position).toBe('GK')
  expect(s4.initialAge).toBe(18)
  expect(youthStars(youthCA(s4.player))).toBe(5)
  expect(youthStars(s4.ceiling)).toBe(5)
  expect(game.youth!.intake.candidates.slice(1)).toEqual(original.candidates)
  expect(game.youth!.compensations).toMatchObject({ [S4_YOUTH_COMPENSATION_ID]: true, [YOUTH_DOWNTIME_COMPENSATION_ID]: true })

  game = JSON.parse(JSON.stringify(game)) as GameState
  game.season.index = 5
  const nextIntake = rollover + YOUTH_WEEK_MS
  settleYouth(game, nextIntake)
  expect(game.youth!.intake.candidates).toHaveLength(YOUTH_INTAKE_SIZE + 1)
  expect(pendingS4()).toEqual(s4)
  for (const candidate of game.youth!.intake.candidates.slice(1, 3)) {
    expect(applyYouthAction(game, { action: 'sign', playerId: candidate.player.id }, nextIntake).ok).toBe(true)
  }
  expect(applyYouthAction(game, { action: 'sign', playerId: s4.player.id }, nextIntake).ok).toBe(false)
  expect(applyYouthAction(game, { action: 'release', playerId: game.youth!.members[0].player.id }, nextIntake).ok).toBe(true)
  expect(applyYouthAction(game, { action: 'sign', playerId: s4.player.id }, nextIntake).ok).toBe(true)
  expect(game.youth!.intake.signed).toHaveLength(2)
  expect(game.youth!.members.find(member => member.player.id === s4.player.id)?.joinedSeason).toBe(5)
  expect(pendingS4()).toBeUndefined()
  expect(applyYouthAction(game, { action: 'sign', playerId: s4.player.id }, nextIntake).ok).toBe(false)
  expect(pendingS4()).toBeUndefined()

  for (const [shared, index] of [[false, 4], [true, 5]] as const) {
    const notEligible = fixture()
    notEligible.shared = shared ? true : undefined
    notEligible.season.index = index
    settleYouth(notEligible, NOW)
    expect(notEligible.youth!.compensations?.[S4_YOUTH_COMPENSATION_ID]).toBeUndefined()
  }
})

it.each([['GK', 0], ['CF', 6]] as const)('18 岁 S4 补偿 %s 在低级设施与无出场下，季末升满 5 星（入营日 %s）', (position, day) => {
  const game = fixture()
  game.shared = true
  game.season.index = 4
  game.season.startedAt = Date.UTC(2026, 10, 18, 2)
  game.economy!.academy = 1
  game.youth!.recruitPosition = position
  const signedAt = game.season.startedAt + day * DAY_MS
  const endsAt = seasonEndAt(game.season.startedAt)
  settleYouth(game, signedAt)
  const candidate = game.youth!.intake.candidates.find(c => c.compensationId === S4_YOUTH_COMPENSATION_ID)!
  expect(youthStars(youthCA(candidate.player))).toBe(5)
  expect(applyYouthAction(game, { action: 'sign', playerId: candidate.player.id }, signedAt).ok).toBe(true)
  const member = game.youth!.members.find(m => m.player.id === candidate.player.id)!
  expect(member.endsAt).toBe(endsAt)
  expect(member.player.age).toBe(18)
  expect(member.guidance).toBeUndefined()
  expect(youthGuidanceIssue(game, member, 'elite', signedAt)).toContain('无需特级指导')
  settleYouth(game, endsAt - 1)
  expect(member.settledAt).toBeLessThan(endsAt)
  if (day > 0) expect(youthCA(member.player)).toBeLessThan(member.ceiling)
  settleYouth(game, endsAt)
  expect(member.settledAt).toBe(endsAt)
  expect(youthCA(member.player)).toBeCloseTo(member.ceiling, 5)
  expect(youthStars(youthCA(member.player))).toBe(5)
  const growthCount = member.growth.length
  settleYouth(game, endsAt + DAY_MS)
  expect(member.growth).toHaveLength(growthCount)
})

describe('每日成长、设施、方案与比赛', () => {
  it('离线一次补算与每日结算完全一致，重复结算不成长', () => {
    const offline = fixture(), online = fixture()
    settleYouth(offline, NOW + 4 * DAY_MS)
    for (let d = 1; d <= 4; d++) settleYouth(online, NOW + d * DAY_MS)
    expect(offline.youth!.members).toEqual(online.youth!.members)
    const before = JSON.stringify(offline.youth)
    settleYouth(offline, NOW + 4 * DAY_MS)
    expect(JSON.stringify(offline.youth)).toBe(before)
    expect(offline.youth!.members[0].growth).toHaveLength(4)
  })
  it('永不超过个人上限，真实属性同步变化；毕业后停止增长', () => {
    const game = fixture(), member = game.youth!.members[0]
    member.ceiling = member.initialCa + 0.5
    member.endsAt = NOW + 2 * DAY_MS
    settleYouth(game, NOW + 10 * DAY_MS)
    expect(youthCA(member.player)).toBeCloseTo(member.ceiling, 8)
    expect(youthCA(member.player)).toBeLessThanOrEqual(member.ceiling)
    expect(member.player.attrs).toEqual(member.player.baseAttrs)
    expect(member.growth).toHaveLength(2)
    const after = youthCA(member.player)
    settleYouth(game, NOW + 20 * DAY_MS)
    expect(youthCA(member.player)).toBe(after)
  })
  it('位置＋能力决定属性方向，禁止外场门将互转，不重分配已获得属性', () => {
    const game = fixture(), member = game.youth!.members[5]
    expect(validYouthPlan(member.player, { position: 'GK', focus: 'saves' })).toBe(false)
    expect(validYouthPlan(member.player, { position: 'CF', focus: 'saves' })).toBe(false)
    expect(validYouthPlan(member.player, { position: 'CMF', focus: 'passing' })).toBe(true)
    const before = structuredClone(member.player.baseAttrs)
    growYouthAttributes(member.player, { position: 'CF', focus: 'passing' }, 1.5, member.ceiling)
    expect(member.player.baseAttrs.passing).toBeGreaterThan(before.passing)
    expect(member.player.baseAttrs.shooting).toBeGreaterThan(before.shooting)
    expect(member.player.baseAttrs.tackling).toBeGreaterThan(before.tackling)
    expect(member.player.baseAttrs.passing - before.passing).toBeGreaterThan(member.player.baseAttrs.tackling - before.tackling)
    expect(youthCA(member.player)).toBeCloseTo(member.initialCa + 1.5, 7)
    const other = fixture()
    expect(applyYouthAction(game, { action: 'plan', playerId: member.player.id, plan: { position: 'CMF', focus: 'passing' } }, NOW + DAY_MS / 2).ok).toBe(true)
    settleYouth(game, NOW + DAY_MS)
    expect(member.growth[0].plan).toEqual({ position: 'CF', focus: 'balanced' })
    settleYouth(game, NOW + DAY_MS * 2)
    expect(member.growth[1].plan).toEqual({ position: 'CMF', focus: 'passing' })
    expect(other.youth!.members[5].plan.position).toBe('CF')
  })
  it('均衡与专项均包含全属性底盘：5★ 满潜均衡峰值落在 550–650，专项峰值约 700 且显著突出专项', () => {
    const cases = [
      { idx: 5, pos: 'CF' as const, spec: 'finishing' as const, targetAttr: 'shooting' as const, gk: false },
      { idx: 4, pos: 'RWF' as const, spec: 'pace' as const, targetAttr: 'speed' as const, gk: false },
      { idx: 1, pos: 'CB' as const, spec: 'defending' as const, targetAttr: 'tackling' as const, gk: false },
      { idx: 3, pos: 'CMF' as const, spec: 'passing' as const, targetAttr: 'passing' as const, gk: false },
      { idx: 0, pos: 'GK' as const, spec: 'saves' as const, targetAttr: 'reflexes' as const, gk: true },
    ]
    for (const c of cases) {
      const game = fixture()
      const balPlayer = structuredClone(game.youth!.members[c.idx].player)
      scaleYouthAttributes(balPlayer, 75)
      const specPlayer = structuredClone(balPlayer)
      for (let d = 0; d < 20; d++) {
        growYouthAttributes(balPlayer, { position: c.pos, focus: 'balanced' }, 10, 240)
        growYouthAttributes(specPlayer, { position: c.pos, focus: c.spec }, 10, 240)
      }
      const mains = c.gk ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS
      const balMax = Math.max(...mains.map(k => balPlayer.baseAttrs[k]))
      const specMax = Math.max(...mains.map(k => specPlayer.baseAttrs[k]))
      expect(youthCA(balPlayer)).toBeCloseTo(240, 4)
      expect(youthCA(specPlayer)).toBeCloseTo(240, 4)
      expect(balMax).toBeGreaterThanOrEqual(550)
      expect(balMax).toBeLessThanOrEqual(650)
      expect(specMax).toBeGreaterThanOrEqual(660)
      expect(specMax).toBeLessThanOrEqual(750)
      expect(specPlayer.baseAttrs[c.targetAttr]).toBeGreaterThan(balPlayer.baseAttrs[c.targetAttr] + 50)
    }
  })

  it('旧版偏科青训（在营/征召/已提拔含球员卡与在训/自由市场）一次性重平衡，保留原基础 CA、潜力上限与培养卡增益', () => {
    const game = fixture()
    // 1. 构造在营偏科均衡前锋（模拟旧版 4 项集中成长导致射门飙破 1050、3 项主隐藏拉到 15–16）
    const campSt = game.youth!.members[5]
    delete campSt.player.youthOrigin!.attrBalanceVersion
    campSt.ceiling = 268
    campSt.growth.push({ at: NOW, caBefore: 100, caAfter: 240, minutes: 0, matchFactor: 1, plan: { position: 'CF', focus: 'balanced' } })
    campSt.player.baseAttrs = {
      ...campSt.player.baseAttrs,
      passing: 380, shooting: 1080, dribbling: 360, tackling: 350, strength: 410, speed: 370, acceleration: 365,
      offBall: 13.5, heading: 13, composure: 13.5,
    }
    campSt.player.attrs = { ...campSt.player.baseAttrs }
    const campStOldCa = youthCA(campSt.player)

    // 2. 构造已提拔偏科前锋 + 已装备培养卡 + 在训候选
    const promoted = structuredClone(campSt.player)
    promoted.id = 'academy-legacy-promoted'
    promoted.youthOrigin = { club: '青训测试', enrolledAt: NOW - YOUTH_WEEK_MS, transferAfter: NOW, promotedAt: NOW - DAY_MS }
    promoted.baseAttrs = { ...promoted.baseAttrs, shooting: 960, passing: 360, speed: 370 }
    const promotedOldBase = { ...promoted.baseAttrs }
    const promotedOldCa = youthCA(promoted)
    const cardAttrs = { ...promotedOldBase, shooting: promotedOldBase.shooting + 500, passing: promotedOldBase.passing + 600 }
    promoted.equippedCardId = 'card-legacy-youth'
    promoted.version = 1
    promoted.attrs = { ...cardAttrs }
    game.roster.push(promoted)
    game.cards = [...(game.cards ?? []), {
      id: 'card-legacy-youth',
      playerId: promoted.id,
      playerName: promoted.name,
      serial: 1,
      routeId: null,
      createdAt: NOW,
      attrs: { ...cardAttrs },
      positions: { ...promoted.positions },
      personality: { ...promoted.personality },
      skills: [],
      version: 1,
    }]
    const trainingCand = structuredClone(promoted)
    trainingCand.attrs = { ...promotedOldBase, shooting: promotedOldBase.shooting + 120, passing: promotedOldBase.passing + 90 }
    game.training[promoted.id] = { playerId: promoted.id, candidate: trainingCand } as any

    // 3. 自由市场里的旧版偏科青训
    const freeYouth = structuredClone(promoted)
    freeYouth.id = 'academy-legacy-free'
    delete freeYouth.equippedCardId
    freeYouth.version = 0
    freeYouth.attrs = { ...freeYouth.baseAttrs }
    game.freeStars.push(freeYouth)

    expect(repairLegacyYouthAttributes(game)).toBe(true)

    // 在营球员：基础 CA 不变、潜力上限不变、射门从 1080 回落到正常区间
    expect(youthCA(campSt.player)).toBeCloseTo(campStOldCa, 5)
    expect(campSt.ceiling).toBe(268)
    expect(campSt.player.baseAttrs.shooting).toBeLessThan(680)
    expect(campSt.player.baseAttrs.passing).toBeGreaterThan(500)
    expect(campSt.player.youthOrigin?.attrBalanceVersion).toBe(1)

    // 已提拔球员：基础 CA 不变、射门回落、球员卡精准保留 +500 / +600 的一线队培养增量
    expect(youthCA(promoted)).toBeCloseTo(promotedOldCa, 5)
    expect(promoted.baseAttrs.shooting).toBeLessThan(660)
    const repairedCard = game.cards!.find(c => c.id === 'card-legacy-youth')!
    expect(repairedCard.attrs.shooting - promoted.baseAttrs.shooting).toBeCloseTo(500, 5)
    expect(repairedCard.attrs.passing - promoted.baseAttrs.passing).toBeCloseTo(600, 5)
    expect(promoted.attrs).toEqual(repairedCard.attrs)
    expect(game.training[promoted.id].candidate.attrs.shooting - promoted.baseAttrs.shooting).toBeCloseTo(120, 5)

    // 自由市场同步修复
    expect(youthCA(freeYouth)).toBeCloseTo(promotedOldCa, 5)
    expect(freeYouth.baseAttrs.shooting).toBeLessThan(660)

    // 幂等：再次调用不再重复修改
    const snapshot = structuredClone(game)
    expect(repairLegacyYouthAttributes(game)).toBe(false)
    expect(game).toEqual(snapshot)
  })

  it('设施仅影响后续周期，不重算过去；固定随机数下概率提高不会降低成长', () => {
    const game = fixture(), other = fixture()
    game.economy!.academy = 25
    settleYouth(game, NOW + 2 * DAY_MS)
    settleYouth(other, NOW + 2 * DAY_MS)
    expect(game.youth!.members.map(m => m.player.baseAttrs)).toEqual(other.youth!.members.map(m => m.player.baseAttrs))
    let low = 0, high = 0
    for (let i = 0; i < 5000; i++) {
      const a = youthDailyRoll(5, 'same-player', i, 1), b = youthDailyRoll(5, 'same-player', i, 25)
      expect(b).toBeGreaterThanOrEqual(a)
      low += a; high += b
    }
    expect(high).toBeGreaterThan(low * 1.04)
    const view = JSON.stringify(youthView(game, NOW))
    expect(view).not.toMatch(/facilities|probability|breakthrough|speed/)
  })
  it('成长曲线支持高潜力苗子在毕业前兑现潜力（14–15 岁稳定满潜，16–17 岁接近潜力，18 岁有效冲刺）', () => {
    const runBand = (age: number, ceiling: number, stage: number) => {
      let sumProgress = 0
      const count = 12
      for (let i = 0; i < count; i++) {
        const game = fixture()
        game.seed = 9000 + i * 31
        game.economy!.academy = stage
        const member = game.youth!.members[0]
        member.initialAge = age
        member.player.age = age
        member.ceiling = ceiling
        member.tier = ceiling >= 255 ? 'genius' : 'excellent'
        member.endsAt = NOW + (19 - age) * YOUTH_WEEK_MS
        settleYouth(game, NOW + 40 * DAY_MS)
        sumProgress += (youthCA(member.player) - member.initialCa) / (member.ceiling - member.initialCa)
      }
      return sumProgress / count
    }
    expect(runBand(15, 270, 1)).toBeGreaterThan(0.98)
    expect(runBand(16, 250, 1)).toBeGreaterThan(0.92)
    expect(runBand(17, 250, 25)).toBeGreaterThan(0.85)
    expect(runBand(18, 250, 1)).toBeGreaterThan(0.50)
  })
  it('只记录真实正式赛事，每周期前90分钟计入，重复战报不重复奖励', () => {
    const game = fixture(), member = game.youth!.members[0]
    const first = record(game, NOW + 1000, 60, 8)
    expect(recordYouthMatch(game, first)).toBe(true)
    expect(recordYouthMatch(game, first)).toBe(false)
    expect(recordYouthMatch(game, { ...first, id: 'friendly', isLeague: false, mode: 'friendly' } as MatchRecord)).toBe(false)
    expect(recordYouthMatch(game, { ...first, id: 'pve', isLeague: false, mode: 'cup', cupId: 'test-cup' })).toBe(false)
    const second = record(game, NOW + 2000, 90, 4, 'official-cup')
    second.isLeague = false; second.mode = 'cup'; second.cupId = 'season-cross'
    expect(recordYouthMatch(game, second)).toBe(true)
    const match = youthMatchFactor(game.youth!, member.player.id, NOW, NOW + DAY_MS)
    expect(match.minutes).toBe(90)
    expect(match.factor).toBeCloseTo(1 + 0.5 * 60 / 90 - 0.1 * 30 / 90)
    const before = member.initialCa
    settleYouth(game, NOW + DAY_MS)
    expect(member.growth[0].minutes).toBe(90)
    expect(member.growth[0].matchFactor).toBeCloseTo(match.factor)
    expect(youthCA(member.player)).toBeGreaterThan(before)
    expect(recordYouthMatch(game, first)).toBe(false)
  })
  it('短出场不会拿满奖励；差表现不扣属性；后卫门将能从本职表现获益', () => {
    const game = fixture()
    recordYouthMatch(game, record(game, NOW + 1000, 5, 10))
    expect(youthMatchFactor(game.youth!, game.youth!.members[0].player.id, NOW, NOW + DAY_MS).factor).toBeCloseTo(1 + 0.5 * 5 / 90)
    const stats = { minutes: 90, rating: 6.5, tackles: 5, interceptions: 5, saves: 5 } as PlayerMatchStats
    expect(youthPerformanceBonus(stats, 'CB')).toBeGreaterThan(youthPerformanceBonus(stats, 'ST'))
    expect(youthPerformanceBonus(stats, 'GK')).toBeGreaterThan(youthPerformanceBonus(stats, 'ST'))
  })
  it('跨日正式比赛未公布时等待，不抢先结算无比赛加成', () => {
    const game = fixture()
    game.shared = true
    const pending = game.season.fixtures.find(f => f.isPlayer)!
    pending.played = false; pending.kickoffAt = NOW + 1000
    settleYouth(game, NOW + DAY_MS)
    expect(game.youth!.members[0].growth).toHaveLength(0)
    recordYouthMatch(game, record(game, NOW + 1000))
    pending.played = true
    settleYouth(game, NOW + DAY_MS)
    expect(game.youth!.members[0].growth[0].minutes).toBe(90)
  })
  it('离线快进保持随机结果不变，不重新抽取成长档位', () => {
    const shifted = fixture(), normal = fixture()
    shiftYouthClock(shifted, DAY_MS)
    settleYouth(shifted, NOW)
    settleYouth(normal, NOW + DAY_MS)
    expect(shifted.youth!.members.map(m => m.player.attrs)).toEqual(normal.youth!.members.map(m => m.player.attrs))
  })
})

describe('征召、提拔、保护与服务器权威', () => {
  it('征召保留成长，返回不重置体能伤停，提前提拔保留原定基础 CA 目标并继续成长，同时开放培养', () => {
    const game = fixture(), member = game.youth!.members[1], id = member.player.id
    const originalCeiling = member.ceiling
    const originalEndsAt = member.endsAt
    const rosterSize = game.roster.length
    expect(applyYouthAction(game, { action: 'call_up', playerId: id }, NOW).ok).toBe(true)
    const player = game.roster.find(p => p.id === id)!
    player.condition = 33
    game.injuries = { [id]: NOW + DAY_MS }
    expect(startTraining(game, id, 123, [], 0, false).ok).toBe(false)
    expect(equipCard(game, id, null).ok).toBe(false)
    expect(listPlayer(game, id, 100).ok).toBe(false)
    expect(releasePlayer(game, id).ok).toBe(false)
    expect(applyYouthAction(game, { action: 'return', playerId: id }, NOW).ok).toBe(true)
    expect(member.player.condition).toBe(33)
    expect(game.injuries[id]).toBe(NOW + DAY_MS)
    expect(game.roster.length).toBe(rosterSize)
    expect(applyYouthAction(game, { action: 'call_up', playerId: id }, NOW).ok).toBe(true)
    settleYouth(game, NOW + DAY_MS)
    expect(youthCA(youthPlayer(game, member))).toBeGreaterThan(member.initialCa)
    expect(applyYouthAction(game, { action: 'promote', playerId: id }, NOW + DAY_MS).ok).toBe(true)
    expect(game.youth!.members.some(m => m.player.id === id)).toBe(false)
    expect(player.youthOrigin?.development).toMatchObject({
      targetCa: originalCeiling,
      endsAt: originalEndsAt,
    })
    const baseCaAtPromote = youthCA(player)
    expect(player.pa).toBeGreaterThan(originalCeiling * 2) // pa 是 1500 标尺，远高于青训基础上限
    settleYouth(game, NOW + 4 * DAY_MS)
    expect(youthCA(player)).toBeGreaterThan(baseCaAtPromote)
    expect(youthCA(player)).toBeLessThanOrEqual(originalCeiling + 1e-6)
    expect(player.attrs).toEqual(player.baseAttrs)
    settleYouth(game, originalEndsAt + 10 * DAY_MS)
    const graduatedCa = youthCA(player)
    expect(graduatedCa).toBeLessThanOrEqual(originalCeiling + 1e-6)
    settleYouth(game, originalEndsAt + 20 * DAY_MS)
    expect(youthCA(player)).toBeCloseTo(graduatedCa, 8)
    expect(player.youthOrigin?.promotedAt).toBe(NOW + DAY_MS)
    expect(player.youthOrigin?.transferAfter).toBe(NOW + DAY_MS + YOUTH_WEEK_MS)
    expect(startTraining(game, id, 123, [], 0, false).ok).toBe(true)
    expect(game.training[id].candidate.baseAttrs).toEqual(player.baseAttrs)
  })

  it('已装备培养卡的提前提拔青训：基础属性继续成长、不倒扣或突破卡上限，后续培养从新基础起步', () => {
    const game = fixture()
    const member = game.youth!.members[2]
    const id = member.player.id
    const originalCeiling = member.ceiling
    member.endsAt = NOW + 10 * DAY_MS
    expect(applyYouthAction(game, { action: 'promote', playerId: id }, NOW).ok).toBe(true)
    const player = game.roster.find(p => p.id === id)!
    const trainedAttrs = { ...player.baseAttrs }
    trainedAttrs.speed = Math.min(player.ceilings.speed, 1180)
    trainedAttrs.passing = Math.min(player.ceilings.passing, 1150)
    player.equippedCardId = 'card-early-promo'
    player.version = 1
    player.attrs = { ...trainedAttrs }
    game.cards = [...(game.cards ?? []), {
      id: 'card-early-promo',
      playerId: id,
      playerName: player.name,
      serial: 1,
      routeId: null,
      createdAt: NOW,
      attrs: { ...trainedAttrs },
      positions: { ...player.positions },
      personality: { ...player.personality },
      skills: [],
      version: 1,
    }]

    const baseBefore = youthCA(player)
    settleYouth(game, NOW + 6 * DAY_MS)
    expect(youthCA(player)).toBeGreaterThan(baseBefore)
    expect(youthCA(player)).toBeLessThanOrEqual(originalCeiling + 1e-6)
    // 现有已装备球员卡保持原样，不因基础成长倒扣也不突破个人上限
    expect(player.attrs).toEqual(trainedAttrs)
    expect(game.cards!.find(c => c.id === 'card-early-promo')!.attrs).toEqual(trainedAttrs)
    // 重新开练时从已成长的新 baseAttrs 起步
    expect(startTraining(game, id, 456, [], 0, false).ok).toBe(true)
    expect(youthCA(game.training[id].candidate)).toBeCloseTo(youthCA(player), 6)
  })

  it('旧存档已提拔青训（丢失青训营记录）可按原始种子准确找回原定目标并补齐成长，绝不用 1500 标尺 player.pa', () => {
    const game = fixture()
    // 1. 初始 6 人中的球员在旧版本中提前提拔：删除 development 模拟旧存档
    const member = game.youth!.members[3]
    const expectedCeiling = member.ceiling
    const expectedEndsAt = member.endsAt
    const expectedSpeed = member.speed
    const id = member.player.id
    expect(applyYouthAction(game, { action: 'promote', playerId: id }, NOW).ok).toBe(true)
    const promoted = game.roster.find(p => p.id === id)!
    const caBefore = youthCA(promoted)
    expect(promoted.pa).toBeGreaterThan(expectedCeiling + 150)
    delete promoted.youthOrigin!.development

    // 2. 再测一次每周期招募并刷新后的旧档恢复
    settleYouth(game, NOW + YOUTH_WEEK_MS)
    game.youthRefreshTickets = 1
    expect(applyYouthAction(game, { action: 'refresh_intake' }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    const refreshedCand = game.youth!.intake.candidates[0]
    const refreshedCeiling = refreshedCand.ceiling
    expect(applyYouthAction(game, { action: 'sign', playerId: refreshedCand.player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    expect(applyYouthAction(game, { action: 'promote', playerId: refreshedCand.player.id }, NOW + YOUTH_WEEK_MS).ok).toBe(true)
    const refreshedPromoted = game.roster.find(p => p.id === refreshedCand.player.id)!
    delete refreshedPromoted.youthOrigin!.development

    // 3. 再测 S4 补偿青训旧档恢复（原定目标 268）
    const s4Game = fixture()
    s4Game.shared = true
    s4Game.season.index = 4
    settleYouth(s4Game, NOW)
    const s4Cand = s4Game.youth!.intake.candidates.find(c => c.compensationId === S4_YOUTH_COMPENSATION_ID)!
    expect(applyYouthAction(s4Game, { action: 'sign', playerId: s4Cand.player.id }, NOW).ok).toBe(true)
    expect(applyYouthAction(s4Game, { action: 'promote', playerId: s4Cand.player.id }, NOW).ok).toBe(true)
    const s4Promoted = s4Game.roster.find(p => p.id === s4Cand.player.id)!
    delete s4Promoted.youthOrigin!.development
    expect(recoverLegacyPromotedYouthDevelopment(s4Promoted, [s4Game], { season: s4Game.season, seed: s4Game.seed, now: NOW })).toBe(true)
    expect(s4Promoted.youthOrigin!.development?.targetCa).toBe(268)

    // 触发结算：准确恢复原定目标（精确到小数）、补齐错过天数的成长且绝不超过 targetCa
    settleYouth(game, expectedEndsAt + DAY_MS)
    expect(promoted.youthOrigin!.development?.targetCa).toBeCloseTo(expectedCeiling, 8)
    expect(promoted.youthOrigin!.development?.speed).toBeCloseTo(expectedSpeed, 8)
    expect(promoted.youthOrigin!.development?.endsAt).toBe(expectedEndsAt)
    expect(youthCA(promoted)).toBeGreaterThan(caBefore)
    expect(youthCA(promoted)).toBeLessThanOrEqual(expectedCeiling + 1e-6)
    expect(youthCA(promoted)).toBeLessThan(300) // 绝不会被 player.pa (~1200) 拉爆
    expect(refreshedPromoted.youthOrigin!.development?.targetCa).toBeCloseTo(refreshedCeiling, 8)
    expect(youthCA(refreshedPromoted)).toBeLessThanOrEqual(refreshedCeiling + 1e-6)
    // 对外公开视图不暴露内部 development 数值
    expect(publicYouthOrigin(promoted.youthOrigin)).not.toHaveProperty('development')

    // 4. 找不到原始账号的孤儿旧档：绝不用 player.pa，仅保守给 190 最低毕业线；>=190 的不再虚增
    const orphanEarly = structuredClone(promoted)
    orphanEarly.id = 'academy-99999999-initial-0-zzzz'
    scaleYouthAttributes(orphanEarly, 110)
    orphanEarly.age = 16
    orphanEarly.pa = 1250
    orphanEarly.youthOrigin = { club: '已注销球队', enrolledAt: NOW, promotedAt: NOW, transferAfter: NOW + YOUTH_WEEK_MS }
    expect(recoverLegacyPromotedYouthDevelopment(orphanEarly, [game], { season: game.season, seed: game.seed, now: NOW })).toBe(true)
    expect(orphanEarly.youthOrigin.development?.targetCa).toBe(YOUTH_TIERS.ordinary.min)

    const orphanGraduated = structuredClone(orphanEarly)
    scaleYouthAttributes(orphanGraduated, 205)
    delete orphanGraduated.youthOrigin!.development
    expect(recoverLegacyPromotedYouthDevelopment(orphanGraduated, [game], { season: game.season, seed: game.seed, now: NOW })).toBe(true)
    expect(orphanGraduated.youthOrigin!.development?.targetCa).toBeCloseTo(205, 5)
    expect(orphanGraduated.youthOrigin!.development?.endsAt).toBe(NOW)
  })

  it('AI 买下或租入的提前提拔青训（含 signings 与已练卡共存）能持续按原定目标成长，且不会被冗员清理误裁', () => {
    const game = fixture()
    const member = game.youth!.members[4]
    const originalCeiling = member.ceiling
    const id = member.player.id
    member.endsAt = NOW + 14 * DAY_MS
    expect(applyYouthAction(game, { action: 'promote', playerId: id }, NOW).ok).toBe(true)
    const promoted = game.roster.find(p => p.id === id)!
    const baseAtSale = youthCA(promoted)

    // 卖给同区 AI 俱乐部
    const buyerTeam = game.aiTeams[0]
    const buyerClub = game.world!.clubs.find(c => c.id === buyerTeam.id)!
    const buyerState = game.aiClubs![buyerTeam.id]!
    buyerState.economy.academy = 20
    buyerTeam.players = buyerTeam.players.slice(0, 22)
    game.roster = game.roster.filter(p => p.id !== id)
    joinAIClub(
      { id: buyerClub.id, name: buyerClub.name, tier: buyerClub.tier, team: buyerTeam, state: buyerState },
      promoted,
      50_000,
      game.season.index,
      game.world,
    )

    // 验证 AI 不会因当前基础 CA 低就把高潜力新援当最弱冗员裁掉
    buyerTeam.players = [...buyerTeam.players]
    const aiOwned = buyerTeam.players.find(p => p.id === id)!
    expect(aiOwned.youthOrigin?.development?.targetCa).toBeCloseTo(originalCeiling, 8)

    // 时间推进 5 天：AI 买下的青训通过 settleYouth / runAIClubs 正常成长，且 signings 账本同步更新
    settleYouth(game, NOW + 5 * DAY_MS)
    const caAfter5d = youthCA(aiOwned)
    expect(caAfter5d).toBeGreaterThan(baseAtSale)
    expect(caAfter5d).toBeLessThanOrEqual(originalCeiling + 1e-6)
    expect(caOf(aiOwned.attrs, aiOwned.positions.GK > 0)).toBeCloseTo(caAfter5d, 5)
    const signingCopy = buyerState.signings.find(s => s.id === id)!
    expect(youthCA(signingCopy)).toBeCloseTo(caAfter5d, 5)

    // AI 随后练出一张强卡装备在身上：继续推进时间时基础 CA 照样成长，但不覆盖 AI 已练好的强卡
    aiOwned.attrs = { ...aiOwned.baseAttrs, speed: 1100, dribbling: 1100, passing: 1050 }
    const trainedCa = caOf(aiOwned.attrs, aiOwned.positions.GK > 0)
    runAIClubs(game, 2, NOW + 10 * DAY_MS)
    expect(youthCA(aiOwned)).toBeGreaterThan(caAfter5d)
    expect(youthCA(aiOwned)).toBeLessThanOrEqual(originalCeiling + 1e-6)
    expect(caOf(aiOwned.attrs, aiOwned.positions.GK > 0)).toBeGreaterThanOrEqual(trainedCa - 1)

    // 离线时钟快进也会同步推进 AI 队内已提拔青训的时间锚点
    const beforeShiftEnds = aiOwned.youthOrigin!.development!.endsAt
    shiftYouthClock(game, DAY_MS)
    expect(aiOwned.youthOrigin!.development!.endsAt).toBe(beforeShiftEnds - DAY_MS)

    // 外租给 AI 俱乐部的提拔青训同样会在 AI 队内继续成长
    const loanMember = game.youth!.members[0]
    const loanId = loanMember.player.id
    const loanCeiling = loanMember.ceiling
    loanMember.endsAt = NOW + 20 * DAY_MS
    expect(applyYouthAction(game, { action: 'promote', playerId: loanId }, NOW).ok).toBe(true)
    const loanPlayer = game.roster.find(p => p.id === loanId)!
    loanPlayer.youthOrigin!.transferAfter = NOW - 1
    const loanBefore = youthCA(loanPlayer)
    const loanClub = game.aiTeams[1]
    const loanState = game.aiClubs![loanClub.id]!
    loanClub.players = loanClub.players.slice(0, 22)
    const loanOut = offerLoanOutToAI({
      game,
      playerId: loanId,
      clubs: [{ id: loanClub.id, name: loanClub.name, tier: 'division2', team: loanClub, state: loanState }],
      now: NOW + 10 * DAY_MS,
    })
    expect(loanOut.ok).toBe(true)
    const loanedCopy = loanClub.players.find(p => p.id === loanId)!
    settleAIYouthGrowth(game, NOW + 16 * DAY_MS)
    expect(youthCA(loanedCopy)).toBeGreaterThan(loanBefore)
    expect(youthCA(loanedCopy)).toBeLessThanOrEqual(loanCeiling + 1e-6)
    expect(releaseDepthSurplus(buyerTeam, buyerState, buyerClub, game.freeStars, game.season.index, 3)?.id).not.toBe(id)
  })
  it('正式提拔后可以立即解约，但一周内仍不能挂牌', () => {
    const previous = fixture(), id = previous.youth!.members[1].player.id
    expect(applyYouthAction(previous, { action: 'promote', playerId: id }, NOW).ok).toBe(true)
    const player = previous.roster.find(p => p.id === id)!
    expect(player.youthOrigin?.transferAfter).toBe(NOW + YOUTH_WEEK_MS)

    const released = structuredClone(previous)
    expect(releasePlayer(released, id).ok).toBe(true)
    expect(released.roster.some(p => p.id === id)).toBe(false)
    const freeAgent = released.freeStars.find(p => p.id === id)!
    expect(freeAgent.contract).toBeUndefined()
    expect(freeAgent.releasedToMarket).toBe(true)

    const listed = structuredClone(released)
    listed.freeStars = listed.freeStars.filter(p => p.id !== id)
    listed.market = { listings: [{ player: structuredClone(player), price: 100, listedRound: 1 }], lastSettledRound: 0 }
    expect(preserveYouthState(previous, listed, NOW)).toContain('不能挂牌')
    expect(preserveYouthState(previous, released, NOW)).toBeNull()
    expect(released.freeStars.find(p => p.id === id)?.youthOrigin).toEqual(player.youthOrigin)
  })
  it('阵容锁定、比赛中和一线队人数上限均不能绕过', () => {
    const game = fixture(), id = game.youth!.members[0].player.id
    expect(applyYouthAction(game, { action: 'call_up', playerId: id }, NOW, true).ok).toBe(false)
    while (game.roster.length < SQUAD_LIMIT) game.roster.push({ ...structuredClone(game.roster[0]), id: `filler-${game.roster.length}` })
    expect(applyYouthAction(game, { action: 'call_up', playerId: id }, NOW).ok).toBe(false)
    expect(applyYouthAction(game, { action: 'promote', playerId: id }, NOW).ok).toBe(false)
  })
  it('普通保存不能改青年上限、基础、出身、征召名单、生成假卡或重领初始苗子', () => {
    const previous = fixture(), id = previous.youth!.members[0].player.id
    expect(applyYouthAction(previous, { action: 'call_up', playerId: id }, NOW).ok).toBe(true)
    const incoming = structuredClone(previous)
    incoming.youth!.members[0].ceiling = 9999
    const changed = incoming.roster.find(p => p.id === id)!
    changed.attrs.passing = 9999
    changed.baseAttrs.passing = 9999
    delete changed.youthOrigin
    expect(preserveYouthState(previous, incoming, NOW)).toBeNull()
    expect(incoming.youth).toEqual(previous.youth)
    expect(incoming.roster.find(p => p.id === id)).toEqual(previous.roster.find(p => p.id === id))
    const dropped = structuredClone(previous)
    dropped.roster = dropped.roster.filter(p => p.id !== id)
    expect(preserveYouthState(previous, dropped, NOW)).not.toBeNull()
    const minted = structuredClone(previous)
    minted.roster.push(structuredClone(previous.youth!.members[1].player))
    expect(preserveYouthState(previous, minted, NOW)).not.toBeNull()
    const cards = structuredClone(previous)
    cards.cards = [{ playerId: id } as any]
    expect(preserveYouthState(previous, cards, NOW)).not.toBeNull()
    const oldClient = structuredClone(previous)
    delete oldClient.youth
    expect(preserveYouthState(previous, oldClient, NOW)).toBeNull()
    expect(oldClient.youth).toEqual(previous.youth)
  })
})
