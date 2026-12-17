import { renderTacticalInstructionRow } from '../tactical-instruction-row.ts'
import { publicClubCosmetics } from '../../game/club-cosmetics.ts'
import { jerseySymbol, jerseyToken } from '../club-kit.ts'
import { satisfactionSummaryTag } from '../satisfaction-view.ts'
import type { DetailedPosition, Lineup, Player, Position, PreferenceKey, PreferenceLevel, RoleId } from '../../game/types.ts'
import {
  PREFERENCE_META,
  PREFERENCE_PRESETS,
  ROLE_LIMIT_REASONS,
  countCustomPreferences,
  effectivePreferenceValue,
  isPreferenceLevel,
  matchingPreferencePresetId,
  preferenceKeysFor,
  preferenceLabel,
  preferenceLevelLabel,
  preferenceLimits,
  preferencePresetsFor,
  preferenceValue,
  roleCommonPreferenceKeys,
  roleDefaultPreference,
  roleSignaturePreferenceKeys,
  summarizeSlotPreferences,
} from '../../game/action-preferences.ts'
import { playerCards } from '../../game/cards.ts'
import {
  DETAILED_POSITIONS,
  DETAILED_POSITION_LABELS,
  DETAILED_TO_POSITION,
  candidatePositionsAt,
  detailedPositionValue,
  effectiveSlotPosition,
  isPitchPosition,
  slotPositionValue,
  zoneAt,
} from '../../game/detailed-positions.ts'
import { PITCH_ADJACENCY } from '../../game/pitch-zones.ts'
import { setLineup } from '../../game/actions.ts'
import { FORMATIONS, FORMATION_LIST, type FormationDef, type FormationSlot } from '../../game/data/formations.ts'
import { ROLES, ROLES_BY_PITCH_POSITION, ROLES_BY_POSITION, roleFit } from '../../game/data/roles.ts'
import { PLAYABLE_PROFICIENCY, positionMultiplier } from '../../game/ca.ts'
import { formOf, recentAnalysis, squadForm, type PlayerForm } from '../../game/form.ts'
import { injuryUntil } from '../../game/injury.ts'
import { lineupAgeAnalysis } from '../../game/age-profile.ts'
import { lineupMatchup } from '../../game/lineup-matchup.ts'
import { emptyAutoSubs, sanitizeAutoSubPlan, validateAutoSubPlan } from '../../game/match/management.ts'
import { LINEUP_LOCK_MS, PLAYER_TEAM_ID, lineupLockState, matchdayCountdown, playerFixture, teamName } from '../../game/season.ts'
import { FFP_START_SEASON, ffpClubContext, resolveRegisteredIds } from '../../game/ffp.ts'
import { isOnlineMode } from '../../online.ts'
import { loanBadge, youthBadge } from '../components.ts'
import {
  BENCH_SIZE,
  MAX_SUBS,
  applyBackupTacticToLineup,
  applySlotPreferenceValues,
  applyTacticOnlyFromPreset,
  applyTacticPreset,
  bestRoleForPlayer,
  clearSlotPositions,
  clearSlotPreferences,
  computeLineupFamiliarity,
  deleteTacticPreset,
  findTacticPreset,
  presetNameError,
  renameTacticPreset,
  saveTacticPreset,
  setSlotPitchPosition,
  setSlotPosition,
  setSlotPreference,
  slotPosition,
  validateLineup,
  type LineupTarget,
} from '../../game/squad.ts'
import {
  INSTRUCTION_GROUPS,
  STYLE_LIST_REV3,
  STYLE_META,
  STYLES_REV3,
  inferStyleForInstructions,
  instructionsFromLegacyTactics,
  type InstructionFieldDef,
  type TacticalInstructionsV2,
} from '../../game/pes/tactics.ts'
import { MATCH_PLANS, MATCH_PLAN_GROUPS, isMatchPlanId, type MatchPlanId } from '../../game/pes/match-plan.ts'
import { worldDivisionLabel } from '../../game/world.ts'
import { FIT_STOPS, RATING_STOPS, boardMarkings, boardSpot, boardSpotFromPercent, boardZoneHeatmapSvg, caHeat, cardSelect, clampSpot, clubLook, detailedPositionBadge, distinctKit, fitHeat, formBars, heatLegend, icon, injuryLabel, displayDetailedPosition, meter, pageHead, panel, pick, pitchCodeBadge, playerPositionBadge, playerPositionLabel, posBadge, primaryPosition, proficiencyHeatTier, tag } from '../components.ts'
import { esc, lineupStyleLabel, pct, pitchPositionClass, playerCA, positionLabel, shortName } from '../format.ts'
import { fmRich, kw } from '../fm-text.ts'
import { morph } from '../morph.ts'
import { renderAutoSubDelegationBar, renderAutoSubEditor } from '../auto-sub-editor.ts'
import { isAutoSubDelegated } from '../../game/match/management.ts'
import { bindFmTacticalPlanHandlers, renderFmTacticalPlanPanel } from '../tactical-plan-editor.ts'
import { bindSetPiecePageHandlers, renderSetPiecePage, renderSetPieceSummary } from '../set-piece-page.ts'
import { ensureSetPieceRoutines } from '../../game/set-piece-routines.ts'
import { game, ui } from '../state.ts'
import { CHEMISTRY_ATTR_MAX_BONUS, CHEMISTRY_PASS_MAX_BONUS, chemistryKey, chemistryTierLabel, playerTeamChemistryAverage } from '../../game/chemistry.ts'
import { selectChemistryLinks } from '../chemistry-links.ts'
import { tipAttrs } from '../tooltip.ts'
import { serverNow } from '../../online.ts'
import { renderStyleImprintInline, renderStyleImprintPicker, styleImprintTableTag } from '../style-imprint-view.ts'
import { STYLE_IMPRINT_SEASON } from '../../game/style-imprint.ts'
import { isYouthTrainee } from '../../game/youth.ts'
import { confirmModal, promptModal } from '../dialog.ts'

const BENCH_SLOTS = BENCH_SIZE
const benchSlotId = (index: number) => `bench-${index}`
const benchIndexOf = (slotId: string) => (slotId.startsWith('bench-') ? Number(slotId.slice(6)) : -1)

/** 下拉框和拖放目标共用的“去处”编码。 */
const slotTarget = (slotId: string) => `slot:${slotId}`
const benchTarget = (index: number) => `bench:${index}`

export function parseLineupTarget(value: string): LineupTarget | null {
  if (value === 'reserve') return 'reserve'
  if (value.startsWith('slot:')) return { slotId: value.slice(5) }
  if (value.startsWith('bench:')) return { benchIndex: Number(value.slice(6)) }
  return null
}

/** 选中的位置 → 给这个位置选人时的落点。 */
export function selectedSlotTarget(slotId: string): LineupTarget {
  const index = benchIndexOf(slotId)
  return index >= 0 ? { benchIndex: index } : { slotId }
}

function playerOf(id: string | undefined): Player | undefined {
  return id ? game.roster.find((player) => player.id === id) : undefined
}

function effectiveFit(player: Player, role: RoleId, position: Position, slot?: FormationSlot, draft?: Lineup): number {
  return roleFit(player.attrs, role, player.positions.GK > 0) * positionMultiplier(slot ? slotPositionValue(player, slot, draft) : player.positions[position])
}

function validSelection(formation: FormationDef): string | null {
  const current = ui.lineupSlot
  if (!current) return null
  const bench = benchIndexOf(current)
  const valid = bench >= 0 ? bench < BENCH_SLOTS : formation.slots.some((slot) => slot.id === current)
  if (!valid) ui.lineupSlot = null
  return valid ? current : null
}

function playerFlags(player: Player): string {
  const flags: string[] = []
  if (injuryUntil(game, player)) flags.push(tag('受伤', 'bad'))
  if (game.suspensions?.[player.id]) flags.push(tag('停赛', 'bad'))
  if (player.unhappy && player.unhappy.until > Date.now()) flags.push(`<span class="tag gold" title="${esc(player.unhappy.reason)}：精力恢复降至 50%">不满</span>`)
  return flags.join('')
}

function statusNote(player: Player): string {
  if (game.suspensions?.[player.id]) return ' · 停赛'
  return injuryUntil(game, player) ? ' · 受伤' : ''
}

/** 球员现在在阵容里的哪个位置。 */
function placeOf(playerId: string, draft: Lineup, formation: FormationDef): string {
  const starter = draft.starters.find((item) => item.playerId === playerId)
  if (starter) {
    const slot = formation.slots.find((item) => item.id === starter.slotId)
    return slot ? DETAILED_POSITION_LABELS[effectiveSlotPosition(draft, slot)] : '首发'
  }
  const bench = draft.bench.indexOf(playerId)
  return bench >= 0 ? `替补 ${bench + 1}` : '未入选'
}

/* ---------- 球场 ---------- */

function roleOptions(pitchPos: DetailedPosition, role: RoleId): string {
  const list = ROLES_BY_PITCH_POSITION[pitchPos]
  const items = list.includes(role) ? list : [role, ...list]
  return items.map((item) => `<option value="${item}" ${role === item ? 'selected' : ''} title="${esc(ROLES[item].desc)}">${esc(ROLES[item].label)}</option>`).join('')
}

/** 熟练度：参考图里那种很短的绿条，低于 65 变黄、低于 40 变红。 */
function proficiencyBar(value: number): string {
  const tone = value >= PLAYABLE_PROFICIENCY ? '' : value >= 60 ? ' low' : ' bad'
  return `<span class="prof-bar${tone}" aria-label="熟练度 ${Math.round(value)}"><i style="width:${Math.max(6, Math.min(100, value)).toFixed(0)}%"></i></span>`
}

/**
 * 体能：一个心形，按当前体力从下往上填充（体力越低填充越少），
 * 颜色仍是绿 / 黄 / 红三档。空的部分用暗色轮廓显示。
 */
function fitnessHeart(value: number): string {
  const fill = Math.max(0, Math.min(100, value))
  const tone = fill >= 70 ? 'good' : fill >= 40 ? 'warn' : 'bad'
  return `<span class="fitness ${tone}" style="--fill:${fill.toFixed(0)}%" title="体能 ${Math.round(value)} / 100" aria-label="体能 ${Math.round(value)}"><i class="fitness-base">♥</i><i class="fitness-fill">♥</i></span>`
}

function slotPlayerOptions(slot: FormationSlot, role: RoleId, draft: Lineup, formation: FormationDef, currentId: string | undefined): string {
  const candidates = [...game.roster].sort((a, b) => effectiveFit(b, role, slot.position, slot, draft) - effectiveFit(a, role, slot.position, slot, draft))
  return `<option value="" ${currentId ? '' : 'selected'}>— 未安排 —</option>${candidates.map((player) => {
    const place = player.id === currentId ? '' : placeOf(player.id, draft, formation)
    return `<option value="${esc(player.id)}" ${player.id === currentId ? 'selected' : ''}>${esc(player.name)} · 熟练 ${Math.round(slotPositionValue(player, slot, draft))} · 有效 ${effectiveFit(player, role, slot.position, slot, draft).toFixed(1)}${place ? ` · 现${esc(place)}` : ''}${statusNote(player)}</option>`
  }).join('')}`
}

const BOARD_KIT_ID = 'kit-board-outfield'
const BOARD_GK_KIT_ID = 'kit-board-keeper'

/** 战术板的球衣 <symbol>：外场球员穿俱乐部当前球衣，门将穿与主色区分的纯色门将服。 */
function boardKitSymbols(color: string): string {
  const kit = publicClubCosmetics(game.cosmetics)
  return `${jerseySymbol(BOARD_KIT_ID, color, kit)}${jerseySymbol(BOARD_GK_KIT_ID, distinctKit('#f2b632', color), {})}`
}

function fitTier(value: number): number {
  let tier = 1
  for (const stop of FIT_STOPS) if (value >= stop) tier++
  return tier
}

/** 战术板球衣：胸前是球衣号码，底部胶囊是有效评分（按熟练度色阶着色）。 */
function boardJersey(keeper: boolean, color: string, player: Player, fit: number): string {
  const badge = { text: fit.toFixed(0), tier: fitTier(fit) }
  return keeper
    ? jerseyToken(BOARD_GK_KIT_ID, distinctKit('#f2b632', color), {}, player.number, badge)
    : jerseyToken(BOARD_KIT_ID, color, publicClubCosmetics(game.cosmetics), player.number, badge)
}

