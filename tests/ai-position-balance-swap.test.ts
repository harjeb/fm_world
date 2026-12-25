import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { analyzeAIDepth, analyzeAINaturalDepth, analyzeAIPositionBalance } from '../src/game/ai-depth.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates } from '../src/game/ai-recruitment.ts'
import { aiSwapRound, generateAIOffers, respondToOffer, type MarketClub } from '../src/game/transfers.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { caOf } from '../src/game/ca.ts'
import type { AIClubState, AITeam, DetailedPosition, Player } from '../src/game/types.ts'

function makePlayer(id: string, name: string, mainPos: DetailedPosition, mainAttr: number, opts?: { cmMakeshift?: number }): Player {
  const isGk = mainPos === 'GK'
  const sec = Math.max(5, Math.min(18, mainAttr / 75))
  const attrs = {
    passing: mainAttr,
    firstTouch: sec,
    dribbling: isGk ? 200 : mainAttr,
    shooting: isGk ? 150 : mainAttr,
    tackling: isGk ? 150 : mainAttr,
    heading: sec,
    vision: sec,
    decisions: sec,
    offBall: sec,
    defPos: sec,
    anticipation: sec,
    composure: sec,
    teamwork: sec,
    acceleration: isGk ? 250 : mainAttr,
    speed: isGk ? 250 : mainAttr,
    agility: sec,
    strength: mainAttr,
    endurance: sec,
    reflexes: isGk ? mainAttr : 0,
    handling: isGk ? mainAttr : 0,
    rushing: isGk ? mainAttr : 0,
    oneOnOne: isGk ? mainAttr : 0,
  }
  const detailedPositions: Record<DetailedPosition, number> = {
    GK: isGk ? 98 : 0,
    LB: mainPos === 'LB' ? 96 : mainPos === 'LWF' ? 66 : isGk ? 0 : 45,
    CB: mainPos === 'CB' ? 96 : isGk ? 0 : 45,
    RB: mainPos === 'RB' ? 96 : mainPos === 'RWF' ? 66 : isGk ? 0 : 45,
    DMF: mainPos === 'DMF' ? 96 : isGk ? 0 : (opts?.cmMakeshift ?? 45),
    LMF: mainPos === 'LMF' ? 96 : mainPos === 'LWF' ? 88 : isGk ? 0 : 45,
    CMF: mainPos === 'CMF' ? 96 : isGk ? 0 : (opts?.cmMakeshift ?? 45),
    RMF: mainPos === 'RMF' ? 96 : mainPos === 'RWF' ? 88 : isGk ? 0 : 45,
    AMF: mainPos === 'AMF' ? 96 : isGk ? 0 : (opts?.cmMakeshift ?? 45),
    LWF: mainPos === 'LWF' ? 96 : isGk ? 0 : 45,
    SS: mainPos === 'SS' ? 96 : isGk ? 0 : 45,
    CF: mainPos === 'CF' ? 96 : isGk ? 0 : 45,
    RWF: mainPos === 'RWF' ? 96 : isGk ? 0 : 45,
  }
  const positions = {
    GK: detailedPositions.GK,
    CB: detailedPositions.CB,
    W: Math.max(detailedPositions.LWF, detailedPositions.RWF, detailedPositions.LMF, detailedPositions.RMF, detailedPositions.LB, detailedPositions.RB),
    CM: Math.max(detailedPositions.CMF, detailedPositions.DMF, detailedPositions.AMF),
    ST: Math.max(detailedPositions.CF, detailedPositions.SS),
  }
  const isLeft = mainPos === 'LWF' || mainPos === 'LMF' || mainPos === 'LB'
  return {
    id,
    name,
    age: 24,
    nationality: 'ES',
    foot: isLeft ? 'left' : 'right',
    positions,
    basePositions: { ...positions },
    detailedPositions,
    primaryDetailedPosition: mainPos,
    positionProfile: {
      version: 2,
      primary: mainPos,
      floors: {
        [mainPos]: 96,
        ...(mainPos === 'LWF' ? { LMF: 88 } : {}),
        ...(mainPos === 'RWF' ? { RMF: 88 } : {}),
        ...(opts?.cmMakeshift ? { CMF: opts.cmMakeshift, DMF: opts.cmMakeshift } : {}),
      },
    },
    attrs,
    baseAttrs: { ...attrs },
    skills: [],
    energy: 100,
    condition: 100,
    contract: { clubId: 'ai_a', wage: 50_000, expiresSeason: 9 },
  } as Player
}

