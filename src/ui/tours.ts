import type { DetailedPosition, GameState, Player } from '../game/types.ts'
import { graceDeadline, tourSeason, toursFor } from '../game/tours.ts'
import {
  unavailable,
  DYNASTY_ENABLED,
  type TourAction,
  type TourMode,
  type Expedition,
  type League,
  type Tours,
  type Station,
  type TourRequest,
} from '../game/tours/model.ts'
import {
  develop,
  trainingFocus,
  chapter,
  chapterNames,
  eliteStation,
  expeditionGrade,
  expeditionOpponent,
  growthRates,
  manualOptions,
  manuals,
  medals,
  playerCa,
  recruitNames,
  recruitOptions,
  skillOptions,
  stationNames,
  stations,
  volumes,
} from '../game/tours/expedition.ts'
import {
  eligible,
  leagueClubs,
  leagueNames,
  leaguePairs,
  missingLegends,
  PLAYER_SLOT,
  standings,
  leaguePrizes,
  legendOpponent,
  leagueHonours,
} from '../game/tours/league.ts'
import { availablePlayers, nextPair, tourEnvironment } from '../game/tours/match.ts'
import {
  DETAILED_POSITION_LABELS,
  DETAILED_POSITIONS,
  detailedPositionValue,
  mainDetailedPosition,
  readDetailedPositions,
} from '../game/detailed-positions.ts'
import { SKILLS } from '../game/data/skills.ts'
import { FORMATION_LIST, FORMATIONS } from '../game/data/formations.ts'
import { MATCH_PLAN_LIST } from '../game/pes/match-plan.ts'
import { STYLE_LIST_REV3, STYLES_REV3 } from '../game/pes/tactics.ts'
import { STYLE_IMPRINT_GROUPS, styleImprintRoute } from '../game/style-imprint.ts'
import { matchEnvironmentSummary } from '../game/match/environment.ts'
import { startingCa } from '../game/pve-strength.ts'
import { seasonEndAt } from '../game/calendar.ts'
import { imprintEffect } from './style-imprint-view.ts'
import { attrLabel, attrValue, esc, kickoffTimeLabel } from './format.ts'
import './tours.css'

const draft = {
  free: false,
  practice: false,
  station: 'academy' as Station,
  pupil: '',
  position: 'CF' as DetailedPosition,
}
export const isTourPage = (mode: string) => mode === 'dynasty' || mode === 'superLeague'
const selected = (ok: boolean) => (ok ? ' selected' : '')
const choice = (id: string, label: string, current?: string) =>
  `<option value="${esc(id)}"${selected(id === current)}>${esc(label)}</option>`
const ca = (p: Player) => Math.round(playerCa(p))
const role = (p: Player) => mainDetailedPosition(p) ?? 'CF'
const label = (p: Player) => `${p.number ?? '–'} · ${p.name}　${role(p)} · ${ca(p)}`
const pick = (list: Player[], id?: string) =>
  list
    .map(
      (p) =>
        `<option value="${esc(p.id)}" data-condition="${Math.round(p.condition ?? 100)}"${selected(p.id === id)}>${esc(label(p))}</option>`,
    )
    .join('')
const cmd = (text: string, op: TourAction, confirm = '', disabled = false, read = '') =>
  `<button class="btn small primary" type="button" data-tour-call="${esc(JSON.stringify(op))}" data-read="${read}" data-question="${esc(confirm)}" ${disabled ? 'disabled' : ''}>${esc(text)}</button>`
const tab = (key: string, value: string, label: string, on: boolean) =>
  `<button type="button" data-tour-tab="${key}" data-value="${value}" class="${on ? 'active' : ''}">${esc(label)}</button>`
const caNow = (p: Player, n: number, run: Expedition) =>
  Math.min(1500, ca(p) + Math.min(n, 300 - (run.investment[p.id] ?? 0)))
function checkPlayers(list: Player[], ids: string[] = []) {
  return `<div class="tour-checks">${list.map((p) => `<label><input type="checkbox" data-pick value="${esc(p.id)}" ${ids.includes(p.id) ? 'checked' : ''}> ${esc(label(p))}${p.loan ? ' <b class="tour-risk">租</b>' : ''}</label>`).join('')}</div>`
}

