import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPveContent } from '../src/game/pve-content.ts'
beforeAll(loadPveContent)
import { renderChallenge } from '../src/ui/screens/challenge.ts'
import { game, setGame, ui } from '../src/ui/state.ts'
import { peakDailyStatus } from '../src/game/peak-attempts.ts'
import { LEGEND_DAILY_LIMIT, legendDailyStatus } from '../src/game/legend-attempts.ts'
import { enterCup } from '../src/game/cup-run.ts'
import { createInitialGame } from '../src/game/state.ts'
import { finishMatch, restoreActiveEngine, startLegendChallenge } from '../src/game/actions.ts'
import { renderMatch } from '../src/ui/screens/match.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { renderReview } from '../src/ui/screens/review.ts'
import { renderHome } from '../src/ui/screens/home.ts'
import { renderClubOverlay } from '../src/ui/club-view.ts'
import { renderChatDrawer, renderChatShareModal } from '../src/ui/screens/chat.ts'
import { clubName, leagueTable } from '../src/ui/components.ts'
import { SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS } from '../src/game/data/legend-teams.ts'
import { equipClubCosmetics, unlockClubTitle } from '../src/game/club-cosmetics.ts'
import { ensurePve } from '../src/game/pve.ts'
import { buildChatSharedMatch } from '../src/game/chat.ts'
import { chatState, onlineState } from '../src/online.ts'

