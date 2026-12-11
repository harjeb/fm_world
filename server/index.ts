import {
  createAppServer,
  DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS,
  DEFAULT_REGISTER_IP_COOLDOWN_MS,
  DEFAULT_REGISTER_MAX_PER_IP,
  PROTECTED_USERNAMES,
  type RegistrationMode,
} from './app.ts'
import { chatLlmFromEnv } from './chat-assistant.ts'
import { superAiCountFromEnv, superAiLlmFromEnv } from './super-ai-llm.ts'

const port = Number(process.env.PORT ?? 8787)

function readRegistration(): RegistrationMode {
  const raw = (process.env.FM_REGISTRATION ?? 'open').trim().toLowerCase()
  if (raw === 'open' || raw === 'invite' || raw === 'closed') return raw
  console.warn(`FM_REGISTRATION="${raw}" 无法识别，回退为 open（可选 open / invite / closed）`)
  return 'open'
}

const registration = readRegistration()
const inviteCode = process.env.FM_INVITE_CODE?.trim() ?? ''
const extraProtectedUsers = (process.env.FM_PROTECTED_USERS ?? '')
  .split(/[,，\s]+/)
  .map((item) => item.trim())
  .filter(Boolean)
const allProtectedUsers = [...new Set([...PROTECTED_USERNAMES, ...extraProtectedUsers].map((u) => u.toLowerCase()))]

if (registration === 'invite' && !inviteCode) {
  console.error('FM_REGISTRATION=invite 但缺少 FM_INVITE_CODE，已改为 closed（只允许登录）。')
}

const chatLlm = chatLlmFromEnv(process.env)
const superAiLlm = superAiLlmFromEnv(process.env)
const superAiCount = superAiCountFromEnv(process.env)

const rawExportInterval = process.env.FM_WORLD_EXPORT_INTERVAL_MS
const parsedExportInterval = rawExportInterval !== undefined && rawExportInterval.trim() !== '' ? Number(rawExportInterval) : undefined
const worldExportIntervalMs = parsedExportInterval !== undefined && Number.isFinite(parsedExportInterval) && parsedExportInterval >= 0
  ? parsedExportInterval
  : undefined

const app = createAppServer({
  dataDir: process.env.FM_DATA_DIR ?? 'data',
  staticDir: process.env.FM_STATIC_DIR ?? 'dist',
  tickMs: Number(process.env.FM_TICK_MS ?? 30_000),
  // 默认启用正式赛季杯赛；运维可在发生故障时设置 0 停止新赛季排期。
  seasonCups: process.env.FM_SEASON_CUPS !== '0',
  // Explicit rollout after an SQLite backup. Reading both formats is always supported.
  compactAccountWrites: process.env.FM_ACCOUNT_COMPACT_WRITES === '1',
  // 上线初期可选双写 world.json，确认稳定后关闭以获得最低写放大。
  worldDualWrite: process.env.FM_WORLD_DUAL_WRITE === '1',
  ...(worldExportIntervalMs !== undefined ? { worldExportIntervalMs } : {}),
  registration: registration === 'invite' && !inviteCode ? 'closed' : registration,
  inviteCode,
  turnstileSecret: process.env.FM_TURNSTILE_SECRET?.trim(),
  turnstileSiteKey: process.env.FM_TURNSTILE_SITEKEY?.trim(),
  registerLimitPerHour: Number(process.env.FM_REGISTER_LIMIT_PER_HOUR ?? 5),
  registerMaxPerIp: Number(process.env.FM_REGISTER_MAX_PER_IP ?? DEFAULT_REGISTER_MAX_PER_IP),
  registerIpCooldownMs: Number(process.env.FM_REGISTER_IP_COOLDOWN_MS ?? DEFAULT_REGISTER_IP_COOLDOWN_MS),
  registerGlobalCooldownMs: Number(process.env.FM_REGISTER_GLOBAL_COOLDOWN_MS ?? DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS),
  protectedUsernames: extraProtectedUsers,
  chatLlm,
  superAiLlm,
  superAiCount,
})

const { server } = app
let stopping = false
async function shutdown(): Promise<void> {
  if (stopping) return
  stopping = true
  // 给正在上传存档的请求留出排空时间，避免无限等待慢连接。
  const deadline = setTimeout(() => server.closeAllConnections(), 30_000)
  deadline.unref()
  try {
    await app.shutdown()
  } catch (error) {
    console.error('停服保存失败', error)
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
  }
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

server.listen(port, '0.0.0.0', () => {
  console.log(`FM online server: http://localhost:${port}`)
  console.log(
    `注册入口: ${registration === 'invite' && !inviteCode ? 'closed（缺少 FM_INVITE_CODE）' : registration}`
      + `${process.env.FM_TURNSTILE_SECRET ? ' · Turnstile 已启用' : ''}`
      + ` · 单 IP 每小时 ${process.env.FM_REGISTER_LIMIT_PER_HOUR ?? 5} 次`
      + ` · 单 IP 最多 ${process.env.FM_REGISTER_MAX_PER_IP ?? DEFAULT_REGISTER_MAX_PER_IP} 号（间隔 ${Math.round(Number(process.env.FM_REGISTER_IP_COOLDOWN_MS ?? DEFAULT_REGISTER_IP_COOLDOWN_MS) / 60_000)}m）`
      + ` · 全服间隔 ${Math.round(Number(process.env.FM_REGISTER_GLOBAL_COOLDOWN_MS ?? DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS) / 1000)}s`
      + (allProtectedUsers.length ? ` · 永久保留名单: ${allProtectedUsers.join(', ')}` : '')
      + (chatLlm ? ` · 小助手模型: ${chatLlm.model} (effort=${chatLlm.reasoningEffort ?? 'default'})` : '')
      + (superAiLlm && superAiCount > 0 ? ` · 超级AI: ${superAiCount} 队 (${superAiLlm.model}, effort=${superAiLlm.reasoningEffort ?? 'default'}, source=${superAiLlm.source})` : ''),
  )
})