function stationView(run: Expedition) {
  const team = run.team.players,
    station = draft.station
  const p = team.find((x) => x.id === draft.pupil) ?? team.find((x) => x.number === 9) ?? team[0]
  const route = run.stage === 'route'
  const opponent = expeditionOpponent(run, station)
  const cards = stations
    .map((key, i) => {
      const rival = expeditionOpponent(run, key)
      return `<button class="tour-route ${key === station ? 'chosen' : ''}" type="button" data-tour-tab="station" data-value="${key}" aria-pressed="${key === station}">
      <small>0${i + 1} / ${route ? (key === eliteStation(run) ? '精英 · 胜 +4 币' : '普通 · 胜 +2 币') : '出发整备'}</small>
      <strong>${stationNames[key]}</strong><span>${['特训 · 集训 · 副位置改造', '老将 · 新星 · 多面手', '技能课 · 金色烙印'][i]}</span>
      ${route ? `<b>${rival.name} · ${rival.target} CA</b><span>${STYLES_REV3[rival.style].name}</span>` : ''}
    </button>`
    })
    .join('')
  const spend = (name: string, price: number, extra: Partial<TourAction>, read = '', disabled = false) => {
    const info = `${name} · ${price} 币${price > run.coins ? '（不足）' : ''}`
    return cmd(
      info,
      { type: 'service', station, ...extra },
      `${info}，余 ${run.coins - price} 币。确认选择${stationNames[station]}并前往${opponent.name}？本次选择不可撤回。`,
      disabled || price > run.coins,
      read,
    )
  }
  const pupil = `<label>培养对象 <select data-tour-field="pupil">${pick(team, p.id)}</select></label><span>专项投入 ${run.investment[p.id] ?? 0}/300 · 体能 ${Math.round(p.condition ?? 100)}</span>`
  const full = team.every((x) => caNow(x, 20, run) === ca(x))
  const basic = spend(
    full ? '跳过服务' : `基础训练 · ${p.name} → ${caNow(p, 20, run)}`,
    0,
    { service: 'basic', players: full ? [] : [p.id] },
    '',
    !full && caNow(p, 20, run) === ca(p),
  )
  let body = ''
  if (station === 'academy') {
    const { names, keys } = trainingFocus(p)
    const values = readDetailedPositions(p)
    const positions = DETAILED_POSITIONS.filter(
      (k) => k !== 'GK' && !p.positions.GK && values[k] >= 65 && values[k] < Math.max(...Object.values(values)),
    )
    const maxed = caNow(p, 120, run) === ca(p)
    body = `<div class="tour-options"><div><b>核心特训 · ${ca(p)} → ${caNow(p, 120, run)}</b>
      ${names
        .map((n, i) => {
          const after = structuredClone(p)
          develop(after, caNow(p, 120, run), i)
          const gains = keys[i]
            .map((k) => attrLabel(k) + ' ' + attrValue(p, k) + ' → ' + attrValue(after, k))
            .join(' · ')
          return (
            spend(n, 2, { service: 'focus', players: [p.id], choice: i }, '', maxed) +
            '<small>' +
            esc(gains) +
            '</small>'
          )
        })
        .join('')}</div>
      <div><b>位置改造 · ${ca(p)} → ${caNow(p, 60, run)}</b>
      ${positions.length ? positions.map((k) => spend(`${k} ${values[k]} → ${Math.min(100, values[k] + 10)}`, 1, { service: 'convert', players: [p.id], position: k }, '', maxed)).join('') : '<small>没有熟练度达到 65 的可改造副位置</small>'}</div></div>
      <details><summary>小组集训 · 3 币 · 选 1–4 人，每人最多 +50</summary>${checkPlayers(team.filter((x) => caNow(x, 50, run) > ca(x)))}${spend('确认集训', 3, { service: 'group' }, 'picks')}</details>`
  } else if (station === 'market') {
    const options = recruitOptions(run, draft.position)
    body = `<div class="tour-row"><label>招募位置 <select data-tour-field="position">${DETAILED_POSITIONS.map((k) => choice(k, DETAILED_POSITION_LABELS[k] + ' · ' + k, draft.position)).join('')}</select></label>
      ${team.length === 22 ? `<label>满员 · 同时送走 <select data-replace><option value="">请选择离队球员</option>${pick(team)}</select></label>` : ''}</div>
      <div class="tour-options">${options
        .map(
          (x, i) => `<div><small>${i === 2 && x.positions.GK ? '均衡门将' : recruitNames[i]} · ${x.age} 岁</small>
      <b>${esc(x.name)} · ${ca(x)} CA</b><span>每场 +${growthRates[i]} · 决赛预计 ${Math.min(1500, ca(x) + (8 - run.matches) * growthRates[i])}</span>
      <small>${
        x.skills.map((k) => SKILLS[k].name).join(' / ') ||
        Object.entries(readDetailedPositions(x))
          .filter(([, v]) => v >= 85)
          .map(([k]) => k)
          .join(' / ')
      }</small>
      ${spend(`签下 ${x.name}`, 4, { service: 'recruit', choice: i, position: draft.position }, 'recruit')}</div>`,
        )
        .join('')}</div>`
  } else {
    const skills = skillOptions(run, p)
    body = `<h4>技能课 · ${p.skills.length}/2 项</h4>
      ${p.skills.length === 2 ? `<label>替换技能 <select data-forget>${p.skills.map((k, i) => choice(String(i), SKILLS[k].name)).join('')}</select></label>` : ''}
      <div class="tour-options">${skills
        .map(
          (skill) => `<div><b>${SKILLS[skill].name}</b><span>${SKILLS[skill].desc}</span>
        ${spend('学习 ' + SKILLS[skill].name, 2, { service: 'skill', skill, players: [p.id] }, 'skill')}</div>`,
        )
        .join('')}</div>
      <h4>金色烙印 · ${p.styleImprint ? '将替换「' + styleImprintRoute(p.styleImprint.id).name + '」' : '仅本局生效'}</h4>
      ${STYLE_IMPRINT_GROUPS.map((g) => {
        const fit = Math.max(...g.positions.map((k) => detailedPositionValue(p, k)))
        if (fit < 65) return ''
        return `<p>${g.label} · 熟练度 ${fit}${fit < 85 ? ' / 85，先到学院改造' : ''}</p><div class="tour-options">${g.routes.map(([id, name]) => `<div>${spend(name, 2, { service: 'imprint', imprint: id, players: [p.id] }, '', fit < 85 || p.styleImprint?.id === id)}<small>${esc(imprintEffect(id))}</small></div>`).join('')}</div>`
      }).join('')}`
  }
  const shortlist =
    run.matches === 0 && station === 'academy'
      ? [9, 8, 1]
          .map((num, i) => {
            const candidate = team.find((x) => x.number === num)!
            return tab(
              'pupil',
              candidate.id,
              num + ' 号 ' + candidate.name + ' · ' + ['终结', '组织', '守门'][i],
              candidate.id === p.id,
            )
          })
          .join('')
      : ''
  return `<h3>${route ? '选择路线 · 服务与对手同时锁定' : '出发整备 · 任选一个站点'}</h3>
    <div class="tour-grid">${cards}</div><div class="tour-box">${shortlist ? `<div class="tour-row"><small>建队核心推荐</small><div class="seg tour-suggest">${shortlist}</div></div>` : ''}<div class="tour-row">${pupil}</div>${body}
    <div class="tour-row">${basic}<small>不花币可做基础训练，所有服务每站仅选一次。</small></div></div>`
}

