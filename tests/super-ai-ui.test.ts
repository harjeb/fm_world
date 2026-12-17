import { afterEach, describe, expect, it } from 'vitest'
import { SUPER_AI_MARK, SUPER_AI_NAME, superAiChatAccountId } from '../src/game/super-ai.ts'
import type { SpectateBroadcast, SpectateTeam } from '../src/game/spectate.ts'
import { PLAYER_TEAM_ID } from '../src/game/season.ts'
import { createOwnerlessWorld, createWorldGameFromWorld } from '../src/game/world.ts'
import { chatState, onlineState, worldClubCoaches, type ClubCoaches } from '../src/online.ts'
import { humanMark, isHumanClub, isSuperAiClub, superAiMark, superAiTag } from '../src/ui/components.ts'
import { renderChatDrawer } from '../src/ui/screens/chat.ts'
import { clubRosterPanel } from '../src/ui/club-view.ts'
import { scoutPreview } from '../src/ui/season-features.ts'
import { superAiPersonality } from '../src/game/super-ai-personality.ts'
import { createInitialGame } from '../src/game/state.ts'
import { superAiShoutBannerHtml, superAiShoutText } from '../src/ui/screens/match.ts'
import { renderSpectate, spectateCoachLabel } from '../src/ui/spectate.ts'
import { resetSpectateStore, spectateStore } from '../src/ui/spectate-store.ts'
import { game as uiGame, setGame, ui } from '../src/ui/state.ts'

const savedUi = {
  screen: ui.screen,
  chatOpen: ui.chatOpen,
  chatMentionQuery: ui.chatMentionQuery,
  chatPendingShare: ui.chatPendingShare,
}
const savedOnline: {
  status: typeof onlineState.status
  user: typeof onlineState.user
  clubCoaches: ClubCoaches | null
} = {
  status: onlineState.status,
  user: onlineState.user,
  clubCoaches: onlineState.clubCoaches,
}
const savedMessages = [...chatState.messages]
const savedMentionClubs = [...chatState.mentionClubs]
const savedGame = uiGame

afterEach(() => {
  resetSpectateStore()
  Object.assign(ui, savedUi)
  onlineState.status = savedOnline.status
  onlineState.user = savedOnline.user
  onlineState.clubCoaches = savedOnline.clubCoaches
  chatState.messages = [...savedMessages]
  chatState.mentionClubs = [...savedMentionClubs]
  setGame(savedGame)
})