function lineupPlayerLabel(player: Player): string {
  const name = esc(shortName(player.name))
  const badge = loanBadge(player)
  return badge ? `<span class="slot-player-name">${name}</span>${badge}` : name
}

function slotCard(slot: FormationSlot, draft: Lineup, formation: FormationDef, selectedId: string | null, color: string): string {
  const starter = draft.starters.find((item) => item.slotId === slot.id)
  const player = playerOf(starter?.playerId)
  // 玩家自己摆的位置优先，没摆过就是阵型默认坐标。
  const spot = slotPosition(draft, slot)
  const { left, top } = boardSpot(spot.x, spot.y)
  const effPos = effectiveSlotPosition(draft, slot)
  const effLabel = DETAILED_POSITION_LABELS[effPos]
  const candidates = candidatePositionsAt(spot.x, spot.y, slot.position === 'GK')
  const custom = !!draft.customPositions?.[slot.id] || !!draft.slotPositions?.[slot.id]
  const role = starter?.role ?? slot.defaultRole
  const warn = player && (slotPositionValue(player, slot, draft) < PLAYABLE_PROFICIENCY || injuryUntil(game, player) || game.suspensions?.[player.id])
  const selected = selectedId === slot.id
  const canSwitch = candidates.length > 1
  const slotPref = draft.slotPreferences?.[slot.id]
  const prefRole = draft.starters.find((item) => item.slotId === slot.id)?.role
  const prefCount = countCustomPreferences(slotPref, slot.position === 'GK', prefRole)
  const prefSummary = prefCount > 0 ? summarizeSlotPreferences(slotPref, slot.position === 'GK', prefRole) : ''
  const hint = `${effLabel}（${effPos}）：拖动球衣可按球场区域切换位置（松手保存）${canSwitch ? `；当前在边界过渡带，可手动切换 ${candidates.join(' / ')}` : ''}${prefSummary ? `；行动偏好：${prefSummary}` : ''}；点击球衣选人、查看热区或微调行动偏好`
  return `<div class="slot ${selected ? 'selected' : ''} ${player ? '' : 'vacant'} ${warn ? 'warn' : ''} ${custom ? 'custom-pos' : ''}${canSwitch ? ' has-boundary' : ''}${prefCount > 0 ? ' has-prefs' : ''}" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%" data-drop="${slotTarget(slot.id)}" data-key="${slot.id}">
    <span class="slot-pos-tag ${pitchPositionClass(effPos)}" data-slot-pos-tag="${slot.id}" title="${esc(effLabel)}（${effPos}）${prefSummary ? ` · ${prefSummary}` : ''}">${effPos}${draft.slotPositions?.[slot.id] ? '⇄' : ''}${prefCount > 0 ? '<i class="slot-pref-pip" aria-hidden="true"></i>' : ''}</span>
    <div class="slot-dot${player ? ' kit' : ''}" role="button" tabindex="0" aria-pressed="${selected}" data-pos-slot="${slot.id}" data-action="lineup-slot" data-slot="${slot.id}" aria-label="${esc(hint)}" title="${esc(hint)}">${player ? boardJersey(slot.position === 'GK', color, player, effectiveFit(player, role, slot.position, slot, draft)) : icon('plus', 13)}</div>
    ${player ? pick(esc(ROLES[role]?.label ?? ''), `<select data-lineup-role="${slot.id}" aria-label="${esc(effLabel)}职责">${roleOptions(effPos, role)}</select>`, 'slot-role') : ''}
    ${pick(player ? lineupPlayerLabel(player) : esc(effLabel), `<select data-slot-player="${slot.id}" aria-label="${esc(effLabel)}球员">${slotPlayerOptions(slot, role, draft, formation, player?.id)}</select>`, 'slot-player')}
  </div>`
}

function benchPlayerOptions(index: number, draft: Lineup, formation: FormationDef): string {
  const currentId = draft.bench[index]
  const candidates = [...game.roster].sort((a, b) => playerCA(b) - playerCA(a))
  return `<option value="" ${currentId ? '' : 'selected'}>— 未安排 —</option>${candidates.map((player) => {
    const place = player.id === currentId ? '' : placeOf(player.id, draft, formation)
    return `<option value="${esc(player.id)}" ${player.id === currentId ? 'selected' : ''}>${esc(player.name)} · ${preferredPositionSummary(player)} · CA ${playerCA(player).toFixed(0)}${place ? ` · 现${esc(place)}` : ''}${statusNote(player)}</option>`
  }).join('')}`
}

function benchCard(index: number, draft: Lineup, formation: FormationDef, selectedId: string | null, color: string): string {
  const player = playerOf(draft.bench[index])
  const id = benchSlotId(index)
  const selected = selectedId === id
  return `<div class="bench-slot ${selected ? 'selected' : ''} ${player ? '' : 'vacant'}" data-drop="${benchTarget(index)}" data-key="${id}">
    <div class="slot-dot${player ? ' kit' : ''}" role="button" tabindex="0" aria-pressed="${selected}" ${player ? `draggable="true" data-drag-player="${esc(player.id)}"` : ''} data-action="lineup-slot" data-slot="${id}" title="替补 ${index + 1}">${player ? boardJersey(primaryPosition(player) === 'GK', color, player, preferredPositionFit(player)) : icon('plus', 13)}</div>
    ${pick(player ? lineupPlayerLabel(player) : '选择球员', `<select data-bench-player="${index}" aria-label="替补 ${index + 1}">${benchPlayerOptions(index, draft, formation)}</select>`, 'slot-player')}
    <small>${player ? `${playerPositionLabel(player)}${statusNote(player)}` : `替补 ${index + 1}`}</small>
  </div>`
}

/* ---------- 战术栏 ---------- */

function instructionRow(active: TacticalInstructionsV2, field: InstructionFieldDef, disabled: boolean): string {
  return renderTacticalInstructionRow(active, field, disabled, 'lineup-instruction')
}

function planColumn(draft: Lineup, formation: FormationDef, disabled: boolean): string {
  const active = draft.tacticalInstructions ?? instructionsFromLegacyTactics(draft.tactics)
  return `${INSTRUCTION_GROUPS.map((group) => `<section class="tac-phase"><h3>${esc(group.title)}</h3>${group.fields.map((field) => instructionRow(active, field, disabled)).join('')}</section>`).join('')}
    <section class="tac-phase"><h3>阵型特点</h3><p class="hint flat">${fmRich(formation.desc)}</p></section>`
}