function campView(run: Expedition) {
  const boost = run.resolve < 3 && chapter(run) < 2
  return `<h3>决战前的营地 · 三选一</h3><div class="tour-box"><div class="tour-row">
    ${cmd('休养 · 全队 +25 体能，治愈一名伤员', { type: 'camp', choice: 0 }, '确认休养并前往章主战？')}
    ${cmd(boost ? '鼓舞 · 韧性 +1' : '针对演练 · 选 1–3 人恢复 35 体能', { type: 'camp', choice: 1 }, '确认前往章主战？', false, boost ? '' : 'picks')}
    ${cmd('加练 · 2 币 · 选 1–2 人各 +40', { type: 'camp', choice: 2 }, '确认加练并前往章主战？', run.coins < 2, 'picks')}
    </div>${checkPlayers(run.team.players)}</div>`
}
function manualView(run: Expedition) {
  return `<h3>获得一本战术手册 · 赛前可装备两本</h3><div class="tour-options">${manualOptions(run)
    .map(
      (i) =>
        `<div><b>${manuals[i][0]}</b><span>${manuals[i][1]}</span>${cmd('收入手册', { type: 'manual', choice: i }, '选择「' + manuals[i][0] + '」？')}</div>`,
    )
    .join('')}</div>`
}

function formationView(run: League | Expedition) {
  const { team } = run,
    l = team.lineup,
    players = availablePlayers(team, run.fitness)
  const ids = [...l.starters.map((s) => s.playerId), ...l.bench]
  const people = players.filter((p) => ids.slice(0, 11).includes(p.id))
  const starters = l.starters.map((s) => FORMATIONS[l.formationId].slots.find((slot) => slot.id === s.slotId)?.label)
  const setPiece = (title: string, key: string, id?: string) =>
    `<label>${title}<select data-kick="${key}"><option value="">自动</option>${pick(people, id)}</select></label>`
  const slotSelect = ids
    .map((id, i) => {
      const p = players.find((x) => x.id === id)
      return `<label><b>${i < 11 ? esc(starters[i]) : '替补'}</b><select data-tour-slot="${esc(id)}" aria-label="${i < 11 ? '首发' : '替补'}${i + 1}">${pick(players, id)}</select>
      <small>体能 ${Math.round(p?.condition ?? 100)}</small></label>`
    })
    .join('')
  return `<details class="tour-box"><summary>调整首发、战术、定位球${'manuals' in run ? '与手册' : ''}　·　${l.formationId}　${l.tacticalStyle ? STYLES_REV3[l.tacticalStyle].name : ''}</summary>
    <div class="tour-row"><label>阵型<select data-formation>${FORMATION_LIST.map((f) => choice(f.id, f.label, l.formationId)).join('')}</select></label>
      ${cmd('按阵型重排', { type: 'lineup' }, '将重新安排首发和替补，继续？', false, 'formation')}
      <label>打法<select data-style>${STYLE_LIST_REV3.map((s) => choice(s.id, s.name, l.tacticalStyle ?? 'control')).join('')}</select></label>
      <label>计划<select data-plan>${MATCH_PLAN_LIST.map((x) => choice(x.id, x.name, l.matchPlan ?? 'standard')).join('')}</select></label>
    </div>
    <div class="tour-xi">${slotSelect}</div>
    <div class="tour-row">${setPiece('角球', 'corner', l.setPiecePlan?.corners?.takerId)}${setPiece('任意球', 'freeKick', l.setPiecePlan?.freeKicks?.directTakerId)}${setPiece('点球', 'penalty', l.setPiecePlan?.penalties?.takerId)}</div>
    ${'manuals' in run ? run.manuals.map((i) => `<label class="tour-manual"><input type="checkbox" data-manual value="${i}" ${run.equipped.includes(i) ? 'checked' : ''}> ${manuals[i][0]} · ${manuals[i][1]}</label>`).join('') : ''}
    <div class="tour-row">${cmd('保存本场部署', { type: 'lineup' }, '', false, 'lineup')}<small>修改后请先保存。仅影响挑战，不改变俱乐部。</small></div></details>`
}