describe('超级AI 前端视觉与状态识别', () => {
  it('shows the same manager in the mark, club and scout report, and removes it after human takeover', () => {
    const game = createInitialGame(607)
    game.season.index = 6
    setGame(game)
    const club = { id: 'ai_04', name: 'Test', color: '#137977', formationId: game.lineup.formationId, tier: 'champions' as const, players: [] }
    const fixture = { round: 1, homeId: PLAYER_TEAM_ID, awayId: club.id }
    onlineState.status = 'online'
    onlineState.clubCoaches = { [club.id]: 'superAi' }
    const manager = superAiPersonality(club.id)
    expect(humanMark(club.id)).toContain(manager.label)
    const text = (html: string) => html.replace(/<[^>]+>/g, '')
    const panel = text(clubRosterPanel(club))
    expect(clubRosterPanel(club)).toContain('super-ai-dossier')
    expect(panel).toContain(manager.voice)
    expect(panel).toContain(manager.recruitment)
    expect(text(scoutPreview(game, fixture))).toContain(manager.tactics)
    onlineState.clubCoaches[club.id] = 'human'
    expect(humanMark(club.id)).not.toContain(manager.label)
    expect(clubRosterPanel(club)).not.toContain('super-ai-dossier')
    expect(text(scoutPreview(game, fixture))).not.toContain(manager.tactics)
  })

  it('worldClubCoaches 区分真人、接管与超级AI，并对无标记旧快照保留已知超级AI', () => {
    const coaches = worldClubCoaches(
      [
        { id: 'c_human', managed: true, aiTakeover: false },
        { id: 'c_take', managed: true, aiTakeover: true },
        { id: 'c_super', managed: false, superAi: true },
        { id: 'c_ai', managed: false },
      ],
      { c_old_super: 'superAi' },
    )
    expect(coaches).toEqual({
      c_human: 'human',
      c_take: 'takeover',
      c_super: 'superAi',
    })

    // 若接口快照尚未带 superAi 字段，不应抹掉实时事件中已知的 superAi 标记。
    const legacy = worldClubCoaches(
      [
        { id: 'c_human', managed: true, aiTakeover: false },
        { id: 'c_super', managed: false },
      ],
      { c_super: 'superAi', c_human: 'superAi' },
    )
    expect(legacy).toEqual({
      c_human: 'human',
      c_super: 'superAi',
    })
  })

  it('isHumanClub 与 isSuperAiClub 互斥，humanMark 渲染带光环 🤖 徽记且自己球队恒不标为超级AI', () => {
    onlineState.status = 'online'
    onlineState.clubCoaches = {
      ai_super: 'superAi',
      ai_human: 'human',
      [PLAYER_TEAM_ID]: 'superAi',
    }
    expect(isSuperAiClub('ai_super')).toBe(true)
    expect(isHumanClub('ai_super')).toBe(false)
    expect(isHumanClub('ai_human')).toBe(true)
    expect(isSuperAiClub('ai_human')).toBe(false)
    expect(isSuperAiClub(PLAYER_TEAM_ID)).toBe(false)

    const superMark = humanMark('ai_super', true)
    expect(superMark).toContain('super-ai-mark')
    expect(superMark).toContain(SUPER_AI_MARK)
    expect(superMark).not.toContain('human-mark')
    for (const html of [superMark, superAiMark('lg'), superAiTag(), superAiTag(undefined, 'ai_super')]) {
      expect(html).toContain('data-tip-tone="rainbow"')
    }

    const humanBadge = humanMark('ai_human')
    expect(humanBadge).toContain('human-mark')
    expect(humanBadge).not.toContain('super-ai-mark')

    expect(superAiMark('lg')).toContain('super-ai-mark--lg')
    expect(superAiTag()).toContain('super-ai-tag')
    expect(superAiTag()).toContain(SUPER_AI_NAME)
  })

  it('superAiShoutText 与 superAiShoutBannerHtml 正确渲染指令文本与分钟', () => {
    expect(superAiShoutText({ kind: 'fire_up', targetName: '王牌前锋' })).toBe(`${SUPER_AI_MARK} ${SUPER_AI_NAME} 指令 · 点燃斗志 → 王牌前锋`)
    expect(superAiShoutText({ kind: 'encourage' })).toBe(`${SUPER_AI_MARK} ${SUPER_AI_NAME} 指令 · 鼓励 → 全队`)

    const html = superAiShoutBannerHtml({ kind: 'focus', targetName: '<中场核心>', minute: 63.4 })
    expect(html).toContain('super-ai-shout-fx-bot')
    expect(html).toContain(`${SUPER_AI_NAME} 指令`)
    expect(html).toContain('保持专注')
    expect(html).toContain('&lt;中场核心&gt;')
    expect(html).toContain("63'")
  })

  it('观战记分牌与标签显示超级AI 🤖 与「超级AI」，真人球队维持「真人教练」', () => {
    const superTeam: SpectateTeam = { id: 'ai_super', name: '深空铁卫', color: '#22d3ee', human: false, superAi: true }
    const humanTeam: SpectateTeam = { id: 'p_human', name: '玩家联队', color: '#4fd08a', human: true }
    const normalAi: SpectateTeam = { id: 'ai_norm', name: '普通电脑', color: '#888888', human: false }

    expect(spectateCoachLabel(superTeam)).toContain(SUPER_AI_MARK)
    expect(spectateCoachLabel(superTeam)).toContain(SUPER_AI_NAME)
    expect(spectateCoachLabel(humanTeam)).toBe('真人教练')
    expect(spectateCoachLabel(normalAi)).toBe('AI 球队')

    const { world, freeStars, reserveStars } = createOwnerlessWorld(11, Date.UTC(2026, 10, 10, 0))
    setGame(createWorldGameFromWorld(world, world.divisions[0].clubIds![0], 11, Date.UTC(2026, 10, 10, 0), freeStars, reserveStars))
    const broadcast: SpectateBroadcast = {
      matchId: 'q-' + 'b'.repeat(64),
      cupId: 'cross',
      cupName: '星联杯',
      fixtureId: 'fx-s1',
      round: 1,
      stage: 'knockout',
      kickoffAt: Date.UTC(2026, 10, 10, 2),
      home: superTeam,
      away: humanTeam,
      hasHuman: true,
      status: 'live',
      durationSeconds: 900,
      startedAt: Date.UTC(2026, 10, 10, 2),
      traceRev: 'base',
      score: { home: 2, away: 1 },
      clock: 300,
    }
    spectateStore.active = true
    spectateStore.matchId = broadcast.matchId
    spectateStore.broadcast = broadcast
    spectateStore.status = 'live'

    const html = renderSpectate()
    expect(html).toContain('score-team home is-super-ai')
    expect(html).toContain('super-ai-mark--lg')
    expect(html).toContain('super-ai-score-sub')
    expect(html).toContain('真人教练')
  })

  it('offers a quick mention only for active Super AI coaches', () => {
    const game = createInitialGame(607)
    game.world = createOwnerlessWorld(607).world
    setGame(game)
    const club = game.world.clubs[0]
    onlineState.clubCoaches = { [club.id]: 'superAi' }
    onlineState.status = 'online'
    onlineState.user = { id: 'me-1', username: '玩家教练' }
    ui.chatOpen = true
    ui.chatMentionQuery = ''
    ui.chatPendingShare = null
    chatState.mentionClubs = ['普通玩家队']
    chatState.messages = [
      {
        id: 'msg-sai-1',
        accountId: superAiChatAccountId('ai_super'),
        username: SUPER_AI_NAME,
        clubId: 'ai_super',
        clubName: '钢铁之翼',
        clubColor: '#ff3366',
        text: '今晚让你们见识下什么叫降维打击。',
        at: Date.UTC(2026, 10, 10, 1),
      },
    ]

    const html = renderChatDrawer()
    expect(html).toContain('chat-msg--super-ai')
    expect(html).toContain(superAiPersonality('ai_super').label)
    expect(html).toContain('--sai-club:#ff3366')
    expect(html).toContain('super-ai-avatar')
    expect(html).toContain('super-ai-tag')
    expect(html).toContain('chat-text--super-ai')
    expect(html).not.toContain('data-mention="钢铁之翼"')
    expect(html).toContain(`data-mention="${club.name}"`)
    onlineState.clubCoaches = { [club.id]: 'human' }
    expect(renderChatDrawer()).not.toContain('chat-super-mention')
  })
})
