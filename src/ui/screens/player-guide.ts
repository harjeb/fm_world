import guideMarkdown from '../../../docs/player-guide.md?raw'
import { isSeasonEventsOpen } from '../../game/events/season-events.ts'
import { esc } from '../format.ts'
import { icon, type IconName } from '../icons.ts'
import { game, type Screen } from '../state.ts'

interface ChapterMeta {
  icon: IconName
  shortTitle: string
  subtitle: string
  kind?: 'steps' | 'engine' | 'tactics' | 'directory'
}

interface ParsedChapter {
  id: string
  number: string
  title: string
  meta: ChapterMeta
  markdown: string
}

const CHAPTER_META: readonly ChapterMeta[] = [
  { icon: 'play', shortTitle: '五步上手', subtitle: '从零开始踢完第一场并看懂战报', kind: 'steps' },
  { icon: 'tactics', shortTitle: '比赛引擎', subtitle: '2D 物理跑位与接触点裁决如何分出胜负', kind: 'engine' },
  { icon: 'lineup', shortTitle: '战术与复盘', subtitle: '站位、职责、定位球、13 细分位置与数据复盘', kind: 'tactics' },
  { icon: 'season', shortTitle: '赛程与模式', subtitle: '联赛、天气、杯赛、巅峰无尽之路与赛季活动' },
  { icon: 'analytics', shortTitle: '属性全解', subtitle: '22 项主属性、门将属性与隐藏属性实战作用' },
  { icon: 'training', shortTitle: '培养与青训', subtitle: '球员卡成长机制、技能书、风格烙印与青训提拔' },
  { icon: 'swap', shortTitle: '转会与经营', subtitle: '深度转会、FFP 薪资帽、董事会预算与三大资源' },
  { icon: 'guide', shortTitle: '地图与问答', subtitle: '全页面快捷入口与高频疑问解答', kind: 'directory' },
]

interface FeatureRoute {
  screen: Screen
  icon: IconName
  lockedHint?: () => string | null
}

const FEATURE_ROUTES: Record<string, FeatureRoute> = {
  总览: { screen: 'home', icon: 'home' },
  战术: { screen: 'lineup', icon: 'lineup' },
  球员: { screen: 'academy', icon: 'academy' },
  培养: { screen: 'training', icon: 'training' },
  库存: { screen: 'inventory', icon: 'cards' },
  青训: { screen: 'youth', icon: 'cap' },
  赛季: { screen: 'season', icon: 'season' },
  杯赛: { screen: 'cups', icon: 'badge', lockedHint: () => (game.world?.seasonCupMode === 1 ? null : '联机赛季杯赛开放') },
  世界: { screen: 'world', icon: 'world' },
  活动: { screen: 'events', icon: 'star', lockedHint: () => (isSeasonEventsOpen(game) ? null : '第 3 赛季起开放') },
  挑战: { screen: 'challenge', icon: 'challenge' },
  复盘: { screen: 'review', icon: 'review' },
  转会: { screen: 'transfer', icon: 'swap' },
  俱乐部: { screen: 'club', icon: 'club' },
  成就: { screen: 'achievements', icon: 'star' },
  商店: { screen: 'shop', icon: 'bag' },
}

const ENGINE_CARD_STYLES: readonly { icon: IconName; tone: string }[] = [
  { icon: 'swap', tone: 'info' },
  { icon: 'tactics', tone: 'warn' },
  { icon: 'up', tone: 'accent' },
  { icon: 'challenge', tone: 'bad' },
  { icon: 'psychology', tone: 'good' },
  { icon: 'world', tone: 'legend' },
]

const POS_LINE_TONES: Record<string, string> = {
  门将线: 'gk',
  后防线: 'def',
  中场线: 'mid',
  锋线: 'fwd',
}

