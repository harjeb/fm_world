/**
 * 超级AI 的大模型连接：OpenAI 兼容 /chat/completions。
 * 优先读 FM_SUPER_AI_LLM_*，未配置时沿用小助手的 FM_CHAT_LLM_*；两者都没有则功能关闭。
 */
import { chatLlmFromEnv, type ChatLlmConfig, type ReasoningEffort } from './chat-assistant.ts'
import { clampSuperAiCount, SUPER_AI_DEFAULT_COUNT } from '../src/game/super-ai.ts'

export type SuperAiLlmConfig = ChatLlmConfig & { timeoutMs?: number; maxContextTokens?: number; source: 'super-ai' | 'chat' }
export type SuperAiLlmMessage = { role: 'system' | 'user' | 'assistant'; content: string }
export type SuperAiLlmUsage = {
  promptTokens?: number
  cachedTokens?: number
  completionTokens?: number
  totalTokens?: number
}
export type SuperAiCompletionResult = {
  text?: string
  usage?: SuperAiLlmUsage
  contextOverflow?: boolean
}
export type SuperAiCompleter = ((system: string, user: string, signal?: AbortSignal) => Promise<string | undefined>) & {
  completeMessages?: (messages: readonly SuperAiLlmMessage[], signal?: AbortSignal) => Promise<SuperAiCompletionResult | undefined>
  maxContextTokens?: number
}

const SUPER_AI_DEFAULT_EFFORT: ReasoningEffort = 'medium'
const VALID_EFFORTS = new Set<ReasoningEffort>(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_OUTPUT_TOKENS = 16_000
export const SUPER_AI_DEFAULT_MAX_CONTEXT_TOKENS = 1_000_000
export const SUPER_AI_HARD_MAX_CONTEXT_TOKENS = 1_048_576
/** 超级AI 单对话线程历史缓存默认保留时长（1 小时）：服务端 KV 缓存过期后自动丢弃超时旧消息，避免重复发送未命中缓存的陈旧上下文。 */
export const SUPER_AI_DEFAULT_THREAD_TTL_MS = 60 * 60 * 1000
const MIN_CONTEXT_TOKENS = 64_000

/** 估算中英文混合文本的 token 数（用于 1M 上下文预算管理，并会随真实 usage.prompt_tokens 自动校准）。 */
export function estimateSuperAiTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x2e80 && code <= 0x9fff || code >= 0xf900 && code <= 0xfaff || code >= 0xff00 && code <= 0xffef) cjk++
  }
  const other = text.length - cjk
  return Math.ceil(cjk * 1.25 + other / 3.4) + 8
}