function tacticalStyleBar(draft: Lineup, disabled: boolean): string {
  const inferred = draft.tacticalInstructions
    ? inferStyleForInstructions(draft.tacticalInstructions, draft.tacticalStyle)
    : null
  const styleId = inferred?.styleId ?? draft.tacticalStyle ?? ''
  const meta = styleId ? STYLE_META[styleId] : null
  const styleName = styleId ? STYLES_REV3[styleId].name : ''
  const statusBadge = inferred
    ? (inferred.adjusted ? '<span class="tag gold">已调整</span>' : '<span class="tag good">预设模板</span>')
    : '<span class="tag">基础五项</span>'
  const resetBtn = inferred?.adjusted
    ? `<button class="btn small ghost" data-action="lineup-style-reset" ${disabled ? 'disabled' : ''}>恢复模板</button>`
    : ''
  const metaHtml = meta
    ? `<div class="tac-style-meta" ${tipAttrs(styleName, `战术定位：${meta.tagline}\n优势：${meta.pros}\n代价：${meta.cons}`)}>
        <span class="tac-style-tagline">${esc(meta.tagline)}</span>
        <span class="tac-style-tradeoff"><b class="good-text">优</b> ${esc(meta.pros)} · <b class="warn-text">忌</b> ${esc(meta.cons)}</span>
      </div>`
    : `<div class="tac-style-meta"><span class="tac-style-tagline muted">选择一套战术风格即可自动展开十二项球队指令，也可直接在左侧逐项微调。</span></div>`
  return `<div class="tac-style-bar">
    <div class="tac-style-pick">
      <label class="tac-style-label" for="lineup-tactical-style">战术风格</label>
      <select id="lineup-tactical-style" class="compact tac-style-select" data-tactical-style aria-label="战术风格模板" ${disabled ? 'disabled' : ''}>
        ${!styleId ? '<option value="" selected>— 选择风格模板 —</option>' : ''}
        ${STYLE_LIST_REV3.map((item) => `<option value="${item.id}" ${styleId === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
      </select>
      ${statusBadge}
      ${resetBtn}
    </div>
    ${metaHtml}
  </div>`
}

function matchPlanBar(draft: Lineup, disabled: boolean): string {
  const enabledCustom = (draft.matchPlanRules ?? []).filter((r) => r.enabled).length
  const planId: MatchPlanId = draft.matchPlan && isMatchPlanId(draft.matchPlan) ? draft.matchPlan : 'standard'
  const plan = MATCH_PLANS[planId]
  const categoryTone = plan.category === '进攻'
    ? 'warn'
    : plan.category === '防守'
      ? 'good'
      : plan.category === '局势' || plan.category === '赛程/挑战'
        ? 'gold'
        : ''
  const categoryBadge = `<span class="tag ${categoryTone}">${esc(plan.category)}</span>`
  const condDelta = Math.round((plan.conditionFactor - 1) * 100)
  const staminaBadge = condDelta > 0
    ? `<span class="tag warn">联赛体能 +${condDelta}%</span>`
    : condDelta < 0
      ? `<span class="tag good">联赛省体 ${Math.abs(condDelta)}%</span>`
      : '<span class="tag">体能标准</span>'
  const resetBtn = planId !== 'standard'
    ? `<button class="btn small ghost" data-action="lineup-plan-reset" ${disabled ? 'disabled' : ''}>恢复常规</button>`
    : ''
  const tipBody = `定位：${plan.tagline}\n触发机制：${plan.triggerSummary}\n赛季影响：${plan.seasonEffect}\n挑战影响：${plan.challengeEffect}\n优势：${plan.pros}\n风险：${plan.cons}`
  const customNote = enabledCustom > 0
    ? `<span class="tag good">FM 自定义计划生效 · ${enabledCustom} 条规则</span>`
    : ''
  return `<div class="tac-style-bar tac-plan-bar">
    <div class="tac-style-pick">
      <label class="tac-style-label" for="lineup-match-plan">下场计划</label>
      <select id="lineup-match-plan" class="compact tac-style-select" data-match-plan aria-label="下场比赛计划" ${disabled ? 'disabled' : ''}>
        ${MATCH_PLAN_GROUPS.map((group) => `<optgroup label="${esc(group.category)}">${group.plans.map((item) => `<option value="${item.id}" ${planId === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</optgroup>`).join('')}
      </select>
      ${customNote || `${categoryBadge}${staminaBadge}`}
      ${resetBtn}
      <label class="field-inline check-field shout-auto-toggle" for="lineup-auto-shout" ${tipAttrs('赛前自动喊话兜底', '开启后，离线或未观赛的联赛/杯赛会在落后、领先守胜果或球员吃黄牌等关键时机自动触发最稳妥的情绪喊话。')}><input type="checkbox" id="lineup-auto-shout" data-auto-shout ${draft.autoShout ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>自动情绪喊话</span></label>
    </div>
    <div class="tac-style-meta" ${tipAttrs(`比赛计划 · ${plan.name}`, tipBody)}>
      ${enabledCustom > 0
        ? `<span class="tac-style-tagline">已启用下方 <b>FM 自定义比赛计划（${enabledCustom} 条规则${draft.backupTactics?.length ? ` · ${draft.backupTactics.length} 套备选变阵` : ''}）</b>，赛中将优先按你的规则执行（含服务器后台预模拟与 2D 直播），联赛体能按实际踢的强度时长加权结算。</span>`
        : `<span class="tac-style-tagline">${esc(plan.tagline)} <span class="muted">（${esc(plan.triggerSummary)}）</span></span>
           <span class="tac-style-tradeoff"><b class="good-text">赛季</b> ${esc(plan.seasonEffect)} · <b class="plan-chal-text">挑战</b> ${esc(plan.challengeEffect)} · <b class="good-text">优</b> ${esc(plan.pros)} · <b class="warn-text">忌</b> ${esc(plan.cons)}</span>`}
    </div>
  </div>`
}

function tacticsBar(draft: Lineup, formation: FormationDef): string {
  const starters = draft.starters.flatMap((starter) => {
    const player = playerOf(starter.playerId)
    const slot = formation.slots.find((item) => item.id === starter.slotId)
    return player && slot ? [{ player, slot, role: starter.role }] : []
  })
  const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0)
  const familiarity = computeLineupFamiliarity(game.roster, draft, game.economy?.tactics ?? 1) * 100
  return `<header class="tac-bar">
    <div class="seg" role="group" aria-label="阵型">${FORMATION_LIST.map((item) => `<button class="${draft.formationId === item.id ? 'active' : ''}" data-action="lineup-formation" data-formation="${item.id}" title="${esc(item.desc)}">${esc(item.label)}</button>`).join('')}</div>
    <div class="tac-stats">
      <div class="tac-stat" ${tipAttrs('战术执行度', '由首发位置熟练度、战术意识（决断·配合）和俱乐部战术研究室阶段共同决定。数值越高，高位压迫、就地反抢和防线协同的执行越到位。')}><span>战术执行</span>${meter(familiarity)}</div>
      <div class="tac-stat"><span>位置熟练</span>${meter(average(starters.map(({ player, slot }) => slotPositionValue(player, slot, draft))))}</div>
      <div class="tac-stat"><span>首发体能</span>${meter(average(starters.map(({ player }) => player.condition ?? 100)))}</div>
      <div class="tac-stat"><span>平均有效</span>${fitHeat(average(starters.map(({ player, slot, role }) => effectiveFit(player, role, slot.position, slot, draft))))}</div>
      <div class="tac-stat"><span>平均 CA</span>${caHeat(average(starters.map(({ player }) => playerCA(player))))}</div>
    </div>
  </header>`
}

/* ---------- 球场下方：教练检查与近期分析 ---------- */

function coachCheck(draft: Lineup): string {
  const check = validateLineup(game.roster, draft)
  const autoSubs = ui.autoSubsDraft ?? emptyAutoSubs()
  const autoErrors = validateAutoSubPlan(game.roster, draft, autoSubs)
  const injured = game.roster.filter((player) => (draft.starters.some((starter) => starter.playerId === player.id) || draft.bench.includes(player.id)) && injuryUntil(game, player))
  const suspensions = game.roster.flatMap((player) => {
    const matches = game.suspensions?.[player.id]?.matches ?? 0
    return matches > 0 ? [{ name: player.name, matches }] : []
  })
  const ageTips = lineupAgeAnalysis(game.roster, draft).tips
  const enabledCustomRules = (draft.matchPlanRules ?? []).filter((r) => r.enabled).length
  const planId = draft.matchPlan && isMatchPlanId(draft.matchPlan) ? draft.matchPlan : 'standard'
  const plan = MATCH_PLANS[planId]
  const starterConds = draft.starters.flatMap((s) => {
    const p = playerOf(s.playerId)
    return p ? [p.condition ?? 100] : []
  })
  const avgCond = starterConds.length ? starterConds.reduce((sum, v) => sum + v, 0) / starterConds.length : 100
  const planLine = enabledCustomRules > 0
    ? `<li class="check-line good">${icon('check', 14)}<span>FM 自定义比赛计划已部署（${enabledCustomRules} 条生效规则${draft.backupTactics?.length ? ` · ${draft.backupTactics.length} 套备选变阵` : ''}）：后台模拟与 2D 直播同步生效。</span></li>`
    : planId === 'standard'
      ? ''
      : plan.conditionFactor >= 1.12 && avgCond < 78
        ? `<li class="check-line warn">${icon('alert', 14)}<span>下场计划「${esc(plan.name)}」高耗能，当前首发平均体能 ${Math.round(avgCond)}%，联赛出战需提防末段崩盘（挑战赛满体能不受影响）。</span></li>`
        : `<li class="check-line good">${icon('check', 14)}<span>下场计划「${esc(plan.name)}」已部署：将同步作用于赛季联赛与挑战赛。</span></li>`
  const matchup = check.valid ? lineupMatchup(draft) : null
  const people = game.roster.map(p => p.name)
  const line = (tone: string, iconName: 'alert' | 'check' | 'cross' | 'flag', text: string) => `<li class="check-line ${tone}">${icon(iconName, 14)}<span>${fmRich(text, { people })}</span></li>`
  return `<ul class="check-list">
    ${check.valid ? line('good', 'check', '阵容合法，可以开始比赛。') : check.errors.map((error) => line('bad', 'alert', error)).join('')}
    ${matchup ? `<li class="check-line warn">${icon('alert', 14)}<span><b>被克制阵容：</b>${kw(FORMATIONS[matchup.formation].label, 'tactic')} ${kw(matchup.style, 'tactic')}<br>${fmRich(matchup.reason)}<br><b>教练建议：</b>${fmRich(matchup.advice)}</span></li>` : ''}
    ${planLine}
    ${autoErrors.map((error) => line('bad', 'alert', error)).join('')}
    ${check.warnings.map((warning) => line('warn', 'alert', warning)).join('')}
    ${ageTips.map((tip) => line('warn', 'alert', tip)).join('')}
    ${injured.map((player) => line('warn', 'cross', `${player.name}：${injuryLabel(player)}`)).join('')}
    ${suspensions.map(({ name, matches }) => line('bad', 'flag', `${name} 停赛 ${matches} 场`)).join('')}
  </ul>`
}

function analysisList(items: { label: string; detail: string }[], tone: 'up' | 'down'): string {
  if (items.length === 0) return `<p class="muted small">没有明显${tone === 'up' ? '优势' : '劣势'}。</p>`
  return `<ul class="analysis-list">${items.map((item) => `<li class="${tone}">${icon(tone, 13)}<span>${esc(item.label)}</span><b class="num-text">${esc(item.detail)}</b></li>`).join('')}</ul>`
}

function notesSection(draft: Lineup): string {
  const analysis = recentAnalysis(game)
  return `<div class="tac-notes">
    <section><h3>教练检查</h3>${coachCheck(draft)}</section>
    ${analysis.matches === 0
      ? '<section class="span-2"><h3>近期比赛分析</h3><p class="muted small">踢完第一场联赛后，这里会把最近 5 场和对手的数据放在一起比。</p></section>'
      : `<section><h3>优势 <small>最近 ${analysis.matches} 场 · 我方 : 对手</small></h3>${analysisList(analysis.positives, 'up')}</section>
         <section><h3>劣势 <small>最近 ${analysis.matches} 场 · 我方 : 对手</small></h3>${analysisList(analysis.negatives, 'down')}</section>`}
  </div>`
}

/* ---------- 球员表 ---------- */

type RowInfo = { label: string; fit: number; proficiency: number }

function preferredPositionValue(player: Player): number {
  const detailed = displayDetailedPosition(player)
  return detailed ? detailedPositionValue(player, detailed) : player.positions[primaryPosition(player)]
}

function preferredPositionSummary(player: Player): string {
  return `${playerPositionLabel(player)} 熟练 ${Math.round(preferredPositionValue(player))}`
}

function preferredPositionFit(player: Player): number {
  const detailed = displayDetailedPosition(player)
  return detailed
    ? Math.max(...ROLES_BY_POSITION[DETAILED_TO_POSITION[detailed]].map(role => roleFit(player.attrs, role, player.positions.GK > 0))) * positionMultiplier(detailedPositionValue(player, detailed))
    : bestRoleForPlayer(player, primaryPosition(player)).fit
}

/** 选中了首发位置时，全表按这个位置算熟练和有效，方便比较候选。 */
function rowInfo(player: Player, draft: Lineup, formation: FormationDef, selected: FormationSlot | null): RowInfo {
  if (selected) {
    const effPos = effectiveSlotPosition(draft, selected)
    const role = draft.starters.find((item) => item.slotId === selected.id)?.role ?? selected.defaultRole
    return { label: `${DETAILED_POSITION_LABELS[effPos]}（${effPos}）`, fit: effectiveFit(player, role, selected.position, selected, draft), proficiency: slotPositionValue(player, selected, draft) }
  }
  const starter = draft.starters.find((item) => item.playerId === player.id)
  const slot = starter && formation.slots.find((item) => item.id === starter.slotId)
  if (starter && slot) {
    const effPos = effectiveSlotPosition(draft, slot)
    return { label: `${DETAILED_POSITION_LABELS[effPos]}（${effPos}）`, fit: effectiveFit(player, starter.role, slot.position, slot, draft), proficiency: slotPositionValue(player, slot, draft) }
  }
  return { label: playerPositionLabel(player), fit: preferredPositionFit(player), proficiency: preferredPositionValue(player) }
}

function moveOptions(player: Player, draft: Lineup, formation: FormationDef): string {
  const here = draft.starters.find((item) => item.playerId === player.id)?.slotId
  const benchAt = draft.bench.indexOf(player.id)
  const slots = formation.slots.map((slot) => {
    const other = playerOf(draft.starters.find((item) => item.slotId === slot.id)?.playerId)
    const effPos = effectiveSlotPosition(draft, slot)
    return `<option value="${slotTarget(slot.id)}" ${here === slot.id ? 'selected' : ''}>${esc(DETAILED_POSITION_LABELS[effPos])}（${effPos}）· 熟练 ${Math.round(slotPositionValue(player, slot, draft))}${other && other.id !== player.id ? ` · 换下 ${esc(other.name)}` : ''}</option>`
  }).join('')
  // 替补席和未入选没有固定位置，展示球员主位置的熟练度。
  const ownLine = preferredPositionSummary(player)
  const benchCount = Math.min(BENCH_SLOTS, draft.bench.length + (benchAt >= 0 ? 0 : 1))
  const bench = Array.from({ length: benchCount }, (_, index) => {
    const other = playerOf(draft.bench[index])
    return `<option value="${benchTarget(index)}" ${benchAt === index ? 'selected' : ''}>替补 ${index + 1} · ${ownLine}${other && other.id !== player.id ? ` · 换下 ${esc(other.name)}` : ''}</option>`
  }).join('')
  return `<optgroup label="首发">${slots}</optgroup><optgroup label="替补">${bench}</optgroup><option class="reserve-opt" value="reserve" ${!here && benchAt < 0 ? 'selected' : ''}>未入选（移出比赛名单）· ${ownLine}</option>`
}

function cardCell(player: Player): string {
  if (playerCards(game, player.id).length === 0) return `<span class="muted small" title="还没有培养出球员卡，使用原始属性">原始</span>`
  return cardSelect(player)
}

function playerRow(player: Player, draft: Lineup, formation: FormationDef, selected: FormationSlot | null, selectedId: string | null, form: PlayerForm, placement: { slot?: FormationSlot; role?: RoleId; benchIndex?: number }, imprintLocked: boolean): string {
  const info = rowInfo(player, draft, formation, selected)
  const effPos = placement.slot ? effectiveSlotPosition(draft, placement.slot) : undefined
  const placeLabel = effPos ? DETAILED_POSITION_LABELS[effPos] : (placement.benchIndex !== undefined ? `替补 ${placement.benchIndex + 1}` : '未入选')
  const isPicked = selectedId !== null && (placement.slot?.id === selectedId || (placement.benchIndex !== undefined && benchSlotId(placement.benchIndex) === selectedId))
  const assignable = selectedId !== null && !isPicked
  const dropTarget = placement.slot ? slotTarget(placement.slot.id) : placement.benchIndex !== undefined ? benchTarget(placement.benchIndex) : 'reserve'
  const place = effPos
    ? `${pitchCodeBadge(effPos)}<span>${esc(placeLabel)}</span>`
    : `${playerPositionBadge(player)}<span>${esc(placeLabel)}</span>`
  const positions = DETAILED_POSITIONS.filter((pos) => detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY).sort((a, b) => detailedPositionValue(player, b) - detailedPositionValue(player, a))
  const winRate = form.apps > 0 ? pct(form.wins / form.apps) : '—'
  const gk = player.positions.GK > 0
  return `<tr class="${isPicked ? 'me' : ''} ${assignable ? 'clickable' : ''}" data-key="${esc(player.id)}" data-drop="${dropTarget}" ${assignable ? `tabindex="0" data-action="lineup-assign" data-player="${esc(player.id)}"` : ''}>
    <td class="t-place ${placement.slot || placement.benchIndex !== undefined ? '' : 'reserve'}">${pick(place, `<select data-move-player="${esc(player.id)}" aria-label="${esc(player.name)}的位置">${moveOptions(player, draft, formation)}</select>`)}</td>
    <td class="name-cell t-name"><span class="grip" draggable="true" data-drag-player="${esc(player.id)}" title="拖到球场或替补席">${icon('grip', 13)}</span><button class="name-btn" data-action="detail" data-player="${esc(player.id)}">${esc(player.name)}</button>${loanBadge(player)}${youthBadge(player)}${playerFlags(player)}${isYouthTrainee(player) ? '' : satisfactionSummaryTag(player)}${player.styleImprint || player.routeId ? `<small class="imprint-line">${styleImprintTableTag(player)}</small>` : ''}</td>
    <td class="num t-prof" title="${esc(info.label)}熟练度 ${Math.round(info.proficiency)} / 100，属性折损 ${pct(1 - positionMultiplier(info.proficiency))}">${proficiencyBar(info.proficiency)}</td>
    <td class="num t-cond" title="体能 ${Math.round(player.condition ?? 100)} / 100，比赛开始时映射为初始体力">${fitnessHeart(player.condition ?? 100)}</td>
    <td class="num strong">${fitHeat(info.fit)}</td>
    <td class="num">${caHeat(playerCA(player))}</td>
    <td class="t-role">${placement.slot && placement.role && effPos ? pick(esc(ROLES[placement.role]?.label ?? ''), `<select data-lineup-role="${placement.slot.id}" aria-label="${esc(placeLabel)}职责">${roleOptions(effPos, placement.role)}</select>`) : '<span class="muted">—</span>'}</td>
    <td class="t-card">${cardCell(player)}</td>
    <td class="imprint-cell">${renderStyleImprintInline(player, game.season.index, imprintLocked)}</td>
    <td class="t-form">${formBars(form)}</td>
    <td><span class="pos-list">${positions.map((pos) => `<span title="${DETAILED_POSITION_LABELS[pos]} 熟练 ${Math.round(detailedPositionValue(player, pos))}"><span class="pos ${pitchPositionClass(pos)}">${pos}</span></span>`).join('')}</span></td>
    <td class="num dim">${form.apps || '—'}</td>
    <td class="num dim"${gk && form.apps ? ` title="本赛季联赛零封 ${form.cleanSheets} 场 · 扑救 ${form.saves} 次"` : ''}>${form.apps ? (gk ? `${form.cleanSheets} 零` : form.goals) : '—'}</td>
    <td class="num dim">${winRate}</td>
  </tr>`
}

function emptyRow(label: string, pitchPos: DetailedPosition | null, slotId: string, drop: string, selectedId: string | null): string {
  return `<tr class="clickable ${selectedId === slotId ? 'me' : ''}" tabindex="0" data-action="lineup-slot" data-slot="${slotId}" data-drop="${drop}" data-key="empty-${slotId}">
    <td class="t-place"><span class="empty-place">${pitchPos ? pitchCodeBadge(pitchPos) : ''}<span>${esc(label)}</span></span></td>
    <td colspan="13"><span class="warn-text">未安排</span><span class="muted small"> · 点击后选人，或把球员拖到这里</span></td>
  </tr>`
}

function groupRow(label: string, count: string, drop?: string): string {
  return `<tr class="group-row" ${drop ? `data-drop="${drop}"` : ''} data-key="group-${esc(label)}"><td colspan="14">${esc(label)} <small>${esc(count)}</small></td></tr>`
}

function squadTable(draft: Lineup, formation: FormationDef, selectedId: string | null): string {
  const selectedSlot = selectedId ? formation.slots.find((slot) => slot.id === selectedId) ?? null : null
  const forms = squadForm(game)
  const imprintLocked = !!game.activeMatch || (isOnlineMode() && lineupLockState(game, serverNow()).locked)
  const row = (player: Player, placement: { slot?: FormationSlot; role?: RoleId; benchIndex?: number }) => playerRow(player, draft, formation, selectedSlot, selectedId, formOf(forms, player.id), placement, imprintLocked)
  const starters = formation.slots.map((slot) => {
    const starter = draft.starters.find((item) => item.slotId === slot.id)
    const player = playerOf(starter?.playerId)
    const effPos = effectiveSlotPosition(draft, slot)
    return player && starter ? row(player, { slot, role: starter.role }) : emptyRow(DETAILED_POSITION_LABELS[effPos], effPos, slot.id, slotTarget(slot.id), selectedId)
  }).join('')
  const bench = Array.from({ length: BENCH_SLOTS }, (_, index) => {
    const player = playerOf(draft.bench[index])
    return player ? row(player, { benchIndex: index }) : emptyRow(`替补 ${index + 1}`, null, benchSlotId(index), benchTarget(index), selectedId)
  }).join('')
  const used = new Set([...draft.starters.map((item) => item.playerId), ...draft.bench])
  const scoreOf = (player: Player) => (selectedSlot ? rowInfo(player, draft, formation, selectedSlot).fit : playerCA(player))
  const reserves = game.roster.filter((player) => !used.has(player.id)).sort((a, b) => scoreOf(b) - scoreOf(a)).map((player) => row(player, {})).join('')
  return `<div class="table-scroll"><table class="dt tac-table">
    <thead><tr>
      <th>位置</th><th>球员</th>
      <th class="num t-prof" title="当前位置的熟练度；低于 80 不算可踢，属性会折损">熟练度</th>
      <th class="num t-cond" title="比赛体能属于球员本人，换卡不会恢复">体能</th>
      <th class="num" title="这名球员用这个职责踢这个位置的实际水平（已算位置折损）">有效</th>
      <th class="num">CA</th>
      <th class="t-role">职责</th><th>球员卡</th><th>风格烙印</th>
      <th title="最近 5 场联赛的表现分，由进球、拦截、传球等算出，只用于展示">近 5 场</th>
      <th title="熟练度 80 以上的位置；低于 80 不算可踢">可踢位置</th>
      <th class="num" title="本赛季联赛出场">场</th><th class="num" title="本赛季联赛进球（门将显示零封场次）">球/零</th><th class="num" title="本赛季出场时的胜率">胜率</th>
    </tr></thead>
    <tbody>
      ${groupRow('首发', `${draft.starters.length} / ${formation.slots.length}`)}
      ${starters}
      ${groupRow('替补', `${draft.bench.length} / ${BENCH_SLOTS}`)}
      ${bench}
      ${groupRow('未入选', `${game.roster.length - used.size} 人`, 'reserve')}
      ${reserves}
    </tbody>
  </table></div>`
}

function pickingBanner(selectedId: string | null, formation: FormationDef, draft: Lineup): string {
  if (!selectedId) return ''
  const slot = formation.slots.find((item) => item.id === selectedId)
  const effPos = slot ? effectiveSlotPosition(draft, slot) : undefined
  const label = effPos ? `${DETAILED_POSITION_LABELS[effPos]}（${effPos}）` : `替补 ${benchIndexOf(selectedId) + 1}`
  return `<div class="picking">${icon('swap', 14)}<span>正在为 <b>${esc(label)}</b> 选人：点击下面的球员替换${slot ? '；有效和熟练已按这个实况位置计算' : ''}。</span><button class="btn small ghost" data-action="lineup-slot" data-slot="${esc(selectedId)}">取消</button></div>`
}

/* ---------- 自动换人 ---------- */

function autoSubPanel(draft: Lineup, onlineLock = false): string {
  const autoSubs = ui.autoSubsDraft ?? emptyAutoSubs()
  const formation = FORMATIONS[draft.formationId]
  const starters = draft.starters.flatMap((starter) => {
    const player = playerOf(starter.playerId)
    if (!player) return []
    const slot = formation?.slots.find((item) => item.id === starter.slotId)
    return [{
      slotId: starter.slotId,
      slotLabel: slot?.label ?? positionLabel(slot?.position ?? primaryPosition(player)),
      playerId: player.id,
      name: player.name,
      position: slot?.position ?? primaryPosition(player),
      staminaPct: Math.round(player.condition ?? 100),
    }]
  })
  const bench = draft.bench.flatMap((id) => {
    const player = playerOf(id)
    if (!player) return []
    const pos = primaryPosition(player)
    return [{
      playerId: player.id,
      name: player.name,
      position: pos,
      proficiency: Math.round(player.positions[pos] ?? 0),
      staminaPct: Math.round(player.condition ?? 100),
    }]
  })
  const starterIds = new Set(draft.starters.map((s) => s.playerId))
  const benchIds = new Set(draft.bench)
  const now = isOnlineMode() ? serverNow() : Date.now()
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const ffpEligibleIds = seasonIdx >= FFP_START_SEASON
    && game.roster.length > 25
    && (game.season.tier === 'champions' || game.season.tier === 'division1')
    ? new Set(resolveRegisteredIds(game.roster, game.ffp?.registeredIds, draft, ffpClubContext(game)))
    : null
  const squad = game.roster.map((player) => {
    const slotProf: Record<string, number> = {}
    for (const slot of formation?.slots ?? []) {
      slotProf[slot.id] = Math.round(slotPositionValue(player, slot))
    }
    return {
      playerId: player.id,
      name: player.name,
      position: primaryPosition(player),
      detailedPos: displayDetailedPosition(player),
      staminaPct: Math.round(player.condition ?? 100),
      ca: Math.round(playerCA(player)),
      inBench: benchIds.has(player.id),
      inStarters: starterIds.has(player.id),
      injured: injuryUntil(game, player, now) !== null,
      unregistered: ffpEligibleIds !== null && !ffpEligibleIds.has(player.id),
      slotProf,
    }
  })
  const ruleCount = autoSubs.timed.length + (autoSubs.conditionRules?.length ?? 0) + (autoSubs.preMatchSlotRules?.length ?? 0)
  return panel('自动换人设置', `
    ${renderAutoSubEditor({ scope: 'lineup', plan: autoSubs, formationId: draft.formationId, starters, bench, squad, disabled: onlineLock })}
    <p class="hint">赛前轮换独立于场内自动换人：联机在赛前 30 分钟锁定阵容，按预计开球体能判断，只有体能低于阈值才轮换（也可开启「伤病首发自动顶替」、勾选未入选 18 人大名单中允许参与低体能轮换的白名单球员，并按每个位置单独设置体能阈值、抢人优先级与 1→5 替补顺位）。勾选的未入选球员不仅能在首发疲劳/伤停时自动顶替上场，还能自动替换替补席中的低体能或伤停成员，保障连续夜场（如 02:00 / 06:00 / 10:00）在赛中自动换人时同样体力充沛。只从健康、未停赛、位置熟练且体力达标的替补中挑选；不消耗场内换人次数，只影响本场，不覆盖保存的阵容。针对指定球员的赛中规则可能因轮换在本场失效。适用于联赛及正式杯赛；挑战赛满体能，不会触发。</p>
    <p class="hint">修改后请点击顶部「保存阵容」生效；比赛进行中也可在「教练调整」里随时修改本场设置。手动与自动共用 ${MAX_SUBS} 次换人名额，按受伤、定时、条件规则、全局体力顺序处理。受伤与未指定替补的体力规则会先优先挑选该位置熟练度 ≥ 70 且未受伤的替补，无人达标时才退而从其余学过该位置的替补中按所选策略挑选；体力触发还要求替补体力不低于阈值，避免刚换上又立即被换下。红牌停赛 2 场，累计 3 张黄牌停赛 1 场。伤病跟着球员走，换卡不变；恢复前带伤比赛能力下降 30%，不影响精力和培养。</p>
  `, { aside: `<span class="muted small">${isAutoSubDelegated(autoSubs) ? '已由顶部换人托管接管' : ruleCount ? `已配 ${ruleCount} 条规则` : '支持按位置/体力智能换人'}</span>` })
}

/* ---------- 战术预设 ---------- */

function presetStamp(createdAt: number): string {
  const date = new Date(createdAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function presetItem(preset: NonNullable<Lineup['presets']>[number]): string {
  const formation = FORMATIONS[preset.lineup.formationId]
  const customCount = Object.keys(preset.lineup.customPositions ?? {}).length
  const detail = [
    formation?.label ?? preset.lineup.formationId,
    lineupStyleLabel(preset.lineup),
    `${preset.lineup.starters.length} 人首发`,
    `${preset.lineup.bench.length} 人替补`,
    customCount ? `${customCount} 处自定义位置` : '默认位置',
    presetStamp(preset.createdAt),
  ].join(' · ')
  return `<li class="preset-item" data-key="${esc(preset.id)}">
    <div class="preset-info"><b>${esc(preset.name)}</b><small>${esc(detail)}</small></div>
    <div class="preset-actions">
      <button class="btn small primary" data-preset-apply="${esc(preset.id)}" title="整套恢复首发、替补、阵型与战术">应用</button>
      <button class="btn small ghost" data-preset-tactic-only="${esc(preset.id)}" title="仅套用阵型、摆位、职责和十二项指令，自动适配当前名单（卖人后也能用）">仅战术</button>
      <button class="btn small ghost" data-action="chat-share-tactics" data-preset-id="${esc(preset.id)}" title="分享这套战术预设到全服聊天（其他教练可一键导入）">${icon('chat', 12)}晒</button>
      <button class="btn small ghost" data-preset-rename="${esc(preset.id)}">重命名</button>
      <button class="btn small ghost danger" data-preset-delete="${esc(preset.id)}">删除</button>
    </div>
  </li>`
}

function presetsPanel(draft: Lineup): string {
  const presets = draft.presets ?? []
  return panel('战术预设', `
    <div class="preset-save">
      <input class="compact" data-preset-name placeholder="给这套战术起个名字" aria-label="新战术名称" maxlength="20" value="${esc(presetNameDraft)}" />
      <button class="btn small primary" data-preset-save>${icon('plus', 13)}保存当前配置</button>
    </div>
    <p class="hint flat">保存的是阵型、首发、替补、战术和自定义位置。名称不能为空，同一存档内不能重名。</p>
    ${presets.length === 0
      ? '<p class="muted small">还没有命名战术。</p>'
      : `<ul class="preset-list">${presets.map((preset) => presetItem(preset)).join('')}</ul>`}
    ${positionMessage ? `<p class="hint flat pos-message" role="status">${esc(positionMessage)}</p>` : ''}
  `, { flush: true })
}

/* ---------- 自由摆位 + 预设的交互 ---------- */

/**
 * 交互状态放模块里：ui 的字段不归本任务改，也不需要跨页面共享。
 */
let positionDrag: { slotId: string; pointerId: number; startX: number; startY: number; moved: boolean; left: number; top: number; element: HTMLElement } | null = null
/** 拖完松手会跟着一次 click：吞掉它，免得又触发选人。 */
let dragEndedAt = 0
const CLICK_SUPPRESS_MS = 400
let positionMessage: string | null = null
let presetNameDraft = ''
let messageTimer: number | null = null

/** 只重绘战术页内容区，不惊动 app.ts 的整页 render。 */
function refreshLineup(): void {
  if (ui.screen !== 'lineup') return
  const main = document.querySelector<HTMLElement>('main.content')
  if (main) morph(main, renderLineup())
}

function announceLineup(text: string): void {
  positionMessage = text
  if (messageTimer !== null) window.clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => {
    messageTimer = null
    positionMessage = null
    refreshLineup()
  }, 12000)
  refreshLineup()
}

/**
 * 把某个首发位置写回存档（通过 setLineup，内部会写存档），并同步到草稿。
 * 只提交这一个位置，不替玩家保存其他还没保存的改动。返回中文错误文案，成功时 null。
 */
function savePosition(slotId: string, spot: { x: number; y: number }): string | null {
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  ui.lineupDraft = draft
  const clamped = clampSpot(spot)
  if (!setSlotPosition(draft, slotId, clamped, game.roster)) return '这个位置不在当前阵型里'
  // 拖到过渡带时顺手选中该槽位，方便立刻点击边界位置切换
  const slot = FORMATIONS[draft.formationId]?.slots.find((item) => item.id === slotId)
  if (slot && candidatePositionsAt(clamped.x, clamped.y, slot.position === 'GK').length > 1) {
    ui.lineupSlot = slotId
  }
  if (draft.formationId !== game.lineup.formationId) return '阵型还没保存：先保存阵容，位置才会生效'
  const next = structuredClone(game.lineup)
  setSlotPosition(next, slotId, clamped, game.roster)
  const result = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!result.ok) return `位置已摆好，但阵容还不合法，暂时无法保存：${result.errors[0]}`
  return null
}

/** 边界过渡带内手动切换实况位置并持久化。 */
function saveSlotPitchPosition(slotId: string, pos: DetailedPosition): string | null {
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  ui.lineupDraft = draft
  if (!setSlotPitchPosition(draft, slotId, pos, game.roster)) return '当前站位不在该位置的边界过渡带内'
  if (draft.formationId !== game.lineup.formationId) return '阵型还没保存：先保存阵容，边界位置切换才会生效'
  const next = structuredClone(game.lineup)
  if (!setSlotPitchPosition(next, slotId, pos, game.roster)) {
    // 兼容：若坐标改动尚未保存到 game.lineup，先仅改草稿并提示保存
    return '边界位置已更新到草稿，点击顶部「保存阵容」后生效'
  }
  const result = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!result.ok) return `边界位置已切换，但阵容暂不合法：${result.errors[0]}`
  return null
}

function clearPreview(element: HTMLElement): void {
  element.style.left = ''
  element.style.top = ''
}

function endPositionDrag(event: PointerEvent, commit: boolean): void {
  const state = positionDrag
  if (!state || event.pointerId !== state.pointerId) return
  positionDrag = null
  if (!state.moved) return
  state.element.closest('.board')?.classList.remove('pos-dragging')
  state.element.classList.remove('is-position-dragging')
  dragEndedAt = Date.now()
  clearPreview(state.element)
  if (!commit) {
    refreshLineup()
    return
  }
  const error = savePosition(state.slotId, boardSpotFromPercent(state.left, state.top))
  if (error) announceLineup(error)
  else refreshLineup()
}

/** 把当前草稿存成命名预设：先确认阵容合法，再写回存档。 */
function savePresetFromDraft(): void {
  const name = presetNameDraft.trim()
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  const nameError = presetNameError(draft, name)
  if (nameError) {
    announceLineup(nameError)
    return
  }
  const applied = setLineup(game, draft, ui.autoSubsDraft ?? emptyAutoSubs())
  if (!applied.ok) {
    announceLineup(`阵容还不合法，先修正再保存：${applied.errors[0]}`)
    return
  }
  ui.lineupDraft = structuredClone(game.lineup)
  ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  const next = structuredClone(game.lineup)
  const result = saveTacticPreset(next, name)
  if (!result.ok) {
    announceLineup(result.error ?? '保存战术失败')
    return
  }
  const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!saved.ok) {
    announceLineup(`保存战术失败：${saved.errors[0]}`)
    return
  }
  presetNameDraft = ''
  // 输入框里的文字是用户敲的，重绘不会覆盖，这里手动清掉。
  const nameInput = document.querySelector<HTMLInputElement>('[data-preset-name]')
  if (nameInput) nameInput.value = ''
  ui.lineupDraft = structuredClone(game.lineup)
  announceLineup(`已保存战术“${result.preset?.name ?? name}”。`)
}

/** 应用预设：整套配置写回 game.lineup 并保存。 */
function applyPresetById(id: string): void {
  const preset = findTacticPreset(game.lineup, id)
  if (!preset) {
    announceLineup('找不到这个战术预设')
    return
  }
  const next = applyTacticPreset(game.lineup, id)
  if (!next) {
    announceLineup('找不到这个战术预设')
    return
  }
  let result = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  let sanitizedSubs = false
  let clearedSubs = false
  if (!result.ok) {
    // 优先仅清理与新阵容/阵型冲突的单条换人规则，保留选人范围、未入选轮换白名单与体力阈值设置。
    const cleaned = sanitizeAutoSubPlan(game.roster, next, game.autoSubs)
    result = setLineup(game, next, cleaned)
    sanitizedSubs = result.ok
  }
  if (!result.ok) {
    // 兜底：若仍不合法才清空规则再试一次。
    result = setLineup(game, next, emptyAutoSubs())
    clearedSubs = result.ok
  }
  if (!result.ok) {
    announceLineup(`无法整套应用“${preset.name}”：${result.errors[0]}（可能有球员离队，可点击「仅战术」按当前名单套用阵型和指令）`)
    return
  }
  ui.lineupDraft = structuredClone(game.lineup)
  ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  ui.lineupSlot = null
  announceLineup(
    clearedSubs
      ? `已应用战术“${preset.name}”，原自动换人规则与新阵容冲突，已清空。`
      : sanitizedSubs
        ? `已应用战术“${preset.name}”，已自动清理与新阵型冲突的单条规则（已保留轮换白名单与体能设置）。`
        : `已应用战术“${preset.name}”。`,
  )
}

/** 仅套用预设里的阵型、自定义摆位、职责与十二项指令，不要求原首发全员仍在队。 */
function applyTacticOnlyById(id: string): void {
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  const preset = findTacticPreset(draft, id) ?? findTacticPreset(game.lineup, id)
  if (!preset) {
    announceLineup('找不到这个战术预设')
    return
  }
  const source = findTacticPreset(draft, id) ? draft : game.lineup
  const next = applyTacticOnlyFromPreset(game.roster, source, id)
  if (!next) {
    announceLineup('无法套用该战术预设')
    return
  }
  ui.lineupDraft = next
  ui.lineupSlot = null
  announceLineup(`已将“${preset.name}”的阵型与战术套用到当前阵容，点击顶部「保存阵容」生效。`)
}

async function renamePresetById(id: string): Promise<void> {
  const preset = findTacticPreset(game.lineup, id)
  if (!preset) {
    announceLineup('找不到这个战术预设')
    return
  }
  const name = await promptModal({
    kicker: '战术预设',
    title: '修改战术预设名称',
    message: '请输入新的战术名称。',
    defaultValue: preset.name,
    placeholder: '新的战术名称',
    confirmText: '保存名称',
    confirmTone: 'primary',
  })
  if (name === null) return
  const next = structuredClone(game.lineup)
  const result = renameTacticPreset(next, id, name)
  if (!result.ok) {
    announceLineup(result.error ?? '改名失败')
    return
  }
  const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!saved.ok) {
    announceLineup(`改名失败：${saved.errors[0]}`)
    return
  }
  // 草稿里未保存的改动要留着，只同步预设列表。
  if (ui.lineupDraft) ui.lineupDraft.presets = structuredClone(next.presets ?? [])
  announceLineup(`已改名为“${result.preset?.name ?? name}”。`)
}

