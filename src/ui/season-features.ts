import { clubCareer } from '../game/hall-of-fame.ts'
import { matchPreparation, opponentReport } from '../game/opponent-report.ts'
import { officialEnvironmentSummary } from '../game/match/official-environment.ts'
import type { MatchEnvironment } from '../game/match/environment.ts'
import { isRetiringThisSeason } from '../game/retirement.ts'
import type { Nominee, SeasonHonours } from '../game/season-honours.ts'
import type { Fixture, GameState, Player } from '../game/types.ts'
import { crest, icon, isSuperAiClub, panel, superAiMark, tag } from './components.ts'
import { superAiPersonality } from '../game/super-ai-personality.ts'
import { positionComplexTotalLevel } from '../game/position-complex.ts'
import { SUPER_AI_NAME } from '../game/super-ai.ts'
import { resolveDerbyInfo } from '../game/rivalry.ts'
import { MATCH_PLANS } from '../game/pes/match-plan.ts'
import { STYLES_REV3 } from '../game/pes/tactics.ts'
import { esc, positionLabel } from './format.ts'
import { fmRich, kw } from './fm-text.ts'
import './season-features.css'

export function scoutPreview(game: GameState, fixture: Pick<Fixture, 'homeId' | 'awayId' | 'round'>, environment?: MatchEnvironment, cup = false): string {
  if (game.season.index < 6) return ''
  const home = fixture.homeId === 'player'
  const id = home ? fixture.awayId : fixture.homeId
  const team = game.aiTeams.find(t => t.id === id)
  const club = game.world?.clubs.find(c => c.id === id)
  const division = game.season.table.some(r => r.teamId === id) ? game.season : game.world?.divisions.find(d => d.clubIds?.includes(id))
  const name = team?.name ?? club?.name ?? id
  const manager = isSuperAiClub(id) ? superAiPersonality(id) : undefined
  const derby = resolveDerbyInfo(game, id)
  const report = opponentReport(division ?? game.season, id, 'player', {
    beforeRound: cup ? undefined : fixture.round, formation: club?.liveFormationId ?? team?.lineup.formationId ?? club?.formationId,
    style: club?.liveTacticalStyle ?? team?.lineup.tacticalStyle,
    rosterIds: team && new Set(team.players.map(p => p.id)),
  })
  const prep = matchPreparation(environment, game.economy?.weather, home)
  const advice = [...report.advice, ...prep.advice]
  const form = report.form.map(f => `<span class="scout-result" data-result="${f.result}"><small>R${f.round}</small><b class="num-text">${f.gf}:${f.ga}</b><em>${f.result}</em></span>`).join('')
  const lastHome = home && !cup && !game.season.fixtures.some(f => f.homeId === 'player' && f.round > fixture.round)
  const farewell = lastHome ? game.roster.filter(p => isRetiringThisSeason(game, p)) : []
  const clubColor = club?.color ?? team?.color ?? '#34d399'
  const oppCrest = crest({ name, color: clubColor }, 18)
  const people = report.threats.map(p => p.name)
  const tacticNames = [report.formation, report.style].filter((v): v is string => !!v)
  const rich = (text: string) => fmRich(text, { people, tactics: tacticNames })
  const num = (value: number | string) => kw(String(value), 'num')
  const ownComplexLv = positionComplexTotalLevel(game.economy?.positionComplex, game.season.index)
  const oppComplexLv = positionComplexTotalLevel(game.aiClubs?.[id]?.economy?.positionComplex, game.season.index)
  const showComplex = ownComplexLv > 0 || oppComplexLv > 0

  const kpiItems: string[] = [
    `<div class="scout-kpi"><span class="muted small">${report.form.length ? `近 ${report.form.length} 场进 / 失` : '联赛近况'}</span><b class="num-text">${report.form.length ? `${report.gf} : ${report.ga}` : '<span class="muted">暂无</span>'}</b>${report.headToHead ? `<small class="muted">上次交手 ${esc(report.headToHead)}</small>` : ''}</div>`,
    `<div class="scout-kpi"><span class="muted small">${report.count ? `常用阵型 (${report.count}场)` : '公开阵型'}</span><b>${report.formation ? kw(report.formation, 'tactic') : '<span class="muted">暂无</span>'}</b><small class="muted">${report.style ? kw(report.style, 'tactic') : '战术待观察'}</small></div>`,
  ]
  if (showComplex) {
    kpiItems.push(`<div class="scout-kpi"><span class="muted small">专项训练综合体</span><b class="num-text">我 ${ownComplexLv} <span class="muted">/</span> 敌 ${oppComplexLv}</b><small class="muted">总等级对比</small></div>`)
  }
  const derbyBanner = derby ? `<div class="derby-banner">
    <div class="derby-banner-head">
      <span class="derby-badge">🔥 ${esc(derby.label)}</span>
      ${tag(derby.heatLabel, derby.heat >= 3 ? 'bad' : 'gold')}
      <span class="muted small">交锋 ${derby.record.wins}胜 ${derby.record.draws}平 ${derby.record.losses}负</span>
    </div>
    <span class="derby-banner-perks">主场门票 +${Math.round(derby.homeTicketBonusRate * 100)}% · 德比胜场涨粉 +${Math.round(derby.winFanBonusRate * 100)}%</span>
  </div>` : ''

  return `${farewell.length ? `<div class="s6-farewell">${icon('star', 15)}<div><b>主场告别日</b> · ${farewell.map(p => kw(p.name, 'person')).join('、')} 的最后一个联赛主场。安排出场，留下告别战记录。</div></div>` : ''}
    ${derbyBanner}
    <details class="scout-dossier${manager ? ' is-super-ai' : ''}${derby ? ' is-derby' : ''}">
      <summary class="scout-head">
        <span class="scout-head-title">${icon('search', 14)}<b>对手球探报告</b></span>
        <span class="scout-head-opp">
          ${oppCrest}<strong class="scout-club">${esc(name)}</strong>${manager ? superAiMark('sm', id) : ''}
          ${derby ? `<span class="derby-badge is-sm">🔥 ${esc(derby.label)}</span>` : ''}
          ${report.formation ? `<span class="scout-pill">${kw(report.formation, 'tactic')}</span>` : ''}
          ${report.style ? `<span class="scout-pill">${kw(report.style, 'tactic')}</span>` : ''}
        </span>
        <span class="scout-toggle" aria-hidden="true">${icon('chevron', 14)}</span>
      </summary>
      <div class="scout-grid">
        <section class="scout-col">
          <h4 class="fm-h">对手情报 · 最新在前</h4>
          ${form ? `<div class="scout-form">${form}</div>` : '<p class="scout-empty">还没有已结束的联赛，暂按公开阵容研判。</p>'}
          <div class="scout-kpis${kpiItems.length === 3 ? ' is-three' : ''}">${kpiItems.join('')}</div>
          <h4 class="fm-h">重点盯防</h4>
          ${report.threats.length
            ? `<div class="scout-threats">${report.threats.map(p => `<div class="scout-threat">${kw(p.name, 'person')}<span class="num-text">${num(p.goals)} 球 · ${num(p.assists)} 助攻</span></div>`).join('')}</div>`
            : '<p class="scout-empty">暂无近期进球或助攻记录。</p>'}
        </section>
        <section class="scout-col">
          <h4 class="fm-h">赛前准备</h4>
          ${manager ? `<div class="super-ai-brief"${clubColor ? ` style="--sai-club:${esc(clubColor)}"` : ''}>
            <header>${superAiMark('lg', id)}<div class="super-ai-brief-id"><span class="super-ai-brief-kicker">${SUPER_AI_NAME} 执教</span><strong>${manager.legend ? `${kw(manager.legend, 'person')} · ` : ''}${esc(manager.label)}</strong></div></header>
            <div class="super-ai-brief-tags">${tag(esc(STYLES_REV3[manager.style].name), 'info')}${tag(esc(MATCH_PLANS[manager.plan].name))}</div>
            <p><b>执教倾向</b><span>${rich(manager.tactics)}</span></p>
          </div>` : ''}
          ${environment ? `<div class="scout-env-box">${icon('weather', 15)}<div><div class="scout-env">${esc(officialEnvironmentSummary(environment))}</div><div class="scout-env-sub">${rich(`常规计划打满 90 分钟预计消耗 ${prep.loss} 点体能，已计入训练基地。`)}</div></div></div>` : ''}
          <ul class="scout-advice">${advice.map(item => `<li>${rich(item)}</li>`).join('') || `<li>${rich('暂未发现明显倾向，开局观察对手防线高度。')}</li>`}</ul>
          <div class="scout-foot"><button class="btn small primary" data-nav="lineup">调整战术与换人 ${icon('right', 12)}</button></div>
        </section>
      </div>
    </details>`
}

