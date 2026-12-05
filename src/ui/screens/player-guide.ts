import guideMarkdown from '../../../docs/player-guide.md?raw'
import { esc } from '../format.ts'
import { icon } from '../icons.ts'

function inline(text: string): string {
  return esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

function guideBlocks(markdown: string): string {
  // Render only the trusted guide's small Markdown subset. All source text is escaped.
  return markdown.trim().split(/\n\s*\n/).map(block => {
    const lines = block.split('\n').map(line => line.trim())
    if (lines.length === 1 && lines[0].startsWith('### ')) return `<h3>${inline(lines[0].slice(4))}</h3>`
    if (lines.length > 2 && lines.every(line => line.startsWith('|') && line.endsWith('|'))) {
      const cells = (row: string) => row.slice(1, -1).split('|').map(cell => cell.trim())
      const label = cells(lines[0]).join('／')
      const terms = lines.slice(2).map(row => {
        const [term = '', description = ''] = cells(row)
        return `<div><dt>${inline(term)}</dt><dd>${inline(description)}</dd></div>`
      })
      return `<dl class="guide-terms" aria-label="${esc(label)}">${terms.join('')}</dl>`
    }
    const marker = lines.every(line => /^\d+\. /.test(line)) ? /^\d+\. /
      : lines.every(line => line.startsWith('- ')) ? /^- / : null
    if (marker) {
      const tag = lines[0].startsWith('- ') ? 'ul' : 'ol'
      return `<${tag}>${lines.map(line => `<li>${inline(line.replace(marker, ''))}</li>`).join('')}</${tag}>`
    }
    return `<p>${inline(lines.join(' '))}</p>`
  }).join('')
}

const [intro = '', ...sections] = guideMarkdown.replace(/\r\n/g, '\n').trim().split(/\n(?=## )/)
const [title = '', ...introLines] = intro.split('\n')
const chapters = sections.map((section, index) => {
  const [heading = '', ...body] = section.split('\n')
  return { id: `guide-section-${index + 1}`, number: String(index + 1).padStart(2, '0'), title: heading.slice(3), body: guideBlocks(body.join('\n')) }
})

export function renderPlayerGuide(): string {
  return `<article class="player-guide" aria-labelledby="guide-title">
    <header class="guide-hero" id="guide-top">
      <div class="guide-hero-copy">
        <p class="guide-kicker"><span></span> 教练手册 <span class="guide-kicker-divider">/</span> 第一场比赛</p>
        <h1 id="guide-title">${esc(title.replace(/^# /, ''))}</h1>
        <div class="guide-intro">${guideBlocks(introLines.join('\n'))}</div>
        <div class="guide-actions" aria-label="第一场比赛快捷入口">
          <button type="button" class="btn guide-primary" data-nav="lineup">${icon('lineup', 17)} 排阵</button>
          <button type="button" class="btn" data-nav="challenge">${icon('challenge', 17)} 去挑战</button>
          <button type="button" class="btn" data-nav="review">${icon('review', 17)} 看战报</button>
        </div>
      </div>
      <svg class="guide-pitch" viewBox="0 0 280 175" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" stroke-width="1.2">
          <rect x="9" y="9" width="262" height="157" rx="2"/><path d="M140 9v157M9 47h43v81H9m0-58h17v35H9m262-58h-43v81h43m0-58h-17v35h17"/>
          <circle cx="140" cy="87.5" r="23"/><path d="M52 71q22 16 0 33m176-33q-22 16 0 33"/>
        </g>
        <g fill="none" stroke="#a9e3a9" stroke-width="1.7" stroke-dasharray="3 4">
          <path d="m49 113 44-27 49 23 60-44 34 13"/>
        </g>
        <g fill="#c5f2a7" stroke="#123e2c" stroke-width="2">
          <circle cx="49" cy="113" r="5"/><circle cx="93" cy="86" r="5"/><circle cx="142" cy="109" r="5"/><circle cx="202" cy="65" r="5"/>
        </g>
        <circle cx="236" cy="78" r="4" fill="#fff"/>
      </svg>
    </header>
    <div class="guide-layout">
      <nav class="guide-index" aria-label="新手指南目录">
        <h2>目录</h2>
        <ol>${chapters.map(chapter => `<li><a href="#${chapter.id}"><span aria-hidden="true">${chapter.number}</span>${esc(chapter.title)}</a></li>`).join('')}</ol>
      </nav>
      <div class="guide-content">
        ${chapters.map(chapter => `<section class="guide-section" id="${chapter.id}" tabindex="-1">
          <h2><span aria-hidden="true">${chapter.number}</span>${esc(chapter.title)}</h2>
          ${chapter.body}
        </section>`).join('')}
        <a class="guide-back" href="#guide-top">${icon('up', 15)} 返回指南顶部</a>
      </div>
    </div>
  </article>`
}
