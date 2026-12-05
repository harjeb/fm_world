import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import {
  createAppServer,
  DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS,
  DEFAULT_REGISTER_IP_COOLDOWN_MS,
  DEFAULT_REGISTER_MAX_PER_IP,
  type AppServer,
  type AppServerOptions,
} from '../server/app.ts'
import { DOMAIN_NOTICE_SEASON, shouldShowDomainNotice } from '../src/ui/domain-notice.ts'

const servers: AppServer[] = []
const dirs: string[] = []

async function start(options: Partial<AppServerOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-register-test-'))
  dirs.push(dir)
  const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, ...options })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const port = (app.server.address() as AddressInfo).port
  return { app, base: `http://127.0.0.1:${port}`, dir }
}

async function postRegister(base: string, body: Record<string, unknown>, ip?: string) {
  const response = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: JSON.stringify({ username: `u${Math.random().toString(36).slice(2, 8)}`, password: 'secret123', ...body }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('注册入口开关', () => {
  it('默认 open：不填邀请码也能注册', async () => {
    const { base } = await start()
    const result = await postRegister(base, {})
    expect(result.status).toBe(201)
    expect(typeof result.body.token).toBe('string')
  })

  it('closed：一律拒绝注册', async () => {
    const { base } = await start({ registration: 'closed' })
    const result = await postRegister(base, {})
    expect(result.status).toBe(403)
    expect(result.body.error).toBe('本服务器已关闭注册')
  })

  it('invite：邀请码错误或缺失都拒绝', async () => {
    const { base } = await start({ registration: 'invite', inviteCode: 'fm-secret' })
    expect((await postRegister(base, {})).status).toBe(403)
    expect((await postRegister(base, { inviteCode: 'wrong' })).status).toBe(403)
    expect((await postRegister(base, { inviteCode: 'fm-secret2' })).status).toBe(403)
  })

  it('invite：允许粘贴带来的首尾空白', async () => {
    const { base } = await start({ registration: 'invite', inviteCode: 'fm-secret' })
    expect((await postRegister(base, { inviteCode: '  fm-secret ' })).status).toBe(201)
  })

  it('invite：邀请码正确时注册成功', async () => {
    const { base } = await start({ registration: 'invite', inviteCode: 'fm-secret' })
    const result = await postRegister(base, { inviteCode: 'fm-secret' })
    expect(result.status).toBe(201)
    expect(typeof result.body.token).toBe('string')
  })

  it('invite 模式缺少邀请码时启动即失败，避免锁死注册', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-register-test-'))
    dirs.push(dir)
    expect(() => createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), registration: 'invite' })).toThrow(/invite/)
  })

  it('Turnstile 启用但未带 token 时拒绝注册', async () => {
    const { base } = await start({ turnstileSecret: 'dummy-secret', turnstileSiteKey: 'dummy-sitekey' })
    const result = await postRegister(base, {})
    expect(result.status).toBe(400)
    expect(result.body.error).toContain('人机验证')
  })

  it('单 IP 每小时限速生效', async () => {
    const { base } = await start({ registerLimitPerHour: 2 })
    expect((await postRegister(base, {})).status).toBe(201)
    expect((await postRegister(base, {})).status).toBe(201)
    const blocked = await postRegister(base, {})
    expect(blocked.status).toBe(429)
    expect(blocked.body.error).toContain('频繁')
  })

  it('生产默认策略：同一 IP 最多 3 个号、单 IP 冷却 10 分钟、全服每分钟 1 个号，且重启后仍持久化生效', async () => {
    expect(DEFAULT_REGISTER_MAX_PER_IP).toBe(3)
    expect(DEFAULT_REGISTER_IP_COOLDOWN_MS).toBe(10 * 60_000)
    expect(DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS).toBe(60_000)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-register-policy-'))
    dirs.push(dir)
    let clock = Date.UTC(2026, 11, 5, 8, 0, 0)
    const boot = async () => {
      const app = createAppServer({
        dataDir: dir,
        staticDir: path.resolve('dist'),
        tickMs: 0,
        now: () => clock,
        registerMaxPerIp: DEFAULT_REGISTER_MAX_PER_IP,
        registerIpCooldownMs: DEFAULT_REGISTER_IP_COOLDOWN_MS,
        registerGlobalCooldownMs: DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS,
        registrationPreviewLimitPer10s: 3,
      })
      servers.push(app)
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
    }

    const firstServer = await boot()
    expect((await postRegister(firstServer.base, {}, '10.0.0.1')).status).toBe(201)

    // 1 分钟全服冷却内，另一 IP 也必须等待
    clock += 30_000
    const blockedGlobal = await postRegister(firstServer.base, {}, '10.0.0.2')
    expect(blockedGlobal.status).toBe(429)
    expect(blockedGlobal.body.error).toContain('1 分钟')

    // 满 1 分钟后另一 IP 可以注册，但同一 IP 仍受 10 分钟冷却限制
    clock += 30_000
    expect((await postRegister(firstServer.base, {}, '10.0.0.2')).status).toBe(201)
    clock += 60_000
    const blockedIpCooldown = await postRegister(firstServer.base, {}, '10.0.0.1')
    expect(blockedIpCooldown.status).toBe(429)
    expect(blockedIpCooldown.body.error).toContain('10 分钟')

    // 满 10 分钟后可注册第 2、3 个账号；超过第 3 个后即使重启并跨日也永久拒绝
    clock += 9 * 60_000
    expect((await postRegister(firstServer.base, {}, '10.0.0.1')).status).toBe(201)
    clock += 10 * 60_000
    expect((await postRegister(firstServer.base, {}, '10.0.0.1')).status).toBe(201)

    // /api/registration/clubs 受单 IP 10 秒高频限流与缓存保护
    for (let i = 0; i < 3; i++) {
      expect((await fetch(`${firstServer.base}/api/registration/clubs`, { headers: { 'X-Forwarded-For': '10.0.0.9' } })).status).toBe(200)
    }
    const previewLimited = await fetch(`${firstServer.base}/api/registration/clubs`, { headers: { 'X-Forwarded-For': '10.0.0.9' } })
    expect(previewLimited.status).toBe(429)

    await firstServer.app.shutdown()
    servers.pop()

    clock += 24 * 60 * 60_000
    const restarted = await boot()
    const fourth = await postRegister(restarted.base, {}, '10.0.0.1')
    expect(fourth.status).toBe(403)
    expect(fourth.body.error).toContain('最多允许注册 3 个账号')
  })
})

