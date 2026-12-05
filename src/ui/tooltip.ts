import { esc } from './format.ts'

/**
 * 全局提示框。放在 #app 之外，重绘不会碰它，也不会被表格的滚动容器裁掉。
 * 元素带上 tipAttrs() 的属性就有提示：鼠标悬停、键盘聚焦都会显示，触屏上点一下显示。
 */
export function tipAttrs(title: string, body: string, options?: { details?: boolean; focusable?: boolean }): string {
  return `data-tip-title="${esc(title)}" data-tip="${esc(body)}"${options?.details ? ' data-tip-details' : ''}${options?.focusable === false ? '' : ` tabindex="0" aria-label="${esc(`${title}：${body}`)}"`}`
}

const SHOW_DELAY = 120
const DETAILS_HIDE_DELAY = 200
const VIEW_MARGIN = 8

let box: HTMLDivElement | null = null
let anchor: HTMLElement | null = null
let timer: number | null = null
let lastPointer = ''

function tipTarget(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null
}

function place(el: HTMLElement, tip: HTMLDivElement): void {
  const rect = el.getBoundingClientRect()
  const width = tip.offsetWidth
  const height = tip.offsetHeight
  const left = Math.min(window.innerWidth - width - VIEW_MARGIN, Math.max(VIEW_MARGIN, rect.left + rect.width / 2 - width / 2))
  const above = rect.top - height - 6
  const top = above >= VIEW_MARGIN ? above : Math.min(window.innerHeight - height - VIEW_MARGIN, rect.bottom + 6)
  tip.style.left = `${Math.round(left)}px`
  tip.style.top = `${Math.round(top)}px`
}

function show(el: HTMLElement): void {
  if (!box) return
  anchor = el
  box.classList.toggle('tooltip-details', el.hasAttribute('data-tip-details'))
  const title = document.createElement('b')
  title.textContent = el.dataset.tipTitle ?? ''
  const body = document.createElement('p')
  body.textContent = el.dataset.tip ?? ''
  box.replaceChildren(title, body)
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
  else if (box?.classList.contains('tooltip-details') && box.lastElementChild?.textContent !== anchor.dataset.tip) show(anchor)
}

export function installTooltips(): void {
  box = document.createElement('div')
  box.className = 'tooltip'
  box.setAttribute('role', 'tooltip')
  box.hidden = true
  document.body.appendChild(box)

  document.addEventListener('pointerdown', (event) => { lastPointer = event.pointerType }, true)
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
