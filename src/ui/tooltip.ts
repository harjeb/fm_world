import { esc } from './format.ts'
import { fmSegments } from './fm-text.ts'

export type TipTone = 'accent' | 'gold' | 'rainbow' | 'silver' | 'info' | 'good' | 'warn' | 'bad'

export type TipOptions = {
  details?: boolean
  focusable?: boolean
  tone?: TipTone
  badge?: string
}

/**
 * 全局提示框。放在 #app 之外，重绘不会碰它，也不会被表格的滚动容器裁掉。
 * 元素带上 tipAttrs() 的属性就有提示：鼠标悬停、键盘聚焦都会显示，触屏上点一下显示。
 */
export function tipAttrs(title: string, body: string, options?: TipOptions): string {
  return [
    `data-tip-title="${esc(title)}"`,
    `data-tip="${esc(body)}"`,
    options?.details ? 'data-tip-details' : '',
    options?.tone ? `data-tip-tone="${esc(options.tone)}"` : '',
    options?.badge ? `data-tip-badge="${esc(options.badge)}"` : '',
    options?.focusable === false ? '' : `tabindex="0" aria-label="${esc(`${title}：${body}`)}"`,
  ].filter(Boolean).join(' ')
}

const SHOW_DELAY = 110
const DETAILS_HIDE_DELAY = 200
const VIEW_MARGIN = 8

let box: HTMLDivElement | null = null
let anchor: HTMLElement | null = null
let timer: number | null = null
let lastPointer = ''

function tipTarget(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null
}

const VALID_TONES = new Set<TipTone>(['accent', 'gold', 'rainbow', 'silver', 'info', 'good', 'warn', 'bad'])
const CATEGORY_PREFIX_RE = /^(第\s*\d+\s*轮|风格烙印|球风烙印|比赛计划|传奇教练|喊话|情绪|路线)$/
const NOTE_KEY_RE = /^(注意|提示|说明|机制|机制说明|实战注意|等级效果|注)$/
const NOTE_BODY_RE = /^(数值为|装备后|仅计算|更换后|本轮|正式比赛出场)/
const INLINE_SPLIT_RE = /\s+(?=[\u4e00-\u9fa5]{2,8}：)/g
const HIGHLIGHT_RE = /([+-]\d+(?:\.\d+)?%?(?:\s*[～~→-]\s*[+-]?\d+(?:\.\d+)?%?)?|\d+(?:\.\d+)?(?:\s*[～~→]\s*\d+(?:\.\d+)?)?%|\d+\/\d+(?:\s*XP)?|\d+(?:\.\d+)?\s*(?:XP|赛季|场|轮|分钟|米)|→)/g

function inferTone(title: string, badge: string, body: string): TipTone {
  const head = `${title} ${badge}`
  if (/彩|七彩|rainbow|唯一彩|传奇之星|同袍之志/i.test(head)) return 'rainbow'
  if (/金|黄金|冠军|MVP|传奇教练/i.test(head)) return 'gold'
  if (/银|旧卡银色/i.test(head)) return 'silver'
  if (/停赛|淘汰|退役|红牌|禁止/.test(head)) return 'bad'
  if (/伤|罚|警告|风险|不满|欠薪/.test(head)) return 'warn'
  if (/烙印|身价|球员卡|战术|计划|路线/.test(head)) return 'info'
  if (/实时评分|胜利|达标|保级/.test(head)) return 'good'
  if (/七彩满级/.test(body)) return 'rainbow'
  return 'accent'
}

function splitHeader(rawTitle: string, rawBadge: string): { title: string; badge: string } {
  if (rawBadge) return { title: rawTitle, badge: rawBadge }
  const sep = rawTitle.indexOf(' · ')
  if (sep < 0) return { title: rawTitle, badge: '' }
  const left = rawTitle.slice(0, sep).trim()
  const right = rawTitle.slice(sep + 3).trim()
  if (!left || !right) return { title: rawTitle, badge: '' }
  if (CATEGORY_PREFIX_RE.test(left)) return { title: right, badge: left }
  return { title: left, badge: right }
}

function appendRichText(parent: HTMLElement, text: string): void {
  HIGHLIGHT_RE.lastIndex = 0
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = HIGHLIGHT_RE.exec(text)) !== null) {
    if (match.index > cursor) appendKeywords(parent, text.slice(cursor, match.index))
    const token = match[0]
    if (token === '→') {
      const arrow = document.createElement('span')
      arrow.className = 'tip-arrow'
      arrow.textContent = ' → '
      parent.appendChild(arrow)
    } else {
      const span = document.createElement('span')
      span.className = token.startsWith('+')
        ? 'tip-num is-pos'
        : token.startsWith('-')
          ? 'tip-num is-neg'
          : 'tip-num'
      span.textContent = token
      parent.appendChild(span)
    }
    cursor = match.index + token.length
  }
  if (cursor < text.length) appendKeywords(parent, text.slice(cursor))
}