describe('/api/public-config', () => {
  it('下发给前端的只有注册模式与 sitekey', async () => {
    const { base } = await start({ registration: 'invite', inviteCode: 'fm-secret', turnstileSiteKey: 'site-key-123' })
    const response = await fetch(`${base}/api/public-config`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as Record<string, unknown>
    expect(body.registration).toBe('invite')
    expect(body.turnstileSiteKey).toBe('site-key-123')
    expect(JSON.stringify(body)).not.toContain('fm-secret')
  })

  it('closed 模式如实下发，并公开当前赛季号', async () => {
    const { base } = await start({ registration: 'closed' })
    const body = (await (await fetch(`${base}/api/public-config`)).json()) as Record<string, unknown>
    expect(body.registration).toBe('closed')
    expect(body.turnstileSiteKey).toBe('')
    expect(body.seasonIndex).toBe(1)
  })
})

describe('主页域名变更过渡提示', () => {
  it('仅在第 3 赛季期间且未在本次刷新内关闭时弹出，进入第 4 赛季后自动停止', () => {
    expect(shouldShowDomainNotice({
      dismissed: false,
      blocked: false,
      publicSeasonIndex: DOMAIN_NOTICE_SEASON,
      bootGate: true,
      onlineMode: false,
    })).toBe(true)

    expect(shouldShowDomainNotice({
      dismissed: true,
      blocked: false,
      publicSeasonIndex: DOMAIN_NOTICE_SEASON,
      bootGate: true,
      onlineMode: false,
    })).toBe(false)

    expect(shouldShowDomainNotice({
      dismissed: false,
      blocked: true,
      publicSeasonIndex: DOMAIN_NOTICE_SEASON,
      bootGate: true,
      onlineMode: false,
    })).toBe(false)

    expect(shouldShowDomainNotice({
      dismissed: false,
      blocked: false,
      publicSeasonIndex: DOMAIN_NOTICE_SEASON + 1,
      bootGate: true,
      onlineMode: true,
      gameSeasonIndex: DOMAIN_NOTICE_SEASON + 1,
    })).toBe(false)

    expect(shouldShowDomainNotice({
      dismissed: false,
      blocked: false,
      publicSeasonIndex: 1,
      bootGate: true,
      onlineMode: false,
    })).toBe(false)

    // 联机已进主界面但 publicConfig 尚未就绪时可回退 gameSeasonIndex
    expect(shouldShowDomainNotice({
      dismissed: false,
      blocked: false,
      publicSeasonIndex: null,
      bootGate: false,
      onlineMode: true,
      gameSeasonIndex: DOMAIN_NOTICE_SEASON,
    })).toBe(true)
  })
})