const prizes = [
  ['goldenBall', '金球奖'], ['youngPlayer', '最佳新人 · U21'], ['goldenBoot', '金靴奖'],
  ['playmaker', '助攻王'], ['goldenGlove', '金手套'],
] as const

function honoursBoard(board: SeasonHonours, own: Set<string>): string {
  const player = (p: Nominee) => `<b class="${own.has(p.playerId) ? 's6-own' : ''}">${esc(p.name)}</b>`
  const coach = board.coach
  return `<div class="honour-roll">${prizes.map(([key, label]) => {
    const p = board[key]
    const score = !p ? '' : key === 'goldenBoot' ? `${p.goals} 球` : key === 'playmaker' ? `${p.assists} 助攻`
      : key === 'goldenGlove' ? `${p.cleanSheets} 零封` : `${p.rating.toFixed(2)} 分`
    return `<article><small>${label}</small>${p ? `${player(p)}<span>${esc(p.club)} · ${score}</span>` : '<span>暂无符合条件的球员</span>'}</article>`
  }).join('')}
  <article><small>最佳教练</small>${coach ? `<b>${esc(coach.club)}主帅</b><span>${coach.played} 战 ${coach.won} 胜 · ${coach.points} 分</span>` : '待评选'}</article></div>
  <details class="s6-fold"><summary>赛季最佳阵容 · ${board.eleven.length} / 11</summary>
    <div class="honour-eleven">${board.eleven.map(p => `<div>${tag(positionLabel(p.position))}${player(p)}<small>${esc(p.club)}</small><strong>${p.rating.toFixed(2)}</strong></div>`).join('')}</div>
  </details>`
}