async function deletePresetById(id: string): Promise<void> {
  const preset = findTacticPreset(game.lineup, id)
  if (!preset) {
    announceLineup('找不到这个战术预设')
    return
  }
  if (!await confirmModal({
    kicker: '战术预设',
    title: `删除战术“${preset.name}”？`,
    message: '删除后无法恢复，但不影响当前正在使用的阵容。',
    confirmText: '确认删除',
    confirmTone: 'danger',
  })) return
  const next = structuredClone(game.lineup)
  if (!deleteTacticPreset(next, id)) {
    announceLineup('找不到这个战术预设')
    return
  }
  const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!saved.ok) {
    announceLineup(`删除失败：${saved.errors[0]}`)
    return
  }
  if (ui.lineupDraft) ui.lineupDraft.presets = structuredClone(next.presets ?? [])
  announceLineup(`已删除战术“${preset.name}”。`)
}

async function resetPositions(): Promise<void> {
  if (!await confirmModal({
    kicker: '战术站位',
    title: '恢复阵型默认位置？',
    message: '将把所有首发的自定义站位恢复为当前阵型的默认坐标。',
    confirmText: '确认恢复',
    confirmTone: 'primary',
  })) return
  const next = structuredClone(game.lineup)
  if (!clearSlotPositions(next, game.roster)) {
    announceLineup('现在用的就是阵型默认位置。')
    return
  }
  if (ui.lineupDraft) clearSlotPositions(ui.lineupDraft, game.roster)
  const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
  if (!saved.ok) {
    announceLineup(`还原失败：${saved.errors[0]}`)
    return
  }
  announceLineup('已恢复阵型默认位置。')
}

