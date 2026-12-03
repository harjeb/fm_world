import { describe, expect, it } from 'vitest'
import {
  CLASSIC_CUP_REWARD_BOOK,
  CLASSIC_CUP_REWARD_BOOK_ID,
  NATIONAL_BOND_ATTRS,
  NATIONAL_BOND_BASE_BONUS,
  NATIONAL_BOND_MAX_COMPATRIOTS,
  SPECIAL_BOOK_SKILLS,
} from '../src/game/data/legend-cup-skill.ts'
import { skillEffectText, skillTierNote } from '../src/game/data/skill-effects.ts'
import { SKILLS } from '../src/game/data/skills.ts'
import { awardLeagueBookDrops } from '../src/game/league-book-drops.ts'
import { bookLearnChance, canChooseTrainingBook, grantBookSkill } from '../src/game/legend-learning.ts'
import { MatchRatings, nationalBondAttrBonus } from '../src/game/match/ratings.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import type { MatchPlayerState, MatchTeamState } from '../src/game/match/types.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { createInitialGame } from '../src/game/state.ts'
import { createTrainingSession } from '../src/game/training.ts'
import type { AttrKey, Player } from '../src/game/types.ts'

function setupTeamWithCountries(countries: string[]): { team: MatchTeamState; players: MatchPlayerState[] } {
  const game = createInitialGame(505)
  const starters = game.lineup.starters
  for (let i = 0; i < starters.length; i++) {
    const p = game.roster.find(player => player.id === starters[i].playerId)!
    p.country = countries[i] ?? '挪威'
    p.skills = []
    p.skillTiers = {}
  }
  const input = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: game.clubName, color: '#111111', accent: '#ffffff' })
  const team = buildMatchTeam(input, 'home')
  return { team, players: team.players }
}

