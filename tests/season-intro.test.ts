import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SEASON_INTROS,
  SEASON_INTRO_STORAGE_KEY,
  hasSeenSeasonIntro,
  markSeasonIntroSeen,
  seasonIntroForGame,
  seasonIntroForSeason,
} from '../src/game/season-intro.ts'
import { createWorldGame } from '../src/game/world.ts'
import { renderSeasonIntroOverlay } from '../src/ui/screens/season-intro.ts'
import { renderTopbar } from '../src/ui/screens/shell.ts'
import { setGame, ui } from '../src/ui/state.ts'

function mockStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key) },
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
  }
}

describe('新赛季图文功能介绍（Season Intro Showcase）', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', mockStorage())
    ui.seasonIntroSeason = null
    ui.seasonIntroSlide = 0
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    ui.seasonIntroSeason = null
    ui.seasonIntroSlide = 0
  })

  it('严格按实际赛季触发：S1–S4 不剧透 S5，进入 S5 后精确匹配 6 大新功能且配图资源全部存在', () => {
    const game = createWorldGame(501)
    for (const season of [1, 2, 3, 4]) {
      game.season.index = season
      if (game.world) game.world.seasonIndex = season
      expect(seasonIntroForGame(game)).toBeNull()
    }

    game.season.index = 5
    if (game.world) game.world.seasonIndex = 5
    const intro = seasonIntroForGame(game)
    expect(intro).not.toBeNull()
    expect(intro!.seasonIndex).toBe(5)
    expect(intro!.slides).toHaveLength(6)
    expect(intro!.slides.map((s) => s.id)).toEqual([
      'classic-cup',
      'set-pieces',
      'style-imprints',
      'weather-facility',
      'fm-transfer',
      'ffp-salary-cap',
    ])

    // 验证所有引用的静态图片文件在 public/ 目录下真实存在
    for (const seasonIntro of Object.values(SEASON_INTROS)) {
      for (const slide of seasonIntro.slides) {
        const assetPath = path.resolve('public', slide.image)
        expect(fs.existsSync(assetPath), `缺少配图资源: ${slide.image}`).toBe(true)
        expect(slide.highlights.length).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('世界赛季与本地赛季未对齐时不误触发，避免切换瞬间错弹', () => {
    const game = createWorldGame(502)
    game.season.index = 4
    if (game.world) game.world.seasonIndex = 5
    expect(seasonIntroForGame(game)).toBeNull()

    game.season.index = 5
    if (game.world) game.world.seasonIndex = 4
    expect(seasonIntroForGame(game)).toBeNull()
  })

  it('已读状态按账号/存档与赛季号独立记录，同赛季刷新不再重复弹出', () => {
    expect(hasSeenSeasonIntro(5, 'online:u1')).toBe(false)
    expect(hasSeenSeasonIntro(5, 'online:u2')).toBe(false)

    markSeasonIntroSeen(5, 'online:u1')
    expect(hasSeenSeasonIntro(5, 'online:u1')).toBe(true)
    expect(hasSeenSeasonIntro(5, 'online:u2')).toBe(false)
    expect(hasSeenSeasonIntro(6, 'online:u1')).toBe(false)

    // 存储损坏时安全回退为未读而不抛错
    localStorage.setItem(SEASON_INTRO_STORAGE_KEY, '{broken-json')
    expect(hasSeenSeasonIntro(5, 'online:u1')).toBe(false)
    markSeasonIntroSeen(5, 'online:u1')
    expect(hasSeenSeasonIntro(5, 'online:u1')).toBe(true)
  })

  it('渲染图文弹窗：展示配图、进度条、亮点要点、目录缩略图与末页开启按钮；顶栏仅 S5 展示回看按钮', () => {
    const game = createWorldGame(503)
    game.season.index = 4
    if (game.world) game.world.seasonIndex = 4
    setGame(game)
    expect(renderTopbar()).not.toContain('season-intro-open')
    expect(renderSeasonIntroOverlay()).toBe('')

    game.season.index = 5
    if (game.world) game.world.seasonIndex = 5
    setGame(game)
    expect(renderTopbar()).toContain('data-action="season-intro-open"')
    expect(renderTopbar()).toContain('S5 新玩法')

    const intro = seasonIntroForSeason(5)!
    ui.seasonIntroSeason = 5
    ui.seasonIntroSlide = 0
    const firstHtml = renderSeasonIntroOverlay()
    expect(firstHtml).toContain('season-intro-modal')
    expect(firstHtml).toContain('01 / 06')
    expect(firstHtml).toContain(intro.slides[0]!.title)
    expect(firstHtml).toContain('banner-season-cups.webp')
    expect(firstHtml).toContain('data-action="season-intro-cta"')
    expect(firstHtml).toContain('下一项')
    expect(firstHtml).not.toContain('开启第 5 赛季')

    // 切到最后一页（FFP 薪资帽）应展示完成按钮与直达 FFP 页签参数
    ui.seasonIntroSlide = intro.slides.length - 1
    const lastHtml = renderSeasonIntroOverlay()
    expect(lastHtml).toContain('06 / 06')
    expect(lastHtml).toContain(intro.slides[5]!.title)
    expect(lastHtml).toContain('data-club-tab="ffp"')
    expect(lastHtml).toContain('开启第 5 赛季')
  })

  it('S7 新赛季图文介绍仅在第 7 赛季触发，包含 7 张幻灯片且不剧透 S8/S9 后续内容或隐藏公式', () => {
    const game = createWorldGame(504)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    setGame(game)

    const intro = seasonIntroForGame(game)
    expect(intro).not.toBeNull()
    expect(intro!.seasonIndex).toBe(7)
    expect(intro!.slides).toHaveLength(7)
    expect(intro!.slides.map((s) => s.id)).toContain('age-valuation')
    expect(renderTopbar()).toContain('S7 新玩法')

    const serialized = JSON.stringify(intro)
    expect(serialized).not.toContain('体能与恢复科学馆')
    expect(serialized).not.toContain('定位球战术专精馆')
    expect(serialized).not.toContain('1310')
    expect(serialized).not.toContain('1490')

    ui.seasonIntroSeason = 7
    ui.seasonIntroSlide = 1
    const staffHtml = renderSeasonIntroOverlay()
    expect(staffHtml).toContain('02 / 07')
    expect(staffHtml).toContain('data-club-tab="staff"')
    expect(staffHtml).toContain('staff-assistant_coach.webp')
  })
})