/* 拖动圆点自由摆位：鼠标和触摸都用 pointer 事件。 */
document.addEventListener('pointerdown', (event) => {
  if (ui.screen !== 'lineup' || event.button > 0) return
  const dot = (event.target as HTMLElement).closest?.<HTMLElement>('[data-pos-slot]')
  const slotElement = dot?.closest<HTMLElement>('.slot')
  if (!dot?.dataset.posSlot || !slotElement) return
  positionDrag = { slotId: dot.dataset.posSlot, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, left: 0, top: 0, element: slotElement }
  try {
    dot.setPointerCapture(event.pointerId)
  } catch {
    // 合成事件或老浏览器没有指针捕获：仍然能用 document 上的监听拖动。
  }
})

document.addEventListener('pointermove', (event) => {
  const state = positionDrag
  if (!state || event.pointerId !== state.pointerId) return
  const board = state.element.closest<HTMLElement>('.board')
  if (!board) return
  if (!state.moved) {
    if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 5) return
    state.moved = true
    board.classList.add('pos-dragging')
    state.element.classList.add('is-position-dragging')
    // 拖动启动瞬间，若当前处于个人热区模式，立刻将球场热区切为被拖动球员的 13 分区适配热区
    if (ui.lineupHeatMode === 'auto') {
      const draft = ui.lineupDraft ?? game.lineup
      const formation = FORMATIONS[draft.formationId]
      const oldSvg = board.querySelector('.board-heat-svg')
      if (formation && oldSvg) oldSvg.outerHTML = boardHeatLayer(draft, formation, state.slotId)
    }
  }
  const rect = board.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const clampPercent = (value: number) => Math.min(100, Math.max(0, value))
  state.left = clampPercent(((event.clientX - rect.left) / rect.width) * 100)
  state.top = clampPercent(((event.clientY - rect.top) / rect.height) * 100)
  state.element.style.left = `${state.left.toFixed(1)}%`
  state.element.style.top = `${state.top.toFixed(1)}%`
  // 拖动时实时预览当前落点所属的实况球场分区，并高亮对应热区格及过渡带候选格
  const liveSpot = clampSpot(boardSpotFromPercent(state.left, state.top))
  const isGk = state.slotId === 'gk'
  const livePos: DetailedPosition = isGk ? 'GK' : zoneAt(liveSpot.x, liveSpot.y)
  const liveCandidates = candidatePositionsAt(liveSpot.x, liveSpot.y, isGk)
  const posTag = state.element.querySelector<HTMLElement>('[data-slot-pos-tag]')
  if (posTag) {
    posTag.textContent = liveCandidates.length > 1 ? `${livePos}⇄` : livePos
    posTag.className = `slot-pos-tag ${pitchPositionClass(livePos)}`
  }
  const heatSvg = board.querySelector<SVGSVGElement>('.board-heat-svg')
  if (heatSvg) {
    for (const group of heatSvg.querySelectorAll<SVGGElement>('.bz-group')) {
      const z = group.dataset.zone as DetailedPosition | undefined
      const hit = z === livePos
      const cand = !hit && !!z && liveCandidates.includes(z)
      const r = group.querySelector('rect')
      r?.classList.toggle('is-active', hit)
      r?.classList.toggle('is-candidate', cand)
      group.querySelector('text')?.classList.toggle('is-active', hit)
    }
  }
  event.preventDefault()
})

