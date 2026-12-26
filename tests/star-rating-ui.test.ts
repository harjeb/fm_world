import { describe, expect, it } from 'vitest'
import { starRating, youthStars, youthRatingSummary, youthStarSummary } from '../src/ui/stars.ts'
import { renderRelativePositionRatings } from '../src/ui/screens/scouting.ts'
import { createInitialGame } from '../src/game/state.ts'

describe('独立星级样式与青训星级', () => {
  it.each([
    [3, 5, ['full', 'full', 'full', 'unknown', 'unknown']],
    [2.5, 4, ['full', 'full', 'gold-unknown', 'unknown', 'outline']],
    [2.5, 4.5, ['full', 'full', 'gold-unknown', 'unknown', 'unknown-outline']],
  ] as const)('shows the potential band %s to %s with five stars, including split boundaries', (lo, hi, states) => {
    const html = youthStarSummary(2, { lo, hi })
    const stars = [...html.matchAll(/class="rating-star rating-star--([a-z-]+)"/g)].map(match => match[1])
    expect(stars).toHaveLength(10)
    expect(stars.slice(5)).toEqual(states)
    expect(html).toContain(`aria-label="预估潜力：${lo}～${hi} 星"`)
    expect(html).toContain(`title="${lo}～${hi} 星`)
    expect(html.replace(/<[^>]+>/g, '')).not.toContain('～')
    expect(youthStarSummary(2, 3.5, true)).not.toContain('unknown')
  })
  it('满星、半星与灰星只用专用类，不能误套全局空面板样式', () => {
    const html = starRating(2.5, '位置能力', true)
    expect(html.match(/class="rating-star /g)).toHaveLength(5)
    expect(html.match(/rating-star--full/g)).toHaveLength(2)
    expect(html.match(/rating-star--half/g)).toHaveLength(1)
    expect(html.match(/rating-star--empty/g)).toHaveLength(2)
    for (const match of html.matchAll(/class="([^"]+)"/g)) expect(match[1].split(/\s+/)).not.toContain('empty')
    expect(html).toContain('位置能力：2.5 星（满分 5 星）')
    expect(html).toContain('rating-number')
  })
  it('不显示数字时只显示星星；正确处理边界和非法值', () => {
    expect(starRating(3)).not.toContain('rating-number')
    expect(starRating(-1).match(/rating-star--empty/g)).toHaveLength(5)
    expect(starRating(8).match(/rating-star--full/g)).toHaveLength(5)
    expect(starRating(NaN).match(/rating-star--empty/g)).toHaveLength(5)
    expect(starRating(2, '<script>')).toContain('&lt;script&gt;')
  })
  it('当前能力与潜力共用固定尺度、半星递增，不泄露精确能力或上限', () => {
    expect(youthStars(280)).toBe(5)
    expect(youthStars(240)).toBe(5)
    expect(youthStars(230)).toBe(5)
    expect(youthStars(229.9)).toBe(4.5)
    expect(youthStars(220)).toBe(4.5)
    expect(youthStars(219.9)).toBe(4)
    expect(youthStars(210)).toBe(4)
    expect(youthStars(200)).toBe(3.5)
    expect(youthStars(190)).toBe(3)
    expect(youthStars(80)).toBe(1.5)
    let previous = 0
    for (let ca = 0; ca <= 300; ca++) {
      const value = youthStars(ca)
      expect(value).toBeGreaterThanOrEqual(previous)
      expect(value).toBeLessThanOrEqual(5)
      expect(Number.isInteger(value * 2)).toBe(true)
      previous = value
    }
    const html = youthRatingSummary(91.7, 203.6)
    expect(html).toContain('当前能力')
    expect(html).toContain('潜力')
    expect(html).not.toMatch(/91\.7|203\.6|上限|CA|rating-number/)
  })
  it('球员详情位置星级使用同一组件，空星不再包含 .empty', () => {
    const game = createInitialGame(765)
    const html = renderRelativePositionRatings(game.roster[0], game.roster)
    expect(html).toContain('rating-star--empty')
    expect(html).not.toContain('scout-star empty')
    expect(html).toContain('rating-number')
    expect(html).toMatch(/同位置 \d+ 人参照 · 百分位/)
    expect(html).toContain('3 星是中游水平')
  })
})
