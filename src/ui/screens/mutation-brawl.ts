/**
 * S8 赛季活动界面：绿茵变异大乱斗（Mutation Brawl）
 *
 * 完整覆盖：开期总览、3 选 1 荒诞流派选队、每轮词条卡与一键推荐布阵、
 * 18 人手动换人/调阵、快速结算与 2D 实时观赛、赛后 FC 像素高光入口、
 * 赛间奇兵 3 选 1、8 队积分榜与彩书二选一领奖。
 */
import { caOf } from '../../game/ca.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { DETAILED_POSITION_LABELS, mainDetailedPosition } from '../../game/detailed-positions.ts'
import {
  BRAWL_ARCHETYPES,
  BRAWL_DUPLICATE_BOOKS_SHOP_POINTS,
  BRAWL_GRADE_ORDER,
  BRAWL_GRADE_REWARDS,
  BRAWL_MODIFIERS,
  BRAWL_REWARD_BOOKS,
  ensureMutationBrawlState,
  MUTATION_BRAWL_PERIODS,
  MUTATION_BRAWL_ROUNDS,
  type BrawlArchetypeOption,
  type BrawlModifierDef,
  type BrawlRingerOption,
  type MutationBrawlPeriod,
  type MutationBrawlState,
} from '../../game/events/mutation-brawl.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import { STYLES, type StyleId } from '../../game/pes/tactics.ts'
import type { ElevenFormationId, Player } from '../../game/types.ts'
import { caHeat, icon, pageHead, panel, tag } from '../components.ts'
import { esc } from '../format.ts'
import { game, ui } from '../state.ts'

const BRAWL_FORMATIONS: readonly ElevenFormationId[] = [
  '4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2', '4-1-4-1', '3-4-3', '4-1-2-1-2', '4-4-1-1', '3-4-2-1',
]
const BRAWL_STYLES: readonly StyleId[] = [
  'highPress', 'directCounter', 'fluidCounter', 'wingPlay', 'longBall', 'tikiTaka', 'control', 'catenaccio',
]

function skillName(id: string): string {
  return SKILLS[id as keyof typeof SKILLS]?.name ?? id
}

function renderModifierCards(mods: readonly BrawlModifierDef[], round: number): string {
  const isFinalDouble = round === 4 && mods.length >= 2
  const cards = mods.map((m) => `
    <article class="brawl-mod-card is-${m.group}">
      <div class="brawl-mod-head">
        ${tag(m.group === 'physical' ? '物理 / 场地变异' : '规则 / 计分变异', m.group === 'physical' ? 'info' : 'gold')}
        <span class="brawl-mod-badge">${esc(m.badge)}</span>
      </div>
      <h3 class="brawl-mod-name">${esc(m.name)}</h3>
      <p class="brawl-mod-summary">${esc(m.summary)}</p>
      <div class="brawl-mod-tips">
        <div><span>克制建议</span><b>${esc(m.tacticalTip)}</b></div>
        <div><span>高光赏金 (+5分)</span><b class="up">${esc(m.bountyLabel)}</b></div>
      </div>
    </article>
  `).join('')
  return `<div class="brawl-mod-grid${isFinalDouble ? ' is-double' : ''}">${cards}</div>`
}