function matchView(run: League | Expedition, mode: TourMode, state: Tours) {
  const live = state.live
  const practice = mode === 'sparring'
  const confirm =
    mode === 'superLeague' && !run.history.length && !live ? '首次开球后锁定 23 人，本赛季不能重赛。确认开球？' : ''
  const home = 'matches' in run ? chapter(run) !== 1 : nextPair(run)[0] === PLAYER_SLOT
  const pre = () => {
    const isExp = 'matches' in run
    const target = isExp ? expeditionOpponent(run) : undefined
    const opponent = isExp ? undefined : legendOpponent(nextPair(run)[home ? 1 : 0])
    const tag = target
      ? target.boss
        ? '章主战 · 平局点球'
        : target.elite
          ? '精英赛'
          : '普通赛'
      : practice
        ? '演练 · 不计成绩'
        : '超联 · 第 ' + (('round' in run ? run.round : 0) + 1) + ' 轮'
    const preview = target
      ? `${STYLES_REV3[target.style].name}　${target.target} CA`
      : `${opponent!.formationId} · ${Math.round(startingCa(opponent!))} CA · ${esc(
          opponent!.players
            .filter((p) => opponent!.starPlayerIds.includes(p.id))
            .map((p) => p.name)
            .join(' / '),
        )}`
    return `<div class="tour-box tour-versus"><small>${tag}　/　${home ? '主场' : '客场'}　/　${esc(matchEnvironmentSummary(tourEnvironment(run)))}</small>
      <h3>${esc(run.team.name)}　<span>VS</span>　${esc(target?.name ?? opponent?.name)}</h3>
      <div>对手：${preview}</div>
      ${isExp && !target?.boss && run.resolve <= 2 ? `<b class="tour-risk">${run.resolve === 1 ? '本场必须获胜，平局也将出局' : '本场失利将出局'}</b>` : ''}
      </div>${formationView(run)}`
  }
  let panel = ''
  if (live) {
    const s = live.state,
      t = s.teams[live.side === 'home' ? 0 : 1]
    const out = t.players.filter((p) => p.onPitch && !p.sentOff),
      subs = t.bench.filter((p) => !p.onPitch && !p.cameOff && !p.injured && !p.sentOff)
    const options = (players: typeof out) => players.map((p) => choice(p.id, p.name + ' · ' + p.position)).join('')
    panel = `<div class="tour-box tour-versus"><small>现场指挥 · ${live.segment * 30}′ · ${live.side === 'home' ? '主队' : '客队'} · 已自动保存</small>
      <h3>${esc(s.teams[0].name)}　${s.score.home} : ${s.score.away}　${esc(s.teams[1].name)}</h3>
      <p>射门 ${s.stats.home.shots} : ${s.stats.away.shots} · 射正 ${s.stats.home.shotsOnTarget} : ${s.stats.away.shotsOnTarget}</p>
      ${s.log
        .filter((e) => e.goal || e.card || e.injury || e.type === 'sub')
        .slice(-6)
        .map((e) => `<small>${esc(e.text)}</small>`)
        .join('')}
      <div class="tour-row"><label>调整心态 <select data-mentality><option value="">保持</option><option value="attack">进攻</option><option value="balanced">平衡</option><option value="defend">防守</option></select></label>
      <label>换下 <select data-out><option value="">不换人</option>${options(out)}</select></label>
      <label>换上 <select data-sub><option value="">不换人</option>${options(subs)}</select></label></div></div>`
  }
  return `${live ? panel : pre()}<div class="tour-row">
    ${!live || live.segment < 2 ? cmd(live ? '推进到 60′' : '分段指挥 · 先踢 30 分钟', { type: 'play', segment: true }, confirm, false, 'play') : ''}
    ${cmd(live ? '完成本场' : '托管整场', { type: 'play' }, confirm, false, 'play')}
    <small>${practice ? '演练不消耗正式资格' : '赛果确定后不可重赛'} · 不影响俱乐部</small></div>`
}