function inline(text: string): string {
  return esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

function stripStrong(text: string): string {
  return text.replace(/^\*\*|\*\*$/g, '').trim()
}

function parseTable(lines: string[]): { headers: string[]; rows: [string, string][] } {
  const cells = (row: string) => row.slice(1, -1).split('|').map(cell => cell.trim())
  const headers = cells(lines[0] ?? '')
  const rows = lines.slice(2).map(row => {
    const [left = '', right = ''] = cells(row)
    return [left, right] as [string, string]
  })
  return { headers, rows }
}

function renderEngineDiagram(): string {
  return `<div class="guide-engine-diagram" aria-label="比赛引擎双层协同示意">
    <div class="guide-engine-stage is-physics">
      <div class="guide-stage-head">
        <span class="guide-stage-tag">LAYER 01</span>
        <strong>2D 连续物理球场</strong>
      </div>
      <p>决定「机会怎么踢出来」：球员实时跑位、拉扯防线、无球接应与皮球物理飞行。</p>
      <div class="guide-stage-chips">
        <span>阵型站位</span><span>战术指令</span><span>角色职责</span><span>行动偏好</span><span>比赛计划</span>
      </div>
    </div>
    <div class="guide-engine-arrow" aria-hidden="true">
      <span class="guide-arrow-line"></span>
      <span class="guide-arrow-label">触发关键瞬间</span>
      <span class="guide-arrow-line"></span>
    </div>
    <div class="guide-engine-stage is-contact">
      <div class="guide-stage-head">
        <span class="guide-stage-tag">LAYER 02</span>
        <strong>接触点裁决模型</strong>
      </div>
      <p>决定「这次对抗谁赢」：综合攻防双方实时状态，裁决传球、突破、争顶与射门结果。</p>
      <div class="guide-stage-chips">
        <span>攻防属性</span><span>位置熟练</span><span>技能 / 特性</span><span>球风烙印</span><span>体力 / 情绪 / 环境</span>
      </div>
    </div>
    <div class="guide-engine-arrow" aria-hidden="true">
      <span class="guide-arrow-line"></span>
      <span class="guide-arrow-label">物理轨迹演绎</span>
      <span class="guide-arrow-line"></span>
    </div>
    <div class="guide-engine-stage is-outcome">
      <div class="guide-stage-head">
        <span class="guide-stage-tag">OUTCOME</span>
        <strong>逐帧一致赛果</strong>
      </div>
      <p>进球、封堵、折射、扑救脱手补射或犯规吃牌，同种子锁定推演并完整写入复盘战报。</p>
      <div class="guide-stage-chips">
        <span>实时 2D 画面</span><span>xG / xA 统计</span><span>关键高光</span><span>助教诊断</span>
      </div>
    </div>
  </div>`
}

function renderPositionMap(lines: string[]): string {
  const cards = lines.map(line => {
    const clean = line.replace(/^- /, '')
    const match = clean.match(/^\*\*([^*]+)\*\*[：:]\s*(.+)$/)
    if (!match) return ''
    const [, lineName = '', rawItems = ''] = match
    const tone = POS_LINE_TONES[lineName] ?? 'mid'
    const pills = rawItems.split('·').map(item => item.trim()).filter(Boolean).map(item => {
      const pair = item.match(/^\*\*([^*]+)\*\*\s*(.+)$/)
      if (!pair) return `<span class="guide-pos-pill">${inline(item)}</span>`
      return `<span class="guide-pos-pill"><code>${esc(pair[1])}</code><span>${esc(pair[2])}</span></span>`
    }).join('')
    return `<div class="guide-pos-row tone-${tone}">
      <div class="guide-pos-line">${esc(lineName)}</div>
      <div class="guide-pos-pills">${pills}</div>
    </div>`
  }).filter(Boolean)
  return `<div class="guide-pos-map" aria-label="13 个实况细分位置速查">${cards.join('')}</div>`
}

function renderFeatureDirectory(rows: [string, string][]): string {
  const cards = rows.map(([rawName, desc]) => {
    const name = stripStrong(rawName)
    const route = FEATURE_ROUTES[name]
    const lockedReason = route?.lockedHint?.() ?? null
    const badge = lockedReason
      ? `<span class="guide-nav-lock">${esc(lockedReason)}</span>`
      : `<span class="guide-nav-go" aria-hidden="true">${icon('right', 13)}</span>`
    const inner = `<div class="guide-nav-head">
        <span class="guide-nav-ico">${icon(route?.icon ?? 'guide', 15)}</span>
        <strong>${esc(name)}</strong>
        ${badge}
      </div>
      <p>${inline(desc)}</p>`
    if (route && !lockedReason) {
      return `<button type="button" class="guide-nav-card" data-nav="${route.screen}">${inner}</button>`
    }
    return `<div class="guide-nav-card is-static">${inner}</div>`
  }).join('')
  return `<div class="guide-nav-grid" aria-label="功能入口速查">${cards}</div>`
}

function renderEngineCards(rows: [string, string][]): string {
  const cards = rows.map(([rawTitle, desc], index) => {
    const style = ENGINE_CARD_STYLES[index % ENGINE_CARD_STYLES.length]!
    return `<article class="guide-engine-card tone-${style.tone}">
      <div class="guide-engine-card-head">
        <span class="guide-engine-ico">${icon(style.icon, 15)}</span>
        <h4>${esc(stripStrong(rawTitle))}</h4>
      </div>
      <p>${inline(desc)}</p>
    </article>`
  }).join('')
  return `<div class="guide-engine-grid">${cards}</div>`
}

function renderStandardBlock(block: string, context: { kind?: ChapterMeta['kind']; heading: string }): string {
  const lines = block.split('\n').map(line => line.trim())
  if (lines.length === 1 && lines[0].startsWith('### ')) {
    const title = lines[0].slice(4)
    const prefix = context.kind === 'engine' && title === '双层引擎如何运转' ? renderEngineDiagram() : ''
    return `${prefix}<h3>${inline(title)}</h3>`
  }
  if (lines.every(line => line.startsWith('> '))) {
    const text = lines.map(line => line.slice(2).trim()).join(' ')
    return `<aside class="guide-callout" role="note">${icon('info', 16)}<div>${inline(text)}</div></aside>`
  }
  if (lines.length > 2 && lines.every(line => line.startsWith('|') && line.endsWith('|'))) {
    const { headers, rows } = parseTable(lines)
    if (context.kind === 'engine' && headers[0] === '判定瞬间') {
      return renderEngineCards(rows)
    }
    if (context.kind === 'directory' && headers[0] === '入口') {
      return renderFeatureDirectory(rows)
    }
    const label = headers.join('／')
    const terms = rows.map(([term, description]) => `<div><dt>${inline(term)}</dt><dd>${inline(description)}</dd></div>`)
    return `<dl class="guide-terms" aria-label="${esc(label)}">${terms.join('')}</dl>`
  }
  if (context.kind === 'tactics' && context.heading === '13 个实况细分位置速查' && lines.every(line => line.startsWith('- '))) {
    return renderPositionMap(lines)
  }
  const ordered = lines.every(line => /^\d+\. /.test(line))
  const unordered = lines.every(line => line.startsWith('- '))
  if (ordered) {
    if (context.kind === 'steps') {
      const items = lines.map((line, index) => {
        const content = line.replace(/^\d+\. /, '')
        const num = String(index + 1).padStart(2, '0')
        return `<li><span class="guide-step-num" aria-hidden="true">${num}</span><div class="guide-step-body">${inline(content)}</div></li>`
      }).join('')
      return `<ol class="guide-steps">${items}</ol>`
    }
    return `<ol>${lines.map(line => `<li>${inline(line.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`
  }
  if (unordered) {
    return `<ul class="guide-list">${lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`
  }
  return `<p>${inline(lines.join(' '))}</p>`
}

function renderChapterBody(chapter: ParsedChapter): string {
  // All source text from docs/player-guide.md is escaped via esc().
  const rawBlocks = chapter.markdown.trim().split(/\n\s*\n/).filter(Boolean)
  if (chapter.meta.kind !== 'directory') {
    let heading = ''
    return rawBlocks.map(block => {
      const trimmed = block.trim()
      if (trimmed.startsWith('### ') && !trimmed.includes('\n')) heading = trimmed.slice(4)
      return renderStandardBlock(block, { kind: chapter.meta.kind, heading })
    }).join('')
  }

  // Final chapter combines the interactive Feature Directory and collapsible FAQ accordions.
  const out: string[] = []
  let heading = ''
  let inFaq = false
  let faqIndex = 0
  let currentFaqTitle = ''
  let currentFaqBlocks: string[] = []

  const flushFaq = () => {
    if (!currentFaqTitle) return
    const openAttr = faqIndex === 0 ? ' open' : ''
    out.push(`<details class="guide-faq"${openAttr}>
      <summary><span>${inline(currentFaqTitle)}</span>${icon('chevron', 15)}</summary>
      <div class="guide-faq-body">${currentFaqBlocks.join('')}</div>
    </details>`)
    faqIndex++
    currentFaqTitle = ''
    currentFaqBlocks = []
  }

  for (const block of rawBlocks) {
    const trimmed = block.trim()
    if (trimmed.startsWith('### ') && !trimmed.includes('\n')) {
      const nextHeading = trimmed.slice(4)
      heading = nextHeading
      if (nextHeading === '功能入口速查') {
        out.push(`<h3>${inline(nextHeading)}</h3>`)
        continue
      }
      if (!inFaq) {
        inFaq = true
        out.push(`<h3 class="guide-faq-heading">常见问题速答</h3><div class="guide-faq-list">`)
      } else {
        flushFaq()
      }
      currentFaqTitle = nextHeading
      continue
    }
    const rendered = renderStandardBlock(block, { kind: chapter.meta.kind, heading })
    if (inFaq) currentFaqBlocks.push(rendered)
    else out.push(rendered)
  }
  if (inFaq) {
    flushFaq()
    out.push('</div>')
  }
  return out.join('')
}

const [intro = '', ...sections] = guideMarkdown.replace(/\r\n/g, '\n').trim().split(/\n(?=## )/)
const [title = '', ...introLines] = intro.split('\n')
const introHtml = introLines
  .join('\n')
  .trim()
  .split(/\n\s*\n/)
  .filter(Boolean)
  .map(block => `<p>${inline(block.replace(/\n+/g, ' '))}</p>`)
  .join('')

const chapters: ParsedChapter[] = sections.map((section, index) => {
  const [heading = '', ...body] = section.split('\n')
  const fallback: ChapterMeta = { icon: 'guide', shortTitle: heading.slice(3), subtitle: '' }
  return {
    id: `guide-section-${index + 1}`,
    number: String(index + 1).padStart(2, '0'),
    title: heading.slice(3),
    meta: CHAPTER_META[index] ?? fallback,
    markdown: body.join('\n'),
  }
})

function renderHeroPitch(): string {
  return `<div class="guide-pitch-card" aria-hidden="true">
    <svg class="guide-pitch" viewBox="0 0 320 198" focusable="false">
      <defs>
        <radialGradient id="guide-contact-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#cdf33f" stop-opacity="0.48"/>
          <stop offset="100%" stop-color="#cdf33f" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <g fill="none" stroke="currentColor" stroke-width="1.15" opacity="0.52">
        <rect x="10" y="10" width="300" height="178" rx="3"/>
        <path d="M160 10v178M10 52h48v94H10m0-66h19v38H10m300-66h-48v94h48m0-66h-19v38h19"/>
        <circle cx="160" cy="99" r="26"/>
        <circle cx="160" cy="99" r="2.2" fill="currentColor"/>
        <path d="M58 80q24 19 0 38m204-38q-24 19 0 38"/>
      </g>
      <g fill="none" stroke="#62aef5" stroke-width="1.2" stroke-dasharray="3 4" opacity="0.55">
        <path d="M188 46q-12 22-8 46"/>
        <path d="M214 146q-10-20-6-40"/>
      </g>
      <circle cx="242" cy="74" r="24" fill="url(#guide-contact-glow)"/>
      <g fill="none" stroke="#cdf33f" stroke-width="1.85" stroke-linecap="round">
        <path d="M62 124 114 96 168 118" stroke-dasharray="4 4"/>
        <path d="M168 118 Q208 88 242 74"/>
        <path d="M242 74 282 88" stroke="#ffffff" stroke-width="1.6" stroke-dasharray="2.5 3.5"/>
      </g>
      <g fill="#f2706a" stroke="#13261e" stroke-width="1.6" opacity="0.88">
        <circle cx="182" cy="86" r="4.6"/>
        <circle cx="208" cy="112" r="4.6"/>
        <circle cx="256" cy="82" r="4.6"/>
      </g>
      <g fill="#cdf33f" stroke="#10241c" stroke-width="2">
        <circle cx="62" cy="124" r="5.2"/>
        <circle cx="114" cy="96" r="5.2"/>
        <circle cx="168" cy="118" r="5.2"/>
        <circle cx="242" cy="74" r="5.8"/>
      </g>
      <circle cx="282" cy="88" r="4.2" fill="#ffffff" stroke="#10241c" stroke-width="1.4"/>
      <circle cx="242" cy="74" r="12" fill="none" stroke="#cdf33f" stroke-width="1.2" opacity="0.85"/>
    </svg>
    <div class="guide-pitch-caption">
      <span><i class="dot-atk"></i> 物理跑位与直塞</span>
      <span><i class="dot-def"></i> 压迫与补位</span>
      <span><i class="dot-hit"></i> 接触点裁决</span>
    </div>
  </div>`
}

export function renderPlayerGuide(): string {
  return `<article class="player-guide" aria-labelledby="guide-title">
    <header class="guide-hero" id="guide-top">
      <div class="guide-hero-copy">
        <p class="guide-kicker"><span></span> 教练手册 <span class="guide-kicker-divider">/</span> FM WORLD</p>
        <h1 id="guide-title">${esc(title.replace(/^# /, ''))}</h1>
        <div class="guide-intro">${introHtml}</div>
        <div class="guide-actions" aria-label="快捷入口">
          <button type="button" class="btn guide-primary" data-nav="lineup">${icon('lineup', 16)} 去排阵</button>
          <button type="button" class="btn" data-nav="challenge">${icon('challenge', 16)} 去挑战</button>
          <button type="button" class="btn" data-nav="training">${icon('training', 16)} 去培养</button>
          <button type="button" class="btn" data-nav="review">${icon('review', 16)} 看战报</button>
        </div>
      </div>
      ${renderHeroPitch()}
    </header>
    <div class="guide-layout">
      <nav class="guide-index" aria-label="游戏指南目录">
        <div class="guide-index-head">
          <h2>章节目录</h2>
          <span>${chapters.length} 章</span>
        </div>
        <ol>${chapters.map(chapter => `<li>
          <a href="#${chapter.id}">
            <span class="guide-index-num" aria-hidden="true">${chapter.number}</span>
            <span class="guide-index-ico" aria-hidden="true">${icon(chapter.meta.icon, 14)}</span>
            <span class="guide-index-text">${esc(chapter.meta.shortTitle)}</span>
          </a>
        </li>`).join('')}</ol>
        <div class="guide-index-tip">
          ${icon('chat', 14)}
          <span>联机拿不准？可在全服聊天 <strong>@小助手</strong> 贴战报提问</span>
        </div>
      </nav>
      <div class="guide-content">
        ${chapters.map(chapter => `<section class="guide-section${chapter.meta.kind ? ` is-${chapter.meta.kind}` : ''}" id="${chapter.id}" tabindex="-1">
          <header class="guide-sec-head">
            <span class="guide-sec-badge" aria-hidden="true">${chapter.number}</span>
            <div class="guide-sec-titles">
              <h2>${esc(chapter.title)}</h2>
              ${chapter.meta.subtitle ? `<p class="guide-sec-sub">${esc(chapter.meta.subtitle)}</p>` : ''}
            </div>
            <span class="guide-sec-ico" aria-hidden="true">${icon(chapter.meta.icon, 18)}</span>
          </header>
          <div class="guide-sec-body">${renderChapterBody(chapter)}</div>
        </section>`).join('')}
        <div class="guide-footer">
          <a class="guide-back" href="#guide-top">${icon('up', 15)} 返回指南顶部</a>
          <button type="button" class="btn" data-nav="lineup">${icon('lineup', 15)} 立即去排一套阵</button>
        </div>
      </div>
    </div>
  </article>`
}
