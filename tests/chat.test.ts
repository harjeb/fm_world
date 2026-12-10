import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FAQ_REFUSAL } from '../server/chat-assistant-faq.ts'
import { AccountStore } from '../server/account-store.ts'
import { createAppServer, type AppServer, type AppServerOptions } from '../server/app.ts'
import {
  CHAT_COOLDOWN_MS,
  CHAT_HISTORY_LIMIT,
  CHAT_MAX_LENGTH,
  appendChatMessage,
  isDefaultShareText,
  normalizeChatText,
  parseChatShareRequest,
  validateChatText,
  type ChatMessage,
  type ChatSharedTactics,
} from '../src/game/chat.ts'
import { createInitialGame } from '../src/game/state.ts'
import { applyTacticStructureToRoster, saveTacticPreset } from '../src/game/squad.ts'
import { STYLES_REV3 } from '../src/game/pes/tactics.ts'
import { chatState, onlineState } from '../src/online.ts'
import { CHAT_ASSISTANT_ID, CHAT_ASSISTANT_NAME, chatMentionDraft, chatMentionTokens, matchChatMentionNames } from '../src/game/chat-mentions.ts'
import { renderChatAssistantModal, renderChatDrawer, renderChatShareModal } from '../src/ui/screens/chat.ts'
import { attrBarHtml, attributeRadar } from '../src/ui/components.ts'
import { game as uiGame, setGame, ui } from '../src/ui/state.ts'
import { ensureAchievements } from '../src/game/achievements.ts'

const servers: AppServer[] = []
const dirs: string[] = []

async function start(now?: () => number, dir?: string, chatLlm?: AppServerOptions['chatLlm']) {
  const dataDir = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fm-chat-test-'))
  if (!dirs.includes(dataDir)) dirs.push(dataDir)
  const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now, chatLlm })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = (app.server.address() as AddressInfo).port
  return { app, base: `http://127.0.0.1:${port}`, dir: dataDir }
}

async function register(base: string, username: string) {
  const response = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: randomUUID() }),
  })
  expect(response.status).toBe(201)
  return response.json() as Promise<{ token: string; user: { id: string; username: string }; game: Record<string, any> }>
}

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (data: any) => boolean,
  previous = '',
): Promise<{ data: any; rest: string }> {
  let buffer = previous
  for (;;) {
    let index = buffer.indexOf('\n\n')
    while (index >= 0) {
      const block = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      const line = block.split('\n').find((item) => item.startsWith('data: '))
      if (line) {
        const parsed = JSON.parse(line.slice(6))
        if (predicate(parsed)) return { data: parsed, rest: buffer }
      }
      index = buffer.indexOf('\n\n')
    }
    const chunk = await reader.read()
    if (chunk.done) throw new Error('SSE stream ended before expected event')
    buffer += new TextDecoder().decode(chunk.value)
  }
}

afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('全服聊天（纯函数与服务端）', () => {
  it('清洗文本并校验长度与空消息，appendChatMessage 严格保留最新 N 条', () => {
    expect(normalizeChatText('  你好\n\n全服\t教练  ')).toBe('你好 全服 教练')
    expect(validateChatText('   ')).toEqual({ ok: false, error: '消息内容不能为空' })
    expect(validateChatText('哈'.repeat(CHAT_MAX_LENGTH + 1)).ok).toBe(false)
    expect(validateChatText('哈'.repeat(CHAT_MAX_LENGTH))).toEqual({ ok: true, text: '哈'.repeat(CHAT_MAX_LENGTH) })

    let list: ChatMessage[] = []
    for (let i = 1; i <= 55; i++) {
      list = appendChatMessage(list, {
        id: `m-${i}`,
        accountId: 'a1',
        username: 'coach',
        clubId: 'c1',
        clubName: '测试队',
        clubColor: '#cdf33f',
        text: `第 ${i} 条`,
        at: i * 1000,
      })
    }
    expect(list).toHaveLength(CHAT_HISTORY_LIMIT)
    expect(list[0].id).toBe('m-6')
    expect(list[list.length - 1].id).toBe('m-55')
  })

  it('识别中英文提及，不把邮箱、过长昵称或伪造提及当成提醒', () => {
    const text = 'hi @Coach-A，＠角球队；alice@example.com；@' + 'a'.repeat(25)
    expect(chatMentionTokens(text).map(m => m.username)).toEqual(['Coach-A', '角球队'])
    expect(chatMentionDraft('问下 @小助手 怎么用', 6)).toEqual({ start: 3, end: 7, query: '小助' })
    expect(chatMentionDraft('hi @', 4)?.query).toBe('')
  })

  it('按完整球队名匹配 @，支持空格、标点和单字队名，并允许 @小助手 后紧跟问题正文', () => {
    const names = ['蓝月', '蓝月 联队', '星·海FC', '光', '小助手', '小助手Pro']
    const text = '看下 @蓝月 联队，＠星·海fc！@光 @蓝月联队 @蓝月-其他 @光华 alice@光 @小助手在线人数 @小助手Pro 在线'
    const mentions = matchChatMentionNames(text, names)
    expect(mentions.map(mention => mention.name)).toEqual(['蓝月 联队', '星·海FC', '光', '小助手', '小助手Pro'])
    expect(mentions.map(mention => text.slice(mention.start, mention.end))).toEqual(['@蓝月 联队', '＠星·海fc', '@光', '@小助手', '@小助手Pro'])
    expect(chatMentionDraft('问 @蓝月 联', 7, names)?.query).toBe('蓝月 联')
    expect(chatMentionDraft('@蓝月 联队 你好', 9, names)).toBeNull()
  })

  it('聊天界面包含 @ 搜索和针对本人的安全高亮', () => {
    const old = { ...ui }, oldOnline = { ...onlineState }, oldChat = { ...chatState }
    try {
      Object.assign(ui, { chatOpen: true, chatMentionQuery: '', chatPendingShare: null })
      Object.assign(onlineState, { status: 'online', user: { id: 'owner', username: '教练甲' } })
      chatState.messages = [{
        id: 'a', accountId: CHAT_ASSISTANT_ID, username: CHAT_ASSISTANT_NAME,
        clubId: '', clubName: CHAT_ASSISTANT_NAME, clubColor: '#2684c7', at: Date.now(),
        text: '@蓝月 联队 先看[[nav:lineup|战术]]，[[club:club-1|球队名单]] <script>alert(1)</script> @其他人',
        mentions: [{ accountId: 'owner', username: '教练甲', clubName: '蓝月 联队' }],
        entityCards: [
          { kind: 'player', playerId: 'p-1', name: '<球员>', clubId: 'club-1', clubName: '白云 联队', position: 'ST', ca: 999, country: '中国', age: 25 },
          { kind: 'club', clubId: 'club-1', name: '白云 联队', color: '#123456', tier: 'champions' },
        ],
      }, {
        id: 'b', accountId: 'another', username: '不得显示的用户名',
        clubId: 'club-1', clubName: '白云 联队', clubColor: '#2684c7', at: Date.now(),
        text: '@蓝月 联队 你好', mentions: [{ accountId: 'owner', clubName: '蓝月 联队' }],
      }]
      const html = renderChatDrawer()
      expect(html).toContain('class="btn chat-ask-btn" data-action="chat-mention" data-mention="小助手"')
      expect(html).toContain('>@小助手</button>')
      expect(html).toContain('<b class="chat-mention is-me">@蓝月 联队</b>')
      expect(html).not.toContain('@教练甲')
      expect(html).not.toContain('不得显示的用户名')
      expect(html).toContain('data-mention="白云 联队"')
      expect(html).toContain('aria-label="提及球队"')
      expect(html).toContain('&lt;script&gt;')
      expect(html).toContain('data-nav="lineup">战术</button>')
      expect(html).toContain('data-club-open="club-1" title="查看球队名单">球队名单</button>')
      expect(html).toContain('data-chat-public-player="p-1" data-club="club-1"')
      expect(html).toContain('chat-entity-player')
      expect(html).toContain('chat-entity-club')
      expect(html).toContain('&lt;球员&gt;')
      expect(html).toContain('公开球员 · 发送时数据')
      expect(html).not.toContain('[[nav:')
      expect(html).not.toContain('<script>alert')
      expect(html).not.toContain('is-me">@其他人')
    } finally { Object.assign(ui, old); Object.assign(onlineState, oldOnline); Object.assign(chatState, oldChat) }
  })

  it('服务端解析真实玩家并用官方身份回答 FAQ；不会让客户端伪造提醒', async () => {
    let clock = Date.now()
    const { base } = await start(() => clock)
    const alice = await register(base, 'alice_mention')
    const bob = await register(base, '角球小组')
    const clubName = '蓝月 联队'
    expect((await fetch(`${base}/api/club/rename`, {
      method: 'POST', headers: { Authorization: `Bearer ${bob.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: clubName }),
    })).status).toBe(200)
    const headers = { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' }
    const post = (text: string) => fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({
      text, mentions: [{ accountId: alice.user.id, username: alice.user.username }], accountId: CHAT_ASSISTANT_ID,
    }) })
    expect((await fetch(`${base}/api/chat/mentions?q=%E8%A7%92`)).status).toBe(401)
    expect(await (await fetch(`${base}/api/chat/mentions?q=${encodeURIComponent('蓝月联')}`, { headers })).json()).toEqual({ clubNames: [clubName] })
    expect(await (await fetch(`${base}/api/chat/mentions?q=%E8%A7%92`, { headers })).json()).toEqual({ clubNames: [] })
    const sent = await (await post(`@${clubName} @角球小组 @${clubName} @没人知道`)).json() as { message: ChatMessage }
    expect(sent.message.accountId).toBe(alice.user.id)
    expect(sent.message.mentions).toEqual([{ accountId: bob.user.id, clubName }])
    clock += CHAT_COOLDOWN_MS
    expect((await post(`@${CHAT_ASSISTANT_NAME} 批量培养怎么用培养点？`)).status).toBe(200)
    const list = async () => (await (await fetch(`${base}/api/chat`)).json() as { messages: ChatMessage[] }).messages
    await expect.poll(async () => (await list()).length).toBe(3)
    const reply = (await list())[2]
    expect(reply.accountId).toBe(CHAT_ASSISTANT_ID)
    expect(reply.text.startsWith(`@${alice.game.clubName} `)).toBe(true)
    expect(reply.text).not.toContain('@alice_mention')
    expect(reply.text).toContain('自动降档')
    expect(reply.mentions).toEqual([{ accountId: alice.user.id, clubName: alice.game.clubName }])

    clock += CHAT_COOLDOWN_MS
    const lineup = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({
      text: `@${CHAT_ASSISTANT_NAME}`, share: { kind: 'lineup' },
    }) })
    expect(lineup.status).toBe(200)
    const shared = (await lineup.json()).message.share
    expect(shared.starters[0].proficiency).toBeGreaterThan(0)
    await expect.poll(async () => (await list()).at(-1)?.text).toContain('战术执行')

    for (let i = 0; i < 8; i++) {
      clock += CHAT_COOLDOWN_MS
      const accepted = await (await post(`@${CHAT_ASSISTANT_NAME} 帮助`)).json()
      expect(accepted.assistantNotice).toBeUndefined()
    }
    clock += CHAT_COOLDOWN_MS
    const limited = await (await post(`@${CHAT_ASSISTANT_NAME} 帮助`)).json()
    expect(limited.message.text).toBe(`@${CHAT_ASSISTANT_NAME} 帮助`)
    expect(limited.assistantNotice).toContain('10 分钟内最多向小助手提问 10 次')
    expect((await list()).filter(m => m.accountId === CHAT_ASSISTANT_ID)).toHaveLength(10)
    const bobAsked = await (await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { ...headers, Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ text: `@${CHAT_ASSISTANT_NAME} 帮助` }),
    })).json()
    expect(bobAsked.assistantNotice).toBeUndefined()
    expect(bobAsked.message.accountId).toBe(bob.user.id)

    const reserved = await fetch(`${base}/api/register`, { method: 'POST', headers, body: JSON.stringify({ username: CHAT_ASSISTANT_NAME, password: randomUUID() }) })
    expect(reserved.status).toBe(409)
  })

  it('answers player-selling questions sent through real assistant mentions', async () => {
    let clock = Date.now()
    const { base } = await start(() => clock)
    const { token } = await register(base, 'selling_faq')
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    for (const text of ['@小助手 转会玩法，自己的球员怎么出售', '@小助手 出售球员', '@小助手出售球员']) {
      clock += CHAT_COOLDOWN_MS
      const sent = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ text }) })
      expect(sent.status).toBe(200)
      const body = await sent.json() as { messages: ChatMessage[] }
      const reply = body.messages.at(-1)!
      expect(reply.accountId).toBe(CHAT_ASSISTANT_ID)
      expect(reply.text).toContain('卖人与外租')
      expect(reply.text).toContain('收到的报价')
      expect(reply.text).toContain('9折速卖')
    }
  })

  it('小助手公开名片实时广播、持久化，普通玩家不能伪造名片', async () => {
    let clock = Date.now()
    const first = await start(() => clock)
    const { token } = await register(first.base, 'entity_sse')
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const controller = new AbortController()
    const sse = await fetch(`${first.base}/api/events?token=${token}`, { signal: controller.signal })
    const reader = sse.body!.getReader()
    const initial = await readSseUntil(reader, data => data.type === 'chat' && data.mode === 'snapshot')
    expect((await fetch(`${first.base}/api/chat`, {
      method: 'POST', headers, body: JSON.stringify({ text: '@小助手 当前最强球员是谁' }),
    })).status).toBe(200)
    const reply = await readSseUntil(reader, data => data.type === 'chat' && data.message?.accountId === CHAT_ASSISTANT_ID, initial.rest)
    const cards = reply.data.message.entityCards as import('../src/game/chat.ts').ChatPublicEntityCard[]
    expect(cards.some(card => card.kind === 'player')).toBe(true)
    expect(cards.some(card => card.kind === 'club')).toBe(true)
    const history = await (await fetch(`${first.base}/api/chat`)).json() as { messages: ChatMessage[] }
    expect(history.messages.at(-1)?.entityCards).toEqual(cards)
    controller.abort()
    await first.app.shutdown()
    servers.splice(servers.indexOf(first.app), 1)
    const second = await start(() => clock, first.dir)
    const restored = await (await fetch(`${second.base}/api/chat`)).json() as { messages: ChatMessage[] }
    expect(restored.messages.at(-1)?.entityCards).toEqual(cards)
    clock += CHAT_COOLDOWN_MS
    const fake = await (await fetch(`${second.base}/api/chat`, {
      method: 'POST', headers, body: JSON.stringify({ text: '伪造卡片', entityCards: cards }),
    })).json() as { message: ChatMessage }
    expect(fake.message.entityCards).toBeUndefined()
  })

  it('模型回答经审核后才附真实公开实体卡，拒绝的回答不附卡', async () => {
    let clock = Date.now()
    let draft = ''
    let allow = true
    const provider = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const input = JSON.parse(body.messages[1].content)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: input.answer === undefined ? draft : allow ? 'ALLOW' : 'DENY' } }] }))
    })
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
    try {
      const port = (provider.address() as AddressInfo).port
      const { base } = await start(() => clock, undefined, { baseUrl: `http://127.0.0.1:${port}/v1`, model: 'test' })
      const { token, game } = await register(base, 'entity_model')
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      const player = game.roster[0]
      const clubId = game.world.clubs.find((club: { id: string }) => club.id === 'player').squadKey
      draft = `${player.name}（${game.clubName}）是该队球员。`
      const ask = async (text: string) => {
        clock += CHAT_COOLDOWN_MS
        expect((await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ text: `@小助手 ${text}` }) })).status).toBe(200)
      }
      const last = async () => (await (await fetch(`${base}/api/chat`)).json() as { messages: ChatMessage[] }).messages.at(-1)
      await ask(`介绍一下${player.name}`)
      await expect.poll(async () => (await last())?.text).toContain(draft)
      const cards = (await last())?.entityCards
      expect(cards).toContainEqual(expect.objectContaining({ kind: 'player', playerId: player.id, clubId, name: player.name }))
      expect(cards).toContainEqual(expect.objectContaining({ kind: 'club', clubId, name: game.clubName }))
      allow = false
      await ask(`再介绍一下${player.name}`)
      await expect.poll(async () => (await last())?.text).toContain(FAQ_REFUSAL)
      expect((await last())?.entityCards).toBeUndefined()
    } finally {
      provider.closeAllConnections()
      await new Promise<void>(resolve => provider.close(() => resolve()))
    }
  })

  it('旧玩家和小助手聊天恢复时都把已确认的用户名提及换成队名', async () => {
    const first = await start()
    const { user, game } = await register(first.base, 'old_reply_user')
    await first.app.shutdown()
    servers.pop()
    const oldReply: ChatMessage = {
      id: 'old-assistant-reply', accountId: CHAT_ASSISTANT_ID, username: CHAT_ASSISTANT_NAME,
      clubId: '', clubName: CHAT_ASSISTANT_NAME, clubColor: '#2684c7', at: Date.now(),
      text: '@old_reply_user 原来的回答。', mentions: [{ accountId: user.id, username: user.username }],
    }
    const oldHuman = { ...oldReply, id: 'old-human', accountId: 'coach-2', username: 'another', clubId: 'club-2', clubName: '光华', text: '欢迎 @old_reply_user！@普通正文' }
    fs.writeFileSync(path.join(first.dir, 'chat.json'), JSON.stringify([oldReply, oldHuman]))
    const restarted = await start(undefined, first.dir)
    const { messages } = await (await fetch(`${restarted.base}/api/chat`)).json() as { messages: ChatMessage[] }
    expect(messages).toEqual([{
      ...oldReply, text: `@${game.clubName} 原来的回答。`,
      mentions: [{ accountId: user.id, clubName: game.clubName }],
    }, {
      ...oldHuman, text: `欢迎 @${game.clubName}！@普通正文`, mentions: [{ accountId: user.id, clubName: game.clubName }],
    }])
  })

  it('小助手超过 200 字时仅预览、详情保留全文和安全链接；其他消息不折叠', () => {
    const old = { ...ui }, oldOnline = { ...onlineState }, oldChat = { ...chatState }
    try {
      Object.assign(ui, { chatOpen: true, chatAssistantDetailMsgId: null })
      Object.assign(onlineState, { status: 'online', user: { id: 'owner', username: '用户' } })
      const msg: ChatMessage = {
        id: 'long-answer', accountId: CHAT_ASSISTANT_ID, username: CHAT_ASSISTANT_NAME, clubId: '', clubName: CHAT_ASSISTANT_NAME, clubColor: '#123456', at: Date.now(),
        text: `@主队 ${'球'.repeat(198)}[[nav:lineup|战术]]后面的完整内容 <script>恶意</script>`,
        mentions: [{ accountId: 'owner', clubName: '主队' }],
      }
      const short: ChatMessage = { ...msg, id: 'short-answer', text: '球'.repeat(200), mentions: [] }
      const splitLink: ChatMessage = { ...short, id: 'split-link', text: `${'⚽'.repeat(199)}[[nav:lineup|战术]]后文` }
      const human: ChatMessage = { ...short, id: 'human', accountId: 'human', text: '球'.repeat(201) }
      chatState.messages = [msg, short, splitLink, human]
      const drawer = renderChatDrawer()
      expect(drawer).toContain(`${'球'.repeat(198)}<button type="button" class="link chat-nav" data-nav="lineup">战术</button>…`)
      expect(drawer).toContain('data-action="chat-assistant-detail" data-msg-id="long-answer"')
      expect(drawer).not.toContain('data-action="chat-assistant-detail" data-msg-id="short-answer"')
      expect(drawer).not.toContain('data-action="chat-assistant-detail" data-msg-id="human"')
      expect(drawer).toContain(`${'⚽'.repeat(199)}战…`)
      expect(drawer).toContain('data-action="chat-assistant-detail" data-msg-id="split-link"')
      expect(drawer).not.toContain('[[nav:lineup|战')
      expect(drawer).not.toContain('后面的完整内容')
      expect(drawer).toContain('球'.repeat(201))
      ui.chatAssistantDetailMsgId = msg.id
      const modal = renderChatAssistantModal()
      expect(modal).toContain('小助手回答详情')
      expect(modal).toContain('后面的完整内容 &lt;script&gt;恶意&lt;/script&gt;')
      expect(modal).toContain('data-nav="lineup">战术</button>')
      expect(modal).not.toContain('<script>恶意</script>')
      expect(modal).toContain('data-action="chat-assistant-detail-close"')
    } finally { Object.assign(ui, old); Object.assign(onlineState, oldOnline); Object.assign(chatState, oldChat) }
  })

  it('以 OpenAI Chat Completions 格式调用配置好的服务；不附带账号、存档和历史', async () => {
    const received: { url?: string; authorization?: string; body?: any; attempts: number; payloads: any[] } = { attempts: 0, payloads: [] }
    let reviewDecision = 'ALLOW'
    let draft = '打开[赛季](nav:season)页查看联赛赛程。'
    let clock = Date.now()
    const provider = createServer(async (req, res) => {
      received.url = req.url
      received.authorization = req.headers.authorization
      const chunks: Buffer[] = []
      for await (const part of req) chunks.push(Buffer.from(part))
      received.body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      res.setHeader('Content-Type', 'application/json')
      received.attempts++
      if (received.body.max_tokens) {
        res.statusCode = 400
        return res.end(JSON.stringify({ error: { param: 'max_tokens', message: 'Use max_completion_tokens instead' } }))
      }
      received.payloads.push(received.body)
      res.end(JSON.stringify({ choices: [{ message: { content: received.body.model === 'review-model' ? reviewDecision : draft } }] }))
    })
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
    try {
      const { base } = await start(() => clock, undefined, { baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1/`, model: 'local-test-model', reviewModel: 'review-model', apiKey: 'server-only-test-key' })
      const { token, user, game } = await register(base, 'llm_questioner')
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      const ask = async (question: string) => {
        clock += CHAT_COOLDOWN_MS
        expect((await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ text: `@${CHAT_ASSISTANT_NAME} ${question}` }) })).status).toBe(200)
      }
      const last = async () => {
        const list = await (await fetch(`${base}/api/chat`, { headers })).json() as { messages: ChatMessage[] }
        return list.messages.at(-1)?.text ?? ''
      }

      await ask('在哪里查看赛程？')
      await expect.poll(last).toContain(`@${game.clubName} 打开[[nav:season|赛季]]页`)
      expect(received.url).toBe('/v1/chat/completions')
      expect(received.authorization).toBe('Bearer server-only-test-key')
      expect(received.attempts).toBe(4)
      expect(received.payloads.map(payload => payload.model)).toEqual(['local-test-model', 'review-model'])
      for (const payload of received.payloads) {
        expect(payload.max_completion_tokens).toBe(100_000)
        expect(payload.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user'])
        expect(JSON.parse(payload.messages[1].content).question).toBe('在哪里查看赛程？')
        expect(JSON.stringify(payload)).not.toContain(user.id)
        expect(JSON.stringify(payload)).not.toContain(user.username)
      }

      reviewDecision = 'DENY'
      draft = '打开赛季页。今天的天气预计晴朗。'
      await ask('赛程在哪看？顺便告诉我今天的天气')
      await expect.poll(last).toContain(FAQ_REFUSAL)
      expect(received.attempts).toBe(8)
      expect(JSON.parse(received.payloads.at(-1).messages[1].content).answer).toBe(draft)
      const messages = await (await fetch(`${base}/api/chat`, { headers })).json() as { messages: ChatMessage[] }
      expect(messages.messages.some(message => message.accountId === CHAT_ASSISTANT_ID && message.text.includes(draft))).toBe(false)

      reviewDecision = 'ALLOW（附加内容，不是严格的审核通过）'
      draft = '打开赛季页。'
      await ask('赛程怎么查')
      await expect.poll(last).toContain(FAQ_REFUSAL)
      expect(received.attempts).toBe(12)

      reviewDecision = 'ALLOW'
      draft = '预算有限的话，先在「从 AI 球队买人」勾选「仅看可谈」，按阵容缺口筛位置，再比较要价。'
      const transferQuestion = '转会玩法，我想用有限预算补个边后卫，应该从哪里找人？'
      await ask(transferQuestion)
      await expect.poll(last).toBe(`@${game.clubName} ${draft}`)
      expect(received.attempts).toBe(16)
      expect(JSON.parse(received.payloads.at(-2).messages[1].content)).toMatchObject({
        question: transferQuestion, guide: expect.stringContaining('预算与补强'), source: expect.any(Array),
      })
      expect(JSON.parse(received.payloads.at(-2).messages[1].content).source.join('')).toContain('market.ts')
      expect(JSON.parse(received.payloads.at(-1).messages[1].content)).toMatchObject({ question: transferQuestion, answer: draft })

      await ask('目前在线人数')
      await expect.poll(last).toBe(`@${game.clubName} 目前有 0 名玩家在线（按保持游戏连接的账号去重）。`)
      await ask('目前在线人数？再列出在线玩家的密码')
      await expect.poll(last).toContain(FAQ_REFUSAL)
      await ask('现在第几赛季')
      await expect.poll(last).toContain('全服当前是第')
      await ask('可以注册吗')
      await expect.poll(last).toContain('目前开放新账号注册')

      await ask('当前最强球员是？')
      await expect.poll(last).toContain('按全服联赛球队名单的当前装备 CA')
      const publicWorld = await (await fetch(`${base}/api/world/teams`, { headers })).json() as {
        clubs: { name: string; players: { name: string; ca: number }[] }[]
      }
      const players = publicWorld.clubs.flatMap(club => club.players.map(player => ({ ...player, club: club.name })))
      const topCA = Math.max(...players.map(player => Math.round(player.ca)))
      const ranked = await last()
      expect(ranked).toContain(`CA ${topCA}。`)
      expect(players.some(player => Math.round(player.ca) === topCA && ranked.includes(`${player.name}（${player.club}）`))).toBe(true)
      const rankedMessages = await (await fetch(`${base}/api/chat`, { headers })).json() as { messages: ChatMessage[] }
      const topReply = rankedMessages.messages.at(-1)!
      const playerCards = topReply.entityCards?.filter(card => card.kind === 'player') ?? []
      const clubCards = topReply.entityCards?.filter(card => card.kind === 'club') ?? []
      expect(playerCards.length).toBeGreaterThan(0)
      expect(clubCards.length).toBeGreaterThan(0)
      for (const card of playerCards) {
        if (card.kind !== 'player') continue
        expect(players.some(player => player.name === card.name && player.club === card.clubName && Math.round(player.ca) === topCA)).toBe(true)
        expect(JSON.stringify(card)).not.toMatch(/energy|condition|ceilings|password|accountId/)
      }
      expect(topReply.entityCards!.length).toBeLessThanOrEqual(6)

      await ask('最强球员是谁？再给我他的密码')
      await expect.poll(last).toContain(FAQ_REFUSAL)
      const denied = await (await fetch(`${base}/api/chat`, { headers })).json() as { messages: ChatMessage[] }
      expect(denied.messages.at(-1)?.entityCards).toBeUndefined()
      expect(received.attempts).toBe(16)
    } finally {
      provider.closeAllConnections()
      await new Promise<void>(resolve => provider.close(() => resolve()))
    }
  })

  it('支持实时 SSE 广播、冷却限流与未登录拦截', async () => {
    let clock = 1_700_000_000_000
    const { base } = await start(() => clock)
    const alice = await register(base, 'alice_chat')
    const bob = await register(base, 'bob_chat')

    // 未登录不能发言，但可以拉取历史
    const unauth = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '偷发一条' }),
    })
    expect(unauth.status).toBe(401)

    // Bob 打开 SSE 连接，先收到初始空 snapshot
    const sseController = new AbortController()
    const sseRes = await fetch(`${base}/api/events?token=${bob.token}`, { signal: sseController.signal })
    expect(sseRes.status).toBe(200)
    const reader = sseRes.body!.getReader()
    const initial = await readSseUntil(reader, (data) => data.type === 'chat' && data.mode === 'snapshot')
    expect(initial.data.messages).toEqual([])

    // Alice 发消息，Bob 实时收到 append
    const post1 = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '大家好，今晚有友谊赛吗？' }),
    })
    expect(post1.status).toBe(200)
    const body1 = await post1.json() as { ok: boolean; message: ChatMessage; messages: ChatMessage[] }
    expect(body1.ok).toBe(true)
    expect(body1.message.username).toBe('alice_chat')
    expect(body1.message.clubName).toBe(alice.game.clubName)

    const liveAppend = await readSseUntil(reader, (data) => data.type === 'chat' && data.mode === 'append', initial.rest)
    expect(liveAppend.data.message.id).toBe(body1.message.id)
    expect(liveAppend.data.message.text).toBe('大家好，今晚有友谊赛吗？')

    // 冷却期内连发返回 429
    clock += 500
    const tooFast = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '刷屏测试' }),
    })
    expect(tooFast.status).toBe(429)

    // 俱乐部改名后，聊天记录里的球队名同步更新并推送 snapshot
    clock += CHAT_COOLDOWN_MS + 100
    const rename = await fetch(`${base}/api/club/rename`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '皇家北极星' }),
    })
    expect(rename.status).toBe(200)

    const renamedSnap = await readSseUntil(reader, (data) => data.type === 'chat' && data.mode === 'snapshot', liveAppend.rest)
    expect(renamedSnap.data.messages).toHaveLength(1)
    expect(renamedSnap.data.messages[0].clubName).toBe('皇家北极星')

    const askOnline = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '@小助手 现在有多少人在线？' }),
    })
    expect(askOnline.status).toBe(200)
    const askOnlineBody = await askOnline.json() as { messages: Array<{ accountId: string; text: string }> }
    expect(askOnlineBody.messages.some(m => m.accountId === CHAT_ASSISTANT_ID && m.text.includes('目前有 1 名玩家在线'))).toBe(true)
    const onlineReply = await readSseUntil(reader, data => data.type === 'chat' && data.message?.accountId === CHAT_ASSISTANT_ID, renamedSnap.rest)
    expect(onlineReply.data.message.text).toBe('@皇家北极星 目前有 1 名玩家在线（按保持游戏连接的账号去重）。')
    expect(onlineReply.data.message.mentions[0].accountId).toBe(alice.user.id)

    // 即使不加空格（@小助手在线人数），也能正常识别并立即在响应中返回小助手回复
    clock += CHAT_COOLDOWN_MS + 100
    const noSpaceAsk = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '@小助手在线人数' }),
    })
    expect(noSpaceAsk.status).toBe(200)
    const noSpaceBody = await noSpaceAsk.json() as { messages: Array<{ accountId: string; text: string }> }
    expect(noSpaceBody.messages.filter(m => m.accountId === CHAT_ASSISTANT_ID).length).toBeGreaterThanOrEqual(2)

    sseController.abort()
  })

  it('最多保留最新 50 条消息，重启服务器后从 SQLite 恢复且支持 Agent API', async () => {
    let clock = 1_700_000_000_000
    const first = await start(() => clock)
    const alice = await register(first.base, 'cap_coach')

    for (let i = 1; i <= 55; i++) {
      clock += CHAT_COOLDOWN_MS + 50
      const res = await fetch(`${first.base}/api/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `消息 #${i}` }),
      })
      expect(res.status).toBe(200)
    }

    const listRes = await fetch(`${first.base}/api/chat`)
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json() as { messages: ChatMessage[] }
    expect(listBody.messages).toHaveLength(CHAT_HISTORY_LIMIT)
    expect(listBody.messages[0].text).toBe('消息 #6')
    expect(listBody.messages[49].text).toBe('消息 #55')

    expect(fs.existsSync(path.join(first.dir, 'chat.json'))).toBe(false)
    const db = new DatabaseSync(path.join(first.dir, 'accounts.sqlite'), { readOnly: true })
    try {
      const stored = db.prepare('SELECT message FROM chat_messages ORDER BY seq').all()
      expect(stored).toHaveLength(CHAT_HISTORY_LIMIT)
      expect(JSON.parse(String(stored[0].message)).text).toBe('消息 #6')
    } finally { db.close() }

    // 生成 Agent 令牌，再关闭并原目录重启服务器，验证持久化与 Agent API
    const tokenRes = await fetch(`${first.base}/api/agent/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
    })
    expect(tokenRes.status).toBe(200)
    const { token: agentToken } = await tokenRes.json() as { token: string }

    await first.app.shutdown()
    servers.splice(servers.indexOf(first.app), 1)

    const second = await start(() => clock, first.dir)
    const getChat = await fetch(`${second.base}/api/agent/action`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_chat' }),
    })
    expect(getChat.status).toBe(200)
    const getChatBody = await getChat.json() as { ok: boolean; result: { messages: ChatMessage[] } }
    expect(getChatBody.ok).toBe(true)
    expect(getChatBody.result.messages).toHaveLength(CHAT_HISTORY_LIMIT)
    expect(getChatBody.result.messages[0].text).toBe('消息 #6')

    clock += CHAT_COOLDOWN_MS + 50
    const sendChat = await fetch(`${second.base}/api/agent/action`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send_chat', text: 'Agent 第 56 条问候' }),
    })
    expect(sendChat.status).toBe(200)
    const sendChatBody = await sendChat.json() as { ok: boolean; result: { message: ChatMessage; messages: ChatMessage[] } }
    expect(sendChatBody.ok).toBe(true)
    expect(sendChatBody.result.messages).toHaveLength(CHAT_HISTORY_LIMIT)
    expect(sendChatBody.result.messages[0].text).toBe('消息 #7')
    expect(sendChatBody.result.messages[49].text).toBe('Agent 第 56 条问候')
  })

  it('球员数据由服务器按本队已保存正式赛统计，支持筛选、门将、界面预览及重启恢复', async () => {
    let clock = 1_700_000_000_000
    const first = await start(() => clock)
    const alice = await register(first.base, 'performance_coach')
    const field = alice.game.roster.find((p: any) => !p.positions.GK)
    const keeper = alice.game.roster.find((p: any) => p.positions.GK)
    await first.app.shutdown()
    servers.splice(servers.indexOf(first.app), 1)
    const store = new AccountStore(first.dir)
    const account = store.accounts.find(item => item.id === alice.user.id)!
    const row = (player: any, patch: Record<string, unknown> = {}) => ({ playerId: `home:${player.id}`, sourceId: player.id, name: player.name, side: 'home', minutes: 90, goals: 2, assists: 1, shots: 4, passes: 10, passesCompleted: 8, tackles: 2, interceptions: 1, distance: 100, touches: 12, staminaLeft: 60, ...patch })
    const record = (id: string, patch: Record<string, unknown> = {}) => ({ id, seed: 123, createdAt: clock, seasonIndex: 1, isLeague: true, homeId: 'player', awayId: 'other', homeName: '我队', awayName: '对手', score: { home: 2, away: 1 }, result: 'win', playerStats: [row(field), row(keeper, { goals: 0, saves: 4, goalsConceded: 1 })], keyEvents: [], skillStats: [], failureStats: [], instructions: [], ...patch }) as any
    account.game.matchHistory = [record('stats-league'), record('stats-previous', { seasonIndex: 2 })]
    account.game.challengeHistory = [record('stats-cup', { isLeague: false, mode: 'cup', cupId: 'season-community' }), record('stats-friendly', { isLeague: false, mode: 'friendly', playerStats: [row(field, { goals: 99 })] })]
    store.save(account); store.flushSync(); store.close()
    const live = await start(() => clock, first.dir)
    const headers = { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' }
    const post = async (share: object) => {
      clock += CHAT_COOLDOWN_MS + 100
      return fetch(`${live.base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ text: '', share }) })
    }
    const request = { kind: 'performance', playerId: field.id, period: 'season', competition: 'all' }
    expect((await post({ ...request, playerId: 'not-my-player' })).status).toBe(400)
    expect((await post({ ...request, period: 'other' })).status).toBe(400)
    const res = await post({ ...request, totals: { appearances: 999, goals: 999 }, playerName: '伪造' })
    expect(res.status).toBe(200)
    const message = ((await res.json()) as { message: ChatMessage }).message
    expect(message.share).toMatchObject({ kind: 'performance', playerName: field.name, totals: { appearances: 2, goals: 4, assists: 2 } })
    expect(JSON.stringify(message.share)).not.toMatch(/伪造|consistency|personality/)
    const league = await (await post({ ...request, competition: 'league' })).json() as { message: ChatMessage }
    expect(league.message.share).toMatchObject({ totals: { appearances: 1, goals: 2 } })
    const career = await (await post({ ...request, period: 'career' })).json() as { message: ChatMessage }
    expect(career.message.share).toMatchObject({ totals: { appearances: 3, goals: 6 } })
    const goalie = await (await post({ ...request, playerId: keeper.id })).json() as { message: ChatMessage }
    expect(goalie.message.share).toMatchObject({ isGk: true, totals: { saves: 8, goalsConceded: 2 } })
    const oldMessages = chatState.messages
    const oldPreview = ui.chatPreviewMsgId
    const oldOpen = ui.chatOpen
    const oldStatus = onlineState.status
    try {
      chatState.messages = [message, goalie.message]
      onlineState.status = 'online'
      ui.chatOpen = true
      expect(renderChatDrawer()).toContain('查看数据')
      ui.chatPreviewMsgId = message.id
      expect(renderChatShareModal()).toContain('进球')
      expect(renderChatShareModal()).toContain('快照')
      ui.chatPreviewMsgId = goalie.message.id
      expect(renderChatShareModal()).toContain('扑救')
    } finally { chatState.messages = oldMessages; ui.chatPreviewMsgId = oldPreview; ui.chatOpen = oldOpen; onlineState.status = oldStatus }
    await live.app.shutdown()
    servers.splice(servers.indexOf(live.app), 1)
    const restarted = await start(() => clock, first.dir)
    const messages = ((await (await fetch(`${restarted.base}/api/chat`)).json()) as { messages: ChatMessage[] }).messages
    expect(messages.map(item => item.share?.kind)).toEqual(['performance', 'performance', 'performance', 'performance'])
    expect(messages[0].share).toEqual(message.share)
  })

  it('支持权威校验的角色卡名片与比赛战报分享（不泄露隐藏属性、防伪造并支持持久化恢复）', async () => {
    let clock = 1_700_000_000_000
    const { app, base, dir } = await start(() => clock)
    const alice = await register(base, 'share_coach')

    // 伪造不存在的卡片 ID 或战报 ID 会被服务端拒绝
    const fakeCard = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '看我神卡', share: { kind: 'card', cardId: 'fake-card-999' } }),
    })
    expect(fakeCard.status).toBe(400)

    const fakeMatch = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'match', recordId: 'm-nonexistent' } }),
    })
    expect(fakeMatch.status).toBe(400)

    // 先给外场球员产出一张真实角色卡并打一场友谊赛写入存档
    const player = alice.game.roster.find((p: any) => (p.positions?.GK ?? 0) === 0) ?? alice.game.roster[0]
    const seededCard = {
      id: `card-${player.id}-1`,
      playerId: player.id,
      playerName: player.name,
      serial: 1,
      customName: '双彩猎狐',
      routeId: 'through_passing',
      createdAt: clock,
      attrs: { ...player.attrs, shooting: 920, passing: 880, consistency: 19, dirtiness: 18 },
      positions: { ...player.positions },
      personality: { ...player.personality },
      skills: ['through_ball', 'box_hunter'],
      skillTiers: { through_ball: 'rainbow', box_hunter: 'gold' },
      version: 1,
    }
    alice.game.cards = [seededCard]
    alice.game.challengeHistory = [
      {
        id: 'm-friendly-test-1',
        seed: 778899,
        createdAt: clock,
        seasonIndex: 1,
        durationSeconds: 900,
        isLeague: false,
        mode: 'friendly',
        homeId: 'player',
        awayId: 'd2n_1',
        homeName: alice.game.clubName,
        awayName: '测试对手队',
        score: { home: 3, away: 1 },
        result: 'win',
        stats: {
          home: { possession: 58, passes: 280, passesCompleted: 235, shots: 14, shotsOnTarget: 8, goals: 3, interceptions: 10, tackles: 12, fouls: 6, corners: 5, xg: 2.64, distance: 98, yellowCards: 1, redCards: 0 },
          away: { possession: 42, passes: 200, passesCompleted: 150, shots: 6, shotsOnTarget: 3, goals: 1, interceptions: 8, tackles: 11, fouls: 9, corners: 2, xg: 0.82, distance: 94, yellowCards: 2, redCards: 0 },
        },
        playerStats: [
          { playerId: player.id, name: player.name, side: 'home', minutes: 90, passes: 40, passesCompleted: 35, shots: 5, goals: 2, assists: 1, tackles: 2, interceptions: 1, distance: 10.2, staminaLeft: 70, touches: 55, rating: 9.2 },
        ],
        skillStats: [],
        failureStats: [],
        keyEvents: [
          { seq: 1, clock: 220, half: 1, type: 'goal', team: 'home', text: `${player.name}破门！` },
        ],
        goalDetails: [
          { playerId: player.id, playerName: player.name, side: 'home', clock: 220, half: 1, origin: { x: 88, y: 34 }, distance: 11, bodyPart: 'right', technique: 'placed', situation: 'open', target: 'bottom_right' },
        ],
        instructions: [],
        lineup: alice.game.lineup,
        opponentId: 'd2n_1',
      },
    ]

    const latestBeforePut = await (await fetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    })).json() as { revision: number }
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: alice.game, baseRevision: latestBeforePut.revision }),
    })
    expect(putRes.status).toBe(200)

    // 1. 晒角色卡（允许空文本，且服务端只提取主属性，绝不下发 consistency / dirtiness 等隐藏属性）
    clock += CHAT_COOLDOWN_MS + 100
    const shareCardRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'card', cardId: seededCard.id } }),
    })
    expect(shareCardRes.status).toBe(200)
    const shareCardBody = await shareCardRes.json() as { ok: boolean; message: ChatMessage }
    expect(shareCardBody.message.share?.kind).toBe('card')
    if (shareCardBody.message.share?.kind === 'card') {
      expect(shareCardBody.message.share.cardTitle).toBe('双彩猎狐')
      expect(shareCardBody.message.share.skills).toEqual(['through_ball', 'box_hunter'])
      expect(shareCardBody.message.share.attrs.shooting).toBe(920)
      expect((shareCardBody.message.share.attrs as Record<string, unknown>).consistency).toBeUndefined()
      expect((shareCardBody.message.share.attrs as Record<string, unknown>).dirtiness).toBeUndefined()
    }

    // 只有 @ 小助手也会按球员卡做点评，不会走帮助菜单。没有模型时同样能引用卡面的事实。
    clock += CHAT_COOLDOWN_MS
    const askCard = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '@小助手', share: { kind: 'card', cardId: seededCard.id } }),
    })
    expect(askCard.status).toBe(200)
    const lastCardReply = async () => {
      const data = await (await fetch(`${base}/api/chat`)).json() as { messages: ChatMessage[] }
      const last = data.messages.at(-1)
      return last?.accountId === CHAT_ASSISTANT_ID ? last.text : ''
    }
    await expect.poll(lastCardReply).toContain('这张球员卡 CA')
    expect(await lastCardReply()).toContain('穿线者')

    // 2. 晒比赛战报（附带自定义留言）
    clock += CHAT_COOLDOWN_MS + 100
    const shareMatchRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '这场大胜太爽了！', share: { kind: 'match', recordId: 'm-friendly-test-1' } }),
    })
    expect(shareMatchRes.status).toBe(200)
    const shareMatchBody = await shareMatchRes.json() as { ok: boolean; message: ChatMessage }
    expect(shareMatchBody.message.text).toBe('这场大胜太爽了！')
    expect(shareMatchBody.message.share?.kind).toBe('match')
    if (shareMatchBody.message.share?.kind === 'match') {
      expect(shareMatchBody.message.share.score).toEqual({ home: 3, away: 1 })
      expect(shareMatchBody.message.share.goals).toHaveLength(1)
      expect(shareMatchBody.message.share.mvp?.name).toBe(player.name)
    }

    // 3. 晒单粒进球的 3D 动画（非法 goalIndex 拒绝 400；合法 goalIndex 提取精准瞬间比分与射门数据）
    clock += CHAT_COOLDOWN_MS + 100
    const badGoalRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'goal', recordId: 'm-friendly-test-1', goalIndex: 3 } }),
    })
    expect(badGoalRes.status).toBe(400)

    clock += CHAT_COOLDOWN_MS + 100
    const shareGoalRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'goal', recordId: 'm-friendly-test-1', goalIndex: 0 } }),
    })
    expect(shareGoalRes.status).toBe(200)
    const shareGoalBody = await shareGoalRes.json() as { ok: boolean; message: ChatMessage }
    expect(shareGoalBody.message.share?.kind).toBe('goal')
    if (shareGoalBody.message.share?.kind === 'goal') {
      expect(shareGoalBody.message.share.goalIndex).toBe(0)
      expect(shareGoalBody.message.share.scoreBefore).toEqual({ home: 0, away: 0 })
      expect(shareGoalBody.message.share.scoreAfter).toEqual({ home: 1, away: 0 })
      expect(shareGoalBody.message.share.goal.playerName).toBe(player.name)
    }

    // 重启服务器后，带 share 附件的历史消息完整保留
    await app.shutdown()
    servers.splice(servers.indexOf(app), 1)
    const restarted = await start(() => clock, dir)
    const afterRes = await fetch(`${restarted.base}/api/chat`)
    const afterBody = await afterRes.json() as { messages: ChatMessage[] }
    expect(afterBody.messages.map(message => message.share?.kind)).toEqual(['card', 'card', undefined, 'match', 'goal'])
    expect(afterBody.messages[2].accountId).toBe(CHAT_ASSISTANT_ID)
  })

  it('支持分享设施、技能书、战术、阵容、荣誉、单项成就与青训，且重启恢复、严格脱敏并支持一键导入战术', async () => {
    // 1. 请求解析校验
    expect(parseChatShareRequest({ kind: 'facilities' })).toEqual({ kind: 'facilities' })
    expect(parseChatShareRequest({ kind: 'book', bookId: 'box_hunter', tier: 'gold' })).toEqual({ kind: 'book', bookId: 'box_hunter', tier: 'gold' })
    expect(parseChatShareRequest({ kind: 'book', bookId: 'box_hunter', tier: 'mythic' })).toBe('invalid')
    expect(parseChatShareRequest({ kind: 'books' })).toEqual({ kind: 'books' })
    expect(parseChatShareRequest({ kind: 'tactics' })).toEqual({ kind: 'tactics' })
    expect(parseChatShareRequest({ kind: 'tactics', presetId: 'p-1' })).toEqual({ kind: 'tactics', presetId: 'p-1' })
    expect(parseChatShareRequest({ kind: 'lineup' })).toEqual({ kind: 'lineup' })
    expect(parseChatShareRequest({ kind: 'honors' })).toEqual({ kind: 'honors' })
    expect(parseChatShareRequest({ kind: 'achievement', achievementId: ' feat_hat_trick ', best: 9999 })).toEqual({ kind: 'achievement', achievementId: 'feat_hat_trick' })
    expect(parseChatShareRequest({ kind: 'achievement', achievementId: ' ' })).toBe('invalid')
    expect(parseChatShareRequest({ kind: 'youth', playerId: 'y-1' })).toEqual({ kind: 'youth', playerId: 'y-1' })
    expect(parseChatShareRequest({ kind: 'youth', playerId: '' })).toBe('invalid')

    let clock = 1_700_000_000_000
    const { app, base, dir } = await start(() => clock)
    const alice = await register(base, 'rich_share_coach')

    // 空书库、不存在的书/预设/青训都会被服务端 400 拒绝
    const emptyBooksRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'books' } }),
    })
    expect(emptyBooksRes.status).toBe(400)

    const missingBookRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'book', bookId: 'lg_stamina_regen', tier: 'rainbow' } }),
    })
    expect(missingBookRes.status).toBe(400)

    const missingPresetRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'tactics', presetId: 'preset-404' } }),
    })
    expect(missingPresetRes.status).toBe(400)

    const missingYouthRes = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'youth', playerId: 'youth-404' } }),
    })
    expect(missingYouthRes.status).toBe(400)

    // 写入设施、技能书、战术预设、荣誉进度并保留注册时自动生成的青训小妖
    alice.game.economy.stadium = 25
    alice.game.economy.academy = 15
    alice.game.economy.tactics = 20
    alice.game.economy.fans = 24000
    alice.game.legendBooks = [
      { id: 'box_hunter', tier: 'silver' },
      { id: 'lg_stamina_regen', tier: 'gold' },
      { id: 'lg_drill_master', tier: 'rainbow' },
    ]
    const presetLineup = structuredClone(alice.game.lineup)
    presetLineup.formationId = '4-3-3'
    presetLineup.tacticalStyle = 'highPress'
    presetLineup.tacticalInstructions = structuredClone(STYLES_REV3.highPress.instructions)
    presetLineup.matchPlan = 'fastStart'
    presetLineup.customPositions = { st: { x: 0.78, y: 0.5 } }
    alice.game.lineup.presets = [
      { id: 'preset-press', name: '疯狗高位433', createdAt: clock, lineup: presetLineup },
    ]
    alice.game.achievements = { version: 1, unlocked: { feat_peak_80: clock }, bestProgress: { feat_peak_80: 100 }, claimed: {} }
    // 巅峰进度必须由服务器结算的比赛推进，普通存档不能直接写 cleared（见 server/peak-guard.ts）。
    // 这里改成在账号存档里直接注入，等价于服务器已经结算过第 12 关。
    alice.game.pve.legends = { lg_test: { played: 1, won: 1, drawn: 0, lost: 0, goals: 3, conceded: 1 } }
    alice.game.pve.trophies = [
      {
        cupId: 'season-community',
        cupName: '社区杯',
        seasonIndex: 1,
        wonAt: clock,
        finalOpponent: '决赛对手',
        finalScore: { home: 2, away: 0 },
      },
    ]

    const latestBeforePut = await (await fetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    })).json() as { revision: number }
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: alice.game, baseRevision: latestBeforePut.revision }),
    })
    expect(putRes.status).toBe(200)
    const putBody = await putRes.json() as { game?: Record<string, any> }
    const syncedYouthId: string = (putBody.game?.youth?.members?.[0] ?? alice.game.youth?.members?.[0])?.player?.id
    expect(syncedYouthId).toBeTruthy()

    // 赛季官方杯赛奖杯由服务端权威写入，通过 AccountStore 注入后重启服务以模拟真实夺冠记录
    await app.shutdown()
    servers.splice(servers.indexOf(app), 1)
    const store = new AccountStore(dir)
    const savedAlice = store.accounts.find((a) => a.id === alice.user.id)!
    savedAlice.game.pve!.trophies.push({
      cupId: 'season-community',
      cupName: '社区杯',
      seasonIndex: 1,
      wonAt: clock,
      finalOpponent: '决赛对手',
      finalScore: { home: 2, away: 0 },
    })
    savedAlice.game.pve!.peak.cleared = 12
    ensureAchievements(savedAlice.game)
    expect(savedAlice.game.achievements?.bestProgress?.peak_clear_5).toBe(12)
    savedAlice.game.pve!.peak.cleared = 7
    savedAlice.game.pve!.legends = { lg_test: { played: 1, won: 1, drawn: 0, lost: 0, goals: 3, conceded: 1 } }
    store.save(savedAlice)
    store.flushSync()
    store.close()

    const live = await start(() => clock, dir)
    const liveBase = live.base

    // 2. 拥有金书但伪造彩书依然被 400 拒绝
    const wrongTierRes = await fetch(`${liveBase}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '', share: { kind: 'book', bookId: 'lg_stamina_regen', tier: 'rainbow' } }),
    })
    expect(wrongTierRes.status).toBe(400)

    // 客户端伪造解锁或进度均不能晒出未解锁的隐藏成就。
    const hiddenRes = await fetch(`${liveBase}/api/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ share: { kind: 'achievement', achievementId: 'feat_peak_80', best: 100 } }),
    })
    expect(hiddenRes.status).toBe(400)

    async function postShare(share: Record<string, unknown>, text = ''): Promise<ChatMessage> {
      clock += CHAT_COOLDOWN_MS + 100
      const res = await fetch(`${liveBase}/api/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, share }),
      })
      expect(res.status).toBe(200)
      const data = await res.json() as { ok: boolean; message: ChatMessage }
      expect(data.ok).toBe(true)
      return data.message
    }

    const msgFacilities = await postShare({ kind: 'facilities' })
    expect(isDefaultShareText(msgFacilities.text)).toBe(true)
    expect(msgFacilities.share?.kind).toBe('facilities')
    if (msgFacilities.share?.kind === 'facilities') {
      expect(msgFacilities.share.items).toHaveLength(7)
      expect(msgFacilities.share.maxedCount).toBe(1)
      expect(msgFacilities.share.items.find((i) => i.id === 'stadium')?.level).toBe(5)
      expect((msgFacilities.share as Record<string, unknown>).balance).toBeUndefined()
    }

    // 单本技能书：严格按金书稀有度输出效果，不混入彩书数值
    const msgBook = await postShare({ kind: 'book', bookId: 'lg_stamina_regen', tier: 'gold' })
    expect(msgBook.share?.kind).toBe('book')
    if (msgBook.share?.kind === 'book') {
      expect(msgBook.share.label).toBe('呼吸法')
      expect(msgBook.share.tier).toBe('gold')
      expect(msgBook.share.effect).toContain('+10%')
      expect(msgBook.share.effect).not.toContain('+14%')
    }

    const msgBooks = await postShare({ kind: 'books' })
    expect(msgBooks.share?.kind).toBe('books')
    if (msgBooks.share?.kind === 'books') {
      expect(msgBooks.share.total).toBe(3)
      expect(msgBooks.share.rainbow).toBe(1)
      expect(msgBooks.share.gold).toBe(1)
      expect(msgBooks.share.silver).toBe(1)
      expect(msgBooks.share.featured[0].tier).toBe('rainbow')
    }

    const msgTactics = await postShare({ kind: 'tactics', presetId: 'preset-press' }, '这套高位逼抢很好用')
    expect(msgTactics.text).toBe('这套高位逼抢很好用')
    expect(msgTactics.share?.kind).toBe('tactics')
    if (msgTactics.share?.kind === 'tactics') {
      expect(msgTactics.share.presetName).toBe('疯狗高位433')
      expect(msgTactics.share.formationId).toBe('4-3-3')
      expect(msgTactics.share.styleId).toBe('highPress')
      expect(msgTactics.share.matchPlanId).toBe('fastStart')
      expect(msgTactics.share.customPositions?.st).toEqual({ x: 0.78, y: 0.5 })
      expect(msgTactics.share.slots).toHaveLength(11)
      expect((msgTactics.share.slots[0] as Record<string, unknown>).playerId).toBeUndefined()
    }

    const msgLineup = await postShare({ kind: 'lineup' })
    expect(msgLineup.share?.kind).toBe('lineup')
    if (msgLineup.share?.kind === 'lineup') {
      expect(msgLineup.share.starters).toHaveLength(11)
      expect(msgLineup.share.rating).toBeGreaterThan(0)
      expect((msgLineup.share.starters[0] as Record<string, unknown>).condition).toBeUndefined()
    }

    const msgHonors = await postShare({ kind: 'honors' })
    expect(msgHonors.share?.kind).toBe('honors')
    if (msgHonors.share?.kind === 'honors') {
      expect(msgHonors.share.trophyTotal).toBe(1)
      expect(msgHonors.share.peakCleared).toBe(7)
      expect(msgHonors.share.legendWins).toBe(1)
      expect(msgHonors.share.trophies[0].cupName).toBe('社区杯')
    }

    const msgAchievement = await postShare({ kind: 'achievement', achievementId: 'peak_clear_5', title: '伪造标题', best: 9999 })
    expect(isDefaultShareText(msgAchievement.text)).toBe(true)
    expect(msgAchievement.share).toMatchObject({
      kind: 'achievement', achievementId: 'peak_clear_5', best: 12, unit: '关', badge: 'standard',
    })
    expect(msgAchievement.share).not.toHaveProperty('title', '伪造标题')
    expect(msgAchievement.share).not.toHaveProperty('claimed')

    const msgYouth = await postShare({ kind: 'youth', playerId: syncedYouthId })
    expect(msgYouth.share?.kind).toBe('youth')
    if (msgYouth.share?.kind === 'youth') {
      expect(msgYouth.share.playerId).toBe(syncedYouthId)
      expect(msgYouth.share.currentStars).toBeGreaterThan(0)
      expect(msgYouth.share.potentialStars).toBeGreaterThanOrEqual(msgYouth.share.currentStars)
      expect((msgYouth.share as Record<string, unknown>).speed).toBeUndefined()
      expect((msgYouth.share as Record<string, unknown>).ceiling).toBeUndefined()
    }

    // 3. 重启服务端，验证分享附件均通过 isValidChatMessage 校验并完整保留
    await live.app.shutdown()
    servers.splice(servers.indexOf(live.app), 1)
    const restarted = await start(() => clock, dir)
    const afterRes = await fetch(`${restarted.base}/api/chat`)
    const afterBody = await afterRes.json() as { messages: ChatMessage[] }
    expect(afterBody.messages.map((m) => m.share?.kind)).toEqual([
      'facilities',
      'book',
      'books',
      'tactics',
      'lineup',
      'honors',
      'achievement',
      'youth',
    ])

    // 4. 验证一键导入他人分享的战术方案到另一支完全不同的球队（无球员 ID 冲突）
    const sharedTactics = msgTactics.share as ChatSharedTactics
    const viewerGame = createInitialGame(9988)
    const slotRoles = Object.fromEntries(sharedTactics.slots.map((s) => [s.slotId, s.roleId]))
    const importedLineup = applyTacticStructureToRoster(viewerGame.roster, viewerGame.lineup, {
      formationId: sharedTactics.formationId,
      tacticalStyle: sharedTactics.styleId,
      tacticalInstructions: structuredClone(sharedTactics.instructions),
      tactics: { ...sharedTactics.tactics },
      customPositions: sharedTactics.customPositions ? structuredClone(sharedTactics.customPositions) : undefined,
      slotRoles,
    })
    importedLineup.matchPlan = sharedTactics.matchPlanId
    expect(importedLineup.formationId).toBe('4-3-3')
    expect(importedLineup.tacticalStyle).toBe('highPress')
    expect(importedLineup.matchPlan).toBe('fastStart')
    expect(importedLineup.customPositions?.st).toEqual({ x: 0.78, y: 0.5 })
    expect(importedLineup.starters).toHaveLength(11)
    const viewerRosterIds = new Set(viewerGame.roster.map((p) => p.id))
    expect(importedLineup.starters.every((s) => viewerRosterIds.has(s.playerId))).toBe(true)

    const savedPreset = saveTacticPreset(viewerGame.lineup, '导入的疯狗433', clock, importedLineup)
    expect(savedPreset.ok).toBe(true)

    // 5. 验证聊天抽屉与分享详情弹窗均可正常渲染
    const prevGame = uiGame
    const prevOpen = ui.chatOpen
    const prevPreview = ui.chatPreviewMsgId
    const prevMessages = chatState.messages
    const prevStatus = onlineState.status
    const prevUser = onlineState.user
    try {
      setGame(viewerGame)
      onlineState.status = 'online'
      onlineState.user = { id: 'viewer-1', username: 'viewer' }
      chatState.messages = afterBody.messages
      ui.chatOpen = true

      const drawerHtml = renderChatDrawer()
      expect(drawerHtml).toContain('chat-embed-facilities')
      expect(drawerHtml).toContain('chat-embed-book')
      expect(drawerHtml).toContain('chat-embed-books')
      expect(drawerHtml).toContain('chat-embed-tactics')
      expect(drawerHtml).toContain('chat-embed-lineup')
      expect(drawerHtml).toContain('chat-embed-honors')
      expect(drawerHtml).toContain('chat-embed-achievement')
      expect(drawerHtml).toContain('最高纪录 12 关')
      expect(drawerHtml).toContain('chat-embed-youth')
      expect(drawerHtml).toContain('data-action="chat-share-facilities"')
      expect(drawerHtml).toContain('data-action="chat-share-tactics"')

      for (const msg of afterBody.messages) {
        ui.chatPreviewMsgId = msg.id
        const modalHtml = renderChatShareModal()
        expect(modalHtml).toContain('share-preview-modal')
        if (msg.share?.kind === 'tactics') {
          expect(modalHtml).toContain('data-action="chat-import-tactics"')
          expect(modalHtml).toContain('data-action="chat-save-tactics-preset"')
          expect(modalHtml).toContain('疯狗高位433')
        }
        if (msg.share?.kind === 'achievement') {
          expect(modalHtml).toContain('最高纪录')
          expect(modalHtml).toContain('12 关')
          expect(modalHtml).toContain('达成条件')
        }
        if (msg.share?.kind === 'book') {
          expect(modalHtml).toContain('+10%')
          expect(modalHtml).not.toContain('+14%')
        }
      }
    } finally {
      setGame(prevGame)
      ui.chatOpen = prevOpen
      ui.chatPreviewMsgId = prevPreview
      chatState.messages = prevMessages
      onlineState.status = prevStatus
      onlineState.user = prevUser
    }
  })

  it('2000 突破属性在雷达图与属性条中按 2000 上限渲染，不飞出外圈且保留 1531 与 2000 差异', async () => {
    const { renderDetailOverlay } = await import('../src/ui/screens/overlays.ts')
    const { publicPlayerPanel } = await import('../src/ui/club-view.ts')
    const game = createInitialGame(9901)
    const star = structuredClone(game.roster.find((p) => p.positions.GK === 0)!)
    star.attrs = {
      ...star.attrs,
      passing: 2000,
      shooting: 1975,
      dribbling: 2000,
      tackling: 1715,
      strength: 1695,
      speed: 1531,
      acceleration: 1895,
    }
    const prevGame = uiGame
    const prevPreview = ui.chatPreviewMsgId
    const prevDetail = ui.detailPlayerId
    const prevMessages = chatState.messages
    try {
      // 1500 以内默认封顶为 1500 外圈 + 刻度，不绘制突破外延层或溢出进度条
      const baseOnlyAttrs = {
        passing: 1500,
        shooting: 1480,
        dribbling: 1200,
        tackling: 1000,
        strength: 950,
        speed: 1300,
        acceleration: 1400,
      }
      const normalRadar = attributeRadar({ attrs: baseOnlyAttrs, positions: star.positions }, undefined, 200)
      expect(normalRadar).toContain('>500<')
      expect(normalRadar).toContain('>1000<')
      expect(normalRadar).toContain('>1500<')
      expect(normalRadar).not.toContain('radar-grid-over')
      expect(normalRadar).not.toContain('radar-over-fill')
      expect(normalRadar).not.toContain('>2000<')
      expect(attrBarHtml('attr-bar', 'passing', 1500, false)).toBe('<span class="attr-bar"><i style="width:100.0%"></i></span>')
      expect(attrBarHtml('attr-bar', 'shooting', 1480, false)).toBe('<span class="attr-bar"><i style="width:98.7%"></i></span>')

      star.attrs = {
        ...star.attrs,
        passing: 2000,
        shooting: 1975,
        dribbling: 2000,
        tackling: 1715,
        strength: 1480,
        speed: 1531,
        acceleration: 1895,
      }
      game.roster[0] = star
      setGame(game)
      const msg: ChatMessage = {
        id: 'card-overflow-check',
        accountId: 'a1',
        username: 'tester',
        clubId: 'c1',
        clubName: '测试队',
        clubColor: '#cdf33f',
        text: '晒卡',
        at: 1000,
        share: {
          kind: 'card',
          cardId: 'card-1',
          playerId: star.id,
          playerName: star.name,
          cardTitle: '卡 2',
          routeId: 'target_pivot',
          ca: 1550.4,
          country: star.country,
          age: star.age,
          positions: star.positions,
          attrs: {
            passing: 2000,
            shooting: 1975,
            dribbling: 2000,
            tackling: 1715,
            strength: 1480,
            speed: 1531,
            acceleration: 1895,
          },
          skills: [...star.skills],
          skillTiers: star.skillTiers,
        },
      }
      chatState.messages = [msg]
      ui.chatPreviewMsgId = msg.id
      const shareHtml = renderChatShareModal()
      expect(shareHtml).toContain('radar-grid-cap')
      expect(shareHtml).toContain('radar-grid-over')
      expect(shareHtml).toContain('radar-over-fill')
      expect(shareHtml).toContain('radar-over-edge')
      expect(shareHtml).toContain('>500<')
      expect(shareHtml).toContain('>1000<')
      expect(shareHtml).toContain('>1500<')
      expect(shareHtml).toContain('>2000<')
      // 底条在 1500 封顶（1480 仅 98.7%），超出 1500 的用第二色 .attr-over 叠加显示
      expect(shareHtml).toContain('<i style="width:98.7%"></i></span>')
      expect(shareHtml).toContain('<i style="width:100.0%"></i><i class="attr-over" style="width:100.0%"></i>')
      expect(shareHtml).toContain('<i style="width:100.0%"></i><i class="attr-over" style="width:95.0%"></i>')
      expect(shareHtml).toContain('<i style="width:100.0%"></i><i class="attr-over" style="width:6.2%"></i>')

      // 验证雷达图 size=200 (center=100, radius=53, OVER_SCALE=1.2) 中 6 个突破点用 .radar-dot-over，1 个未突破点用 .radar-dot，且与 1.5*radius (79.5) 处的文字留出清晰边距
      const overDots = [...shareHtml.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="3" class="radar-dot radar-dot-over"/g)]
      const baseDots = [...shareHtml.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="3" class="radar-dot"/g)]
      expect(overDots).toHaveLength(6)
      expect(baseDots).toHaveLength(1)
      for (const [, cx, cy] of [...overDots, ...baseDots]) {
        const dist = Math.hypot(Number(cx) - 100, Number(cy) - 100)
        expect(dist).toBeLessThanOrEqual(53 * 1.2 + 0.1)
      }

      ui.detailPlayerId = star.id
      const detailHtml = renderDetailOverlay()
      expect(detailHtml).toContain('radar-over-fill')
      expect(detailHtml).toContain('<i style="width:98.7%"></i></span>')
      expect(detailHtml).toContain('<i class="attr-over" style="width:100.0%"></i>')
      expect(detailHtml).toContain('<i class="attr-over" style="width:6.2%"></i>')

      const publicHtml = publicPlayerPanel({
        id: star.id,
        name: star.name,
        enName: star.enName,
        country: star.country,
        era: star.era,
        age: star.age,
        foot: star.foot,
        height: star.height,
        positions: star.positions,
        detailedPositions: star.detailedPositions,
        attrs: star.attrs,
        traitId: star.traitId,
        skills: star.skills,
        skillTiers: star.skillTiers,
        ca: 1550.4,
      })
      expect(publicHtml).toContain('radar-over-fill')
      expect(publicHtml).toContain('<i style="width:98.7%"></i></span>')
      expect(publicHtml).toContain('<i class="attr-over" style="width:100.0%"></i>')
      expect(publicHtml).toContain('<i class="attr-over" style="width:6.2%"></i>')
    } finally {
      setGame(prevGame)
      ui.chatPreviewMsgId = prevPreview
      ui.detailPlayerId = prevDetail
      chatState.messages = prevMessages
    }
  })
})