function roster(run: League | Expedition) {
  return `<details class="tour-box"><summary>队伍名单 · ${run.team.players.length} 人　首发平均 CA ${Math.round(startingCa(run.team))}</summary>
    <div class="table-scroll"><table class="dt"><thead><tr><th>球员</th><th>擅长位置</th><th>CA</th><th>体能</th><th>技能 / 烙印</th><th>状态</th></tr></thead><tbody>
    ${run.team.players
      .map((p) => {
        const fit = run.fitness[p.id]
        const state = fit?.injured
          ? `伤缺 ${fit.injured} 场`
          : fit?.missed
            ? '停赛 1 场'
            : fit?.yellows
              ? '黄牌 1 张'
              : run.team.lineup.starters.some((s) => s.playerId === p.id)
                ? '首发'
                : '轮换'
        return `<tr><td>${p.number ?? ''} ${esc(p.name)}${p.loan ? ' <b class="tour-risk">租</b>' : ''}</td>
        <td>${
          Object.entries(readDetailedPositions(p))
            .filter(([, v]) => v >= 85)
            .map(([k]) => k)
            .join('/') || role(p)
        }</td>
        <td>${ca(p)}</td><td class="${(p.condition ?? 100) < 70 ? 'tour-risk' : ''}">${Math.round(p.condition ?? 100)}</td>
        <td>${p.skills.map((s) => esc(SKILLS[s]?.name)).join('、')} ${p.styleImprint ? esc(styleImprintRoute(p.styleImprint.id).name) : ''}</td>
        <td class="${unavailable(fit) ? 'tour-risk' : ''}">${state}</td></tr>`
      })
      .join('')}</tbody></table></div></details>`
}

function history(run: League | Expedition, tours: Tours, latest = false) {
  const list = latest ? run.history.slice(-1) : run.history.slice(0, -1).reverse()
  if (!list.length) return ''
  return `<div class="tour-box ${latest ? 'tour-latest' : ''}">${latest ? '' : '<h3>此前比赛</h3>'}${list
    .map((h) => {
      const replay = tours.records.some((m) => m.id === h.id)
      return `<div class="tour-score"><small>${h.title} · ${{ win: '胜', draw: '平', loss: '负' }[h.result]}</small><span>${esc(h.homeName)} <b>${h.score.home} : ${h.score.away}</b> ${esc(h.awayName)}
    ${h.shootout ? `（点球 ${h.shootout.home}:${h.shootout.away}）` : ''}</span>${replay ? `<button type="button" class="btn small" data-action="open-review" data-record="${esc(h.id)}">${tours.replay?.id === h.id ? '2D 复盘' : '战报'}</button>` : '<small>已归档</small>'}</div>`
    })
    .join('')}</div>`
}
function leave(run: League | Expedition, mode: TourMode, state: Tours) {
  if (state.live || run.stage === 'ended') return ''
  const draft = mode === 'superLeague' && !run.history.length
  return `<button type="button" class="btn small" data-tour-call='{"type":"quit"}' data-question="${draft ? '撤回报名后可以重新选人。确认撤回？' : `已踢 ${run.history.length} 场。放弃后不可恢复，退出页面则可保留进度。确认放弃？`}">${draft ? '撤回报名' : '放弃本次挑战'}</button>`
}