describe('挑战页面', () => {
  it('传奇挑战默认筛选 B 档，所有档位都可以直接开战', () => {
    expect(ui.legendTier).toBe('B')
    ui.challengeMode = 'legend'
    ui.legendTier = 'B'
    ui.legendSearch = ''
    ui.legendCountry = 'ALL'
    ui.legendEra = 'ALL'
    const legend = renderChallenge()
    expect(legend).toContain('data-legend-tier="B" class="active"')
    expect(legend).toContain('data-team="aston-villa-1981-82"')
    expect(legend).not.toContain('data-team="juventus-1997-98"')
    // 没有前置解锁：不需要先赢 B，直接切到 S+ 就能开战。
    ui.legendTier = 'S+'
    const sPlus = renderChallenge()
    expect(sPlus).toContain('data-legend-tier="S+" class="active"')
    expect(sPlus).toContain('data-team="barcelona-2010-11"')
    expect(sPlus).not.toContain('data-team="aston-villa-1981-82"')
  })

  it('荣誉档在列表、阵容、比分和战报使用同样的渐变队名，显示教练与全通奖励', () => {
    const previousGame = game
    const previous = { ...ui }
    const previousOnline = onlineState.status
    const previousMessages = chatState.messages
    try {
      const next = createInitialGame(431)
      setGame(next)
      Object.assign(ui, { challengeMode: 'legend', legendCountry: 'ALL', legendEra: 'ALL', legendSearch: '' })
      for (const [tier, id, teamName, css, coach] of [
        ['SS', 'chelsea-2004-05-ss', '切尔西', 'gold', '穆里尼奥 · 逆境动员'],
        ['SSS', 'barcelona-2010-11-sss', '巴塞罗那', 'rainbow', '瓜迪奥拉 · 传控指挥'],
      ] as const) {
        ui.legendTier = tier
        ui.pveTeamId = `legend:${id}`
        const legend = renderChallenge()
        expect(legend).toContain(`data-legend-tier="${tier}" class="active"`)
        expect(legend.match(/data-action="start-legend-challenge"/g)).toHaveLength(10)
        expect(legend).toContain(`class="club-name-${css}">${teamName} ${tier}</span>`)
        expect(legend).toMatch(new RegExp(`class="club-name-${css}">${teamName} \\d{4}-\\d{2} ${tier}</span> · 完整阵容`))
        expect(legend).toContain(coach)
        expect(legend).toContain(tier === 'SS' ? '首胜 · 球衣花纹「中轴宽带」' : '首胜 · 球衣花纹「蜂巢网格」')
        expect(legend).toContain('SS / SSS 不掉落技能书')
        expect(legend).toContain('经典档通关</span><b class="tile-value">0 / 50')
        expect(legend).toContain('金色流光队名')
        expect(legend).toContain('彩色流光队名')
        expect(startLegendChallenge(next, id).ok).toBe(true)
        const engine = restoreActiveEngine(next)!
        ui.matchEngine = engine
        const live = renderMatch()
        const opponent = engine.state.teams[1].name
        const visual = `class="club-name-${css}">${opponent} ${tier}</span>`
        expect(live).toContain(visual)
        expect(live).toContain(coach)
        engine.simulate()
        const record = finishMatch(next, engine)!
        ui.reviewId = record.id
        expect(renderReview()).toContain(visual)
        expect(renderChallenge()).toContain(visual)
        ui.clubViewId = record.awayId
        expect(renderClubOverlay()).toContain(visual)

        const share = buildChatSharedMatch(record, {
          homeColor: '#204064', awayColor: '#a80245',
          homeCosmetics: { equippedNameStyle: 'gold', equippedTitle: 'legend_ss_clear' },
        })
        onlineState.status = 'online'
        chatState.messages = [{
          id: 'legend-share', accountId: 'player-account', username: 'coach', clubId: 'test-club',
          clubName: next.clubName, clubColor: '#204064', at: 1, text: '', share,
          equippedNameStyle: 'gold', equippedTitle: 'legend_ss_clear',
        }]
        ui.chatOpen = true
        ui.chatPreviewMsgId = 'legend-share'
        expect(renderChatDrawer()).toContain(visual)
        expect(renderChatShareModal()).toContain(visual)
        expect(renderChatShareModal()).toContain(`class="club-name-gold"`)
        onlineState.status = previousOnline
      }
    } finally {
      setGame(previousGame)
      Object.assign(ui, previous)
      onlineState.status = previousOnline
      chatState.messages = previousMessages
    }
  })

  it('外观页可佩戴或恢复默认，已佩戴流光在俱乐部、首页及积分榜可见', () => {
    const previousGame = game
    const previousTab = ui.clubTab
    try {
      const next = createInitialGame(432)
      setGame(next)
      ui.clubTab = 'appearance'
      expect(renderClub()).not.toContain('data-cosmetic-id="tour_dynasty"')
      unlockClubTitle(next, 'tour_dynasty')
      expect(renderClub()).toContain('data-cosmetic-id="tour_dynasty" aria-pressed="false"')
      expect(renderClub()).toMatch(/data-cosmetic-id="gold" aria-pressed="false" disabled/)
      for (const { id } of [...SS_LEGEND_TEAMS, ...SSS_LEGEND_TEAMS]) {
        next.pve!.legends[id] = { played: 1, won: 1, drawn: 0, lost: 0, goals: 1, conceded: 0 }
      }
      ensurePve(next)
      const available = renderClub()
      expect(available).not.toMatch(/data-cosmetic-id="(gold|rainbow|legend_ss_clear|legend_sss_clear)" aria-pressed="false" disabled/)
      for (const [style, title] of [['gold', 'legend_ss_clear'], ['rainbow', 'legend_sss_clear']] as const) {
        expect(equipClubCosmetics(next, { equippedTitle: title, equippedNameStyle: style }).ok).toBe(true)
        const html = renderClub()
        expect(html).toContain(`data-cosmetic-id="${style}" aria-pressed="true"`)
        expect(html).toContain(`data-cosmetic-id="${title}" aria-pressed="true"`)
        expect(html).toContain(`<h1><span class="club-name-${style}"`)
        expect(renderHome()).toContain(`class="club-name-${style}"`)
        expect(clubName('player')).toContain(`class="club-name club-name-${style}"`)
        expect(leagueTable(next.season.table)).toContain(`class="club-name club-name-${style}"`)
      }
      expect(equipClubCosmetics(next, { equippedTitle: null, equippedNameStyle: null }).ok).toBe(true)
      expect(renderClub()).toContain('data-cosmetic-slot="equippedNameStyle" data-cosmetic-id="" aria-pressed="true"')
      expect(clubName('player')).not.toContain('club-name-rainbow')
      const styleCss = fs.readFileSync(path.resolve('src/style.css'), 'utf8')
      expect(styleCss).toContain('linear-gradient(var(--club-name-base), var(--club-name-base))')
      expect(styleCss).not.toContain('--club-name-gradient')
    } finally {
      setGame(previousGame)
      ui.clubTab = previousTab
    }
  })
  it('杯赛未启用时保留旧挑战入口，启用后移到赛季页', () => {
    for (const mode of ['friendly', 'legend', 'cup', 'peak'] as const) {
      ui.challengeMode = mode
      ui.cupPreviewId = null
      const html = renderChallenge()
      expect(html.length).toBeGreaterThan(100)
      expect(html).toContain('挑战')
      expect(html).toContain('data-challenge-mode="cup"')
    }
  })

  it('旧挑战杯赛程使用独立的主队、比分和客队列，点球放在比分列', () => {
    const previousGame = game
    const previous = { mode: ui.challengeMode, cup: ui.cupPreviewId, season: ui.cupHistorySeason }
    try {
      const cupGame = createInitialGame(412)
      const run = enterCup(cupGame, 'community').run!
      const fixture = run.groups[run.playerGroupIndex].fixtures.find((item) => item.homeId === 'player' || item.awayId === 'player')!
      fixture.played = true
      fixture.score = { home: 10, away: 10 }
      fixture.shootout = { home: 12, away: 11 }
      setGame(cupGame)
      ui.challengeMode = 'cup'
      ui.cupPreviewId = 'community'
      ui.cupHistorySeason = null
      const html = renderChallenge()
      expect(html).toMatch(/class="cup-fixture mine"><div class="cup-fixture-pair">\s*<span class="cup-fixture-team">.*<\/span>\s*<div class="cup-fixture-score num-text"><b>10:10<\/b><small>点球 12:11<\/small><\/div>\s*<span class="cup-fixture-team">.*<\/span>/)
    } finally {
      setGame(previousGame)
      ui.challengeMode = previous.mode
      ui.cupPreviewId = previous.cup
      ui.cupHistorySeason = previous.season
    }
  })

  it('巅峰进度按章节分页，区分已通关、当前关、国家队与选中预览', () => {
    const previous = { cleared: game.pve!.peak.cleared, challenged: game.pve!.peak.challenged, mode: ui.challengeMode, stage: ui.peakPreviewStage }
    try {
      game.pve!.peak.cleared = 81
      ui.challengeMode = 'peak'
      ui.peakPreviewStage = 81
      const html = renderChallenge()
      // 列表按章节分页：第 81 关所在的第九章是 81–90 关。
      expect(html.match(/class="peak-cell\b/g)).toHaveLength(10)
      expect(html).toContain('class="peak-cell done national" data-peak-preview="81" aria-label="第 81 关，已通关，世界杯国家队" aria-pressed="true"')
      expect(html).toContain('class="peak-cell current national" data-peak-preview="82" aria-label="第 82 关，当前关，世界杯国家队" aria-pressed="false" aria-current="step"')
      expect(html).toContain('class="peak-cell national locked" data-peak-preview="83" aria-label="第 83 关，未解锁，世界杯国家队" aria-pressed="false"')
      // 第八章（71–80 关）通过「上一章」可达。
      expect(html).toContain('data-peak-preview="71" aria-label="上一章"')
      for (const [state, label] of [['done', '已通关'], ['current', '当前关'], ['national', '世界杯国家队'], ['selected', '正在预览']]) {
        expect(html).toContain(`<i class="${state}" aria-hidden="true"></i>${label}`)
      }
      expect(html).toContain('可重打已通关关卡或挑战当前关；最多预览到下一章。')

      // 第 100 关首通后当前关是 101：自动翻到无尽之路第一章。
      game.pve!.peak.cleared = 100
      ui.peakPreviewStage = null
      const complete = renderChallenge()
      expect(complete).toContain('data-peak-preview="101"')
      expect(complete).toContain('class="peak-cell current" data-peak-preview="101" aria-label="第 101 关，当前关" aria-pressed="true" aria-current="step"')
      expect(complete).toContain('无尽最高通关')
      expect(complete).toContain('最高挑战')
      expect(complete).toContain('章末挑战')

      // 深层关卡：翻到第 21 章（201–210），章末 210 标成章末挑战。
      game.pve!.peak.cleared = 204
      game.pve!.peak.challenged = 205
      ui.peakPreviewStage = 205
      const deep = renderChallenge()
      expect(deep).toContain('data-peak-preview="201"')
      expect(deep).toContain('class="peak-cell current" data-peak-preview="205" aria-label="第 205 关，当前关" aria-pressed="true" aria-current="step"')
      expect(deep).toContain('class="peak-cell boss locked" data-peak-preview="210" aria-label="第 210 关，未解锁，章末挑战" aria-pressed="false"')
      expect(deep).toContain('无尽之路')
      // 201 关起每关首通 20 球迷。
      expect(deep).toContain('球迷 +20')
      // 221 关起：赛前卡同时列出基础首发 CA 与教练场上加成。
      game.pve!.peak.cleared = 280
      ui.peakPreviewStage = 300
      const coached = renderChallenge()
      expect(coached).toContain('基础首发 CA 1940')
      expect(coached).toContain('教练加成')
      expect(coached).toContain('速度 +100')
      expect(coached).toContain('爆发 +150')
    } finally {
      game.pve!.peak.cleared = previous.cleared
      game.pve!.peak.challenged = previous.challenged
      ui.challengeMode = previous.mode
      ui.peakPreviewStage = previous.stage
    }
  })

  it('巅峰只能翻到通关进度的下一章，旧预览和阵容不会显示超范围关卡', () => {
    const previous = { cleared: game.pve!.peak.cleared, mode: ui.challengeMode, stage: ui.peakPreviewStage, team: ui.pveTeamId }
    try {
      ui.challengeMode = 'peak'
      for (const [cleared, lastStage] of [[0, 20], [10, 30], [99, 110], [110, 130]]) {
        game.pve!.peak.cleared = cleared
        ui.peakPreviewStage = lastStage
        ui.pveTeamId = `peak:${lastStage + 1}`
        const next = renderChallenge()
        expect(next).toContain(`data-stage="${lastStage}" disabled>仅预览`)
        expect(next).toContain(`data-peak-preview="${lastStage - 19}" aria-label="上一章"`)
        expect(next).not.toContain('aria-label="下一章"')
        expect(next).not.toContain(`data-peak-preview="${lastStage + 1}"`)
        expect(next).not.toContain('id="pve-team-detail"')
        if (lastStage === 110) expect(next).toContain('球衣花纹「山脉等高线」')
        if (lastStage === 20) expect(next).not.toContain('山脉等高线')

        ui.peakPreviewStage = lastStage + 1
        const recovered = renderChallenge()
        expect(recovered).toContain(`data-stage="${cleared + 1}"`)
        expect(recovered).toContain(`data-peak-preview="${lastStage - 9}" aria-label="下一章"`)
        expect(recovered).not.toContain(`data-pve-team="peak:${lastStage + 1}"`)
      }
    } finally {
      game.pve!.peak.cleared = previous.cleared
      ui.challengeMode = previous.mode
      ui.peakPreviewStage = previous.stage
      ui.pveTeamId = previous.team
    }
  })

  it('巅峰展示关卡奖励与每日次数，重打不能重复领奖', () => {
    const peak = structuredClone(game.pve!.peak)
    const previousActive = game.activeMatch
    try {
      game.activeMatch = undefined
      game.pve!.peak.cleared = 30
      game.pve!.peak.dailyAttempts = { day: peakDailyStatus(game).day, count: 10 }
      ui.challengeMode = 'peak'
      ui.peakPreviewStage = 30
      const html = renderChallenge()
      expect(html).toContain('今日剩余')
      expect(html).toContain('0 / 10')
      expect(html).toContain('北京时间 00:00 重置')
      expect(html).toContain('次数已用完')
      expect(html).toContain('金币 50,000')
      expect(html).toContain('属性突破卡 ×1')
      expect(html).toContain('首次奖励不会重复发放')
      // 奖励列表按章节展开：预览第 30 关时列出 21–30 关。
      expect(html).toContain(`<button type="button" class="link" data-peak-preview="21" aria-label="预览第 21 关">第 21 关</button><span>`)
      const strikerTip = 'data-tip-title="射手直觉 · 彩虹技能书" data-tip="学会时 射门 / 盘带 当前 +100，上限 +50（当前夹到新上限）。" tabindex="0"'
      game.pve!.peak.cleared = 60
      ui.peakPreviewStage = 80
      const at80 = renderChallenge()
      // 当前奖励卡 + 本章奖励列表各有一处。
      expect(at80.split(strikerTip)).toHaveLength(3)
      expect(at80).toContain('第 75 关')
      expect(html).not.toContain('彩色技能书')
      // 第 50 关的全明星奖励只在这一关展示。
      ui.peakPreviewStage = 50
      expect(renderChallenge()).toContain('从全明星名单中任选 1 人加入')
      ui.peakPreviewStage = 1
      expect(renderChallenge()).toContain('金币 30,000')
      game.pve!.peak.cleared = 30
      ui.peakPreviewStage = 32
      expect(renderChallenge()).toContain('仅预览')
    } finally {
      game.pve!.peak = peak
      game.activeMatch = previousActive
      ui.peakPreviewStage = null
    }
  })

  it('正式赛季杯赛启用后，旧杯赛挑战入口隐藏', () => {
    const world = game.world
    try {
      game.world!.seasonCupMode = 1
      ui.challengeMode = 'friendly'
      const html = renderChallenge()
      expect(html).not.toContain('data-challenge-mode="cup"')
      expect(html).toContain('data-challenge-mode="peak"')
    } finally {
      if (world) delete world.seasonCupMode
    }
  })

  it('通关第 50 关后显示全明星奖励选择', () => {
    game.pve!.peak.cleared = 50
    delete game.pve!.peak.reward50
    ui.challengeMode = 'peak'
    ui.peakPreviewStage = 50
    const html = renderChallenge()
    expect(html).toContain('第 50 关全明星奖励')
    expect(html).toContain('data-action="claim-peak-reward"')
    expect(html).toContain('当前 CA')
    expect(html).not.toContain('上限 PA')
    expect(html).not.toContain('球星上限')
  })

  it('传奇表显示掉落技能书，已获得书以多列书架卡片展示银/金/彩三档外观', () => {
    const prevBooks = game.legendBooks
    try {
      game.legendBooks = [
        { id: 'box_hunter', tier: 'silver' },
        { id: 'lg_stamina_regen', tier: 'gold' },
        { id: 'lg_drill_master', tier: 'rainbow' },
      ]
      ui.challengeMode = 'legend'
      ui.legendTier = 'ALL'
      ui.legendSearch = '阿贾克斯'
      ui.legendCountry = 'ALL'
      ui.legendEra = 'ALL'
      const html = renderChallenge()
      expect(html).toContain('掉落技能书')
      expect(html).toContain('<td><span class="reward-book-tip" data-tip-title="训练狂人 · 掉落技能书"')
      expect(html).toContain('触发条件：完成一次专项训练\n平局 · 金色：专项训练成长 +12%。\n获胜 · 彩虹：专项训练成长 +17%。" tabindex="0"')
      expect(html).toContain('<span class="skill-label">训练狂人</span></span></span> <span class="tag ">主技能</span>')
      ui.legendSearch = '凯尔特人'
      const celtic = renderChallenge()
      expect(celtic).toContain('data-tip-title="呼吸法 · 掉落技能书"')
      expect(celtic).toContain('平局 · 金色：比赛体能耐力 +10%')
      expect(celtic).toContain('获胜 · 彩虹：比赛体能耐力 +14%')
      expect(celtic).toContain('<span class="skill-label">呼吸法</span></span></span> <span class="tag ">辅助</span>')
      expect(html).toContain('技能书库存')
      expect(html).toContain('class="book-shelf"')
      expect(html).toContain('class="book-card tier-rainbow"')
      expect(html).toContain('class="book-card tier-gold"')
      expect(html).toContain('class="book-card tier-silver"')
      expect(html).toContain('class="book-spine"')
      expect(html).toContain('class="book-pages"')
      expect(html).toContain('<b class="book-name skill-rainbow">训练狂人</b>')
      expect(html).toContain('<b class="book-name skill-gold">呼吸法</b>')
      expect(html).toContain('<b class="book-name skill-silver">禁区猎手</b>')
      // 彩虹 -> 金 -> 银排序展示
      expect(html.indexOf('data-book-tier="rainbow"')).toBeLessThan(html.indexOf('data-book-tier="gold"'))
      expect(html.indexOf('data-book-tier="gold"')).toBeLessThan(html.indexOf('data-book-tier="silver"'))
      expect(html).not.toContain('skill-label">彩<')
    } finally {
      game.legendBooks = prevBooks
      ui.legendSearch = ''
    }
  })

  it('传奇档位筛选与现实日 20 次配额可渲染，次数用完时禁用开战按钮', () => {
    const prevAttempts = game.pve!.legendDailyAttempts
    const previousActive = game.activeMatch
    try {
      game.activeMatch = undefined
      game.pve!.legendDailyAttempts = { day: legendDailyStatus(game).day, count: LEGEND_DAILY_LIMIT }
      ui.challengeMode = 'legend'
      ui.legendTier = 'S+'
      const legend = renderChallenge()
      expect(legend).toContain('S+')
      expect(legend).toContain('传奇球队')
      expect(legend).toContain('今日剩余')
      expect(legend).toContain(`0 / ${LEGEND_DAILY_LIMIT}`)
      expect(legend).toContain('北京时间 00:00 重置')
      expect(legend).toContain('次数已用完')
    } finally {
      game.pve!.legendDailyAttempts = prevAttempts
      game.activeMatch = previousActive
    }
  })

  it('传奇挑战对已击败与已打平的队伍分别使用颜色行样式与状态标签标注', () => {
    const prevLegends = structuredClone(game.pve!.legends)
    try {
      game.pve!.legends = {
        'barcelona-2010-11': { played: 2, won: 1, drawn: 0, lost: 1, goals: 3, conceded: 2 },
        'real-madrid-2016-17': { played: 1, won: 0, drawn: 1, lost: 0, goals: 1, conceded: 1 },
        'milan-1988-89': { played: 2, won: 0, drawn: 0, lost: 2, goals: 0, conceded: 4 },
      }
      ui.challengeMode = 'legend'
      ui.legendTier = 'ALL'
      ui.legendSearch = ''
      ui.legendCountry = 'ALL'
      ui.legendEra = 'ALL'
      const html = renderChallenge()
      expect(html).toContain('<tr class="legend-row-won">')
      expect(html).toContain('<span class="tag good">已击败</span> 1胜 0平 1负')
      expect(html).toContain('<tr class="legend-row-drawn">')
      expect(html).toContain('<span class="tag gold">已打平</span> 0胜 1平 0负')
      expect(html).toContain('0胜 0平 2负')
    } finally {
      game.pve!.legends = prevLegends
    }
  })
})
