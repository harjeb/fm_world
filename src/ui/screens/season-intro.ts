import { seasonIntroForSeason } from '../../game/season-intro.ts'
import { assetUrl, tag } from '../components.ts'
import { esc } from '../format.ts'
import { icon } from '../icons.ts'
import { game, ui } from '../state.ts'
import { isOnlineMode, onlineState } from '../../online.ts'
import { wageCapSummary } from '../wage-cap.ts'

/** 渲染游戏风格的新赛季图文功能介绍弹窗（支持逐页翻阅、目录直选、快捷直达玩法入口）。 */
export function renderSeasonIntroOverlay(): string {
  if (ui.seasonIntroSeason === null) return ''
  const intro = seasonIntroForSeason(ui.seasonIntroSeason)
  if (!intro || intro.slides.length === 0) return ''

  const total = intro.slides.length
  const index = Math.max(0, Math.min(total - 1, ui.seasonIntroSlide))
  const slide = intro.slides[index]!
  const summary = slide.id === 'ffp-salary-cap' && game?.season.index === intro.seasonIndex
    ? wageCapSummary(game, isOnlineMode() ? onlineState.user?.id : undefined)
    : slide.summary
  const isFirst = index === 0
  const isLast = index === total - 1
  const counter = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`

  const progressBars = intro.slides.map((item, i) => `
    <button
      type="button"
      class="si-prog-seg ${i === index ? 'active' : i < index ? 'visited' : ''}"
      data-action="season-intro-slide"
      data-slide="${i}"
      aria-label="切换到第 ${i + 1} 项：${esc(item.shortTitle)}"
      title="${esc(item.title)}"
    ></button>
  `).join('')

  const highlightsHtml = slide.highlights.map((item) => `
    <div class="si-highlight">
      <div class="si-highlight-icon">${icon(item.icon, 16)}</div>
      <div class="si-highlight-copy">
        <b>${esc(item.label)}</b>
        <p>${esc(item.detail)}</p>
      </div>
    </div>
  `).join('')

  const deckTabs = intro.slides.map((item, i) => `
    <button
      type="button"
      class="si-deck-tab ${i === index ? 'active' : ''}"
      style="--si-tab-accent:${esc(item.accent)}"
      data-action="season-intro-slide"
      data-slide="${i}"
      role="tab"
      aria-selected="${i === index ? 'true' : 'false'}"
    >
      <span class="si-deck-thumb" aria-hidden="true">
        <img src="${esc(assetUrl(item.image))}" alt="" loading="lazy" decoding="async" style="object-position:${esc(item.imagePos ?? '50% 50%')}">
      </span>
      <span class="si-deck-meta">
        <span class="si-deck-idx">${String(i + 1).padStart(2, '0')}</span>
        <span class="si-deck-name">${esc(item.shortTitle)}</span>
      </span>
    </button>
  `).join('')

  const ctaButton = slide.cta
    ? `<button
        type="button"
        class="btn si-cta-btn"
        data-action="season-intro-cta"
        data-screen="${esc(slide.cta.screen)}"
        ${slide.cta.clubTab ? `data-club-tab="${esc(slide.cta.clubTab)}"` : ''}
        ${slide.cta.transferTab ? `data-transfer-tab="${esc(slide.cta.transferTab)}"` : ''}
      >${icon(slide.icon, 15)}<span>${esc(slide.cta.label)}</span>${icon('right', 14)}</button>`
    : ''

  return `
    <div class="overlay season-intro-overlay" data-action="season-intro-close">
      <div
        class="modal season-intro-modal"
        style="--si-accent:${esc(slide.accent)}"
        data-stop="true"
        role="dialog"
        aria-modal="true"
        aria-label="${esc(intro.headline)}"
      >
        <div class="si-progress" role="presentation">${progressBars}</div>

        <div class="si-hero">
          <img
            class="si-hero-img"
            src="${esc(assetUrl(slide.image))}"
            alt="${esc(slide.title)}"
            style="object-position:${esc(slide.imagePos ?? '50% 50%')}"
            decoding="async"
          >
          <div class="si-hero-scrim" aria-hidden="true"></div>
          <div class="si-hero-top">
            <div class="si-hero-badges">
              <span class="si-season-pill">${icon('star', 13)}<span>${esc(intro.kicker)}</span></span>
              ${tag(slide.badge, slide.badgeTone ?? 'gold')}
            </div>
            <div class="si-hero-top-right">
              <span class="si-counter" aria-live="polite">${counter}</span>
              <button type="button" class="si-close-btn" data-action="season-intro-close" aria-label="关闭新赛季介绍">${icon('close', 16)}</button>
            </div>
          </div>

          <button
            type="button"
            class="si-arrow prev"
            data-action="season-intro-prev"
            ${isFirst ? 'disabled' : ''}
            aria-label="上一项新功能"
            title="上一项（←）"
          >${icon('left', 18)}</button>
          <button
            type="button"
            class="si-arrow next"
            data-action="season-intro-next"
            ${isLast ? 'disabled' : ''}
            aria-label="下一项新功能"
            title="下一项（→）"
          >${icon('right', 18)}</button>

          <div class="si-hero-copy" data-slide-key="${esc(slide.id)}">
            <h1 class="si-title">${esc(slide.title)}</h1>
            <p class="si-subtitle">${esc(slide.subtitle)}</p>
            <div class="si-chips">${slide.chips.map((chip) => `<span class="si-chip">${esc(chip)}</span>`).join('')}</div>
          </div>
        </div>

        <div class="si-body">
          <div class="si-lead-row">
            <p class="si-summary">${esc(summary)}</p>
            ${ctaButton}
          </div>
          <div class="si-highlights">${highlightsHtml}</div>
          <div class="si-deck" role="tablist" aria-label="第 ${intro.seasonIndex} 赛季新功能目录">${deckTabs}</div>
        </div>

        <div class="si-footer">
          <span class="si-footer-hint">随时可点击顶栏「${esc(intro.topbarLabel)}」重新查看 · 支持方向键翻页</span>
          <div class="si-footer-actions">
            ${!isFirst ? `<button type="button" class="btn ghost" data-action="season-intro-prev">${icon('left', 14)}上一项</button>` : `<button type="button" class="btn ghost" data-action="season-intro-close">稍后再看</button>`}
            ${isLast
              ? `<button type="button" class="btn primary si-finish-btn" data-action="season-intro-close">${icon('check', 15)}${esc(intro.startButtonLabel)}</button>`
              : `<button type="button" class="btn primary" data-action="season-intro-next">下一项${icon('right', 14)}</button>`}
          </div>
        </div>
      </div>
    </div>
  `
}