function renderRewardSummaryBar(state: MutationBrawlState): string {
  const bestLabel = state.bestGrade ? BRAWL_GRADE_REWARDS[state.bestGrade].label : '尚未完赛'
  const unownedBooks = BRAWL_REWARD_BOOKS.filter((id) => !hasLegendBook(game, id, 'rainbow'))
  const bookStatus = state.bookClaimed
    ? state.bookChosen
      ? `已领彩书《${legendBookLabel({ id: state.bookChosen, tier: 'rainbow' })}》`
      : `已折算 +${BRAWL_DUPLICATE_BOOKS_SHOP_POINTS} 商店点`
    : state.bookUnlocked
      ? '彩书资格已解锁！可在下方自选领取'
      : `单期达 A/S 或累计 2 期 B 档解锁彩书（当前 B+：${state.bOrHigherCount}/2）`

  const claimBookBox = state.bookUnlocked && !state.bookClaimed
    ? `<div class="banner good compact split" style="margin-top:10px">
        <div>
          <b>活动彩书已解锁</b>
          <span>${unownedBooks.length
            ? '可从《超级远射》与《倒钩》中二选一（永久入库）'
            : `两本主题彩书均已拥有，点击领取折算 +${BRAWL_DUPLICATE_BOOKS_SHOP_POINTS} 商店点数`}</span>
        </div>
        <div class="btn-row">
          ${unownedBooks.length
            ? unownedBooks.map((id) => `<button type="button" class="btn small primary" data-action="brawl-claim-book" data-book-id="${esc(id)}" title="${esc(skillEffectText(id, 'rainbow'))}">领取《${esc(legendBookLabel({ id, tier: 'rainbow' }))}》</button>`).join('')
            : `<button type="button" class="btn small primary" data-action="brawl-claim-book">领取 ${BRAWL_DUPLICATE_BOOKS_SHOP_POINTS} 商店点</button>`}
        </div>
      </div>`
    : ''

  const gradeRow = BRAWL_GRADE_ORDER.map((g) => {
    const def = BRAWL_GRADE_REWARDS[g]
    const reached = state.bestGrade ? BRAWL_GRADE_ORDER.indexOf(state.bestGrade) >= BRAWL_GRADE_ORDER.indexOf(g) : false
    const extra = g === 'C' ? ' + 贴花「狂乱电弧」' : g === 'B' ? ' + 记1次彩书达标' : g === 'A' ? ' + 直接解锁彩书' : g === 'S' ? ' + 称号「混沌主宰」+彩书' : ''
    return `<span class="brawl-grade-chip${reached ? ' is-reached' : ''}"><b>${g}</b> ${def.minScore}分+ · ${(def.gold / 10_000).toFixed(0)}万 / ${def.shopPoints}点${extra}</span>`
  }).join('')

  return panel('本季乱斗进度与奖励', `
    <div class="brawl-summary-metrics">
      <div><span class="muted small">已开启期次</span><b>${state.periodsStarted} / ${MUTATION_BRAWL_PERIODS} 期</b></div>
      <div><span class="muted small">本季最高评级</span><b class="up">${esc(bestLabel)}（${state.bestScore} 分）</b></div>
      <div><span class="muted small">已发累计奖励</span><b>${state.paidGold.toLocaleString()} 金币 · ${state.paidShopPoints} 点</b></div>
      <div><span class="muted small">彩书进度</span><b>${esc(bookStatus)}</b></div>
    </div>
    <div class="brawl-grade-strip">${gradeRow}</div>
    ${claimBookBox}
  `)
}

function renderArchetypePhase(period: MutationBrawlPeriod): string {
  const r1Mods = (period.scheduleModifiers[1] ?? []).map((id) => BRAWL_MODIFIERS[id])
  const cards = period.archetypeChoices.map((opt: BrawlArchetypeOption) => `
    <article class="brawl-arch-card" style="--arch-color:${esc(opt.color)}">
      <div class="brawl-arch-head">
        <div>
          <h3>${esc(opt.name)}</h3>
          <span class="muted small">${esc(opt.formationId)} · ${esc(STYLES[opt.styleId]?.name ?? opt.styleId)}</span>
        </div>
        ${tag(opt.shortTag, 'gold')}
      </div>
      <p class="dim">${esc(opt.summary)}</p>
      <div class="brawl-arch-meta">
        <div><span class="up">擅长词条</span><b>${esc(opt.strengthText)}</b></div>
        <div><span class="bad">相对短板</span><b>${esc(opt.weaknessText)}</b></div>
      </div>
      <div class="brawl-preview-stars">
        ${opt.previewPlayers.map((p) => `<div class="brawl-mini-p"><span>${esc(DETAILED_POSITION_LABELS[p.position] ?? p.position)}</span><b>${esc(p.name)}</b><small>${p.height}cm · CA ${p.ca}</small></div>`).join('')}
      </div>
      <button type="button" class="btn primary wide" data-action="brawl-choose-archetype" data-archetype="${esc(opt.id)}">选择「${esc(opt.name)}」出战</button>
    </article>
  `).join('')

  return `
    ${panel(`第 ${period.periodIndex} 期 · 首轮变异预告`, `
      <p class="hint">先看首轮变异词条，再从下方 3 支同总评荒诞流派队中选 1 支带队出征（全员与 7 支 AI 同 CA 基底）。</p>
      ${renderModifierCards(r1Mods, 1)}
    `)}
    ${panel('开局 3 选 1 荒诞流派队', `<div class="brawl-arch-grid">${cards}</div>`)}
  `
}