function expeditionView(state: Tours, mode: 'free' | 'expedition') {
  const run = state[mode],
    free = mode === 'free'
  const done = run?.stage === 'ended'
  const canBegin = free || state.scores.length < 3
  const grade = expeditionGrade(state.scores)
  const start =
    (!run || done) && canBegin
      ? cmd(
          free ? '领取白板队 · 自由出发' : '开启 ' + volumes[state.scores.length],
          { type: 'begin' },
          free ? '领取全新白板队？自由局将重新开始。' : '领取 18 人白板队将消耗一卷，本卷不能重开。确认出发？',
        )
      : ''
  const status = free
    ? '自由练习 · 不限次数'
    : volumes
        .map((_, i) => `${'ABC'[i]} 卷 ${state.scores[i] === undefined ? '—' : state.scores[i] + '/3'}`)
        .join('　') +
      '　' +
      (state.scores.filter((v) => v === 3).length === 3 ? '三冠铭牌' : medals[grade])
  const guide = `<div class="tour-row"><b>${status}</b>${start}</div>`
  if (!run)
    return (
      guide +
      `<div class="tour-grid">${['带队出发', '选择路线', '挑战章主']
        .map(
          (title, i) =>
            `<div class="tour-box"><small>0${i + 1}</small><h3>${title}</h3><p>${
              [
                '18 名白板球员，零技能、零烙印。4 枚远征币，从训练、招募或战术中选一项。',
                '每章 3 场，先看对手再决定去哪一站。平局消耗 1 点韧性，负场消耗 2 点；归零出局。',
                '章主战平直接点球，失利出局。正式赛按至少两卷都达到的章节授勋，不取最高一次。',
              ][i]
            }</p></div>`,
        )
        .join('')}</div>`
    )
  const c = chapter(run)
  const head = `<div class="tour-track">${chapterNames.map((n, i) => `<div class="${i === c ? 'here' : ''}"><small>第 ${i + 1} 章</small><b>${n}</b><span>${i < run.cleared ? '已征服' : i === c ? '章主 · ' + expeditionOpponent({ ...run, matches: c * 3 + 2 }).name : '未抵达'}</span></div>`).join('')}</div>
    <div class="tour-row tour-resources"><b>${free ? '自由远征' : volumes[run.volume]} · 已赛 ${run.matches}/9</b>
      <span>远征币 <strong>${run.coins}</strong></span><span>韧性 <strong>${'●'.repeat(run.resolve)}${'○'.repeat(3 - run.resolve)}</strong></span>
      <small>${run.manuals.length ? '手册：' + run.equipped.map((i) => manuals[i][0]).join(' / ') : '白板队 · 局内独立成长'}</small></div>`
  const souvenir =
    done && run.matches && !run.remembered
      ? `<div class="tour-row"><label>纪念球员<select data-souvenir>
    ${run.team.players.map((p) => choice(p.id, label(p) + ' · ' + (run.goals[p.id] ?? 0) + ' 球 ' + (run.assists?.[p.id] ?? 0) + ' 助')).join('')}</select></label>
    ${cmd('收藏纪念卡', { type: 'remember' }, '每次远征仅能收藏一人，仅保留最近 12 张。确认收藏？', false, 'remember')}</div>`
      : ''
  const body = done
    ? `<div class="tour-box"><h3>${esc(run.reason)}</h3><p>已征服 ${run.cleared} 章　·　${esc(
        [...run.team.players]
          .sort((a, b) => ca(b) - ca(a))
          .slice(0, 3)
          .map((p) => p.name + ' ' + ca(p) + ' CA')
          .join('　'),
      )}</p>${souvenir}</div>`
    : run.stage === 'ready'
      ? matchView(run, mode, state)
      : run.stage === 'camp'
        ? campView(run)
        : run.stage === 'manual'
          ? manualView(run)
          : stationView(run)
  return (
    guide +
    head +
    body +
    roster(run) +
    history(run, state) +
    `<details class="tour-box"><summary>成长足迹 · ${run.diary.length}</summary>${run.diary.map((t) => `<p>${esc(t)}</p>`).join('')}</details>` +
    leave(run, mode, state)
  )
}