function makeAIClubState(balance: number): AIClubState {
  return {
    economy: {
      balance,
      fans: 100_000,
      lastIncomeRound: 0,
      lastRoundIncome: 0,
      facilities: { stadium: 10, training: 10, youth: 10, medical: 10, academy: 10, psychology: 10, tactics: 10, sportsLab: 10, allWeather: 10 },
    },
    progress: 0,
    cards: {},
    signings: [],
    trained: 0,
    upgrades: 0,
  }
}

function buildWingerHoardedTeam(id: string, name: string): AITeam {
  const players: Player[] = [
    makePlayer(`${id}_gk1`, `${name}门1`, 'GK', 620),
    makePlayer(`${id}_gk2`, `${name}门2`, 'GK', 580),
    makePlayer(`${id}_cb1`, `${name}中卫1`, 'CB', 640),
    makePlayer(`${id}_cb2`, `${name}中卫2`, 'CB', 630),
    makePlayer(`${id}_cb3`, `${name}中卫3`, 'CB', 620),
    makePlayer(`${id}_cb4`, `${name}中卫4`, 'CB', 610),
    makePlayer(`${id}_cb5`, `${name}中卫5`, 'CB', 600),
    makePlayer(`${id}_cb6`, `${name}中卫6`, 'CB', 590),
    // 只有 2 名正印中场（在 3-4-3 里自然深度不足 4 人）
    makePlayer(`${id}_cm1`, `${name}中场1`, 'CMF', 650),
    makePlayer(`${id}_cm2`, `${name}中场2`, 'CMF', 620),
    // 2 名正印中锋
    makePlayer(`${id}_st1`, `${name}前锋1`, 'CF', 650),
    makePlayer(`${id}_st2`, `${name}前锋2`, 'CF', 620),
    // 囤积 10 名边锋（其中前 2 人带 82 分副位置中场，模拟类似皇马那样靠副位置骗过旧深度检测、实际正印中场极缺）
    ...Array.from({ length: 10 }, (_, idx) =>
      makePlayer(`${id}_w${idx + 1}`, `${name}边锋${idx + 1}`, idx % 2 === 0 ? 'LWF' : 'RWF', 660 - idx * 8, { cmMakeshift: idx < 2 ? 82 : 66 }),
    ),
  ]
  const tactics = { attack: 'wing', passing: 'mixed', tempo: 'fast', line: 'mid', press: 'high' } as const
  const lineup = autoFillLineup(players, '3-4-3', tactics)
  return {
    id,
    name,
    short: name.slice(0, 2),
    color: '#ffffff',
    accent: '#000000',
    tier: 'champions',
    strength: 5,
    style: '两翼齐飞',
    formationId: '3-4-3',
    tactics,
    players,
    lineup,
    starPlayerIds: [],
    playerNames: players.map((p) => p.name),
  }
}