export function superAiLlmFromEnv(env: NodeJS.ProcessEnv): SuperAiLlmConfig | undefined {
  const baseUrl = env.FM_SUPER_AI_LLM_BASE_URL?.trim()
  const model = env.FM_SUPER_AI_LLM_MODEL?.trim()
  const rawEffort = env.FM_SUPER_AI_LLM_REASONING_EFFORT?.trim().toLowerCase()
  const effort = rawEffort && VALID_EFFORTS.has(rawEffort as ReasoningEffort) ? rawEffort as ReasoningEffort : undefined
  if (rawEffort && !effort) console.warn(`FM_SUPER_AI_LLM_REASONING_EFFORT="${rawEffort}" 无效，回退为默认 ${SUPER_AI_DEFAULT_EFFORT}`)
  const timeoutRaw = Number(env.FM_SUPER_AI_LLM_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 5_000 ? Math.floor(timeoutRaw) : DEFAULT_TIMEOUT_MS
  const ctxRaw = Number(env.FM_SUPER_AI_MAX_CONTEXT_TOKENS)
  const maxContextTokens = Number.isFinite(ctxRaw) && ctxRaw >= MIN_CONTEXT_TOKENS
    ? Math.min(SUPER_AI_HARD_MAX_CONTEXT_TOKENS, Math.floor(ctxRaw))
    : SUPER_AI_DEFAULT_MAX_CONTEXT_TOKENS
  if (baseUrl && model) {
    return { baseUrl, model, apiKey: env.FM_SUPER_AI_LLM_API_KEY?.trim() || undefined, reasoningEffort: effort ?? SUPER_AI_DEFAULT_EFFORT, timeoutMs, maxContextTokens, source: 'super-ai' }
  }
  const chat = chatLlmFromEnv(env)
  if (!chat) return undefined
  return { baseUrl: chat.baseUrl, model: chat.model, apiKey: chat.apiKey, reasoningEffort: effort ?? SUPER_AI_DEFAULT_EFFORT, timeoutMs, maxContextTokens, source: 'chat' }
}

/** FM_SUPER_AI_COUNT：本赛季最多几支超级AI（默认 3，0 关闭）。 */
export function superAiCountFromEnv(env: NodeJS.ProcessEnv): number {
  return clampSuperAiCount(env.FM_SUPER_AI_COUNT, SUPER_AI_DEFAULT_COUNT)
}

function completionUrl(baseUrl: string): URL {
  const url = new URL(baseUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('超级AI 模型地址须为不含凭据、查询参数或锚点的 HTTP(S) API 基址')
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`
  return url
}

function isContextOverflowError(param: string, message: string): boolean {
  const m = message.toLowerCase()
  return param === 'messages'
    || m.includes('context_length')
    || m.includes('context length')
    || m.includes('maximum context')
    || m.includes('prompt is too long')
    || m.includes('too many tokens')
    || m.includes('exceeds the context')
}

function parseUsage(raw: unknown): SuperAiLlmUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    total_tokens?: unknown
    prompt_cache_hit_tokens?: unknown
    prompt_tokens_details?: { cached_tokens?: unknown }
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined)
  const promptTokens = num(u.prompt_tokens)
  const cachedTokens = num(u.prompt_tokens_details?.cached_tokens) ?? num(u.prompt_cache_hit_tokens)
  const completionTokens = num(u.completion_tokens)
  const totalTokens = num(u.total_tokens)
  if (promptTokens === undefined && cachedTokens === undefined && completionTokens === undefined && totalTokens === undefined) return undefined
  return { promptTokens, cachedTokens, completionTokens, totalTokens }
}

export function createSuperAiCompleter(config: SuperAiLlmConfig | undefined): SuperAiCompleter | undefined {
  if (!config) return undefined
  let endpoint: URL
  try { endpoint = completionUrl(config.baseUrl) }
  catch {
    console.warn('[super-ai] 模型地址无效，超级AI 已关闭')
    return undefined
  }
  const effort = config.reasoningEffort && config.reasoningEffort !== 'none' ? config.reasoningEffort : undefined
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxContextTokens = config.maxContextTokens ?? SUPER_AI_DEFAULT_MAX_CONTEXT_TOKENS

  const completeMessages = async (messages: readonly SuperAiLlmMessage[], outer?: AbortSignal): Promise<SuperAiCompletionResult | undefined> => {
    const signal = outer ? AbortSignal.any([outer, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
    const startedAt = Date.now()
    const call = (limit: 'max_tokens' | 'max_completion_tokens', includeReasoning: boolean, jsonMode: boolean) => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify({
        model: config.model,
        messages,
        [limit]: MAX_OUTPUT_TOKENS,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        ...(includeReasoning && effort ? { reasoning: { effort } } : {}),
      }),
      redirect: 'error',
      signal,
    })
    let limitKey: 'max_tokens' | 'max_completion_tokens' = 'max_tokens'
    let includeReasoning = Boolean(effort)
    let jsonMode = true
    let response = await call(limitKey, includeReasoning, jsonMode)
    for (let retry = 0; retry < 3 && response.status === 400; retry++) {
      const data = await response.json().catch(() => ({})) as { error?: { param?: string; message?: string } }
      const param = data.error?.param ?? ''
      const message = (data.error?.message ?? '').toLowerCase()
      if (isContextOverflowError(param, message)) {
        console.warn(`[super-ai] context_overflow msgs=${messages.length} elapsedMs=${Date.now() - startedAt}`)
        return { contextOverflow: true }
      }
      if (limitKey === 'max_tokens' && (param === 'max_tokens' || message.includes('max_completion_tokens'))) limitKey = 'max_completion_tokens'
      else if (includeReasoning && (param === 'reasoning' || message.includes('reasoning'))) includeReasoning = false
      else if (jsonMode && (param === 'response_format' || message.includes('response_format') || message.includes('json'))) jsonMode = false
      else {
        console.warn(`[super-ai] HTTP 400 param=${param || '-'} elapsedMs=${Date.now() - startedAt}`)
        return undefined
      }
      response = await call(limitKey, includeReasoning, jsonMode)
    }
    if (!response.ok) {
      console.warn(`[super-ai] HTTP ${response.status} elapsedMs=${Date.now() - startedAt}`)
      return undefined
    }
    const data = await response.json().catch(() => ({})) as {
      choices?: { message?: { content?: unknown } }[]
      usage?: unknown
    }
    const usage = parseUsage(data.usage)
    const content = data.choices?.[0]?.message?.content
    const text = typeof content === 'string' ? content.trim() : ''
    if (!text) {
      console.warn(`[super-ai] empty_content elapsedMs=${Date.now() - startedAt}`)
      return undefined
    }
    if (usage?.promptTokens) {
      const hitPct = usage.cachedTokens !== undefined && usage.promptTokens > 0
        ? `${Math.round((usage.cachedTokens / usage.promptTokens) * 100)}%`
        : 'n/a'
      console.info(`[super-ai] llm msgs=${messages.length} prompt=${usage.promptTokens} cached=${usage.cachedTokens ?? 0} (${hitPct}) out=${usage.completionTokens ?? 0} elapsedMs=${Date.now() - startedAt}`)
    }
    return { text, usage }
  }

  const completer: SuperAiCompleter = async (system, user, outer) => {
    const res = await completeMessages([{ role: 'system', content: system }, { role: 'user', content: user }], outer)
    return res?.text
  }
  completer.completeMessages = completeMessages
  completer.maxContextTokens = maxContextTokens
  return completer
}
