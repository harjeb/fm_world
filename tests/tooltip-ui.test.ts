import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import type { Player } from '../src/game/types.ts'
import { renderStyleImprintInline, renderStyleImprintPicker } from '../src/ui/style-imprint-view.ts'
import { renderTooltipContent, tipAttrs } from '../src/ui/tooltip.ts'

class FakeText {
  nodeType = 3
  textContent: string
  constructor(text: string) {
    this.textContent = text
  }
}

class FakeElement {
  nodeType = 1
  tagName: string
  className = ''
  dataset: Record<string, string | undefined> = {}
  attributes: Record<string, string> = {}
  children: Array<FakeElement | FakeText> = []

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase()
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value
  }

  appendChild<T extends FakeElement | FakeText>(child: T): T {
    this.children.push(child)
    return child
  }

  append(...nodes: Array<FakeElement | FakeText>): void {
    for (const node of nodes) this.children.push(node)
  }

  replaceChildren(...nodes: Array<FakeElement | FakeText>): void {
    this.children = [...nodes]
  }

  get textContent(): string {
    return this.children.map(child => child.textContent).join('')
  }

  set textContent(value: string) {
    this.children = value ? [new FakeText(value)] : []
  }

  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = []
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (predicate(child)) out.push(child)
        out.push(...child.findAll(predicate))
      }
    }
    return out
  }

  byClass(cls: string): FakeElement[] {
    return this.findAll(el => el.className.split(/\s+/).includes(cls))
  }
}

describe('Tooltip 结构化排版与风格烙印说明', () => {
  beforeAll(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => new FakeElement(tag),
      createTextNode: (text: string) => new FakeText(text),
    })
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('将风格烙印说明拆分为结构化标题徽章、键值行、数值高亮与底部机制提示', () => {
    const anchor = new FakeElement('span')
    anchor.dataset = {
      tipTitle: '风格烙印说明',
      tipBadge: '半转身 · 彩色（满级）',
      tipTone: 'rainbow',
      tip: [
        '当前进度：七彩满级 240/240 XP（+5.5 满档生效 · 身价 +6%）',
        '半转身：贴身受压时接稳队友地滚球。',
        '提升幅度：仅在触发瞬间叠加 +4.5 → +5.5 评分，80 → 240 满级，成功率约 +2.5%～+5%。',
        '机制说明：不增加面板 CA 与常驻属性，不占 4+2 技能槽。',
      ].join('\n'),
    }
    const box = new FakeElement('div')
    renderTooltipContent(anchor as unknown as HTMLElement, box as unknown as HTMLElement)

    expect(box.dataset.tipTone).toBe('rainbow')
    expect(box.byClass('tip-title')[0]?.textContent).toBe('风格烙印说明')
    expect(box.byClass('tip-badge')[0]?.textContent).toBe('半转身 · 彩色（满级）')

    const kvKeys = box.byClass('tip-k').map(el => el.textContent)
    expect(kvKeys).toEqual(['当前进度', '半转身', '提升幅度'])
    expect(box.byClass('tip-note')).toHaveLength(1)
    expect(box.byClass('tip-note-k')[0]?.textContent).toBe('机制说明')

    const posNums = box.findAll(el => el.className.includes('tip-num') && el.className.includes('is-pos')).map(el => el.textContent)
    expect(posNums.some(t => t.includes('+5.5'))).toBe(true)
    expect(posNums.some(t => t.includes('+4.5 → +5.5'))).toBe(true)
    expect(posNums.some(t => t.includes('+6%'))).toBe(true)
    expect(box.byClass('tip-arrow').length).toBeGreaterThanOrEqual(1)
  })

  it('自动拆分赛后数据芯片、战术多段行并正确转义字符', () => {
    const statAnchor = new FakeElement('div')
    statAnchor.dataset = {
      tipTitle: '第 3 轮 · 曼城 2:1 阿森纳',
      tip: '出场 90 分钟 · 进球 1 · 射门 3（射正 2） · 剩余体力 68%',
    }
    const box = new FakeElement('div')
    renderTooltipContent(statAnchor as unknown as HTMLElement, box as unknown as HTMLElement)
    expect(box.byClass('tip-title')[0]?.textContent).toBe('曼城 2:1 阿森纳')
    expect(box.byClass('tip-badge')[0]?.textContent).toBe('第 3 轮')
    expect(box.byClass('tip-chip').map(el => el.textContent)).toEqual([
      '出场 90 分钟',
      '进球 1',
      '射门 3（射正 2）',
      '剩余体力 68%',
    ])

    const tacAnchor = new FakeElement('div')
    tacAnchor.dataset = {
      tipTitle: '高位逼抢 · 控制',
      tip: '战术定位：压迫夺回球权 优势：前场反抢凶 风险：<script>alert(1)</script>',
    }
    renderTooltipContent(tacAnchor as unknown as HTMLElement, box as unknown as HTMLElement)
    expect(box.byClass('tip-k').map(el => el.textContent)).toEqual(['战术定位', '优势', '风险'])
    expect(box.byClass('tip-v')[2]?.textContent).toBe('<script>alert(1)</script>')
    expect(box.findAll(el => el.tagName === 'SCRIPT')).toHaveLength(0)

    const attrs = tipAttrs('直塞 · 彩', '直塞：传球评分 +7\n等级效果：银 ×1 / 金 ×1.2 / 彩虹 ×1.4', { tone: 'rainbow', badge: '彩' })
    expect(attrs).toContain('data-tip-tone="rainbow"')
    expect(attrs).toContain('data-tip-badge="彩"')
  })

  it('风格烙印界面在不同阶段输出精确的战力与身价说明，且按阶段着色', () => {
    const basePlayer = createInitialGame(701).roster.find(item => !item.basePositions.GK)!
    const withXp = (xp: number): Player => ({ ...basePlayer, styleImprint: { id: 'half-turn', xp } })

    const learningHtml = renderStyleImprintInline(withXp(40), 5, false)
    expect(learningHtml).toContain('data-tip-tone="info"')
    expect(learningHtml).toContain('修习中 40/80 XP')
    expect(learningHtml).toContain('暂不加实战评分')

    const goldHtml = renderStyleImprintInline(withXp(126), 5, false)
    expect(goldHtml).toContain('data-tip-tone="gold"')
    expect(goldHtml).toContain('黄金已激活 126/240 XP')
    expect(goldHtml).toContain('身价 +3%')

    const rainbowHtml = renderStyleImprintInline(withXp(240), 5, false)
    expect(rainbowHtml).toContain('data-tip-tone="rainbow"')
    expect(rainbowHtml).toContain('七彩满级 240/240 XP')
    expect(rainbowHtml).toContain('身价 +6%')

    const pickerHtml = renderStyleImprintPicker(withXp(126), false)
    expect(pickerHtml).toContain('免费多带约 1 本专属技能书')
    expect(pickerHtml).toContain('不加 CA、不占 4+2 技能槽、不增 FFP 帽')
  })
})
