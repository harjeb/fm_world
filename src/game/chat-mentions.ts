export const CHAT_ASSISTANT_NAME = '小助手'
export const CHAT_ASSISTANT_ID = 'system:chat-assistant'
export const CHAT_MENTION_LIMIT = 5
export const CHAT_MENTION_SUGGESTIONS = 8

/** Assistant replies display clubName; accountId still drives highlighting and notifications. */
export type ChatMention = { accountId: string; username: string; clubName?: string }

export const chatUsernameKey = (name: string): string => name.toLowerCase()
export const isChatAssistantName = (name: string): boolean => chatUsernameKey(name) === chatUsernameKey(CHAT_ASSISTANT_NAME)
export const isChatUsername = (name: string): boolean => /^[\p{L}\p{N}_-]{2,24}$/u.test(name)
export const isChatMentionQuery = (query: string): boolean => /^[\p{L}\p{N}_-]{0,24}$/u.test(query)

export function chatMentionTokens(text: string): { username: string; start: number; end: number }[] {
  return [...text.matchAll(/(^|[^\p{L}\p{N}_@＠-])[@＠]([\p{L}\p{N}_-]{2,24})(?![\p{L}\p{N}_-])/gu)].map(match => ({
    username: match[2],
    start: match.index + match[1].length,
    end: match.index + match[0].length,
  }))
}

/** The @ token being typed in the composer, including when the cursor is inside a name. */
export function chatMentionDraft(text: string, cursor: number): { start: number; end: number; query: string } | null {
  const prefix = text.slice(0, cursor)
  const match = /(^|[^\p{L}\p{N}_@＠-])[@＠]([\p{L}\p{N}_-]{0,24})$/u.exec(prefix)
  if (!match) return null
  const suffix = /^[\p{L}\p{N}_-]*/u.exec(text.slice(cursor))?.[0] ?? ''
  return { start: match.index + match[1].length, end: cursor + suffix.length, query: match[2] }
}
