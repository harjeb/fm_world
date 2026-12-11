/**
 * 超级AI 的大模型连接：OpenAI 兼容 /chat/completions。
 * 优先读 FM_SUPER_AI_LLM_*，未配置时沿用小助手的 FM_CHAT_LLM_*；两者都没有则功能关闭。
 */
import { chatLlmFromEnv, type ChatLlmConfig, type ReasoningEffort } from './chat-assistant.ts'
import { clampSuperAiCount, SUPER_AI_DEFAULT_COUNT } from '../src/game/super-ai.ts'

export type SuperAiLlmConfig = ChatLlmConfig & { timeoutMs?: number; source: 'super-ai' | 'chat' }
export type SuperAiCompleter = (system: string, user: string, signal?: AbortSignal) => Promise<string | undefined>

const SUPER_AI_DEFAULT_EFFORT: ReasoningEffort = 'medium'
const VALID_EFFORTS = new Set<ReasoningEffort>(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_OUTPUT_TOKENS = 16_000

export function superAiLlmFromEnv(env: NodeJS.ProcessEnv): SuperAiLlmConfig | undefined {
  const baseUrl = env.FM_SUPER_AI_LLM_BASE_URL?.trim()
  const model = env.FM_SUPER_AI_LLM_MODEL?.trim()
  const rawEffort = env.FM_SUPER_AI_LLM_REASONING_EFFORT?.trim().toLowerCase()
  const effort = rawEffort && VALID_EFFORTS.has(rawEffort as ReasoningEffort) ? rawEffort as ReasoningEffort : undefined
  if (rawEffort && !effort) console.warn(`FM_SUPER_AI_LLM_REASONING_EFFORT="${rawEffort}" 无效，回退为默认 ${SUPER_AI_DEFAULT_EFFORT}`)
  const timeoutRaw = Number(env.FM_SUPER_AI_LLM_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 5_000 ? Math.floor(timeoutRaw) : DEFAULT_TIMEOUT_MS
  if (baseUrl && model) {
    return { baseUrl, model, apiKey: env.FM_SUPER_AI_LLM_API_KEY?.trim() || undefined, reasoningEffort: effort ?? SUPER_AI_DEFAULT_EFFORT, timeoutMs, source: 'super-ai' }
  }
  const chat = chatLlmFromEnv(env)
  if (!chat) return undefined
  return { baseUrl: chat.baseUrl, model: chat.model, apiKey: chat.apiKey, reasoningEffort: effort ?? SUPER_AI_DEFAULT_EFFORT, timeoutMs, source: 'chat' }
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
  return async (system, user, outer) => {
    const signal = outer ? AbortSignal.any([outer, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
    const startedAt = Date.now()
    const call = (limit: 'max_tokens' | 'max_completion_tokens', includeReasoning: boolean, jsonMode: boolean) => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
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
    const data = await response.json().catch(() => ({})) as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    const text = typeof content === 'string' ? content.trim() : ''
    if (!text) {
      console.warn(`[super-ai] empty_content elapsedMs=${Date.now() - startedAt}`)
      return undefined
    }
    return text
  }
}