function renderRingerPhase(period: MutationBrawlPeriod): string {
  const nextMods = (period.scheduleModifiers[period.round] ?? []).map((id) => BRAWL_MODIFIERS[id])
  const lastRound = period.roundHistory[period.roundHistory.length - 1]
  const choices = period.ringerChoices ?? []
  const cards = choices.map((opt: BrawlRingerOption) => {
    const p = opt.player
    const ca = Math.round(caOf(p.attrs, p.positions.GK > 0))
    const mp = mainDetailedPosition(p)
    const posLabel = mp ? (DETAILED_POSITION_LABELS[mp] ?? mp) : '全能'
    const matched = opt.synergyModifiers.some((m) => (period.scheduleModifiers[period.round] ?? []).includes(m))
    return `<article class="brawl-ringer-card${matched ? ' is-synergy' : ''}">
      <div class="brawl-ringer-head">
        <div>
          <h3>${esc(opt.codename)}</h3>
          <span class="muted small">${esc(posLabel)} · ${p.height ?? 180}cm · CA ${ca}</span>
        </div>
        ${matched ? tag('精准克制下轮', 'good') : tag('特化奇兵', 'info')}
      </div>
      <p class="dim">${esc(opt.tagline)}</p>
      <div class="tag-row">${p.skills.map((s) => tag(skillName(s), p.skillTiers?.[s] === 'rainbow' ? 'gold' : '')).join('')}</div>
      <button type="button" class="btn primary wide" data-action="brawl-pick-ringer" data-template="${esc(opt.templateId)}">招募此奇兵入队</button>
    </article>`
  }).join('')

  return `
    ${lastRound ? renderLastRoundBanner(lastRound) : ''}
    ${panel(`第 ${period.round} / ${MUTATION_BRAWL_ROUNDS} 轮变异词条提前揭示${period.round === 4 ? '（压轴双词条狂欢！）' : ''}`, `
      <p class="hint">根据下轮变异规则，免费从 3 名特化怪才中招募 1 人顶替 1 名低评分替补加入 18 人大名单。</p>
      ${renderModifierCards(nextMods, period.round)}
    `)}
    ${panel('赛间变异奇兵 · 3 选 1', `<div class="brawl-ringer-grid">${cards}</div>`)}
  `
}

function renderLastRoundBanner(rec: MutationBrawlPeriod['roundHistory'][number]): string {
  const won = rec.score.home > rec.score.away
  const draw = rec.score.home === rec.score.away
  const tone = won ? 'good' : draw ? 'info' : 'warn'
  const doubleNote = (rec.doubleClutchGoals.home + rec.doubleClutchGoals.away) > 0
    ? `（含 80'+ 双倍绝杀：原始 ${rec.rawScore.home}:${rec.rawScore.away}）`
    : ''
  const replayBtn = rec.record
    ? `<button type="button" class="btn small primary" data-action="brawl-pixel-replay" data-record="${esc(rec.record.id)}">${icon('play', 12)} 像素高光</button>`
    : ''
  return `<div class="banner ${tone} split" style="margin-bottom:12px">
    <div>
      <b>第 ${rec.round} 轮战报：${rec.score.home} : ${rec.score.away} ${won ? '胜' : draw ? '平' : '负'} ${esc(rec.opponentName)}${esc(doubleNote)}</b>
      <span>本轮获得 <b>+${rec.pointsEarned.total}</b> 乱斗分（赛果 +${rec.pointsEarned.result} / 进球 +${rec.pointsEarned.goals} / 词条赏金 +${rec.pointsEarned.bounty}${rec.bountyAchieved.length ? ` · 达成：${rec.bountyAchieved.join('、')}` : ''}）</span>
    </div>
    ${replayBtn}
  </div>`
}