document.addEventListener('pointerup', (event) => endPositionDrag(event, true))
document.addEventListener('pointercancel', (event) => endPositionDrag(event, false))

// 捕获阶段先吞掉拖拽后那一次 click，让“点击圆点选人”只在真正点击时生效。
document.addEventListener('click', (event) => {
  if (!dragEndedAt) return
  const recent = Date.now() - dragEndedAt <= CLICK_SUPPRESS_MS
  dragEndedAt = 0
  if (!recent || !(event.target as HTMLElement).closest?.('[data-pos-slot]')) return
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
}, true)

document.addEventListener('input', (event) => {
  const target = event.target as HTMLInputElement
  if (target.dataset.presetName !== undefined) {
    presetNameDraft = target.value
    return
  }
  if (ui.screen !== 'lineup') return
  const slotId = target.dataset.slotPrefSlot
  const key = target.dataset.slotPrefKey as PreferenceKey | undefined
  if (!slotId || !key) return
  if (isOnlineMode() && lineupLockState(game).locked) {
    announceLineup('阵容已锁定：开赛前 30 分钟内不能修改。')
    return
  }
  const level = Number(target.value)
  if (!isPreferenceLevel(level)) return
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  if (setSlotPreference(draft, slotId, key, level)) {
    ui.lineupDraft = draft
    refreshLineup()
  }
})

// 单选框的 change 同时覆盖鼠标和键盘，点击标签时也只刷新一次。
document.addEventListener('change', (event) => {
  if (ui.screen !== 'lineup') return
  const target = event.target as HTMLInputElement
  const mode = target.dataset.heatMode
  if (target.name !== 'lineup-heat-mode' || !target.checked || mode === ui.lineupHeatMode) return
  if (mode === 'auto' || mode === 'team' || mode === 'off') {
    ui.lineupHeatMode = mode
    refreshLineup()
  }
})