/** 普通文字里的战术 / 位置 / 状态词按 FM 风格着色（数字仍由上面的 tip-num 规则处理）。 */
function appendKeywords(parent: HTMLElement, text: string): void {
  for (const seg of fmSegments(text)) {
    if (!seg.kind || seg.kind === 'num') {
      parent.appendChild(document.createTextNode(seg.text))
      continue
    }
    const em = document.createElement('em')
    em.className = `kw kw-${seg.kind}`
    em.textContent = seg.text
    parent.appendChild(em)
  }
}

function normalizeLines(rawBody: string): string[] {
  const out: string[] = []
  for (const raw of rawBody.split('\n')) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    for (const part of trimmed.split(INLINE_SPLIT_RE)) {
      const clean = part.trim()
      if (clean) out.push(clean)
    }
  }
  return out
}

function buildKvRow(key: string, val: string): HTMLDivElement {
  const row = document.createElement('div')
  row.className = key.length > 7 ? 'tip-kv is-stacked' : 'tip-kv'
  const k = document.createElement('span')
  k.className = 'tip-k'
  k.textContent = key
  const v = document.createElement('span')
  v.className = 'tip-v'
  appendRichText(v, val)
  row.append(k, v)
  return row
}

function buildNote(label: string | null, val: string): HTMLDivElement {
  const note = document.createElement('div')
  note.className = 'tip-note'
  if (label) {
    const k = document.createElement('strong')
    k.className = 'tip-note-k'
    k.textContent = label
    note.appendChild(k)
  }
  const v = document.createElement('span')
  v.className = 'tip-note-v'
  appendRichText(v, val)
  note.appendChild(v)
  return note
}

function buildStatChips(items: string[]): HTMLDivElement {
  const wrap = document.createElement('div')
  wrap.className = 'tip-chips'
  for (const item of items) {
    const chip = document.createElement('span')
    chip.className = 'tip-chip'
    appendRichText(chip, item.trim())
    wrap.appendChild(chip)
  }
  return wrap
}

/** 根据锚点元素上的 data-tip* 属性生成结构化、纯 DOM 安全的提示内容。 */
export function renderTooltipContent(el: HTMLElement, targetBox: HTMLElement): void {
  const rawTitle = (el.dataset.tipTitle ?? '').trim()
  const rawBody = (el.dataset.tip ?? '').trim()
  const rawBadge = (el.dataset.tipBadge ?? '').trim()
  const explicitTone = el.dataset.tipTone as TipTone | undefined
  const tone = explicitTone && VALID_TONES.has(explicitTone) ? explicitTone : inferTone(rawTitle, rawBadge, rawBody)

  targetBox.dataset.tipTone = tone
  targetBox.dataset.tipSig = `${rawTitle}\0${rawBody}\0${rawBadge}\0${el.dataset.tipTone ?? ''}`

  const { title, badge } = splitHeader(rawTitle, rawBadge)
  const nodes: HTMLElement[] = []

  if (title || badge) {
    const head = document.createElement('header')
    head.className = 'tip-head'
    const titleEl = document.createElement('b')
    titleEl.className = 'tip-title'
    titleEl.textContent = title || badge
    head.appendChild(titleEl)
    if (badge && title) {
      const badgeEl = document.createElement('span')
      badgeEl.className = 'tip-badge'
      badgeEl.textContent = badge
      head.appendChild(badgeEl)
    }
    nodes.push(head)
  }

  const body = document.createElement('div')
  body.className = 'tip-body'
  const lines = normalizeLines(rawBody)

  let kvList: HTMLDivElement | null = null
  const flushKv = () => {
    if (kvList) {
      body.appendChild(kvList)
      kvList = null
    }
  }

  for (const line of lines) {
    const kvMatch = line.match(/^([^\s：:][^：:]{0,14})：(.+)$/)
    if (kvMatch) {
      const key = kvMatch[1].trim()
      const val = kvMatch[2].trim()
      if (NOTE_KEY_RE.test(key)) {
        flushKv()
        body.appendChild(buildNote(key, val))
      } else {
        kvList ??= Object.assign(document.createElement('div'), { className: 'tip-kv-list' })
        kvList.appendChild(buildKvRow(key, val))
      }
      continue
    }

    flushKv()
    if (NOTE_BODY_RE.test(line)) {
      body.appendChild(buildNote(null, line))
      continue
    }
    if (/^[•\-·]\s+/.test(line)) {
      const row = document.createElement('div')
      row.className = 'tip-bullet'
      const dot = document.createElement('i')
      dot.setAttribute('aria-hidden', 'true')
      const span = document.createElement('span')
      appendRichText(span, line.replace(/^[•\-·]\s+/, ''))
      row.append(dot, span)
      body.appendChild(row)
      continue
    }

    const parts = line.split(' · ')
    if (parts.length >= 3 && parts.every(p => p.length > 0 && p.length <= 26 && !p.includes('。'))) {
      body.appendChild(buildStatChips(parts))
      continue
    }

    const p = document.createElement('p')
    p.className = 'tip-p'
    appendRichText(p, line)
    body.appendChild(p)
  }
  flushKv()

  nodes.push(body)
  targetBox.replaceChildren(...nodes)
}