function renderPrepPhase(period: MutationBrawlPeriod): string {
  const mods = (period.scheduleModifiers[period.round] ?? []).map((id) => BRAWL_MODIFIERS[id])
  const oppId = period.opponentSchedule[period.round]
  const opp = period.aiTeams.find((t) => t.id === oppId)
  const lineup = period.lineup!
  const starterIds = new Set(lineup.starters.map((s) => s.playerId))
  const byId = new Map<string, Player>(period.squad.map((p) => [p.id, p]))
  const selectedSwap = ui.draftSwapPlayerId

  const starterRows = lineup.starters.map((slot) => {
    const p = byId.get(slot.playerId)
    if (!p) return ''
    const ca = Math.round(caOf(p.attrs, p.positions.GK > 0))
    const active = selectedSwap === p.id
    return `<tr class="clickable${active ? ' is-selected' : ''}" data-action="brawl-swap-player" data-player="${esc(p.id)}">
      <td>${tag(slot.slotId.toUpperCase(), 'info')}</td>
      <td><b>${esc(p.name)}</b> <small class="muted">${p.height ?? 180}cm</small></td>
      <td class="num strong">${caHeat(ca)}</td>
      <td>${p.skills.slice(0, 2).map((s) => tag(skillName(s), p.skillTiers?.[s] === 'rainbow' ? 'gold' : '')).join(' ')}</td>
      <td class="num"><button type="button" class="btn tiny ${active ? 'primary' : 'ghost'}">${active ? '已选中' : '换人'}</button></td>
    </tr>`
  }).join('')

  const benchRows = lineup.bench.map((pid) => {
    const p = byId.get(pid)
    if (!p || starterIds.has(pid)) return ''
    const ca = Math.round(caOf(p.attrs, p.positions.GK > 0))
    const mp = mainDetailedPosition(p)
    const posLabel = mp ? (DETAILED_POSITION_LABELS[mp] ?? mp) : '替补'
    const active = selectedSwap === p.id
    return `<tr class="clickable${active ? ' is-selected' : ''}" data-action="brawl-swap-player" data-player="${esc(p.id)}">
      <td>${tag(posLabel, '')}</td>
      <td><b>${esc(p.name)}</b> <small class="muted">${p.height ?? 180}cm</small></td>
      <td class="num">${caHeat(ca)}</td>
      <td>${p.skills.slice(0, 2).map((s) => tag(skillName(s), p.skillTiers?.[s] === 'rainbow' ? 'gold' : '')).join(' ')}</td>
      <td class="num"><button type="button" class="btn tiny ${active ? 'primary' : 'ghost'}">${active ? '已选中' : '换上'}</button></td>
    </tr>`
  }).join('')

  const lastRound = period.roundHistory[period.roundHistory.length - 1]
  return `
    ${lastRound ? renderLastRoundBanner(lastRound) : ''}
    ${panel(`第 ${period.periodIndex} 期 · 第 ${period.round} / ${MUTATION_BRAWL_ROUNDS} 轮${period.round === 4 ? '（压轴双词条！）' : ''}`, `
      ${renderModifierCards(mods, period.round)}
      ${opp ? `<div class="brawl-opp-bar">
        <span>本轮对手：<b>${esc(opp.name)}</b> ${tag(BRAWL_ARCHETYPES[opp.archetype].name, 'warn')} · 阵型 <b>${esc(opp.lineup.formationId)}</b> · 风格 <b>${esc(STYLES[opp.lineup.tacticalStyle ?? 'blank']?.name ?? '均衡')}</b></span>
        <div class="btn-row">
          <button type="button" class="btn primary" data-action="brawl-sim-round">${icon('skip', 13)} 快速结算本轮</button>
          <button type="button" class="btn" data-action="brawl-live-start">${icon('live', 13)} 2D 实时观赛</button>
        </div>
      </div>` : ''}
    `)}
    ${panel('乱斗 18 人整备（点击两名球员即可互换首发/替补）', `
      <div class="toolbar in-panel">
        <label class="muted small">阵型
          <select id="brawl-formation-select" data-action="brawl-change-formation">
            ${BRAWL_FORMATIONS.map((f) => `<option value="${f}" ${lineup.formationId === f ? 'selected' : ''}>${f}</option>`).join('')}
          </select>
        </label>
        <label class="muted small">战术风格
          <select id="brawl-style-select" data-action="brawl-change-style">
            ${BRAWL_STYLES.map((st) => `<option value="${st}" ${lineup.tacticalStyle === st ? 'selected' : ''}>${esc(STYLES[st]?.name ?? st)}</option>`).join('')}
          </select>
        </label>
        <button type="button" class="btn small primary" data-action="brawl-auto-recommend">一键按词条推荐布阵</button>
        <button type="button" class="btn small ghost" data-action="brawl-abandon-period">放弃本期</button>
      </div>
      <div class="brawl-squad-grid">
        <div>
          <h4 class="muted small" style="margin:6px 0">首发 11 人</h4>
          <table class="dt compact"><thead><tr><th>槽位</th><th>球员</th><th class="num">CA</th><th>技能</th><th></th></tr></thead><tbody>${starterRows}</tbody></table>
        </div>
        <div>
          <h4 class="muted small" style="margin:6px 0">替补席 (${lineup.bench.length})</h4>
          <table class="dt compact"><thead><tr><th>位置</th><th>球员</th><th class="num">CA</th><th>技能</th><th></th></tr></thead><tbody>${benchRows}</tbody></table>
        </div>
      </div>
    `)}
  `
}