function register(game: GameState, practice: boolean) {
  if (practice)
    return `<div class="tour-box"><h3>任选一支传奇队试阵</h3><p>使用本队现有阵容，满体能出战。不改正式榜单及原传奇挑战次数。</p>
    <div class="tour-checks">${leagueClubs.map((c, slot) => (c ? cmd(c.club + ' ' + c.season, { type: 'begin', slot }) : '')).join('')}</div></div>`
  const locked = missingLegends(game)
  if (locked.length)
    return `<div class="tour-box"><h3>正式资格 · 已击败 ${10 - locked.length}/10 支 SSS 球队</h3>
    <p>尚缺：${esc(locked.map((c) => c.club + ' ' + c.season).join('、'))}</p><button class="btn small" data-challenge-mode="legend">前往传奇挑战</button></div>`
  const pool = eligible(game)
    .slice()
    .sort((a, b) => ca(b) - ca(a))
  const ids = [
    ...pool.filter((p) => p.positions.GK).slice(0, 2),
    ...pool.filter((p) => !p.positions.GK).slice(0, 21),
  ].map((p) => p.id)
  return `<div class="tour-box"><h3>报名名单 · <span data-count>${ids.length}</span>/23</h3><p>至少 2 名门将及 16 名外场球员，首次开球后锁定。开局体能 100，伤停、租借与培养结果仅取报名副本。</p>
    ${checkPlayers(pool, ids)}${cmd('预览报名阵容', { type: 'begin' }, '', false, 'picks')}</div>`
}
function leagueTable(run: League) {
  const names = leagueNames(run.team.name),
    table = standings(run.results),
    player = table.find((t) => t.slot === PLAYER_SLOT)!
  const remaining = 10 - player.played
  const aim = leaguePrizes.find(([points]) => points > player.points && points <= player.points + remaining * 3)
  const score = leagueHonours(run)
  return `<div class="tour-row tour-resources"><b>第 ${player.rank} 名 · ${player.points} 分</b><span>已赛 ${player.played}/10　${player.wins} 胜 ${player.draws} 平 ${player.losses} 负</span>
    <span>${remaining ? '最多可得 ' + (player.points + remaining * 3) + ' 分' : esc(score?.titles.join(' · '))}</span>
    ${aim ? `<small>距${aim[1]}还差 ${aim[0] - player.points} 分</small>` : ''}</div>
    <details open class="tour-box"><summary>积分榜 · 胜 3 平 1 负 0</summary><div class="table-scroll"><table class="dt">
    <thead><tr><th>名次</th><th>球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>进 / 失</th><th>净胜</th><th>分</th></tr></thead><tbody>
    ${table.map((t) => `<tr class="${t.slot === PLAYER_SLOT ? 'tour-own' : ''}"><td>${t.rank}</td><td>${esc(names[t.slot])}</td><td>${t.played}</td><td>${t.wins}</td><td>${t.draws}</td><td>${t.losses}</td><td>${t.gf} / ${t.ga}</td><td>${t.gd}</td><td><b>${t.points}</b></td></tr>`).join('')}
    </tbody></table></div></details>
    <details class="tour-box"><summary>11 轮赛程与全场比分</summary>${names
      .map((bye, i) => {
        const fixtures = leaguePairs(i)
        const result = run.results.filter((f) => f.round === i)
        return `<div class="tour-fixture"><b>第 ${i + 1} 轮　${esc(bye)} 轮空</b>${fixtures
          .map(([h, a]) => {
            const f = result.find((s) => s.home === h)
            return `<span class="${h === 5 || a === 5 ? 'tour-own' : ''}">${esc(names[h])} ${f ? f.hg + ':' + f.ag : 'vs'} ${esc(names[a])}</span>`
          })
          .join('')}</div>`
      })
      .join('')}</details>`
}

export function renderTours(game: GameState, leaguePage: boolean, busy = false, now = Date.now()) {
  if (!leaguePage && !DYNASTY_ENABLED) return ''
  const state = toursFor(game, now)
  const deadline = seasonEndAt(game.season.startedAt, game.season.clockShift)
  const cutoff =
    state.season !== tourSeason(game)
      ? '上赛季续赛 · ' + kickoffTimeLabel(graceDeadline(game)) + ' 前踢完本场，不能新开局'
      : '正式赛截止 ' + kickoffTimeLabel(deadline) + (deadline - now < 86400000 ? ' · 距换季不足 24 小时' : '')
  const mode: TourMode = leaguePage ? (draft.practice ? 'sparring' : 'superLeague') : draft.free ? 'free' : 'expedition'
  const run = state[mode]
  const tabs = leaguePage
    ? tab('practice', '0', '正式联赛', !draft.practice) + tab('practice', '1', '单场演练', draft.practice)
    : tab('free', '0', '赛季远征', !draft.free) + tab('free', '1', '自由远征', draft.free)
  const locked = state.live && state.live.mode !== mode
  const body = locked
    ? `<p class="banner info">请先踢完进行中的比赛。${tab('resume', state.live!.mode, '返回本场', false)}</p>`
    : mode === 'expedition' || mode === 'free'
      ? expeditionView(state, mode)
      : !run
        ? register(game, mode === 'sparring')
        : [
            run.stage === 'ready' ? matchView(run, mode, state) : `<h3>${esc(run.reason)}</h3>`,
            mode === 'superLeague'
              ? leagueTable(state.superLeague!)
              : run.stage === 'ended'
                ? register(game, true)
                : '',
            roster(run),
            history(run, state),
            leave(run, mode, state),
          ].join('')
  const collection =
    !leaguePage && state.keepsakes?.length
      ? `<details class="tour-box"><summary>远征纪念册 · 最近 ${state.keepsakes.length} 张</summary>
    <div class="tour-options">${state.keepsakes
      .map(
        (
          card,
        ) => `<div><small>S${card.season} · ${card.free ? '自由远征' : volumes[card.volume]} · 通关 ${card.cleared} 章</small>
    <strong>${card.number} 号　${esc(card.name)}</strong><b>CA ${card.initial} → ${card.final}　·　${card.goals} 球 ${card.assists} 助</b>
    ${card.route.map((line) => `<small>${esc(line)}</small>`).join('')}</div>`,
      )
      .join('')}</div></details>`
      : ''
  const archive = state.archive
    .slice()
    .reverse()
    .map(
      (row) =>
        `<p>S${row.season} · ${leaguePage ? '' : medals[row.grade] + '　'}${row.league ? `超联第 ${row.league.rank} 名 / ${row.league.points} 分　${esc(row.league.titles.join(' · '))}` : '超联未完赛'}</p>`,
    )
    .join('')
  // Do not reset unsaved picks on unrelated live updates. Change the key on each new decision.
  const identity = run
    ? run.seed
    : leaguePage
      ? eligible(game)
          .map((p) => p.id + ':' + p.version)
          .join('|')
      : ''
  const formKey = [mode, state.season, state.revision, identity, draft.station, draft.pupil, draft.position].join(':')
  return `<section class="tours ${leaguePage ? 'tour-league' : ''}" data-tour-mode="${mode}" data-version="${state.revision}" data-season="${state.season}">
    <div class="tour-row"><div class="seg">${tabs}</div><small>${esc(cutoff)}</small></div>
    <div role="status" class="banner info" ${busy ? '' : 'hidden'}>正在处理挑战，请稍候…</div>
    <fieldset data-key="${esc(formKey)}" data-morph-skip ${busy ? 'disabled' : ''}>${run && !state.live ? history(run, state, true) : ''}${body}</fieldset>
    ${collection}
    ${archive ? `<details class="tour-box"><summary>历届荣誉</summary>${archive}</details>` : ''}</section>`
}