function buildMidfieldHeavyTeam(id: string, name: string): AITeam {
  const players: Player[] = [
    makePlayer(`${id}_gk1`, `${name}门1`, 'GK', 620),
    makePlayer(`${id}_gk2`, `${name}门2`, 'GK', 580),
    makePlayer(`${id}_cb1`, `${name}中卫1`, 'CB', 640),
    makePlayer(`${id}_cb2`, `${name}中卫2`, 'CB', 630),
    makePlayer(`${id}_cb3`, `${name}中卫3`, 'CB', 620),
    makePlayer(`${id}_cb4`, `${name}中卫4`, 'CB', 610),
    makePlayer(`${id}_lb1`, `${name}左卫1`, 'LB', 620),
    makePlayer(`${id}_lb2`, `${name}左卫2`, 'LB', 600),
    makePlayer(`${id}_rb1`, `${name}右卫1`, 'RB', 620),
    makePlayer(`${id}_rb2`, `${name}右卫2`, 'RB', 600),
    // 2 名正印中锋
    makePlayer(`${id}_st1`, `${name}前锋1`, 'CF', 640),
    makePlayer(`${id}_st2`, `${name}前锋2`, 'CF', 610),
    // 只剩 2 名边锋（4-3-3 急缺边锋）
    makePlayer(`${id}_w1`, `${name}边锋1`, 'LWF', 640),
    makePlayer(`${id}_w2`, `${name}边锋2`, 'RWF', 630),
    // 囤积 9 名正印中场
    ...Array.from({ length: 9 }, (_, idx) =>
      makePlayer(`${id}_cm${idx + 1}`, `${name}中场${idx + 1}`, idx % 3 === 0 ? 'DMF' : 'CMF', 660 - idx * 8),
    ),
  ]
  const tactics = { attack: 'balanced', passing: 'mixed', tempo: 'fast', line: 'mid', press: 'high' } as const
  const lineup = autoFillLineup(players, '4-3-3', tactics)
  return {
    id,
    name,
    short: name.slice(0, 2),
    color: '#112233',
    accent: '#ffaa00',
    tier: 'champions',
    strength: 5,
    style: '中场控制',
    formationId: '4-3-3',
    tactics,
    players,
    lineup,
    starPlayerIds: [],
    playerNames: players.map((p) => p.name),
  }
}

