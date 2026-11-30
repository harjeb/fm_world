import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame, loadGame, saveGame } from '../src/game/state.ts'
import { addTrainedCard, equipCard } from '../src/game/cards.ts'
import { createTrainingSession, resolveTrainingEvent } from '../src/game/training.ts'
import { bookEvents, canUseBookOnPlayer, grantBookSkill, grantTrainingSkill } from '../src/game/legend-learning.ts'
import { canLearnSkill, RECOVERY_AUXILIARY_SKILLS, skillCategory } from '../src/game/data/skills.ts'
import { caOf } from '../src/game/ca.ts'
import { toMatchPlayer } from '../src/game/match/team.ts'
import { MotionRatings } from '../src/game/pes/ability.ts'
import type { RatingsState } from '../src/game/match/ratings.ts'
import { buildChatSharedBook, buildChatSharedCard } from '../src/game/chat.ts'
import { skillGroups } from '../src/ui/components.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import type { LegendBook, SkillId, TrainingSkillChoice } from '../src/game/types.ts'

const oldUi = { ...ui }
afterEach(() => { vi.unstubAllGlobals(); setGame(originalGame); Object.assign(ui, oldUi) })

const oldSkills: SkillId[] = ['through_ball', 'safe_pass', 'lg_marathon', 'lg_goal_second_wind', 'sh_aux_comeback', 'injury_prevention']
const oldTiers = { through_ball: 'silver', safe_pass: 'gold', lg_marathon: 'rainbow', lg_goal_second_wind: 'gold', sh_aux_comeback: 'gold', injury_prevention: 'silver' } as const

function prepared(seed = 1001) {
  const game = createInitialGame(seed)
  const player = game.roster.find(p => p.positions.GK === 0)!
  const session = createTrainingSession(player, seed + 1)
  session.candidate.skills = [...oldSkills]
  session.candidate.skillTiers = { ...oldTiers }
  return { game, player, session }
}