document.addEventListener('click', (event) => {
  if (ui.screen !== 'lineup') return
  const target = event.target as HTMLElement
  const locked = isOnlineMode() && lineupLockState(game).locked
  if (locked && (target.closest('[data-preset-save]') || target.closest('[data-preset-apply]') || target.closest('[data-preset-tactic-only]'))) {
    announceLineup('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
    return
  }
  if (target.closest('[data-preset-save]')) {
    savePresetFromDraft()
    return
  }
  const apply = target.closest<HTMLElement>('[data-preset-apply]')
  if (apply?.dataset.presetApply) {
    applyPresetById(apply.dataset.presetApply)
    return
  }
  const tacticOnly = target.closest<HTMLElement>('[data-preset-tactic-only]')
  if (tacticOnly?.dataset.presetTacticOnly) {
    applyTacticOnlyById(tacticOnly.dataset.presetTacticOnly)
    return
  }
  const rename = target.closest<HTMLElement>('[data-preset-rename]')
  if (rename?.dataset.presetRename) {
    void renamePresetById(rename.dataset.presetRename)
    return
  }
  const remove = target.closest<HTMLElement>('[data-preset-delete]')
  if (remove?.dataset.presetDelete) {
    void deletePresetById(remove.dataset.presetDelete)
    return
  }
  const pitchPosBtn = target.closest<HTMLElement>('[data-slot-pitch-pos]')
  if (pitchPosBtn?.dataset.slotPitchPos && pitchPosBtn.dataset.pitchPos) {
    if (locked) {
      announceLineup('阵容已锁定：开赛前 30 分钟内不能修改。')
      return
    }
    const pos = pitchPosBtn.dataset.pitchPos
    if (isPitchPosition(pos)) {
      const err = saveSlotPitchPosition(pitchPosBtn.dataset.slotPitchPos, pos)
      if (err) announceLineup(err)
      else refreshLineup()
    }
    return
  }
  const prefPresetBtn = target.closest<HTMLElement>('[data-slot-pref-preset]')
  if (prefPresetBtn?.dataset.slotPrefSlot && prefPresetBtn.dataset.slotPrefPreset) {
    if (locked) {
      announceLineup('阵容已锁定：开赛前 30 分钟内不能修改。')
      return
    }
    const preset = PREFERENCE_PRESETS.find((item) => item.id === prefPresetBtn.dataset.slotPrefPreset)
    if (preset) {
      const draft = ui.lineupDraft ?? structuredClone(game.lineup)
      if (applySlotPreferenceValues(draft, prefPresetBtn.dataset.slotPrefSlot, preset.values)) {
        ui.lineupDraft = draft
        refreshLineup()
      }
    }
    return
  }
  const prefResetBtn = target.closest<HTMLElement>('[data-slot-pref-reset]')
  if (prefResetBtn?.dataset.slotPrefReset) {
    if (locked) {
      announceLineup('阵容已锁定：开赛前 30 分钟内不能修改。')
      return
    }
    const draft = ui.lineupDraft ?? structuredClone(game.lineup)
    if (clearSlotPreferences(draft, prefResetBtn.dataset.slotPrefReset)) {
      ui.lineupDraft = draft
      refreshLineup()
    }
    return
  }
  if (target.closest('[data-pos-reset]')) void resetPositions()
})

/* 键盘可达：圆点获得焦点后用方向键微调位置，Home 恢复该位置默认。 */
document.addEventListener('keydown', (event) => {
  if (ui.screen !== 'lineup') return
  const target = event.target as HTMLElement
  if (target.dataset.presetName !== undefined && event.key === 'Enter') savePresetFromDraft()
  const dot = target.closest?.<HTMLElement>('[data-pos-slot]')
  const slotId = dot?.dataset.posSlot
  const draft = ui.lineupDraft
  if (!dot || !slotId || !draft) return
  const slot = FORMATIONS[draft.formationId]?.slots.find((item) => item.id === slotId)
  if (!slot) return
  const step = event.shiftKey ? 0.01 : 0.04
  const current = slotPosition(draft, slot)
  let next: { x: number; y: number } | null = null
  if (event.key === 'ArrowUp') next = { x: current.x + step, y: current.y }
  else if (event.key === 'ArrowDown') next = { x: current.x - step, y: current.y }
  else if (event.key === 'ArrowLeft') next = { x: current.x, y: current.y - step }
  else if (event.key === 'ArrowRight') next = { x: current.x, y: current.y + step }
  else if (event.key === 'Home') next = { x: slot.x, y: slot.y }
  if (!next) return
  event.preventDefault()
  const clamped = clampSpot(next)
  const error = savePosition(slotId, clamped)
  const spot = boardSpot(clamped.x, clamped.y)
  const slotElement = dot.closest<HTMLElement>('.slot')
  if (slotElement) {
    slotElement.style.left = `${spot.left.toFixed(1)}%`
    slotElement.style.top = `${spot.top.toFixed(1)}%`
  }
  if (error) announceLineup(error)
  else refreshLineup()
})

/* ---------- 页面 ---------- */

function contextLine(): string {
  const rank = game.season.table.findIndex((row) => row.teamId === PLAYER_TEAM_ID) + 1
  const division = game.world ? worldDivisionLabel(game.world, game.season.divisionId ?? game.world.playerDivisionId) : '联赛'
  const fixture = playerFixture(game)
  const next = fixture && !fixture.played
    ? (() => {
      const home = fixture.homeId === PLAYER_TEAM_ID
      return `下一场：${esc(teamName(game, home ? fixture.awayId : fixture.homeId))}（${home ? '主' : '客'}）· 距自动结算 ${esc(matchdayCountdown(game))}`
    })()
    : ''
  return [`${esc(division)}第 ${rank} 名`, next].filter(Boolean).join(' · ')
}

/** 阵容的规范化指纹：键顺序不同但内容相同时也不算“未保存”。 */
function lineupFingerprint(lineup: Lineup): string {
  return JSON.stringify([
    lineup.formationId,
    lineup.starters.map((starter) => [starter.slotId, starter.playerId, starter.role]),
    lineup.bench,
    lineup.tactics,
    lineup.tacticalStyle ?? null,
    lineup.tacticalInstructions ?? null,
    lineup.matchPlan && lineup.matchPlan !== 'standard' ? lineup.matchPlan : null,
    lineup.backupTactics ?? null,
    lineup.matchPlanRules ?? null,
    lineup.setPiecePlan ?? null,
    lineup.setPieceRoutines ?? null,
    lineup.autoShout ? 1 : 0,
    Object.entries(lineup.customPositions ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    Object.entries(lineup.slotPositions ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    Object.entries(lineup.slotPreferences ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([slotId, pref]) => [slotId, Object.entries(pref ?? {}).filter(([, v]) => isPreferenceLevel(v)).sort(([a], [b]) => a.localeCompare(b))]),
    (lineup.presets ?? []).map((preset) => [preset.id, preset.name, preset.createdAt, lineupFingerprint({ ...preset.lineup })]),
  ])
}

bindFmTacticalPlanHandlers({
  isActiveScreen: () => ui.screen === 'lineup',
  isLocked: () => isOnlineMode() && lineupLockState(game).locked,
  getDraft: () => ui.lineupDraft ?? structuredClone(game.lineup),
  updateDraft: (mutator) => {
    const draft = ui.lineupDraft ?? structuredClone(game.lineup)
    mutator(draft)
    ui.lineupDraft = draft
    refreshLineup()
  },
  loadBackupToBoard: (backup) => {
    const draft = ui.lineupDraft ?? structuredClone(game.lineup)
    const next = applyBackupTacticToLineup(game.roster, draft, backup)
    ui.lineupDraft = next
    ui.lineupSlot = null
    announceLineup(`已将备选槽「${backup.name}（${backup.formationId}）」载入上方战术板，调整完可点该槽「从战术板覆写」存回，或直接保存为主战术。`)
  },
  announce: announceLineup,
})

bindSetPiecePageHandlers({
  isActiveScreen: () => ui.screen === 'lineup',
  isLocked: () => !!game.activeMatch || (isOnlineMode() && lineupLockState(game).locked),
  getDraft: () => ui.lineupDraft ?? structuredClone(game.lineup),
  getRoster: () => game.roster,
  updateDraft: (mutator) => {
    const draft = ui.lineupDraft ?? structuredClone(game.lineup)
    mutator(draft)
    ui.lineupDraft = draft
  },
  refresh: refreshLineup,
  announce: announceLineup,
})

function customSpotCount(lineup: Lineup): number {
  return new Set([
    ...Object.keys(lineup.customPositions ?? {}),
    ...Object.keys(lineup.slotPositions ?? {}),
  ]).size
}

function boardHeatControls(): string {
  const modes = [
    { value: 'auto', label: '个人热区', title: '选中或拖动球员时显示该球员的 13 分区位置热区' },
    { value: 'team', label: '全队覆盖', title: '显示当前 11 人对 13 个球场分区的覆盖密度与空当' },
    { value: 'off', label: '关闭热区', title: '显示球员和默契连线' },
  ]
  return `<div class="board-heat-modes" role="radiogroup" aria-label="球场热区视图">${modes.map(({ value, label, title }) => `
    <input type="radio" name="lineup-heat-mode" id="lineup-heat-${value}" value="${value}" data-heat-mode="${value}"${ui.lineupHeatMode === value ? ' checked' : ''}>
    <label for="lineup-heat-${value}" title="${title}">${label}</label>`).join('')}
  </div>`
}

/** 战术板热区图层：个人适配热区（选中/拖拽球员时）或全队 13 分区兵力覆盖热区。 */
function boardHeatLayer(draft: Lineup, formation: FormationDef, selectedId: string | null): string {
  const mode = ui.lineupHeatMode
  if (mode === 'off') {
    return boardZoneHeatmapSvg({}, { showGrid: true })
  }
  if (mode === 'team') {
    const score = Object.fromEntries(DETAILED_POSITIONS.map((p) => [p, 0])) as Record<DetailedPosition, number>
    const direct = Object.fromEntries(DETAILED_POSITIONS.map((p) => [p, 0])) as Record<DetailedPosition, number>
    for (const slot of formation.slots) {
      const starter = draft.starters.find((s) => s.slotId === slot.id)
      const player = playerOf(starter?.playerId)
      const effPos = effectiveSlotPosition(draft, slot)
      const prof = player ? detailedPositionValue(player, effPos) : 80
      const mult = positionMultiplier(prof)
      direct[effPos] += 1
      score[effPos] += 1.0 * mult
      if (effPos !== 'GK') {
        for (const adj of PITCH_ADJACENCY[effPos]) {
          const adjProf = player ? detailedPositionValue(player, adj) : 60
          score[adj] += 0.25 * (adjProf / 100)
        }
      }
    }
    const zones: Parameters<typeof boardZoneHeatmapSvg>[0] = {}
    for (const pos of DETAILED_POSITIONS) {
      const s = score[pos]
      const count = direct[pos]
      const intensity = s < 0.25 ? 0 : s < 0.7 ? 1 : s < 1.15 ? 2 : s < 1.65 ? 3 : 4
      const label = count > 0 ? `${pos} ×${count}` : s < 0.25 ? `${pos} 空` : pos
      zones[pos] = { intensity, tone: 'team', label, active: count > 0 }
    }
    return boardZoneHeatmapSvg(zones)
  }
  // auto 模式：选中了首发槽位时，在球场草皮上叠加该球员的个人 13 分区适配热区
  const slot = selectedId ? formation.slots.find((s) => s.id === selectedId) : undefined
  if (!slot) return boardZoneHeatmapSvg({}, { showGrid: true })
  const starter = draft.starters.find((s) => s.slotId === slot.id)
  const player = playerOf(starter?.playerId)
  const spot = slotPosition(draft, slot)
  const effPos = effectiveSlotPosition(draft, slot)
  const candidates = candidatePositionsAt(spot.x, spot.y, slot.position === 'GK')
  const zones: Parameters<typeof boardZoneHeatmapSvg>[0] = {}
  for (const pos of DETAILED_POSITIONS) {
    const val = player ? Math.round(detailedPositionValue(player, pos)) : 0
    const intensity = player ? proficiencyHeatTier(val) : 1
    zones[pos] = {
      intensity,
      tone: 'player',
      label: player ? `${pos} ${val}` : pos,
      active: pos === effPos,
      candidate: pos !== effPos && candidates.includes(pos),
    }
  }
  return boardZoneHeatmapSvg(zones)
}

/** 边界过渡带手动位置切换栏：选中处于相邻边界过渡带的槽位时显示一键切换胶囊。 */
function boundarySwitchBar(draft: Lineup, formation: FormationDef, selectedId: string | null, locked: boolean): string {
  if (!selectedId) return ''
  const slot = formation.slots.find((s) => s.id === selectedId)
  if (!slot || slot.position === 'GK') return ''
  const spot = slotPosition(draft, slot)
  const candidates = candidatePositionsAt(spot.x, spot.y, false)
  if (candidates.length <= 1) return ''
  const effPos = effectiveSlotPosition(draft, slot)
  const starter = draft.starters.find((s) => s.slotId === slot.id)
  const player = playerOf(starter?.playerId)
  const buttons = candidates.map((pos) => {
    const active = pos === effPos
    const prof = player ? Math.round(detailedPositionValue(player, pos)) : null
    return `<button type="button" class="boundary-chip ${pitchPositionClass(pos)}-chip${active ? ' active' : ''}" data-slot-pitch-pos="${esc(slot.id)}" data-pitch-pos="${pos}" ${locked ? 'disabled' : ''}>
      <span class="pos pos-code ${pitchPositionClass(pos)}">${pos}</span>
      <span>${DETAILED_POSITION_LABELS[pos]}</span>
      ${prof !== null ? `<small class="num-text">${prof}</small>` : ''}
    </button>`
  }).join('')
  return `<div class="boundary-bar" role="group" aria-label="边界位置手动切换">
    <span class="boundary-title">边界切换${player ? ` · ${esc(shortName(player.name))}` : ''}</span>
    <div class="boundary-chips">${buttons}</div>
  </div>`
}

/**
 * 首发槽位个人行动偏好 5 档滑块面板（选中任意首发圆点展开；未选中时汇总已自定义槽位）。
 * 职责决定默认档位与可调项（同位置组 5 项通用 + 1–2 项职责专属），滑块从职责默认档位起调。
 */
function slotPreferencePanel(draft: Lineup, formation: FormationDef, selectedId: string | null, locked: boolean): string {
  const slot = selectedId ? formation.slots.find((s) => s.id === selectedId) : undefined
  if (!slot) {
    const customized = formation.slots.flatMap((s) => {
      const pref = draft.slotPreferences?.[s.id]
      const starter = draft.starters.find((item) => item.slotId === s.id)
      const count = countCustomPreferences(pref, s.position === 'GK', starter?.role)
      if (!count) return []
      const effPos = effectiveSlotPosition(draft, s)
      const player = playerOf(starter?.playerId)
      const summary = summarizeSlotPreferences(pref, s.position === 'GK', starter?.role)
      return [{ slot: s, effPos, player, summary }]
    })
    if (!customized.length) return ''
    return `<div class="pref-summary-bar" role="region" aria-label="已配置的个人行动偏好">
      <span class="pref-summary-title">行动偏好</span>
      <div class="pref-summary-chips">${customized.map(({ slot: s, effPos, player, summary }) => `<button type="button" class="pref-summary-chip" data-action="lineup-slot" data-slot="${esc(s.id)}" title="${esc(summary)}">${pitchCodeBadge(effPos)}<span>${esc(player ? shortName(player.name) : DETAILED_POSITION_LABELS[effPos])}</span></button>`).join('')}</div>
    </div>`
  }
  const isGk = slot.position === 'GK'
  const effPos = effectiveSlotPosition(draft, slot)
  const starter = draft.starters.find((item) => item.slotId === slot.id)
  const role = starter?.role
  const roleLabel = role ? ROLES[role]?.label ?? '' : ''
  const player = playerOf(starter?.playerId)
  const slotPref = draft.slotPreferences?.[slot.id]
  const count = countCustomPreferences(slotPref, isGk, role)
  const activePreset = matchingPreferencePresetId(slotPref, isGk, role)
  const presets = preferencePresetsFor(isGk, role)
  const commonKeys = role ? roleCommonPreferenceKeys(role, isGk) : preferenceKeysFor(isGk)
  const signatureKeys = role ? roleSignaturePreferenceKeys(role) : []
  const limitReason = role ? ROLE_LIMIT_REASONS[role] : undefined
  const levelTone = (level: PreferenceLevel) => (level > 0 ? 'pos' : level < 0 ? 'neg' : 'mid')
  const row = (key: PreferenceKey, signature: boolean) => {
    const meta = PREFERENCE_META[key]
    const label = preferenceLabel(key, role)
    const val = role ? effectivePreferenceValue(role, slotPref, key) : preferenceValue(slotPref, key)
    const def = role ? roleDefaultPreference(role, key) : 0
    const { min, max } = preferenceLimits(role, key)
    const limited = min > -2 || max < 2
    const changed = val !== def
    const valText = preferenceLevelLabel(key, val)
    return `<div class="pref-row${signature ? ' pref-row-signature' : ''}${changed ? ' pref-row-changed' : ''}">
      <div class="pref-row-head">
        <span class="pref-name has-tip" ${tipAttrs(label, meta.desc)}>${esc(label)}</span>
        <span class="pref-val pref-val-${levelTone(val)}">${esc(valText)}${val !== 0 ? ` (${val > 0 ? `+${val}` : val})` : ''}${changed ? '' : '<i class="pref-default-mark">职责默认</i>'}${limited ? '<i class="pref-limit-mark" title="受职责限制">🔒</i>' : ''}</span>
      </div>
      <div class="pref-slider-wrap">
        <span class="pref-end">${esc(meta.lowLabel)}</span>
        <input type="range" class="pref-slider" min="${min}" max="${max}" step="1" value="${val}" data-slot-pref-slot="${esc(slot.id)}" data-slot-pref-key="${key}" aria-label="${esc(label)}" ${locked ? 'disabled' : ''}>
        <span class="pref-end right">${esc(meta.highLabel)}</span>
      </div>
    </div>`
  }
  const rows = commonKeys.map((key) => row(key, false)).join('')
  const signatureRows = signatureKeys.map((key) => row(key, true)).join('')
  return `<section class="pref-panel" aria-label="槽位行动偏好设置">
    <div class="pref-head">
      <div class="pref-title">
        ${pitchCodeBadge(effPos)}
        <b>${esc(DETAILED_POSITION_LABELS[effPos])}${player ? ` · ${esc(shortName(player.name))}` : ''}</b>
        ${roleLabel ? `<span class="tag">${esc(roleLabel)}</span>` : ''}
        <span class="tag ${count > 0 ? 'gold' : ''}">${count > 0 ? `已调 ${count} 项` : '职责默认'}</span>
      </div>
      ${count > 0 ? `<button type="button" class="btn small ghost" data-slot-pref-reset="${esc(slot.id)}" ${locked ? 'disabled' : ''}>恢复职责默认</button>` : ''}
    </div>
    <div class="pref-presets" role="group" aria-label="快捷行动偏好模板">${presets.map((preset) => `<button type="button" class="pref-preset-btn${activePreset === preset.id ? ' active' : ''}" data-slot-pref-slot="${esc(slot.id)}" data-slot-pref-preset="${preset.id}" title="${esc(preset.desc)}" ${locked ? 'disabled' : ''}>${esc(preset.label)}</button>`).join('')}</div>
    <div class="pref-rows">${rows}</div>
    ${signatureRows ? `<div class="pref-signature-head"><span class="tag gold">职责专属</span><span class="muted">只有「${esc(roleLabel)}」才有的行动</span></div><div class="pref-rows pref-rows-signature">${signatureRows}</div>` : ''}
    ${limitReason ? `<p class="hint flat pref-limit-hint">🔒 ${esc(limitReason)}</p>` : ''}
    <p class="hint flat">不动滑块就按职责默认习惯踢；滑块从职责默认档位起调。绑定在此阵型槽位（换人时替补自动继承，随战术预设保存）；仅调整场上决策优先级，不改动基础成功率。</p>
  </section>`
}

function styleImprintQuickPanel(draft: Lineup, formation: FormationDef, selectedId: string | null, locked: boolean): string {
  if (!selectedId || game.season.index < STYLE_IMPRINT_SEASON) return ''
  const bench = benchIndexOf(selectedId)
  const starter = draft.starters.find((item) => item.slotId === selectedId)
  const player = bench >= 0 ? playerOf(draft.bench[bench]) : playerOf(starter?.playerId)
  if (!player || isYouthTrainee(player)) return ''
  return `<section class="pref-panel style-imprint-quick">${renderStyleImprintPicker(player, locked)}</section>`
}

function chemistryLines(draft: Lineup, formation: FormationDef): string {
  const players = draft.starters.flatMap(starter => {
    const slot = formation.slots.find(s => s.id === starter.slotId)
    return slot && playerOf(starter.playerId) ? [{ id: starter.playerId, ...slotPosition(draft, slot) }] : []
  })
  const starterIds = players.map(p => p.id)
  const now = serverNow()
  const links = selectChemistryLinks(game.chemistry, players, now, game.season.gameDayMs)
  if (!links.length) return ''
  return `<svg class="chemistry-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="主要队友默契">${links.map(({ a, b, value, minutes }) => {
    const start = boardSpot(a.x, a.y)
    const end = boardSpot(b.x, b.y)
    const points = `x1="${start.left}" y1="${start.top}" x2="${end.left}" y2="${end.top}"`
    const tier = chemistryTierLabel(value)
    const title = `${playerOf(a.id)!.name} ↔ ${playerOf(b.id)!.name}${tier ? ` · ${tier}` : ''}`
    const avgA = playerTeamChemistryAverage(game.chemistry, a.id, starterIds, now, game.season.gameDayMs)
    const avgB = playerTeamChemistryAverage(game.chemistry, b.id, starterIds, now, game.season.gameDayMs)
    const body = `默契 ${value.toFixed(1)} / 100；共同上场 ${Math.round(minutes)} 分钟。双人传球配合评分最多 +${(CHEMISTRY_PASS_MAX_BONUS * value / 100).toFixed(1)}（传中 85%、长传 60%）；全队在场平均默契可带来最高 +${(CHEMISTRY_ATTR_MAX_BONUS * 100).toFixed(0)}% 实时有效属性（当前 ${playerOf(a.id)!.name} +${(CHEMISTRY_ATTR_MAX_BONUS * avgA).toFixed(1)}% / ${playerOf(b.id)!.name} +${(CHEMISTRY_ATTR_MAX_BONUS * avgB).toFixed(1)}%，可超出 2000 常规上限）。超过 21 天未合作会移除。`
    return `<g class="chemistry-link" data-key="${esc(chemistryKey(a.id, b.id))}" data-a="${esc(a.id)}" data-b="${esc(b.id)}" role="img" ${tipAttrs(title, body)}><line class="chemistry-stroke" ${points} opacity="${0.35 + value / 180}" /><line class="chemistry-hit" ${points} /></g>`
  }).join('')}</svg>`
}

export function renderLineup(): string {
  const draft = ui.lineupDraft ?? structuredClone(game.lineup)
  // 自动填充/换阵型会把预设和位置弄丢：从存档里接回来（位置仅限同阵型）。
  if (draft.formationId === game.lineup.formationId && !draft.customPositions && game.lineup.customPositions) {
    draft.customPositions = structuredClone(game.lineup.customPositions)
  }
  if (draft.formationId === game.lineup.formationId && !draft.slotPositions && game.lineup.slotPositions) {
    draft.slotPositions = { ...game.lineup.slotPositions }
  }
  if (draft.formationId === game.lineup.formationId && !draft.slotPreferences && game.lineup.slotPreferences) {
    draft.slotPreferences = structuredClone(game.lineup.slotPreferences)
  }
  if (!draft.presets && game.lineup.presets) draft.presets = structuredClone(game.lineup.presets)
  ensureSetPieceRoutines(draft)
  ui.lineupDraft = draft
  const formation = FORMATIONS[draft.formationId]
  const selectedId = validSelection(formation)
  const customSpots = customSpotCount(draft)
  const look = clubLook(PLAYER_TEAM_ID)
  const baseline = structuredClone(game.lineup)
  ensureSetPieceRoutines(baseline)
  const dirty = lineupFingerprint(draft) !== lineupFingerprint(baseline) || JSON.stringify(ui.autoSubsDraft ?? emptyAutoSubs()) !== JSON.stringify(game.autoSubs ?? emptyAutoSubs())
  const lock = lineupLockState(game)
  const onlineLock = isOnlineMode() && lock.locked
  const lockMinutes = Math.max(0, Math.ceil((lock.lockAt - Date.now()) / 60_000))
  const lockBanner = isOnlineMode()
    ? (onlineLock
      ? `<div class="banner warn">${icon('lock', 16)}<b>本轮阵容已锁定</b><span>开赛前 ${LINEUP_LOCK_MS / 60_000} 分钟起不能修改首发、替补、职责、战术和自动换人；服务器用锁定时的阵容、球员属性与状态快照提前排队计算，开赛时公布结果；之后的培养和装备调整只影响后续比赛。</span></div>`
      : `<div class="banner muted">${icon('clock', 16)}<b>距阵容锁定 ${lockMinutes} 分钟</b><span>开赛前 ${LINEUP_LOCK_MS / 60_000} 分钟会锁定本轮阵容，请提前保存。</span></div>`)
    : ''
  const subTabs = `<div class="tactic-subtabs" role="tablist" aria-label="战术二级导航"><button type="button" role="tab" aria-selected="${ui.lineupTab !== 'set-piece'}" class="btn small ${ui.lineupTab !== 'set-piece' ? 'primary' : 'ghost'}" data-action="lineup-tab" data-tab="squad">阵容与战术</button><button type="button" role="tab" aria-selected="${ui.lineupTab === 'set-piece'}" class="btn small ${ui.lineupTab === 'set-piece' ? 'primary' : 'ghost'}" data-action="lineup-tab" data-tab="set-piece">定位球</button></div>`
  if (ui.lineupTab === 'set-piece') {
    return `
      ${pageHead({
        title: `战术 · 定位球 ${dirty ? '<span class="tag gold head-tag">未保存</span>' : ''}`,
        sub: contextLine(),
        actions: `<button class="btn ghost" data-action="lineup-reset" ${!dirty || onlineLock || !!game.activeMatch ? 'disabled' : ''}>撤销修改</button><button class="btn primary" data-action="lineup-save" ${onlineLock || !!game.activeMatch ? 'disabled' : ''}>${icon('check', 14)}保存战术</button>`,
      })}
      ${subTabs}
      ${lockBanner}
      ${renderSetPiecePage({ draft, roster: game.roster, disabled: onlineLock || !!game.activeMatch })}
    `
  }
  return `
    ${pageHead({
      title: `战术 ${dirty ? '<span class="tag gold head-tag">未保存</span>' : ''}`,
      sub: contextLine(),
      actions: `<button type="button" class="btn ghost" data-action="chat-share-lineup" title="把已保存的首发十一人晒到全服聊天">${icon('chat', 13)}晒首发</button><button type="button" class="btn ghost" data-action="chat-share-tactics" title="把已保存的战术方案分享到全服聊天（其他教练可一键导入）">${icon('tactics', 13)}晒战术</button><select id="lineup-auto-mode" class="auto-mode" aria-label="自动填充方式" ${onlineLock ? 'disabled' : ''}><option value="best" ${ui.lineupAutoMode === 'best' ? 'selected' : ''}>最强阵容（CA·熟练度）</option><option value="half" ${ui.lineupAutoMode === 'half' ? 'selected' : ''}>部分轮换（体能优先）</option><option value="full" ${ui.lineupAutoMode === 'full' ? 'selected' : ''}>全部轮换（体能优先）</option></select><button class="btn" data-action="lineup-auto" ${onlineLock ? 'disabled' : ''}>自动填充</button><button class="btn primary" data-action="lineup-save" ${onlineLock ? 'disabled' : ''}>${icon('check', 14)}保存阵容</button>`,
    })}
    ${subTabs}
    ${renderAutoSubDelegationBar(ui.autoSubsDraft ?? game.autoSubs ?? emptyAutoSubs(), onlineLock)}
    ${lockBanner}
    <div class="tactics">
      <div class="tac-main">
        <section class="panel">
          ${tacticsBar(draft, formation)}
          ${tacticalStyleBar(draft, onlineLock)}
          ${matchPlanBar(draft, onlineLock)}
          <div class="tac-body">
            <aside class="tac-plan">${planColumn(draft, formation, onlineLock)}</aside>
            <div class="tac-pitch">
              <div class="tac-board">
                ${boardHeatControls()}
                <div class="board heat-${ui.lineupHeatMode}">${boardKitSymbols(look.color)}${boardMarkings()}${boardHeatLayer(draft, formation, selectedId)}${chemistryLines(draft, formation)}${formation.slots.map((slot) => slotCard(slot, draft, formation, selectedId, look.color)).join('')}</div>
              </div>
              ${boundarySwitchBar(draft, formation, selectedId, onlineLock)}
              ${slotPreferencePanel(draft, formation, selectedId, onlineLock)}
              ${styleImprintQuickPanel(draft, formation, selectedId, onlineLock || !!game.activeMatch)}
              ${customSpots ? `<div class="pos-bar"><button class="btn small ghost" data-pos-reset>还原默认位置（${customSpots}）</button></div>` : ''}
              <p class="hint flat">拖动球衣可按实况 13 个球场分区自由调位（松手保存）；处于区域边界过渡带时，选中球员即可在上方一键手动切换相邻位置。</p>
              <p class="hint flat">球衣胸前是球衣号码，下方胶囊是有效评分；橙色描边表示熟练度低、受伤或停赛。虚线为主要默契搭档，悬停或点按查看详情。</p>
            </div>
            <aside class="tac-bench">
              <h3>替补 <small>${draft.bench.length} / ${BENCH_SLOTS}</small></h3>
              ${Array.from({ length: BENCH_SLOTS }, (_, index) => benchCard(index, draft, formation, selectedId, look.color)).join('')}
              <p class="hint flat">比赛中最多换 ${MAX_SUBS} 次。</p>
            </aside>
          </div>
          ${notesSection(draft)}
        </section>
        ${renderFmTacticalPlanPanel({ draft, roster: game.roster, disabled: onlineLock })}
        ${renderSetPieceSummary({ draft, disabled: onlineLock })}
      </div>
      <div class="tac-side">
        ${presetsPanel(draft)}
        ${panel('球员', `${pickingBanner(selectedId, formation, draft)}${squadTable(draft, formation, selectedId)}`, { flush: true, aside: heatLegend('表现分', RATING_STOPS) })}
        ${autoSubPanel(draft, onlineLock)}
      </div>
    </div>
  `
}