export function tourNavigate(el: Pick<HTMLElement, 'dataset'>) {
  const { tourTab, value } = el.dataset
  if (tourTab === 'resume') {
    if (!DYNASTY_ENABLED && value !== 'sparring' && value !== 'superLeague') return
    draft.practice = value === 'sparring'
    draft.free = value === 'free'
    return value === 'sparring' || value === 'superLeague' ? 'superLeague' : 'dynasty'
  }
  if (tourTab === 'practice') draft.practice = value === '1'
  if (tourTab === 'free') draft.free = value === '1'
  if (tourTab === 'pupil') draft.pupil = value ?? ''
  if (tourTab === 'station') draft.station = value as Station
}

export function tourChange(el: HTMLSelectElement | HTMLInputElement, refresh: () => void) {
  const root = el.closest<HTMLElement>('[data-tour-mode]')
  if (!root) return false
  if (el.dataset.tourField === 'pupil' || el.dataset.tourField === 'position') {
    if (el.dataset.tourField === 'pupil') draft.pupil = el.value
    else draft.position = el.value as DetailedPosition
    refresh()
  }
  if (el.hasAttribute('data-pick')) {
    const count = root.querySelector('[data-count]')
    if (count) count.textContent = String(root.querySelectorAll('[data-pick]:checked').length)
  }
  if (el.hasAttribute('data-tour-slot')) {
    const old = el.dataset.tourSlot!
    const slots = [...root.querySelectorAll<HTMLSelectElement>('[data-tour-slot]')]
    const other = slots.find((s) => s !== el && s.value === el.value)
    if (other) {
      other.value = old
      other.dataset.tourSlot = old
    }
    el.dataset.tourSlot = el.value
    for (const select of slots) {
      const status = select.nextElementSibling
      if (status) status.textContent = '体能 ' + select.selectedOptions[0].dataset.condition
    }
    for (const select of root.querySelectorAll<HTMLSelectElement>('[data-kick]')) {
      const prev = select.value
      select.innerHTML =
        choice('', '自动') +
        slots
          .slice(0, 11)
          .map((s) => choice(s.value, s.selectedOptions[0].text, prev))
          .join('')
    }
  }
  return true
}

export function readTourCommand(el: HTMLElement): TourRequest {
  const root = el.closest<HTMLElement>('[data-tour-mode]')!
  const values = (selector: string) =>
    [...root.querySelectorAll<HTMLInputElement>(selector)].map((input) => input.value)
  const field = (key: string) => values('[' + key + ']')[0]
  const a: TourRequest = {
    ...JSON.parse(el.dataset.tourCall!),
    mode: root.dataset.tourMode,
    revision: Number(root.dataset.version),
    season: Number(root.dataset.season),
  }
  switch (el.dataset.read) {
    case 'remember':
      a.players = [field('data-souvenir')]
      break
    case 'picks':
      a.players = values('[data-pick]:checked')
      break
    case 'skill':
      if (field('data-forget')) a.choice = Number(field('data-forget'))
      break
    case 'recruit':
      a.replace = field('data-replace')
      break
    case 'formation':
      a.formation = field('data-formation') as TourAction['formation']
      break
    case 'lineup':
      a.lineup = values('[data-tour-slot]')
      a.style = field('data-style') as TourAction['style']
      a.plan = field('data-plan') as TourAction['plan']
      a.manuals = values('[data-manual]:checked').map(Number)
      for (const k of ['corner', 'freeKick', 'penalty'] as const) a[k] = field('data-kick="' + k + '"')
      break
    case 'play':
      a.out = field('data-out') || undefined
      a.sub = field('data-sub') || undefined
      a.mentality = (field('data-mentality') || undefined) as TourAction['mentality']
      break
  }
  return a
}
