import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createFmMcpServer } from '../mcp/server.ts'

afterEach(() => vi.unstubAllGlobals())

async function connectMcp() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  const server = createFmMcpServer({ server: 'http://example.test', token: 'test' })
  const client = new Client({ name: 'test', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return {
    fetchMock,
    client,
    close: async () => {
      await client.close()
      await server.close()
    },
  }
}

describe('MCP 与 Agent API 完整同步校验', () => {
  it('所有联机可用的 Agent API 动作均已注册为 MCP 工具，且移除已废弃工具', async () => {
    const { client, close } = await connectMcp()
    try {
      const { tools } = await client.listTools()
      const mcpTools = new Set(tools.map((tool) => tool.name))

      // 从 server/agent.ts 自动提取全部 switch case 动作，防止后续新增 API 漏同步 MCP
      const agentSrc = fs.readFileSync(path.resolve('server/agent.ts'), 'utf8')
      const agentActions = [...agentSrc.matchAll(/case '([a-z0-9_]+)':/g)].map((m) => m[1]!)
      const onlineExtraActions = [
        'bid_free_agent',
        'proxy_bid_free_agent',
        'direct_sign_free_agent',
        'list_player_market',
        'cancel_player_market_listing',
        'get_world',
        'get_chat',
        'send_chat',
        'get_spectate_list',
        'get_spectate_state',
        'send_spectate_danmaku',
        'sign_club_player',
        'transfer_intel',
        'transfer_negotiate',
        'trigger_release_clause',
        'sign_bosman',
        'offer_player_out',
        'offer_bidwar',
        'counter_offer',
        'loan_action',
        'respond_offer',
        'rename_club',
        'start_world_friendly',
      ]
      const excluded = new Set(['buy_free_agent']) // 单机专用，联机明确改用 bid_free_agent

      const expected = [...new Set([...agentActions, ...onlineExtraActions])].filter((name) => !excluded.has(name))
      const missing = expected.filter((name) => !mcpTools.has(name))
      expect(missing, `以下 Agent API 动作未同步注册到 mcp/server.ts：${missing.join(', ')}`).toEqual([])

      expect(mcpTools.has('get_state')).toBe(true)
      expect(mcpTools.has('get_docs')).toBe(true)
      expect(mcpTools.has('choose_club')).toBe(false)
    } finally {
      await close()
    }
  })

  it('透传批量培养和新版聊天分享，并提示一线队可立即解约', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      const { tools } = await client.listTools()
      expect(tools.find(tool => tool.name === 'release_player')?.description).toContain('无需等 7 天')
      const batch = { players: [{ playerId: 'p1', rounds: 2, points: 20, bookKeys: ['lg_drill_master:gold'] }, { playerId: 'p2' }], recycleBelowCa: 500 }
      const shares = [
        { kind: 'facilities' }, { kind: 'book', bookId: 'lg_drill_master', tier: 'gold' }, { kind: 'books' },
        { kind: 'tactics', presetId: 'preset-1' }, { kind: 'lineup' }, { kind: 'honors' },
        { kind: 'achievement', achievementId: 'feat_league_streak_5' }, { kind: 'youth', playerId: 'academy-1' },
      ]
      const requests = [
        { name: 'run_batch_training', arguments: batch },
        { name: 'release_player', arguments: { playerId: 'academy-2' } },
        ...shares.map(share => ({ name: 'send_chat', arguments: { text: '@小助手 看看这个', share } })),
      ]
      for (const [index, request] of requests.entries()) {
        expect((await client.callTool(request)).isError).toBeFalsy()
        const [, init] = fetchMock.mock.calls[index] as unknown as [string, RequestInit]
        expect(JSON.parse(String(init.body))).toEqual({ action: request.name, ...request.arguments })
      }
      const invalid = await client.callTool({ name: 'run_batch_training', arguments: { players: [{ playerId: 'p1', rounds: 3 }, { playerId: 'p2' }] } })
      expect(invalid.isError).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(requests.length)
    } finally {
      await close()
    }
  })

  it('新增与扩展参数（喊话、成就领取、autoShout、高级自动换人、2000 目标值）均完整透传不被 Zod 吞掉', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      // 1. match_shout（全队 + 单人点名）
      const r1 = await client.callTool({ name: 'match_shout', arguments: { kind: 'fire_up', targetPlayerId: 'home-p1' } })
      expect(r1.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'match_shout',
        kind: 'fire_up',
        targetPlayerId: 'home-p1',
      })

      // 2. set_auto_shout
      const r2 = await client.callTool({ name: 'set_auto_shout', arguments: { enabled: true } })
      expect(r2.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'set_auto_shout',
        enabled: true,
      })

      // 3. claim_achievement
      const r3 = await client.callTool({ name: 'claim_achievement', arguments: { id: 'feat_league_streak_5' } })
      expect(r3.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[2] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'claim_achievement',
        id: 'feat_league_streak_5',
      })

      // 4. set_lineup 保留 lineup.autoShout
      const r4 = await client.callTool({
        name: 'set_lineup',
        arguments: {
          lineup: {
            formationId: '4-4-2',
            starters: [{ slotId: 'gk', playerId: 'p1' }],
            bench: ['p2'],
            autoShout: true,
          },
        },
      })
      expect(r4.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[3] as unknown as [string, RequestInit])[1].body))).toMatchObject({
        action: 'set_lineup',
        lineup: { autoShout: true },
      })

      // 5. set_auto_subs 保留 staminaPositions / staminaMinMinute / preferBy / conditionRules
      const advancedPlan = {
        timed: [],
        staminaBelow: 55,
        preMatchStaminaBelow: 70,
        staminaPositions: ['W', 'CM', 'ST'],
        staminaMinMinute: 60,
        preferBy: 'stamina',
        conditionRules: [
          { targetKind: 'position', targetValue: 'ST', staminaBelow: 68, minMinute: 55, scoreState: 'trailing' },
        ],
        onInjury: true,
      }
      const r5 = await client.callTool({ name: 'set_auto_subs', arguments: { plan: advancedPlan } })
      expect(r5.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[4] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'set_auto_subs',
        plan: advancedPlan,
      })

      // 6. set_auto_training 允许 1501–2000 的突破/上限目标值
      const r6 = await client.callTool({
        name: 'set_auto_training',
        arguments: { playerId: 'p1', mode: 'targets', targets: { shooting: 1850 } },
      })
      expect(r6.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[5] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'set_auto_training',
        playerId: 'p1',
        mode: 'targets',
        targets: { shooting: 1850 },
      })

      // 7. set_training_books 与 start_training 允许第 3 赛季起的 5 张技能卡
      const fiveBooks = ['lg_drill_master:rainbow', 'lg_vision_master:rainbow', 'lg_marathon:rainbow', 'lg_low_drive:gold', 'lg_leader:gold']
      const r7 = await client.callTool({ name: 'set_training_books', arguments: { playerId: 'p1', bookKeys: fiveBooks } })
      expect(r7.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[6] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'set_training_books',
        playerId: 'p1',
        bookKeys: fiveBooks,
      })

      const r8 = await client.callTool({ name: 'start_training', arguments: { playerId: 'p1', bookKeys: fiveBooks } })
      expect(r8.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[7] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'start_training',
        playerId: 'p1',
        bookKeys: fiveBooks,
      })

      // 8. send_chat 支持附带晒角色卡与晒战报 share（且传 share 时 text 可省略）
      const r9 = await client.callTool({ name: 'send_chat', arguments: { share: { kind: 'card', cardId: 'card-7' } } })
      expect(r9.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[8] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'send_chat',
        share: { kind: 'card', cardId: 'card-7' },
      })

      const r10 = await client.callTool({
        name: 'send_chat',
        arguments: { text: '神级逆转！', share: { kind: 'match', recordId: 'match-99' } },
      })
      expect(r10.isError).toBeFalsy()
      expect(JSON.parse(String((fetchMock.mock.calls[9] as unknown as [string, RequestInit])[1].body))).toEqual({
        action: 'send_chat',
        text: '神级逆转！',
        share: { kind: 'match', recordId: 'match-99' },
      })
    } finally {
      await close()
    }
  })

  it('S4 新增工具、无尽之路 101+ 关、青训刷新/免费券、新分享卡与观战工具完整透传', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      const { tools } = await client.listTools()
      expect(tools.find(tool => tool.name === 'board_choose_ambition')?.description).toContain('第 1–6 轮')

      const requests = [
        { name: 'get_pve', arguments: { stage: 150 } },
        { name: 'start_peak_challenge', arguments: { stage: 150 } },
        { name: 'buy_shop_item', arguments: { itemId: 'youth_refresh_ticket' } },
        { name: 'heal_minor_injury', arguments: { playerId: 'p1' } },
        { name: 'set_shirt_numbers', arguments: { numbers: { p1: 10, p2: 7 } } },
        {
          name: 'equip_club_cosmetics',
          arguments: {
            equippedTitle: 'champions_winner',
            equippedNameStyle: 'gold',
            equippedKitTemplate: 'kit_stripe',
            equippedKitPattern: 'stripes',
            equippedKitDecal: 'star',
            kitDecalPlacement: 'chest',
            kitPatternColor: '#112233',
            kitDecalColor: '#ffdd00',
            kitTrimColor: '#ffffff',
          },
        },
        { name: 'set_player_display_position', arguments: { playerId: 'p1', position: 'AMF' } },
        { name: 'set_player_display_position', arguments: { playerId: 'p1', position: null } },
        { name: 'youth_action', arguments: { youth: { action: 'refresh_intake' } } },
        { name: 'youth_action', arguments: { youth: { action: 'buy_guidance', playerId: 'y1', guidanceId: 'elite', ticketOnly: true } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_start', themeId: 'all_star' } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_pick', cardId: 'draft-r1s0c0' } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_lineup', formationId: '4-4-1-1', mentality: 'attack', autoBest: true } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_sim_round' } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_live_start' } } },
        { name: 'season_event_action', arguments: { event: { action: 'draft_claim_reward', bookId: 'lg_drill_master' } } },
        { name: 'send_chat', arguments: { share: { kind: 'peak' } } },
        { name: 'send_chat', arguments: { share: { kind: 'best-xi', tier: 'champions' } } },
        { name: 'get_spectate_list', arguments: {} },
        { name: 'get_spectate_state', arguments: { matchId: 'cup-1', sinceLog: 3, sinceCommentary: 2 } },
        { name: 'send_spectate_danmaku', arguments: { matchId: 'cup-1', text: '绝杀太帅了！' } },
      ]

      for (const [index, request] of requests.entries()) {
        const res = await client.callTool(request)
        expect(res.isError, `${request.name} failed: ${JSON.stringify(res)}`).toBeFalsy()
        const [, init] = fetchMock.mock.calls[index] as unknown as [string, RequestInit]
        expect(JSON.parse(String(init.body))).toEqual({ action: request.name, ...request.arguments })
      }
      expect(fetchMock).toHaveBeenCalledTimes(requests.length)
    } finally {
      await close()
    }
  })

  it('S5 新增工具与参数（定位球 v2、风格烙印、满意度对话、经典国家队杯、技能书方案/批量配书、单队查询）完整透传', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      const sampleRoutines = {
        version: 2,
        routines: [{
          id: 'routine-corner-attack',
          name: '角球进攻',
          kind: 'corner',
          phase: 'attack',
          sides: {
            left: {
              takerOrder: ['p1'],
              delivery: 'inswing',
              target: 'near',
              slots: [{ slotId: 'a1', group: 'aerial', instruction: 'near_post_run', candidateIds: ['p2'], priority: 1 }],
            },
            right: {
              takerOrder: ['p1'],
              delivery: 'outswing',
              target: 'far',
              slots: [{ slotId: 'a1', group: 'aerial', instruction: 'far_post_run', candidateIds: ['p2'], priority: 1 }],
            },
          },
        }],
        active: { 'corner:attack:left': 'routine-corner-attack', 'corner:attack:right': 'routine-corner-attack' },
        penalties: { takerId: 'p9', shootoutOrder: ['p9', 'p10'] },
      }
      const requests = [
        { name: 'select_style_imprint', arguments: { playerId: 'p1', imprintId: 'final-through' } },
        { name: 'set_set_pieces', arguments: { setPieceRoutines: sampleRoutines } },
        { name: 'set_set_pieces', arguments: { setPiecePlan: { corners: { takerId: 'p1', delivery: 'near_post' }, penalties: { takerId: 'p9', shootoutOrder: ['p9', 'p10'] } } } },
        { name: 'set_set_pieces', arguments: { penalties: { takerId: 'p9', shootoutOrder: ['p9'] } } },
        { name: 'set_set_pieces', arguments: { reset: true } },
        {
          name: 'set_lineup',
          arguments: {
            lineup: {
              formationId: '4-4-2',
              starters: [{ slotId: 'gk', playerId: 'p1' }],
              bench: ['p2'],
              setPieceRoutines: sampleRoutines,
            },
          },
        },
        { name: 'get_player_satisfaction', arguments: { playerId: 'p1' } },
        { name: 'resolve_satisfaction_dialogue', arguments: { playerId: 'p1', choice: 'explain', concernId: 'c1' } },
        { name: 'get_classic_cup', arguments: {} },
        { name: 'classic_cup_action', arguments: { cupAction: 'enroll', templateId: 'bra' } },
        { name: 'classic_cup_action', arguments: { cupAction: 'lineup', expected: 1, lineup: { formationId: '4-4-2', starters: [{ slotId: 'gk', playerId: 'nc5-h1-p1' }], bench: [] } } },
        { name: 'season_event_action', arguments: { event: { action: 'classic_claim_reward', seasonIndex: 5 } } },
        { name: 'get_world_club', arguments: { clubId: 'ai_01' } },
        { name: 'save_training_book_preset', arguments: { name: '前锋通用', bookIds: ['lg_drill_master', 'lg_vision_master'] } },
        { name: 'apply_training_book_preset', arguments: { playerId: 'p1', presetId: 1 } },
        { name: 'set_batch_training_books', arguments: { playerIds: ['p1', 'p2'], bookKeys: ['lg_drill_master:rainbow'] } },
        { name: 'set_batch_training_books', arguments: { presetId: 1 } },
        { name: 'delete_training_book_preset', arguments: { id: 1 } },
      ]

      for (const [index, request] of requests.entries()) {
        const res = await client.callTool(request)
        expect(res.isError, `${request.name} failed: ${JSON.stringify(res)}`).toBeFalsy()
        const [, init] = fetchMock.mock.calls[index] as unknown as [string, RequestInit]
        expect(JSON.parse(String(init.body))).toEqual({ action: request.name, ...request.arguments })
      }
      expect(fetchMock).toHaveBeenCalledTimes(requests.length)
    } finally {
      await close()
    }
  })

  it('S6 新增 MCP 工具与参数（专项馆、默契锁、名人堂、传奇超联、绿茵牌局、换人托管、市场挂牌）完整透传', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      const requests = [
        { name: 'upgrade_position_complex', arguments: { wing: 'st' } },
        { name: 'set_chemistry_locks', arguments: { playerId: 'p1', partnerIds: ['p2', 'p3'] } },
        { name: 'set_chemistry_locks', arguments: { playerId: 'p1', partnerId: 'p4', locked: true } },
        { name: 'hall_of_fame_action', arguments: { hofAction: 'induct', playerId: 'p1', tribute: '永远的队长' } },
        { name: 'hall_of_fame_action', arguments: { hofAction: 'retire_number', playerId: 'p1', number: 10, note: '传奇十号' } },
        { name: 'hall_of_fame_action', arguments: { hofAction: 'unretire_number', number: 10 } },
        { name: 'tour_action', arguments: { tour: { mode: 'sparring', type: 'begin', slot: 0, players: ['p1', 'p2'] } } },
        { name: 'tour_action', arguments: { tour: { mode: 'sparring', type: 'play', segment: true, mentality: 'attack' } } },
        { name: 'season_event_action', arguments: { event: { action: 'pitch_cards_claim_daily_packs' } } },
        { name: 'season_event_action', arguments: { event: { action: 'pitch_cards_open_pack', count: 1 } } },
        { name: 'season_event_action', arguments: { event: { action: 'pitch_cards_start', mode: 'ranked' } } },
        {
          name: 'season_event_action',
          arguments: {
            event: {
              action: 'pitch_cards_move',
              move: { type: 'play_card', handIndex: 0, zone: 1, matchId: 'm1', round: 1, pendingCount: 0 },
            },
          },
        },
        { name: 'season_event_action', arguments: { event: { action: 'pitch_cards_dismiss_match' } } },
        { name: 'get_pitch_cards_leaderboard', arguments: {} },
        { name: 'get_pitch_cards_catalog', arguments: {} },
        { name: 'list_player_market', arguments: { playerId: 'p1', askingPrice: 500_000 } },
        { name: 'cancel_player_market_listing', arguments: { playerId: 'p1' } },
        {
          name: 'set_auto_subs',
          arguments: {
            plan: {
              timed: [],
              staminaBelow: null,
              onInjury: true,
              strictProficiency: true,
              delegation: { enabled: true, mode: 'half', remainingMatches: 3 },
            },
          },
        },
      ]
      for (const [index, request] of requests.entries()) {
        const res = await client.callTool(request)
        expect(res.isError, `${request.name} failed: ${JSON.stringify(res)}`).toBeFalsy()
        const [, init] = fetchMock.mock.calls[index] as unknown as [string, RequestInit]
        expect(JSON.parse(String(init.body))).toEqual({ action: request.name, ...request.arguments })
      }
      expect(fetchMock).toHaveBeenCalledTimes(requests.length)
    } finally {
      await close()
    }
  })

  it('S7 新增 MCP 工具与参数（赛事预测、教练组、赞助商悬赏、青训大区与详细调查）完整透传', async () => {
    const { client, fetchMock, close } = await connectMcp()
    try {
      const requests = [
        { name: 'get_match_predictions', arguments: {} },
        {
          name: 'submit_match_prediction',
          arguments: {
            slateId: '2026-12-26:day',
            picks: [
              { matchId: 'm1', outcome: 'home', goalsBand: '2-3', stake: 50_000 },
              { matchId: 'm2', outcome: 'draw', stake: 0 },
            ],
          },
        },
        { name: 'club_staff_action', arguments: { staffAction: 'hire', candidateId: 'staff-s7-assistant_coach-0' } },
        { name: 'club_staff_action', arguments: { staffAction: 'renew', role: 'assistant_coach' } },
        { name: 'club_staff_action', arguments: { staffAction: 'dismiss', role: 'assistant_coach' } },
        { name: 'sponsor_bounty_action', arguments: { bountyAction: 'accept', offerId: 'bounty-s7-r3-0' } },
        { name: 'sponsor_bounty_action', arguments: { bountyAction: 'decline' } },
        { name: 'set_youth_scout_region', arguments: { region: 'south_america' } },
        { name: 'youth_action', arguments: { youth: { action: 'investigate', playerId: 'yp-1' } } },
        { name: 'youth_action', arguments: { youth: { action: 'end_investigation', playerId: 'yp-1' } } },
      ]
      for (const [index, request] of requests.entries()) {
        const res = await client.callTool(request)
        expect(res.isError, `${request.name} failed: ${JSON.stringify(res)}`).toBeFalsy()
        const [, init] = fetchMock.mock.calls[index] as unknown as [string, RequestInit]
        expect(JSON.parse(String(init.body))).toEqual({ action: request.name, ...request.arguments })
      }
      expect(fetchMock).toHaveBeenCalledTimes(requests.length)
    } finally {
      await close()
    }
  })
})
