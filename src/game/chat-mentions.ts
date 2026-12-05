export const CHAT_ASSISTANT_NAME = '小助手'
export const CHAT_ASSISTANT_ID = 'system:chat-assistant'
export const CHAT_MENTION_LIMIT = 5
export const CHAT_MENTION_SUGGESTIONS = 8

/** 新消息使用球队名；用户名字段仅兼容旧聊天记录。提醒按账号 ID 投递。 */
export type ChatMention = { accountId: string; clubName?: string; username?: string }
export type ChatMentionMatch = { name: string; start: number; end: number }

export const chatUsernameKey = (name: string): string => name.toLowerCase()
export const isChatAssistantName = (name: string): boolean => chatUsernameKey(name) === chatUsernameKey(CHAT_ASSISTANT_NAME)
export const isChatUsername = (name: string): boolean => /^[\p{L}\p{N}_-]{2,24}$/u.test(name)
const MAX_MENTION_NAME_LENGTH = 48
export const isChatMentionQuery = (query: string): boolean => query.length <= MAX_MENTION_NAME_LENGTH && !/[\u0000-\u001f\u007f<>]/u.test(query)
export const isChatClubMentionName = (name: string): boolean => !!name.trim() && isChatMentionQuery(name)
const mentionStarts = () => /(^|[^\p{L}\p{N}\p{M}_@＠-])[@＠]/gu

/** 只匹配已知名称，支持空格和标点，名称重叠时先匹配完整长名。 */
export function matchChatMentionNames(text: string, names: readonly string[]): ChatMentionMatch[] {
  const candidates = [...new Set(names.filter(isChatClubMentionName))]
    .sort((a, b) => b.length - a.length)
    .map(name => ({ name, key: name.toLowerCase() }))
  const matches: ChatMentionMatch[] = []
  for (const match of text.matchAll(mentionStarts())) {
    const start = match.index + match[1].length
    if (start < (matches.at(-1)?.end ?? 0)) continue
    const from = start + 1
    const candidate = candidates.find(({ name, key }) => text.slice(from, from + name.length).toLowerCase() === key
      && (isChatAssistantName(name) || !/^[\p{L}\p{N}\p{M}_@＠-]/u.test(text.slice(from + name.length))))
    if (candidate) matches.push({ name: candidate.name, start, end: from + candidate.name.length })
  }
  return matches
}

/** 仅供恢复以用户名提及的旧聊天。 */
export function chatMentionTokens(text: string): { username: string; start: number; end: number }[] {
  return [...text.matchAll(/(^|[^\p{L}\p{N}_@＠-])[@＠]([\p{L}\p{N}_-]{2,24})(?![\p{L}\p{N}_-])/gu)].map(match => ({
    username: match[2],
    start: match.index + match[1].length,
    end: match.index + match[0].length,
  }))
}

/** 正在编辑的 @球队名；已选中名称后继续输正文时不重新打开候选。 */
export function chatMentionDraft(text: string, cursor: number, knownNames: readonly string[] = [CHAT_ASSISTANT_NAME]): { start: number; end: number; query: string } | null {
  const match = [...text.slice(0, cursor).matchAll(mentionStarts())].at(-1)
  if (!match) return null
  const start = match.index + match[1].length
  const query = text.slice(start + 1, cursor)
  if (!isChatMentionQuery(query)) return null
  const token = matchChatMentionNames(text.slice(start), knownNames).find(item => item.start === 0)
  if (token && start + token.end < cursor && !knownNames.some(name => name.toLowerCase().startsWith(query.toLowerCase()))) return null
  const suffix = /^[\p{L}\p{N}\p{M}_-]*/u.exec(text.slice(cursor))?.[0] ?? ''
  return { start, end: Math.max(cursor + suffix.length, start + (token?.end ?? 0)), query }
}