describe('AI 自然位置深度、防囤积与球员互换交易', () => {
  it('识破副位置掩盖假象：检测正印中场短板，同时阻止已囤 10 名边锋的 AI 继续买边锋', () => {
    const team = buildWingerHoardedTeam('ai_rm', '皇马测试')
    const state = makeAIClubState(30_000_000)

    // 旧二分图深度检测被带 82 分中场副位置的边锋骗过，显示 missing=0
    expect(analyzeAIDepth(team).missing).toBe(0)
    // 主位置均衡分析精准识别：边锋囤积溢出、正印中场不足
    const bal = analyzeAIPositionBalance(team, 6)
    expect(bal.hoardedBuckets).toContain('W')
    expect(bal.shortBuckets).toContain('CM')
    expect(bal.surplusPlayers.length).toBeGreaterThanOrEqual(4)
    expect(analyzeAINaturalDepth(team).missing).toBe(0)

    const ctx = aiRecruitmentContext({ team, state, season: 6, tier: 'champions', settledRound: 10, now: Date.now() })
    const candCm = makePlayer('cand_cm', '补强中场', 'CMF', 630)
    const candW = makePlayer('cand_w', '普通边锋', 'LWF', 665)
    const ranked = rankAIRecruitmentCandidates(ctx, [
      { player: candW, price: basePlayerMarketValue(candW), ca: caOf(candW.attrs, false) },
      { player: candCm, price: basePlayerMarketValue(candCm), ca: caOf(candCm.attrs, false) },
    ])
    // 边锋被防囤积拦截，自然中场按 backup 优先级入选
    expect(ranked.some((r) => r.candidate.player.id === 'cand_w')).toBe(false)
    expect(ranked.find((r) => r.candidate.player.id === 'cand_cm')?.priority).toBe('backup')
  })

  it('aiSwapRound 撮合两家互补 AI 完成「多出的边锋 换 正印中场」互换交易', () => {
    const teamA = buildWingerHoardedTeam('ai_rm', '皇马测试')
    const teamB = buildMidfieldHeavyTeam('ai_mid', '中场大户')
    const clubA: MarketClub = { id: teamA.id, name: teamA.name, tier: 'champions', team: teamA, state: makeAIClubState(20_000_000) }
    const clubB: MarketClub = { id: teamB.id, name: teamB.name, tier: 'champions', team: teamB, state: makeAIClubState(20_000_000) }

    const sizeABefore = teamA.players.length
    const sizeBBefore = teamB.players.length
    const moves = aiSwapRound({
      clubs: [clubA, clubB],
      season: 6,
      round: 10,
      now: Date.now(),
      seed: 20260425,
    })

    expect(moves.length).toBe(1)
    const move = moves[0]
    expect(teamA.players.length).toBe(sizeABefore)
    expect(teamB.players.length).toBe(sizeBBefore)
    // A 拿到了一名 B 的中场，B 拿到了一名 A 的边锋
    const receivedByA = teamA.players.find((p) => p.id === (move.clubAId === clubA.id ? move.playerFromBId : move.playerFromAId))
    const receivedByB = teamB.players.find((p) => p.id === (move.clubAId === clubA.id ? move.playerFromAId : move.playerFromBId))
    expect(receivedByA?.primaryDetailedPosition).toMatch(/^(CMF|DMF|AMF)$/)
    expect(receivedByB?.primaryDetailedPosition).toMatch(/^(LWF|RWF)$/)
  })

  it('AI 主动向真人玩家提出「冗余边锋 + 现金」互换报价求购中场，玩家接受后原子互换', () => {
    const game = createInitialGame(20260426)
    game.season.index = 6
    game.season.round = 10
    game.season.tier = 'champions'
    if (game.world) game.world.seasonIndex = 6
    // 给玩家阵容放入一名挂牌中的正印中场
    const humanCm = makePlayer('human_cm_star', '玩家中场', 'CMF', 650)
    humanCm.transferSettings = { status: 'listed', askingPrice: basePlayerMarketValue(humanCm) }
    game.roster.push(humanCm)

    const teamA = buildWingerHoardedTeam('ai_rm', '皇马测试')
    // 给冠军联赛 AI 留出正常现金（扣掉冠联安全储备后仍有预算付互换差价，且有 4+ 名冗余边锋会主动触发互换报价）
    const cmVal = basePlayerMarketValue(humanCm)
    const clubA: MarketClub = {
      id: teamA.id,
      name: teamA.name,
      tier: 'champions',
      team: teamA,
      state: makeAIClubState(8_000_000 + cmVal),
    }

    const now = Date.now()
    const offer = generateAIOffers({
      game,
      clubs: [clubA],
      season: 6,
      round: 10,
      now,
      seed: 20260426,
    })

    expect(offer).not.toBeNull()
    expect(offer!.playerId).toBe('human_cm_star')
    expect(offer!.swapPlayer).toBeDefined()
    expect(offer!.swapPlayer!.position).toMatch(/^(LWF|RWF)$/)
    const swapId = offer!.swapPlayer!.playerId
    const rosterBefore = game.roster.length
    const balBefore = game.economy!.balance

    const res = respondToOffer(game, offer!.id, true, now + 1000, clubA, 6, false, 10)
    expect(res.ok).toBe(true)
    expect(offer!.status).toBe('accepted')
    // 玩家送出中场、获得边锋，人数保持不变
    expect(game.roster.length).toBe(rosterBefore)
    expect(game.roster.some((p) => p.id === 'human_cm_star')).toBe(false)
    expect(game.roster.some((p) => p.id === swapId)).toBe(true)
    // AI 拿到中场、送出边锋
    expect(clubA.team.players.some((p) => p.id === 'human_cm_star')).toBe(true)
    expect(clubA.team.players.some((p) => p.id === swapId)).toBe(false)
    expect(game.economy!.balance).toBeGreaterThanOrEqual(balBefore)
  })
})