describe('02 经典国家队杯冠军唯一彩书 ·《同袍之志》', () => {
  it('正确注册技能定义、文案与 30 时段培养书学习流程，且不进入联赛随机掉书', () => {
    expect(SKILLS[CLASSIC_CUP_REWARD_BOOK_ID]).toBe(SPECIAL_BOOK_SKILLS.lg_national_bond)
    expect(SKILLS[CLASSIC_CUP_REWARD_BOOK_ID].name).toBe('同袍之志')
    expect(skillEffectText(CLASSIC_CUP_REWARD_BOOK_ID, 'rainbow')).toContain('+1.4')
    expect(skillEffectText(CLASSIC_CUP_REWARD_BOOK_ID, 'rainbow')).toContain('+7')
    expect(skillTierNote(CLASSIC_CUP_REWARD_BOOK_ID)).toContain('02 经典国家队杯冠军唯一彩书')

    const game = createInitialGame(506)
    const trainee = game.roster[0]
    trainee.skills = []
    trainee.skillTiers = {}
    trainee.attrs.teamwork = 14
    expect(canChooseTrainingBook(trainee, CLASSIC_CUP_REWARD_BOOK).ok).toBe(true)
    expect(bookLearnChance(trainee, CLASSIC_CUP_REWARD_BOOK)).toBe(1)

    game.legendBooks = [CLASSIC_CUP_REWARD_BOOK]
    const session = createTrainingSession(trainee, 506, undefined, 1, [CLASSIC_CUP_REWARD_BOOK])
    const granted = grantBookSkill(session, CLASSIC_CUP_REWARD_BOOK)
    expect(granted.ok).toBe(true)
    expect(session.candidate.skills).toContain(CLASSIC_CUP_REWARD_BOOK_ID)
    expect(session.candidate.skillTiers?.[CLASSIC_CUP_REWARD_BOOK_ID]).toBe('rainbow')

    // 即使对方全队都装了《同袍之志》，联赛掉书也绝不能掉落这本唯一彩书。
    const dropGame = createInitialGame(507)
    dropGame.legendBooks = []
    const oppPlayers: Player[] = dropGame.roster.slice(0, 11).map((player) => ({
      ...player,
      skills: [CLASSIC_CUP_REWARD_BOOK_ID],
      skillTiers: { [CLASSIC_CUP_REWARD_BOOK_ID]: 'rainbow' },
    }))
    const stats = oppPlayers.map((player) => ({
      playerId: `away:${player.id}`,
      sourceId: player.id,
      name: player.name,
      side: 'away' as const,
      number: player.number,
      minutes: 90,
      passes: 10, passesCompleted: 10, shots: 0, shotsOnTarget: 0, xg: 0, chancesCreated: 0, chancesConverted: 0, xa: 0,
      tackleAttempts: 0, saves: 0, goalsConceded: 0, xgConceded: 0, claims: 0, goals: 0, assists: 0, tackles: 0, interceptions: 0, distance: 1000, staminaLeft: 50, touches: 20,
    }))
    for (let seed = 1; seed <= 40; seed++) {
      const drops = awardLeagueBookDrops(dropGame, { players: oppPlayers, stats, seed, label: `unique-${seed}` })
      expect(drops.some(drop => drop.id === CLASSIC_CUP_REWARD_BOOK_ID)).toBe(false)
    }
    expect(dropGame.legendBooks).toEqual([])
  })

  it('场上每多 1 名同国籍队友提供 +1.4 有效属性，上限 5 层（+7），不跨国、不叠加、离场即失效', () => {
    const { team, players } = setupTeamWithCountries([
      '巴西', '巴西', '巴西', '巴西', '巴西', '巴西', '巴西', '巴西',
      '意大利', '意大利', '德国',
    ])
    // 1. 仅 1 名巴西人在场（其他 7 名巴西人暂离场）：无同国籍队友不触发
    const carrier = players[0]
    carrier.skills = [CLASSIC_CUP_REWARD_BOOK_ID]
    carrier.skillTiers = { [CLASSIC_CUP_REWARD_BOOK_ID]: 'rainbow' }
    for (let i = 1; i <= 7; i++) players[i].onPitch = false
    expect(nationalBondAttrBonus(carrier, 'passing', team)).toBe(0)

    // 2. 逐名派上巴西队友：1..5 名分别给 +1.4, +2.8, +4.2, +5.6, +7.0；超过 5 名仍封顶 +7.0
    for (let extra = 1; extra <= 7; extra++) {
      players[extra].onPitch = true
      const expected = Math.min(NATIONAL_BOND_MAX_COMPATRIOTS, extra) * NATIONAL_BOND_BASE_BONUS * 1.4
      for (const attr of NATIONAL_BOND_ATTRS) {
        expect(nationalBondAttrBonus(carrier, attr, team)).toBeCloseTo(expected, 6)
        expect(nationalBondAttrBonus(players[1], attr, team)).toBeCloseTo(expected, 6)
      }
      // 非目标属性与异国队友不吃加成
      for (const otherAttr of ['shooting', 'speed', 'tackling', 'heading'] as AttrKey[]) {
        expect(nationalBondAttrBonus(carrier, otherAttr, team)).toBe(0)
      }
      expect(nationalBondAttrBonus(players[8], 'passing', team)).toBe(0)
      expect(nationalBondAttrBonus(players[10], 'passing', team)).toBe(0)
    }

    // 3. 多名同国籍球员同时携带《同袍之志》不叠加，取最高档位
    players[1].skills = [CLASSIC_CUP_REWARD_BOOK_ID]
    players[1].skillTiers = { [CLASSIC_CUP_REWARD_BOOK_ID]: 'rainbow' }
    players[2].skills = [CLASSIC_CUP_REWARD_BOOK_ID]
    players[2].skillTiers = { [CLASSIC_CUP_REWARD_BOOK_ID]: 'silver' }
    expect(nationalBondAttrBonus(carrier, 'passing', team)).toBeCloseTo(7.0, 6)
    expect(nationalBondAttrBonus(players[3], 'composure', team)).toBeCloseTo(7.0, 6)

    // 4. 意大利携带者仅加成意大利队友（2 名意大利人同场 -> 1 层 = +1.4），互不干扰
    players[8].skills = [CLASSIC_CUP_REWARD_BOOK_ID]
    players[8].skillTiers = { [CLASSIC_CUP_REWARD_BOOK_ID]: 'rainbow' }
    expect(nationalBondAttrBonus(players[8], 'passing', team)).toBeCloseTo(1.4, 6)
    expect(nationalBondAttrBonus(players[9], 'teamwork', team)).toBeCloseTo(1.4, 6)
    expect(nationalBondAttrBonus(players[10], 'teamwork', team)).toBe(0)

    // 5. 携带者下场后，剩余同国籍仅剩银档携带者 -> 按银档（×1.0）算 +5.0；全部携带者离场 -> 归 0
    carrier.onPitch = false
    players[1].onPitch = false
    expect(nationalBondAttrBonus(players[3], 'passing', team)).toBeCloseTo(5.0, 6)
    expect(nationalBondAttrBonus(carrier, 'passing', team)).toBe(0)
    players[2].onPitch = false
    expect(nationalBondAttrBonus(players[3], 'passing', team)).toBe(0)
  })

  it('MatchRatings.eff 与 PesEngine 建队均透传 country 并生效', () => {
    const game = createInitialGame(508)
    for (let i = 0; i < game.lineup.starters.length; i++) {
      const p = game.roster.find(player => player.id === game.lineup.starters[i].playerId)!
      p.country = i < 4 ? '西班牙' : '法国'
      p.skills = []
      p.skillTiers = {}
      // 避开 100 封顶，便于直接验证精确净增量
      p.attrs.passing = 600
      p.attrs.composure = 10
    }
    const baseInput = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: game.clubName, color: '#111111', accent: '#ffffff' })
    const boostedGame = structuredClone(game)
    const lead = boostedGame.roster.find(player => player.id === boostedGame.lineup.starters[0].playerId)!
    lead.skills = [CLASSIC_CUP_REWARD_BOOK_ID]
    lead.skillTiers = { [CLASSIC_CUP_REWARD_BOOK_ID]: 'rainbow' }
    const boostedInput = teamInputFromLineup(boostedGame.roster, boostedGame.lineup, { id: 'player', name: boostedGame.clubName, color: '#111111', accent: '#ffffff' })

    const baseEngine = new PesEngine({ seed: 11, home: baseInput, away: baseInput, knockout: false, durationSeconds: 180 })
    const boostedEngine = new PesEngine({ seed: 11, home: boostedInput, away: baseInput, knockout: false, durationSeconds: 180 })
    const baseRatings = new MatchRatings(() => baseEngine.state, () => 180)
    const boostedRatings = new MatchRatings(() => boostedEngine.state, () => 180)

    const baseTeammate = baseEngine.state.teams[0].players[1]
    const boostedTeammate = boostedEngine.state.teams[0].players[1]
    const boostedFrench = boostedEngine.state.teams[0].players[5]
    const baseFrench = baseEngine.state.teams[0].players[5]

    expect(boostedTeammate.country).toBe('西班牙')
    // 4 名西班牙人同场 -> 3 层 × 1.4 = +4.2
    expect(boostedRatings.eff(boostedTeammate, 'passing') - baseRatings.eff(baseTeammate, 'passing')).toBeCloseTo(4.2, 5)
    expect(boostedRatings.eff(boostedTeammate, 'composure') - baseRatings.eff(baseTeammate, 'composure')).toBeCloseTo(4.2, 5)
    expect(boostedRatings.eff(boostedFrench, 'passing') - baseRatings.eff(baseFrench, 'passing')).toBeCloseTo(0, 5)
  })
})