function place(el: HTMLElement, tip: HTMLDivElement): void {
  const rect = el.getBoundingClientRect()
  const width = tip.offsetWidth
  const height = tip.offsetHeight
  const centerX = rect.left + rect.width / 2
  const left = Math.min(window.innerWidth - width - VIEW_MARGIN, Math.max(VIEW_MARGIN, centerX - width / 2))
  const above = rect.top - height - 8
  const showAbove = above >= VIEW_MARGIN
  const top = showAbove ? above : Math.min(window.innerHeight - height - VIEW_MARGIN, rect.bottom + 8)
  const arrowX = Math.max(14, Math.min(width - 14, centerX - left))
  tip.dataset.tipPos = showAbove ? 'top' : 'bottom'
  tip.style.setProperty('--tip-arrow-x', `${Math.round(arrowX)}px`)
  tip.style.left = `${Math.round(left)}px`
  tip.style.top = `${Math.round(top)}px`
}

function show(el: HTMLElement): void {
  if (!box) return
  if (timer !== null) {
    window.clearTimeout(timer)
    timer = null
  }
  anchor = el
  box.classList.toggle('tooltip-details', el.hasAttribute('data-tip-details'))
  renderTooltipContent(el, box)
  box.hidden = false
  box.scrollTop = 0
  place(el, box)
}

function hide(): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = null
  anchor = null
  if (box) box.hidden = true
}

function hideDetailsLater(): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(hide, DETAILS_HIDE_DELAY)
}

function showLater(el: HTMLElement): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    timer = null
    show(el)
  }, SHOW_DELAY)
}

/** 重绘后检查锚点，长名单原地更新时也刷新已打开的提示。 */
export function syncTooltip(): void {
  if (!anchor) return
  if (!anchor.isConnected) hide()
  else if (box?.classList.contains('tooltip-details')) {
    const nextSig = `${(anchor.dataset.tipTitle ?? '').trim()}\0${(anchor.dataset.tip ?? '').trim()}\0${(anchor.dataset.tipBadge ?? '').trim()}\0${anchor.dataset.tipTone ?? ''}`
    if (box.dataset.tipSig !== nextSig) show(anchor)
  }
}

export function installTooltips(): void {
  box = document.createElement('div')
  box.className = 'tooltip'
  box.setAttribute('role', 'tooltip')
  box.hidden = true
  document.body.appendChild(box)

  document.addEventListener('pointerdown', (event) => { lastPointer = event.pointerType }, true)
  document.addEventListener('touchstart', () => { lastPointer = 'touch' }, { capture: true, passive: true })
  document.addEventListener('mouseover', (event) => {
    if (lastPointer === 'touch') return
    const el = tipTarget(event.target)
    if (box?.contains(event.target as Node) || (el && el === anchor)) {
      if (timer !== null) window.clearTimeout(timer)
      timer = null
    } else if (el) showLater(el)
    else if (!box?.classList.contains('tooltip-details') || box.hidden) hide()
  })
  document.addEventListener('mouseout', (event) => {
    const el = tipTarget(event.target)
    const to = event.relatedTarget as Node | null
    if (el?.contains(to) || box?.contains(to)) return
    if (box?.classList.contains('tooltip-details') && !box.hidden) {
      if ((el || box.contains(event.target as Node)) && !anchor?.contains(to)) hideDetailsLater()
    } else if (el) hide()
  })
  document.addEventListener('focusin', (event) => {
    const el = tipTarget(event.target)
    if (el?.matches(':focus-visible')) showLater(el)
  })
  document.addEventListener('focusout', (event) => {
    if (tipTarget(event.target)) hide()
  })
  // 触屏没有悬停：点一下显示，再点一下或点别处收起；这次点击不触发行上的动作（但不能拦截按钮、表单等具体操作）。
  document.addEventListener('click', (event) => {
    if (lastPointer !== 'touch') return
    const target = event.target as HTMLElement | null
    if (box?.contains(target) || target?.closest('button, [data-action], input, select, textarea, a')) return
    const el = tipTarget(event.target)
    if (!el) {
      hide()
      return
    }
    event.stopPropagation()
    event.preventDefault()
    if (anchor === el) hide()
    else show(el)
  }, true)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide()
    if (!anchor || event.target !== anchor || !box?.classList.contains('tooltip-details')) return
    const offsets: Partial<Record<string, number>> = { ArrowUp: -32, ArrowDown: 32, PageUp: -box.clientHeight, PageDown: box.clientHeight }
    const scroll = offsets[event.key]
    if (scroll !== undefined) {
      event.preventDefault()
      box.scrollTop += scroll
    }
  }, true)
  window.addEventListener('scroll', (event) => { if (event.target !== box) hide() }, true)
  window.addEventListener('resize', hide)
}
