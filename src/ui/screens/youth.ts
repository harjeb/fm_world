import { youthGuidanceIssue } from '../../game/youth-guidance.ts'
import type { DetailedPosition } from '../../game/types.ts'
import { DETAILED_POSITIONS, DETAILED_POSITION_LABELS, POSITION_LINES, POSITION_LINE_LABELS, POSITIONS_BY_LINE } from '../../game/detailed-positions.ts'
import { DAY_MS } from '../../game/calendar.ts'
import { lineupLockState, shortCountdown } from '../../game/season.ts'
import { S4_YOUTH_COMPENSATION_ID, YOUTH_CAPACITY, YOUTH_FOCUSES, YOUTH_INTAKE_KEEP, YOUTH_INVESTIGATION_MS, YOUTH_SCOUT_INTERVAL_MS, YOUTH_WAGE, pendingYouthDowntimeCompensation, publicYouthScouting, youthCA, youthNextIntakeAt, youthNextScoutAt, youthPlayer, type YouthMember, type YouthState } from '../../game/youth.ts'
import { currentYouthScoutRegion, isYouthRegionUnlocked, YOUTH_SCOUT_REGIONS } from '../../game/youth-regions.ts'
import { renderYouthRegionsPanel } from '../s7-features.ts'
import { isOnlineMode, serverNow } from '../../online.ts'
import { assetUrl, icon, pageHead, panel, playerPortrait, staffAvatar, tag, youthBadge } from '../components.ts'
import { esc } from '../format.ts'
import { scoutFindings, scoutIdentity } from '../youth-scout.ts'
import { game } from '../state.ts'
import '../youth.css'
import { starRating, youthRatingSummary, youthStars } from '../stars.ts'
function duration(ms: number): string {
  const hours = Math.max(0, Math.ceil(ms / 3_600_000))
  return hours >= 24 ? `${Math.floor(hours / 24)} 天 ${hours % 24} 小时` : hours > 0 ? `${hours} 小时` : '即将更新'
}
const date = (at: number) => new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
function positionOptions(current: DetailedPosition, gk?: boolean): string {
  if (gk === true) {
    return `<option value="GK" ${current === 'GK' ? 'selected' : ''}>${DETAILED_POSITION_LABELS.GK}（GK）</option>`
  }
  const lines = gk === false ? POSITION_LINES.filter((l) => l !== 'GK') : POSITION_LINES
  return lines.map((line) => {
    const opts = POSITIONS_BY_LINE[line]
      .filter((pos) => DETAILED_POSITIONS.includes(pos))
      .map((pos) => `<option value="${pos}" ${pos === current ? 'selected' : ''}>${DETAILED_POSITION_LABELS[pos]}（${pos}）</option>`)
      .join('')
    return `<optgroup label="${POSITION_LINE_LABELS[line]}">${opts}</optgroup>`
  }).join('')
}
function memberCard(member: YouthMember, now: number, locked: boolean, candidate = false): string {
  const player = youthPlayer(game, member)
  const current = youthCA(player)
  const gk = player.basePositions.GK > 0
  const s4Compensation = member.compensationId === S4_YOUTH_COMPENSATION_ID
  const completed = now >= member.endsAt
  const last = member.growth.at(-1)
  const weekSessions = member.growth.filter(g => g.at > now - 7 * DAY_MS && g.caAfter > g.caBefore + 1e-8).length
  const focuses = Object.entries(YOUTH_FOCUSES).filter(([key]) => gk || !['saves', 'handling', 'distribution'].includes(key))
  const fullYouth = game.youth!.members.length >= YOUTH_CAPACITY
  const intakeExhausted = !s4Compensation && game.youth!.intake.signed.length >= YOUTH_INTAKE_KEEP
  const signDisabled = candidate && (fullYouth || intakeExhausted)
  const signReason = !candidate
    ? ''
    : fullYouth
      ? `青训营已满（${YOUTH_CAPACITY}/${YOUTH_CAPACITY} 人），需先正式提拔或解约 1 名在营球员`
      : intakeExhausted
        ? `本期普通免费签约名额（${YOUTH_INTAKE_KEEP} 人）已用完`
        : ''
  return `<article class="youth-card ${member.tier === 'genius' ? 'youth-genius' : ''}" data-youth-member="${esc(player.id)}" data-key="youth-${esc(player.id)}">
    <header class="youth-card-head">
      <div class="youth-card-id">
        ${playerPortrait(player, 44, { youth: true })}
        <div class="youth-card-title"><div class="youth-name-row"><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${!candidate ? `<button type="button" class="youth-rename-btn" data-action="youth-rename" data-player="${esc(player.id)}" title="修改球员名字" aria-label="修改${esc(player.name)}的名字">${icon('edit', 14)}</button>` : ''}${youthBadge(player)}</div><small>${player.age} 岁 · ${esc(DETAILED_POSITION_LABELS[member.plan.position])} · ${esc(player.country)}</small></div>
      </div>
      <div class="youth-card-head-right">
        ${member.compensationId ? tag(s4Compensation ? 'S4 宕机补偿' : '宕机补偿', 'gold') : ''}
        ${member.guidance?.advancedAt !== undefined ? tag('高级指导 · ×3', 'info') : ''}
        ${member.guidance?.elite ? tag('特级指导 · 到期满成长', 'gold') : ''}
        ${!candidate ? `<button type="button" class="btn small ghost" data-action="chat-share-youth" data-player="${esc(player.id)}" title="把这位青训小妖晒到全服聊天">${icon('chat', 12)}晒小妖</button>` : ''}
      </div>
    </header>
    ${youthRatingSummary(current, member.ceiling)}
    ${candidate ? `<p class="hint">${s4Compensation ? '免费签入，不占本期招募名额。留营至签入赛季结束，必达 5★；提前正式提拔不会补足。' : '可免费签入青训营'}</p><button class="btn primary" data-action="youth-sign" data-player="${esc(player.id)}" ${signDisabled ? `title="${esc(signReason)}" disabled` : ''}>${s4Compensation ? '领取补偿球员' : '免费签入'}</button>${signReason ? `<p class="hint flat">${esc(signReason)}</p>` : ''}` : `
      <div class="youth-status">${tag(member.calledUp ? '临时征召' : '在营', member.calledUp ? 'solid' : '')}${completed ? tag('成长结束', 'warn') : `<span>剩余 ${duration(member.endsAt - now)}</span>`}${s4Compensation && !completed ? tag('留营到季末必达 5★', 'gold') : ''}</div>
      <div class="youth-plan">
        <label>目标位置<select id="youth-position-${esc(player.id)}" data-youth-position aria-label="${esc(player.name)}的目标位置" ${completed ? 'disabled' : ''}>${positionOptions(member.plan.position, gk)}</select></label>
        <label>重点能力<select id="youth-focus-${esc(player.id)}" data-youth-focus aria-label="${esc(player.name)}的重点能力" ${completed ? 'disabled' : ''}>${focuses.map(([key, value]) => `<option value="${key}" ${key === member.plan.focus ? 'selected' : ''}>${value.label}</option>`).join('')}</select></label>
      </div>
      <button class="btn" data-action="youth-plan" data-player="${esc(player.id)}" ${completed ? 'disabled' : ''}>保存培养方向</button>
      <div class="youth-growth"><span>最近一次 <b>${last ? last.caAfter > last.caBefore + 1e-8 ? '有所进步' : '暂无变化' : '等待训练'}</b></span><span>近 7 天 <b>${weekSessions} 次成长</b></span></div>
      <p class="hint">${completed ? '青训成长已结束，可正式提拔。' : `下次结算：${esc(date(Math.min(member.settledAt + DAY_MS, member.endsAt)))}${member.settledAt + DAY_MS <= now ? '（等待正式比赛公布）' : ''}`}</p>
      <div class="youth-actions">
        ${(game.youthEliteGuidanceTickets ?? 0) > 0 && !youthGuidanceIssue(game, member, 'elite', now) ? `<button class="btn" data-action="buy-youth-guidance" data-guidance="elite" data-player="${esc(player.id)}">免费使用特级指导券（余 ${game.youthEliteGuidanceTickets} 张）</button>` : ''}
        <button class="btn" data-action="youth-${member.calledUp ? 'return' : 'call_up'}" data-player="${esc(player.id)}" ${locked ? 'title="比赛进行中或赛前 30 分钟阵容锁定" disabled' : ''}>${member.calledUp ? '返回青训营' : '临时征召'}</button>
        <button class="btn primary" data-action="youth-promote" data-player="${esc(player.id)}" ${locked ? 'title="比赛进行中或赛前 30 分钟阵容锁定" disabled' : ''}>正式提拔</button>
        <button class="btn ghost" data-action="youth-release" data-player="${esc(player.id)}" ${locked ? 'title="比赛进行中或赛前 30 分钟阵容锁定" disabled' : ''}>解约</button>
      </div>
      ${member.growth.length ? `<details class="youth-log"><summary>最近成长记录</summary><div class="table-scroll"><table class="dt"><thead><tr><th>结算</th><th>培养方向</th><th>出场</th><th>比赛系数</th><th>当前能力</th></tr></thead><tbody>${member.growth.slice(-7).reverse().map(g => `<tr><td>${esc(date(g.at))}</td><td>${DETAILED_POSITION_LABELS[g.plan.position]} · ${YOUTH_FOCUSES[g.plan.focus].label}</td><td>${Math.round(g.minutes)} 分钟</td><td>×${g.matchFactor.toFixed(2)}</td><td>${starRating(youthStars(g.caAfter), '训练后当前能力')}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    `}
  </article>`
}
function recruitControls(youth: YouthState): string {
  return `<div class="youth-recruit">${staffAvatar('youth-director', 40, '青训总监')}
    <label>下期重点寻找<select id="youth-recruit-position">${positionOptions(youth.recruitPosition)}</select></label>
    <button class="btn" data-action="youth-recruit_position">保存招募方向</button></div>`
}

function scoutBriefing(youth: YouthState, now: number): string {
  const region = currentYouthScoutRegion(youth)
  const { scoutReport: report, scoutInvestigation: investigation } = publicYouthScouting(youth)
  const next = youthNextScoutAt(youth)
  const remaining = next - now
  const full = youth.members.length >= YOUTH_CAPACITY
  const retained = investigation?.brief
  const tracked = retained ?? report?.briefs.find(b => b.id === investigation?.playerId)
  const tracking = investigation && tracked ? `<section class="s7-scout-track" data-key="scout-track-${esc(tracked.id)}">
    ${scoutIdentity(tracked)}
    <div class="s7-scout-route">
      ${investigation.completed
        ? `<div><b>第 ${investigation.period} 期 · 详细报告已送达</b></div><small>已确认潜力星级，补充了主属性与隐藏属性的上限范围。</small>`
        : `<div><b>第 ${investigation.period} 期 · 调查中</b>
            <span class="num-text" data-youth-scout-due="${investigation.readyAt}">${shortCountdown(Math.max(0, investigation.readyAt - now))}</span>
          </div>
          <progress max="${YOUTH_INVESTIGATION_MS}" value="${Math.max(0, YOUTH_INVESTIGATION_MS - (investigation.readyAt - now))}" aria-label="详细调查进度"></progress>
          <small>预计 ${esc(date(investigation.readyAt))} 送达 · 新名单不会替换此人</small>`}
    </div>
    <div class="s7-scout-actions">
      <button class="btn small ghost" data-action="youth-end_investigation" data-player="${esc(tracked.id)}">${retained ? '放弃球员' : '取消调查'}</button>
      ${retained ? `<button class="btn small" data-action="detail" data-player="${esc(tracked.id)}">${retained.detailed ? '查看详细报告' : '查看初报'}</button>
        <button class="btn small primary" data-action="youth-sign" data-player="${esc(tracked.id)}" ${full ? 'disabled' : ''}>${full ? '青训营已满' : '免费签入'}</button>` : ''}
    </div>
  </section>` : ''
  const prospects = report?.briefs.map((brief, i) => {
    const id = esc(brief.id)
    const selected = brief.id === investigation?.playerId
    return `<article class="youth-card s7-prospect${selected ? ' is-tracked' : ''}" data-youth-member="${id}" data-key="report-${id}">
      <header class="youth-card-head">${scoutIdentity(brief)}
        ${selected ? tag('调查中', 'good') : i === 0 ? tag('重点位置', 'good') : tag('地区推荐', 'info')}
      </header>
      ${scoutFindings(brief)}
      <div class="s7-scout-actions">
        ${investigation ? `<button class="btn small" data-action="detail" data-player="${id}">查看初报</button>`
          : `<button class="btn small" data-action="youth-investigate" data-player="${id}" ${remaining <= 0 ? 'disabled' : ''}>详细调查 · 36h</button>`}
        <button class="btn small primary" data-action="youth-sign" data-player="${id}" ${full || (!selected && remaining <= 0) ? 'disabled' : ''}>免费签入</button>
      </div>
    </article>`
  }).join('')
  return `<div class="s7-scout-desk">
    <img src="${esc(assetUrl(`assets/s7/region-${region}.webp`))}" alt="">
    <div class="s7-scout-route">
      <div><b>${report ? '下一份报告' : '首份报告'} · ${esc(date(next))}</b>
        <span class="num-text" data-youth-scout-due="${next}">${remaining > 0 ? shortCountdown(remaining) : '报告整理中'}</span>
      </div>
      <progress max="${YOUTH_SCOUT_INTERVAL_MS}" value="${Math.max(0, YOUTH_SCOUT_INTERVAL_MS - remaining)}" aria-label="球探考察进度"></progress>
      <small>${esc(YOUTH_SCOUT_REGIONS[region].styleLabel)} · 每 23 小时推荐 4 人，含 1 名重点位置球员。</small>
    </div>
    ${recruitControls(youth)}
  </div>
  <p class="hint">每期免费签 1 人，不占每周招募名额。潜力金星表示下限，深色星待确认。可选 1 人详细调查 36 小时，确认潜力星级并查看主属性和隐藏属性的上限范围。换期只保留调查对象，离线也计时。</p>
  ${tracking}
  ${report ? `<div class="s7-scout-heading">${icon('search', 15)}第 ${report.period} 期 · ${esc(YOUTH_SCOUT_REGIONS[report.region].name)}
    ${report.signedName ? tag(`本期已签入 · ${esc(report.signedName)}`, 'good') : full ? tag('青训营已满，请先提拔或解约', 'warn') : tag(`${report.briefs.length} 选 1`, 'good')}</div>
    ${prospects ? `<div class="s7-prospects">${prospects}</div>` : ''}` : ''}`
}

export function renderYouth(): string {
  const youth = game.youth
  if (!youth) return pageHead({ title: '青训', sub: '正在准备青训营，请稍候刷新。', banner: assetUrl('assets/banners/banner-youth.webp'), bannerPosition: '78% 58%', accent: '#4fd08a' })
  const now = isOnlineMode() ? serverNow() : Date.now()
  const lockNotice = game.activeMatch ? '比赛进行中，结束后可调整青训名单。'
    : lineupLockState(game, now).locked ? '阵容已锁定，暂不能征召、下放、提拔或解约；仍可保存培养方向。' : ''
  const candidates = youth.intake.candidates.filter(m => !youth.intake.signed.includes(m.player.id))
  const remaining = YOUTH_INTAKE_KEEP - youth.intake.signed.length
  const refreshTickets = game.youthRefreshTickets ?? 0
  const called = youth.members.filter(m => m.calledUp).length
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const regionsPanel = isYouthRegionUnlocked(seasonIndex) ? renderYouthRegionsPanel(youth, seasonIndex, scoutBriefing(youth, now)) : ''
  return `${pageHead({ kicker: 'YOUTH ACADEMY', title: '青训', sub: '发现苗子，塑造位置，培养属于俱乐部的未来。', actions: '<button class="btn ghost" data-nav="shop">前往商店兑换青训指导</button>', banner: assetUrl('assets/banners/banner-youth.webp'), bannerPosition: '78% 58%', accent: '#4fd08a' })}
    <div class="youth-overview"><div><span>在营人数</span><b>${youth.members.length}<small> / ${YOUTH_CAPACITY}</small></b></div><div><span>临时征召</span><b>${called}</b></div><div><span>周招募可签</span><b>${youth.intake.period > 0 || youth.intake.refreshCount || refreshTickets > 0 ? Math.max(0, remaining) : 0}</b></div><div><span>下期周招募</span><b class="youth-countdown">${duration(youthNextIntakeAt(game) - now)}</b></div></div>
    ${regionsPanel}
    ${panel('在营球员', `<p class="hint">按「位置＋重点能力」自动培养，每 24 小时结算一次，离线同样成长。修改方向从下个培养周期生效。星级为青训基础能力与潜力评价，18 岁所在赛季结束后停止成长。普通培养不保证兑现全部潜力；使用特级指导后，留营到期必达潜力上限。</p>${lockNotice ? `<p class="hint">${lockNotice}</p>` : ''}<div class="youth-grid">${youth.members.map(m => memberCard(m, now, !!lockNotice)).join('') || '<p class="hint">青训营暂无球员，等待下期招募。解约不会自动补发新人。</p>'}</div>`)}
    ${panel('本期招募', `${pendingYouthDowntimeCompensation(game) ? `<div class="banner gold">${icon('star', 16)}<b>服务器宕机补偿 · 下期青训保底 5★ 即战力</b><span>下期招募将额外保底出现 1 名 <b>17 岁 · 5★ 即战力</b> 的定向新星（位置严格按「下期重点寻找」生成，下赛季可直接征召上场），请在刷新前选好心仪位置。</span></div>` : ''}${regionsPanel ? '' : recruitControls(youth)}<div class="youth-recruit">
      ${tag(`青训招募刷新券 ${refreshTickets} 张`, 'info')}
      <button class="btn" data-action="youth-refresh_intake" ${refreshTickets > 0 && remaining > 0 ? '' : 'disabled'}>使用刷新券</button>
      ${remaining <= 0 ? '<small class="muted">本期签约名额已用完</small>' : ''}
    </div><p class="hint">首次提供 6 名青年；之后每现实周提供 5 名候选人，可免费留下 2 人。至少一人符合重点位置；青训设施等级越高，越容易发现高潜力、五星黄金苗子与 14–15 岁年轻苗子。下期：${esc(date(youthNextIntakeAt(game)))}。</p><div class="youth-grid">${candidates.map(m => memberCard(m, now, false, true)).join('') || '<p class="hint">本期没有待签候选人。</p>'}</div>`)}
    ${panel('征召与提拔', `<div class="youth-rules"><p><b>临时征召</b>：进入一线队名单，可以踢正式比赛，仍继续青训成长；返回青训营不重置体能、伤病或停赛。不能制作、装备球员卡。</p><p><b>正式提拔</b>：免费转为正式球员并开放现有培养卡体系；若尚未到 18 岁赛季结束，仍会按原定潜力与当前培养方向每日继续成长基础属性（不可再调整青训方向，离营后青训指导与 S4 补偿保底不再继续生效）。不可退回青训营；提拔时可最后改一次名字，入队后姓名固定。</p><p><b>比赛成长</b>：联赛、正式杯赛的出场与表现影响本周期成长，每周期按开球顺序最多计入 90 分钟。友谊赛和可重复挑战不计；表现较差只降低成长效率，不扣已有属性。</p><p><b>合同与转会</b>：征召或提拔后工资 ${YOUTH_WAGE} 金币／联赛轮，在营不收工资。正式提拔后可在「俱乐部 → 合同与工资」解约，无需等待；挂牌或接受转会报价仍需等提拔满一周。在营解约不返金币、材料或球员卡。</p></div>`)}
  `
}