function renderStandingsAndHistory(period: MutationBrawlPeriod): string {
  const standingRows = period.standings.map((row, idx) => `
    <tr class="${row.isPlayer ? 'is-self' : ''}">
      <td class="num">${idx + 1}</td>
      <td><b>${esc(row.name)}</b> ${row.isPlayer ? tag('你', 'good') : ''}</td>
      <td>${tag(BRAWL_ARCHETYPES[row.archetype].name, '')}</td>
      <td class="num">${row.w}/${row.d}/${row.l}</td>
      <td class="num">${row.gf}:${row.ga}</td>
      <td class="num strong">${row.pts}</td>
    </tr>
  `).join('')

  const historyRows = period.roundHistory.map((rec) => `
    <tr>
      <td>第 ${rec.round} 轮</td>
      <td>${rec.modifiers.map((m) => tag(BRAWL_MODIFIERS[m].name, 'info')).join(' ')}</td>
      <td>${esc(rec.opponentName)}</td>
      <td class="num strong">${rec.score.home} : ${rec.score.away}</td>
      <td class="num up">+${rec.pointsEarned.total}</td>
      <td class="num">${rec.record ? `<button type="button" class="btn tiny primary" data-action="brawl-pixel-replay" data-record="${esc(rec.record.id)}">${icon('play', 11)} 高光</button>` : '-'}</td>
    </tr>
  `).join('')

  return `
    ${historyRows ? panel(`本期战报与像素高光（当前累计 ${period.totalScore} 乱斗分）`, `<div class="table-scroll"><table class="dt compact"><thead><tr><th>轮次</th><th>变异词条</th><th>对手</th><th class="num">比分</th><th class="num">积分</th><th class="num">像素回放</th></tr></thead><tbody>${historyRows}</tbody></table></div>`, { flush: true }) : ''}
    ${panel('8 队乱斗实时积分榜', `<div class="table-scroll"><table class="dt compact"><thead><tr><th class="num">#</th><th>球队</th><th>流派</th><th class="num">胜/平/负</th><th class="num">进:失</th><th class="num">联赛分</th></tr></thead><tbody>${standingRows}</tbody></table></div>`, { flush: true })}
  `
}

export function renderMutationBrawlScreen(): string {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const state = ensureMutationBrawlState(game.seasonEvents?.mutationBrawl, seasonIndex)
  const period = state.activePeriod
  const canStartNew = (!period || period.phase === 'finished' || period.abandoned) && state.periodsStarted < MUTATION_BRAWL_PERIODS

  const head = pageHead({
    kicker: `SEASON EVENT · 第 ${seasonIndex} 赛季`,
    title: '绿茵变异大乱斗',
    sub: '同总评偏科怪才队 + 每轮离谱变异规则 + 赛间奇兵招募 + FC 像素高光！与主俱乐部体能和资金完全隔离。',
    actions: canStartNew
      ? `<button type="button" class="btn primary" data-action="brawl-start-period">${icon('play', 14)} 开启第 ${state.periodsStarted + 1} / ${MUTATION_BRAWL_PERIODS} 期乱斗</button>`
      : '',
  })

  let mainBody = ''
  if (!period) {
    mainBody = panel('准备就绪', `
      <div class="pad">
        <p>每赛季开放 <b>${MUTATION_BRAWL_PERIODS} 期</b> 正式乱斗，每期打满 <b>${MUTATION_BRAWL_ROUNDS} 轮</b>（第 1–3 轮单词条，第 4 轮压轴双词条狂欢）。</p>
        <p class="dim">点击右上角开启第 1 期，先看首轮变异词条，再从 3 支极端偏科流派队中选 1 支带队出征！</p>
        <div class="btn-row" style="margin-top:12px">
          <button type="button" class="btn primary" data-action="brawl-start-period">${icon('play', 14)} 开启第 1 期乱斗</button>
        </div>
      </div>
    `)
  } else if (period.phase === 'pick_archetype') {
    mainBody = renderArchetypePhase(period)
  } else if (period.phase === 'pick_ringer') {
    mainBody = `${renderRingerPhase(period)}${renderStandingsAndHistory(period)}`
  } else if (period.phase === 'prep') {
    mainBody = `${renderPrepPhase(period)}${renderStandingsAndHistory(period)}`
  } else if (period.phase === 'live') {
    mainBody = panel('2D 实时乱斗进行中', `
      <div class="pad">
        <p>第 ${period.periodIndex} 期第 ${period.round} 轮实时比赛正在进行中。</p>
        <button type="button" class="btn primary" data-nav="match">返回 2D 实时球场</button>
      </div>
    `)
  } else {
    const finishBanner = period.abandoned
      ? `<div class="banner warn"><b>第 ${period.periodIndex} 期已主动放弃</b><span>累计 ${period.totalScore} 乱斗分。</span></div>`
      : `<div class="banner good split">
          <div>
            <b>第 ${period.periodIndex} 期完赛 · 评级 ${esc(period.grade ? BRAWL_GRADE_REWARDS[period.grade].label : 'D')}（${period.totalScore} 乱斗分）</b>
            <span>奖励差额已自动发放到账，点击战报中的「高光」可重温 FC 像素破门！</span>
          </div>
          ${canStartNew ? `<button type="button" class="btn primary" data-action="brawl-start-period">开启第 ${state.periodsStarted + 1} 期</button>` : ''}
        </div>`
    mainBody = `${finishBanner}${renderStandingsAndHistory(period)}`
  }

  return `${head}${renderRewardSummaryBar(state)}${mainBody}`
}
