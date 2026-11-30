import { describe, expect, it } from 'vitest'
import { assistantEntityCards, type AssistantPublicClub } from '../server/chat-assistant-entities.ts'
import { FAQ_REFUSAL } from '../server/chat-assistant-faq.ts'
import { CHAT_ASSISTANT_ID } from '../src/game/chat-mentions.ts'
import { isValidChatMessage, type ChatPublicEntityCard } from '../src/game/chat.ts'
import { createInitialGame } from '../src/game/state.ts'

function fixture() {
  const game = createInitialGame(902)
  const [first, second, third] = game.roster
  first.name = '林天'
  second.name = '林天'
  third.name = '朱明'
  const clubs: AssistantPublicClub[] = [
    { id: 'club-a', name: '蓝月队', color: '#123456', tier: 'champions', players: [first, third] },
    { id: 'club-b', name: '北星队', color: '#abcdef', tier: 'division1', players: [second] },
  ]
  return { clubs, first, second, third }
}

describe('小助手公开球员与球队名片', () => {
  it('根据已审核回答匹配公开实体，并只输出公开字段', () => {
    const { clubs, first } = fixture()
    const result = assistantEntityCards('林天（蓝月队）是第一，CA 900。[[club:club-a|蓝月队名单]]', clubs, () => 900)
    expect(result).toEqual([
      expect.objectContaining({ kind: 'player', playerId: first.id, name: '林天', clubId: 'club-a', clubName: '蓝月队', ca: 900 }),
      expect.objectContaining({ kind: 'club', clubId: 'club-a', name: '蓝月队', tier: 'champions' }),
    ])
    expect(JSON.stringify(result)).not.toMatch(/condition|energy|injury|pa|ceilings|password|accountId/)
  })

  it('拒绝同名歧义、子串误命中、通用词和无数据回答', () => {
    const { clubs, third } = fixture()
    expect(assistantEntityCards('林天实力很强。', clubs, () => 900)).toEqual([])
    expect(assistantEntityCards('朱明（蓝月队）很强。', clubs, () => 800)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'player', playerId: third.id })]))
    expect(assistantEntityCards('暂未查到朱明和蓝月队的记录。', clubs, () => 800)).toEqual([])
    expect(assistantEntityCards(FAQ_REFUSAL, clubs, () => 800)).toEqual([])
    const alias = structuredClone(third)
    alias.name = '林天明'
    clubs[0].players = [clubs[0].players[0], alias]
    expect(assistantEntityCards('林天明本赛季表现出色。', clubs, () => 800)).toEqual([expect.objectContaining({ kind: 'player', name: '林天明' })])
    const generic = structuredClone(third)
    generic.name = '球员'
    clubs[0].players = [generic]
    clubs[0].name = '联赛'
    expect(assistantEntityCards('公开联赛球员名单可以在世界页查看。', clubs, () => 800)).toEqual([])
    expect(assistantEntityCards('冠军是联赛。[[club:club-a|联赛名单]]', clubs, () => 800)).toEqual([expect.objectContaining({ kind: 'club', clubId: 'club-a' })])
    generic.name = '蓝月队'
    clubs[0].name = '蓝月队'
    expect(assistantEntityCards('蓝月队状态不错。', clubs, () => 800)).toEqual([])
    expect(assistantEntityCards('蓝月队拿了冠军。[[club:club-a|蓝月队名单]]', clubs, () => 800)).toEqual([expect.objectContaining({ kind: 'club', clubId: 'club-a' })])
  })

  it('同名球队仅信服务器生成的球队链接；多人回答至多六张卡', () => {
    const { clubs } = fixture()
    clubs[1].name = clubs[0].name
    expect(assistantEntityCards('蓝月队获得冠军', clubs, () => 900)).toEqual([])
    expect(assistantEntityCards('蓝月队获得冠军 [[club:club-b|蓝月队名单]]', clubs, () => 900)).toEqual([expect.objectContaining({ kind: 'club', clubId: 'club-b' })])
    const roster = createInitialGame(904).roster.slice(0, 8)
    roster.forEach((player, i) => { player.name = `球员X${i}` })
    const many: AssistantPublicClub[] = roster.map((player, i) => ({ id: `club-${i}`, name: `队伍X${i}`, color: '#abcdef', tier: 'division2', players: [player] }))
    const text = roster.map((player, i) => `${player.name}（队伍X${i}）`).join('、')
    const result = assistantEntityCards(text, many, () => 900)
    expect(result.filter(card => card.kind === 'player')).toHaveLength(3)
    expect(result.filter(card => card.kind === 'club')).toHaveLength(3)
  })

  it('仅接受官方消息中的合法名片，旧消息无需名片也可读取', () => {
    const { clubs } = fixture()
    const cards = assistantEntityCards('朱明（蓝月队）', clubs, () => 800)
    const msg = { id: 'm1', accountId: CHAT_ASSISTANT_ID, username: '小助手', clubId: '', clubName: '小助手', clubColor: '#2684c7', text: '回答', at: 1 }
    expect(isValidChatMessage(msg)).toBe(true)
    expect(isValidChatMessage({ ...msg, entityCards: cards })).toBe(true)
    expect(isValidChatMessage({ ...msg, accountId: 'player', entityCards: cards })).toBe(false)
    expect(isValidChatMessage({ ...msg, entityCards: Array(7).fill(cards[0]) })).toBe(false)
    expect(isValidChatMessage({ ...msg, entityCards: [{ kind: 'player', name: '坏数据' }] })).toBe(false)
    const invalid: ChatPublicEntityCard = { ...cards[0] } as ChatPublicEntityCard
    if (invalid.kind === 'player') invalid.ca = NaN
    expect(isValidChatMessage({ ...msg, entityCards: [invalid] })).toBe(false)
  })
})