describe('恢复与省力技能改为辅助技能', () => {
  it('按明确白名单分类，保留普通主技能、含进攻性压迫的技能以及其他辅助技能', () => {
    expect(RECOVERY_AUXILIARY_SKILLS).toHaveLength(15)
    for (const id of RECOVERY_AUXILIARY_SKILLS) expect(skillCategory(id), id).toBe('auxiliary')
    for (const id of ['lg_goal_second_wind', 'lg_iron_constitution', 'lg_recovery_pro', 'lg_marathon', 'lg_stamina_regen'] as SkillId[]) expect(skillCategory(id)).toBe('auxiliary')
    for (const id of ['lg_press_machine', 'lg_drill_master', 'lg_peak_engine', 'iron_lung', 'lg_chip'] as SkillId[]) expect(skillCategory(id)).toBe('main')
    expect(skillCategory('injury_prevention')).toBe('auxiliary')
    expect(skillCategory('sh_aux_comeback')).toBe('auxiliary')
  })

  it('已有球员卡、等级、属性和 CA 不改写，离线保存与装备后全部技能保留并按辅助分组', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) })
    const { game, player, session } = prepared()
    const card = addTrainedCard(game, session)
    const cardSnapshot = structuredClone(card)
    const oldCa = caOf(card.attrs, false)
    expect(equipCard(game, player.id, card.id)).toMatchObject({ ok: true })
    expect(player.skills).toEqual(oldSkills)
    expect(player.skillTiers).toEqual(oldTiers)
    expect(caOf(player.attrs, false)).toBe(oldCa)
    expect(skillGroups(player)).toContain('辅助技能 4/2')
    expect(skillGroups(player)).toContain('原有技能全部保留')
    expect(canLearnSkill(player.skills, 'lg_second_win')).toBe(false)
    expect(canLearnSkill(player.skills, 'box_hunter')).toBe(true)
    const matchPlayer = toMatchPlayer(player, 'home', 'st_finisher', 'slot', 'ST')
    expect(matchPlayer.skills).toEqual(oldSkills)
    expect(matchPlayer.skillTiers).toEqual(oldTiers)
    saveGame(game)
    const restored = loadGame()!
    const restoredCard = restored.cards!.find(item => item.id === card.id)!
    expect(restoredCard).toEqual(cardSnapshot)
    expect(equipCard(restored, player.id, null).ok).toBe(true)
    expect(equipCard(restored, player.id, card.id).ok).toBe(true)
    const equipped = restored.roster.find(p => p.id === player.id)!
    expect(equipped.skills).toEqual(oldSkills)
    expect(equipped.skillTiers).toEqual(oldTiers)
    expect(caOf(equipped.attrs, false)).toBe(oldCa)
    expect(buildChatSharedCard(restored, card.id)?.skills).toEqual(oldSkills)
  })

  it('已超额卡上的辅助技能进入比赛后依然生效', () => {
    const { game, player, session } = prepared(1005)
    const card = addTrainedCard(game, session)
    expect(equipCard(game, player.id, card.id).ok).toBe(true)
    const matchPlayer = toMatchPlayer(player, 'home', 'st_finisher', 'slot', 'ST')
    const tactics = game.lineup.tactics
    const team = (side: 'home' | 'away') => ({ side, id: side, name: side, color: '#000000', accent: '#ffffff', formationId: '4-3-3' as const, tactics, players: [], bench: [], subsUsed: 0 })
    const state: RatingsState = { seed: 42, step: 10, clock: 1200, score: { home: 0, away: 0 }, teams: [team('home'), team('away')] }
    const ratings = new MotionRatings(() => state, () => 5400)
    const withoutMarathon = { ...matchPlayer, skills: matchPlayer.skills.filter(id => id !== 'lg_marathon') }
    expect(ratings.abilities(matchPlayer).stamina).toBeGreaterThan(ratings.abilities(withoutMarathon).stamina)
  })

  it('辅助槽过满时可原子地同类替换；失败不删除技能，成功不增加超额数量', () => {
    const { session } = prepared(1002)
    const choice: TrainingSkillChoice = { source: 'book', id: 'lg_second_win', tier: 'gold' }
    const before = structuredClone(session.candidate)
    expect(grantTrainingSkill(session, choice, 'gold', 'safe_pass').ok).toBe(false)
    expect(session.candidate).toEqual(before)
    expect(grantBookSkill(session, { id: 'lg_second_win', tier: 'gold' }, 'safe_pass').ok).toBe(false)
    expect(session.candidate).toEqual(before)
    expect(canUseBookOnPlayer(session.candidate, { id: 'lg_second_win', tier: 'gold' }).reason).toContain('4/2')
    expect(grantTrainingSkill(session, choice, 'gold', 'lg_marathon')).toEqual({ ok: true })
    expect(session.candidate.skills.filter(id => skillCategory(id) === 'auxiliary')).toHaveLength(4)
    expect(session.candidate.skills).not.toContain('lg_marathon')
    expect(session.candidate.skills).toContain('lg_second_win')
    expect(session.candidate.skillTiers?.lg_marathon).toBeUndefined()
    expect(session.candidate.skillTiers?.lg_second_win).toBe('gold')
    expect(canLearnSkill(session.candidate.skills, 'lg_halftime_recovery')).toBe(false)
  })

  it('跨更新的旧版单书待处理事件即使辅助槽已满仍可收起，保留所有旧技能继续培养', () => {
    const { session } = prepared(1003)
    const book: LegendBook = { id: 'lg_second_win', tier: 'gold' }
    session.books = [book]
    session.action = 11
    session.pendingEventId = 'book-lg_second_win-gold'
    const before = [...session.candidate.skills]
    const event = bookEvents(session)[0]
    expect(event.options.map(option => option.id)).toEqual(['put_away'])
    expect(resolveTrainingEvent(session, 'put_away').ok).toBe(true)
    expect(session.pendingEventId).toBeNull()
    expect(session.candidate.skills).toEqual(before)
    expect(session.books).toEqual([book])
  })

  it('库存球员卡和已拥有技能书同步显示辅助分类，新分享技能书也使用新分类', async () => {
    vi.stubGlobal('document', { addEventListener: vi.fn() })
    const { renderInventory } = await import('../src/ui/screens/inventory.ts')
    const { game, session } = prepared(1004)
    const card = addTrainedCard(game, session)
    game.legendBooks = [{ id: 'lg_marathon', tier: 'rainbow' }, { id: 'lg_chip', tier: 'gold' }]
    setGame(game)
    Object.assign(ui, { inventoryTab: 'cards', inventoryPos: 'ALL', inventorySearch: '', cardDeleteId: null })
    const cardsHtml = renderInventory()
    expect(cardsHtml).toContain('辅助技能')
    expect(cardsHtml).toContain('马拉松')
    Object.assign(ui, { inventoryTab: 'books', inventoryBookCat: 'auxiliary', inventoryBookTier: 'ALL', inventoryBookSearch: '' })
    const booksHtml = renderInventory()
    expect(booksHtml).toContain('data-book-id="lg_marathon"')
    expect(booksHtml).not.toContain('data-book-id="lg_chip"')
    expect(buildChatSharedBook(game, 'lg_marathon', 'rainbow')).toMatchObject({ category: 'auxiliary' })
    expect(buildChatSharedCard(game, card.id)?.skills).toEqual(oldSkills)
  })
})