export function seasonHonoursPanel(game: GameState): string {
  if (game.season.index < 6) return ''
  const board = game.season.honours
  const own = new Set(game.roster.map(p => p.id))
  const history = (game.seasonHistory ?? []).filter(s => s.index < game.season.index && s.honours?.final).slice().reverse()
  return panel('赛季个人荣誉', `${board ? honoursBoard(board, own) : '<p class="muted">首场联赛结算后开启评选。</p>'}
    <p class="hint">按本赛区联赛表现评选。金球、新人及最佳阵容按出场时间加权评分，每轮平均至少 30 分钟；新人不超过 21 岁。最佳教练归属积分榜首队主帅。常规赛结束后定榜。</p>
    ${history.map(s => `<details class="s6-fold"><summary>S${s.index} · 历届荣誉</summary>${honoursBoard(s.honours!, own)}</details>`).join('')}`,
    { aside: tag(board?.final ? '最终获奖名单' : '实时候选 · 未定榜', board?.final ? 'gold' : 'info') })
}

function personalAwards(game: GameState, id: string): string {
  const seasons = [...(game.seasonHistory ?? []), game.season]
  return seasons.flatMap(s => {
    if (!s.honours?.final) return []
    const titles: string[] = prizes.filter(([key]) => s.honours?.[key]?.playerId === id).map(([, label]) => label)
    if (s.honours.eleven.some(p => p.playerId === id)) titles.push('最佳阵容')
    return titles.map(title => tag(`S${s.index} ${title}`, 'gold'))
  }).join(' ')
}

export function careerPanel(game: GameState, player: Player): string {
  const career = clubCareer(game, player.id)
  const { stats, years } = career
  const retiring = isRetiringThisSeason(game, player)
  return `<section class="s6-career"><h4>本队职业生涯 ${retiring ? tag('赛季末退役', 'gold') : tag('现役', 'info')}</h4>
    <p>${stats.apps} 场 · ${stats.goals} 球 · ${stats.assists} 助攻 · ${stats.titles} 冠${career.peakCa ? ` · 巅峰 CA ${career.peakCa}` : ''}</p>
    ${career.numbers.length ? `<p>正式赛穿过 ${career.numbers.map(n => `#${n}`).join('、')}</p>` : ''}
    ${personalAwards(game, player.id)}
    ${years.map(y => `<div class="career-year"><b>S${y.index}</b><span>${y.apps} 场 · ${Math.round(y.minutes)} 分钟<br>${player.positions.GK > 0 ? `${y.cleanSheets} 次零封` : `${y.goals} 球 · ${y.assists} 助攻`}${y.champion ? ' · 联赛冠军' : ''}</span></div>`).join('')}
    ${!years.length ? '<p>暂无分赛季正式赛记录。</p>' : ''}
    <p>${career.eligibility.eligible ? `达到名人堂标准：${career.eligibility.reasons.map(esc).join('、')}` : '可在俱乐部名人堂查看入选进度。'}</p>
    ${retiring ? '<p>退役后可在俱乐部名人堂查看生涯档案和告别战记录。</p>' : ''}
  </section>`
}

export function alumniPanel(game: GameState): string {
  if (game.season.index < 6) return ''
  const log = game.hallOfFame?.succession ?? []
  const retired = game.hallOfFame?.retirees ?? []
  const upcoming = game.roster.filter(p => isRetiringThisSeason(game, p))
  return panel('球员职业生涯 · 退役与传承', `
    ${upcoming.length ? `<p>本季告别 · ${upcoming.map(p => esc(p.name)).join('、')}</p>` : ''}
    ${retired.map(p => `<div class="hof-candidate-row">
      <div class="hof-candidate-info"><b>${esc(p.name)} · #${p.number}</b> ${tag(`S${p.season} 退役`)} ${personalAwards(game, p.playerId)}
      <div class="hof-legend-sub">${esc(positionLabel(p.position))} · ${p.stats.apps} 场 · ${p.stats.goals} 球 · ${p.stats.assists} 助攻 · ${p.stats.titles} 冠</div>
      ${p.farewell ? `<div class="hof-legend-sub">告别战 · 主场 ${p.farewell.scored}:${p.farewell.conceded} ${esc(p.farewell.opponent)} · 出场 ${Math.round(p.farewell.minutes)} 分钟</div>` : ''}</div>
    </div>`).join('') || '<p class="muted">还没有在本队退役的球员。</p>'}
    ${log.length ? `<h4>球衣传承</h4>${log.map(row => `<p>S${row.season} · #${row.number}　${esc(row.legend)} → ${esc(row.successor ?? '待分配号码')}</p>`).join('')}<button class="btn small" data-action="go-club" data-tab="shirt-numbers">分配球衣号码</button>` : ''}`)
}
