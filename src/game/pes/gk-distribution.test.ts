import { describe, expect, it } from 'vitest'
import { baselineTeams } from './baseline.ts'
import { PesGame } from './game.ts'
import { GAME_RULES } from './spec.ts'

describe('门将抱球发球防贴脸堵门回归', () => {
  it('门将抱球准备发球时，高位压迫对手必须退至安全距离外，不得贴到门将 1–3 米内堵门', () => {
    const { home, away } = baselineTeams(2)
    home.tactics = { attack: 'balanced', passing: 'direct', tempo: 'fast', line: 'high', press: 'high' }
    const game = new PesGame({
      seed: 801,
      home,
      away,
      durationSeconds: 180,
      offside: true,
      noInjuries: true,
      rules: { ...GAME_RULES },
    })
    const m = game.match
    // 跳过中圈开球进入常规比赛
    game.advance(3)
    const gk = m.teams[1].players.find((p) => p.role === 'GK')!
    const homeSt = m.teams[0].players.find((p) => p.role === 'ST')!
    // 模拟客队门将刚在门前扑救抱住球，主队前锋正好在禁区内 2.5 米处
    gk.pos = { x: 49.5, y: 0 }
    gk.vel = { x: 0, y: 0 }
    gk.holdUntil = m.time + 1.5
    m.ball.owner = gk.pid
    m.ball.x = gk.pos.x
    m.ball.y = gk.pos.y
    m.ball.z = 0
    m.ball.vx = m.ball.vy = m.ball.vz = 0
    m.ball.meta = null
    homeSt.pos = { x: 47.0, y: 0.2 }
    homeSt.vel = { x: 0, y: 0 }

    // 推进 0.8 秒（仍在门将抱球保护期内）：主队逼抢前锋的目标点应退开至门将身前 8m 外，而不是冲向门将 0.4m 处
    for (let i = 0; i < 24; i++) m.step()
    const presser = m.teams[0].presser >= 0 ? m.players[m.teams[0].presser] : homeSt
    const targetDist = Math.hypot(presser.target.x - gk.pos.x, presser.target.y - gk.pos.y)
    expect(targetDist).toBeGreaterThan(7.0)
    // 实际位置也在向外退离门将，而不是继续贴近到 < 2.5m
    const actualDist = Math.hypot(homeSt.pos.x - gk.pos.x, homeSt.pos.y - gk.pos.y)
    expect(actualDist).toBeGreaterThan(3.0)
  })

  it('门将身前有贴脸前锋阻挡时，发球绝不会在 0.3 秒内撞前锋脚下被当面补射', () => {
    const { home, away } = baselineTeams(3)
    const game = new PesGame({
      seed: 802,
      home,
      away,
      durationSeconds: 180,
      offside: true,
      noInjuries: true,
      rules: { ...GAME_RULES },
    })
    const m = game.match
    game.advance(3)
    const gk = m.teams[1].players.find((p) => p.role === 'GK')!
    const homeSt = m.teams[0].players.find((p) => p.role === 'ST')!
    // 把客队所有外场队友都摆在门将正前方直线方向（被前锋贴脸挡住线路），逼迫门将选择大脚越顶或避开堵路
    gk.pos = { x: 50.5, y: 0 }
    gk.vel = { x: 0, y: 0 }
    gk.holdUntil = m.time + 0.05
    m.ball.owner = gk.pid
    m.ball.x = gk.pos.x
    m.ball.y = gk.pos.y
    m.ball.z = 0
    m.ball.vx = m.ball.vy = m.ball.vz = 0
    m.ball.meta = null
    homeSt.pos = { x: 48.0, y: 0 }
    homeSt.vel = { x: 0, y: 0 }
    for (const mate of m.teams[1].players) {
      if (mate === gk) continue
      mate.pos = { x: 35, y: 0 }
      mate.vel = { x: 0, y: 0 }
    }

    const shotsBefore = m.teams[0].stats.shots
    // 推进 0.6 秒观察门将发球后的瞬间
    for (let i = 0; i < 18; i++) m.step()
    expect(m.ball.owner).not.toBe(homeSt.pid)
    expect(m.teams[0].stats.shots).toBe(shotsBefore)
  })

  it('发球门球准备阶段：停留在禁区内的对方前锋会被强制请出大禁区（16.5m）外再开球', () => {
    const { home, away } = baselineTeams(4)
    const game = new PesGame({
      seed: 803,
      home,
      away,
      durationSeconds: 180,
      offside: true,
      noInjuries: true,
      rules: { ...GAME_RULES },
    })
    const m = game.match
    game.advance(3)
    const gk = m.teams[1].players.find((p) => p.role === 'GK')!
    const homeSt = m.teams[0].players.find((p) => p.role === 'ST')!
    // 模拟客队球门球（球门在 +52.5），主队前锋原本停在禁区内 x=46（离门仅 6.5m）
    gk.pos = { x: 47.0, y: 0 }
    homeSt.pos = { x: 46.0, y: 1.0 }
    homeSt.vel = { x: 0, y: 0 }
    m.phase = 'restart'
    m.restart = { type: 'goalkick', ti: 1, t: 0, taker: gk.pid, x: 47.0, y: 0 }
    m.ball.owner = -1
    m.ball.frozen = true
    m.ball.x = 47.0
    m.ball.y = 0

    // 推进 1.0 秒：对方前锋正迅速退向大禁区外（x <= 34），且球门球尚未在对手还站禁区内时直接开出
    const steps1s = Math.round(1.0 / m.spec.DT)
    for (let i = 0; i < steps1s; i++) m.step()
    expect(homeSt.target.x).toBeLessThanOrEqual(m.spec.HL - m.spec.PEN_D)
    expect(homeSt.pos.x).toBeLessThan(43.5)
    expect(m.phase).toBe('restart')
    // 再推进 3.0 秒后应已清场并恢复比赛
    const steps3s = Math.round(3.0 / m.spec.DT)
    for (let i = 0; i < steps3s; i++) m.step()
    expect(m.phase).toBe('play')
    expect(homeSt.pos.x).toBeLessThanOrEqual(m.spec.HL - m.spec.PEN_D + 1.5)
  })
})
