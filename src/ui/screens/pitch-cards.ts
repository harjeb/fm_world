import '../pitch-cards.css'
import type { SkillBookId } from '../../game/types.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import {
  COACH_STYLE_LABELS,
  COLLECTIBLE_PITCH_CARDS,
  currentPitchCardTier,
  effectiveCardCost,
  goalLineDefense,
  isPitchCardBookUnlocked,
  isT1NoShot,
  MASTER_GHOST_SNAPSHOTS,
  nextZoneTowardGoal,
  pickBestShooter,
  PITCH_CARDS,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_DUPLICATE_FALLBACK_POINTS,
  PITCH_CARDS_MAX_BOARD_PLAYERS,
  PITCH_CARDS_MAX_COPIES_LEGEND,
  PITCH_CARDS_MAX_COPIES_NORMAL,
  PITCH_CARDS_MAX_ZONE_PLAYERS,
  PITCH_CARDS_MIN_SEASON,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_TIERS,
  pitchCardRankLabel,
  STARTER_PITCH_CARD_DECKS,
  totalBoardOutfield,
  zoneAtkPower,
  zoneDefPower,
  zoneLabelForPlayer,
  type PitchCardCoachStyle,
  type PitchCardId,
  type PitchCardLadderState,
  type PitchCardMatchState,
  type PitchCardMove,
  type PitchCardType,
  type PitchCardZone,
} from '../../game/events/pitch-cards/index.ts'
import {
  applySeasonEventAction,
  ensurePitchCards,
  featuredEventForSeason,
  type SeasonEventActionBody,
} from '../../game/events/season-events.ts'
import { isOnlineMode, seasonEventActionOnline, serverNow } from '../../online.ts'
import { bookTitle, panel, tag } from '../components.ts'
import { esc } from '../format.ts'
import { game, ui } from '../state.ts'

export type PitchCardsTab = 'play' | 'deck' | 'rewards'

export const pitchCardsUi: {
  tab: PitchCardsTab
  selectedHandIndex: number | null
  subPendingZone: PitchCardZone | null
  discardMode: boolean
  deckFilter: 'all' | PitchCardType
  deckDraft: PitchCardId[] | null
  deckNameDraft: string | null
  coachStyleDraft: PitchCardCoachStyle | null
  practiceOpponentId: string
} = {
  tab: 'play',
  selectedHandIndex: null,
  subPendingZone: null,
  discardMode: false,
  deckFilter: 'all',
  deckDraft: null,
  deckNameDraft: null,
  coachStyleDraft: null,
  practiceOpponentId: '',
}

function resetPlaySelection(): void {
  pitchCardsUi.selectedHandIndex = null
  pitchCardsUi.subPendingZone = null
  pitchCardsUi.discardMode = false
}

function ensureDeckDraft(ladder: PitchCardLadderState): {
  cards: PitchCardId[]
  deckName: string
  coachStyle: PitchCardCoachStyle
} {
  if (!pitchCardsUi.deckDraft) pitchCardsUi.deckDraft = [...ladder.deck]
  if (pitchCardsUi.deckNameDraft === null) pitchCardsUi.deckNameDraft = ladder.deckName
  if (!pitchCardsUi.coachStyleDraft) pitchCardsUi.coachStyleDraft = ladder.coachStyle
  return {
    cards: pitchCardsUi.deckDraft,
    deckName: pitchCardsUi.deckNameDraft,
    coachStyle: pitchCardsUi.coachStyleDraft,
  }
}

function formatCoinsWan(coins: number): string {
  return `${Math.round(coins / 10_000)} 万`
}

function renderCardTypeBadge(type: PitchCardType, pos?: string): string {
  if (type === 'player') return `球员 · ${pos ?? ''}`
  if (type === 'action') return '赛场动作'
  if (type === 'trap') return '预置反制'
  return '教练喊话'
}

function renderActiveMatchBoard(match: PitchCardMatchState): string {
  const me = match.sides[0]
  const opp = match.sides[1]
  const myTurn = !match.ended && match.activeSide === 0
  const selectedCard =
    pitchCardsUi.selectedHandIndex !== null && me.hand[pitchCardsUi.selectedHandIndex]
      ? PITCH_CARDS[me.hand[pitchCardsUi.selectedHandIndex]]
      : null
  const selectingOutfield = Boolean(selectedCard && selectedCard.type === 'player' && selectedCard.pos !== 'GK')

  const meGk = PITCH_CARDS[me.gkId]
  const oppGk = PITCH_CARDS[opp.gkId]
  const meGoalDef = goalLineDefense(match, me, opp, [])
  const oppGoalDef = goalLineDefense(match, opp, me, [])

  const canBaseAdv =
    myTurn &&
    me.ap >= 1 &&
    !me.usedBaseAdv &&
    match.ballOwner === 0 &&
    match.ballZone !== 2 &&
    me.zones[match.ballZone].length > 0 &&
    !(isT1NoShot(match, 0) && nextZoneTowardGoal(0, match.ballZone) === 2)
  const canBaseShot =
    myTurn &&
    me.ap >= 1 &&
    !me.usedBaseShot &&
    match.ballOwner === 0 &&
    match.ballZone === 2 &&
    me.zones[2].length > 0 &&
    !isT1NoShot(match, 0)
  const canBaseSteal =
    myTurn && me.ap >= 1 && !me.usedBaseSteal && match.ballOwner === 1 && me.zones[match.ballZone].length > 0

  let baseShotText = '基础射门 (1 AP)'
  if (match.ballOwner === 0 && match.ballZone === 2 && me.zones[2].length > 0) {
    const sh = pickBestShooter(me, 2, [])!
    const shDef = PITCH_CARDS[sh.cardId]
    const pwr =
      (shDef.shoot ?? 1) +
      me.turnShotBonus +
      me.singleShotBonus +
      (match.rebound && shDef.tags?.includes('rebound_2') ? 2 : 0)
    baseShotText = `基础射门 1AP (威力${pwr} vs 防线${oppGoalDef})`
  }
  const baseAdvText =
    match.ballOwner === 0 && match.ballZone !== 2
      ? `基础推进 1AP (攻${zoneAtkPower(match, me, match.ballZone)} vs 防${zoneDefPower(match, opp, match.ballZone, me)})`
      : '基础推进 (1 AP)'
  const baseStealText =
    match.ballOwner === 1 && me.zones[match.ballZone].length > 0
      ? `基础逼抢 1AP (防${zoneDefPower(match, me, match.ballZone, opp) + (me.zones[match.ballZone].some((b) => PITCH_CARDS[b.cardId].tags?.includes('steal_1')) ? 1 : 0)} vs 攻${zoneAtkPower(match, opp, match.ballZone)})`
      : '基础逼抢 (1 AP)'

  const promptText = match.ended
    ? match.winner === 0
      ? `终场胜利！最终比分 ${me.score}:${opp.score}（共 ${match.round} 回合），可返回大厅再开一局。`
      : `遗憾落败（${me.score}:${opp.score}，共 ${match.round} 回合），调整卡组再来挑战！`
    : pitchCardsUi.discardMode
      ? '弃牌调息模式：点击任意 1 张手牌弃置，立刻获得 +1 AP。'
      : pitchCardsUi.subPendingZone !== null
        ? '区域或全场已满 5 人：请点击球场上带黄框的己方球员将其换下。'
        : selectingOutfield
          ? `请点击【己方后场 / 中场 / 敌方后场】部署 ${selectedCard!.name}。`
          : isT1NoShot(match, 0)
            ? '先手第 1 回合（2 AP）：可铺人或喊话，本回合暂禁攻入禁区射门。'
            : match.ballOwner === 0
              ? `我方在【${zoneLabelForPlayer(match.ballZone)}】控球：推进至敌方后场（或中场重炮）即可起脚破门。`
              : `对手在【${zoneLabelForPlayer(match.ballZone)}】控球：可抢断夺权，或在后场补后卫、暗置预置反制卡。`

  const renderZoneSide = (side: 0 | 1, z: PitchCardZone): string => {
    const ps = match.sides[side]
    const other = match.sides[side === 0 ? 1 : 0]
    const list = ps.zones[z]
    if (!list.length) {
      return `<div class="muted" style="font-size:11px;text-align:center;padding:12px 0;opacity:.45">${side === 0 ? '我方空位' : '对手空位'}</div>`
    }
    return list
      .map((bp) => {
        const d = PITCH_CARDS[bp.cardId]
        const stripped = other.strippedUid === bp.uid
        const canSub =
          side === 0 &&
          pitchCardsUi.subPendingZone !== null &&
          (me.zones[pitchCardsUi.subPendingZone].length >= PITCH_CARDS_MAX_ZONE_PLAYERS ? z === pitchCardsUi.subPendingZone : true)
        const dots = Array.from(
          { length: bp.maxStamina },
          (_, i) => `<span class="pc-stam-dot ${i < bp.stamina ? '' : 'is-empty'}"></span>`,
        ).join('')
        return `<div class="pc-unit ${side === 1 ? 'is-opp' : ''} ${stripped ? 'is-stripped' : ''} ${canSub ? 'is-sub-target' : ''}" ${
          canSub ? `data-action="pc-sub-victim" data-zone="${z}" data-uid="${bp.uid}"` : ''
        }>
          <div class="pc-unit-top">
            <span>${esc(d.name)}${bp.yellowCard ? '<span class="pc-yellow" title="黄牌"></span>' : ''}</span>
            <span class="pc-stam-dots" title="体能 ${bp.stamina}/${bp.maxStamina}">${dots}</span>
          </div>
          <div class="muted" style="font-size:10px">攻<b>${d.atk ?? 0}</b> 防<b>${stripped ? 0 : (d.def ?? 0)}</b> 射<b>${d.shoot ?? 0}</b>${
            d.blockBonus ? ` 协<b>+${d.blockBonus}</b>` : ''
          }</div>
        </div>`
      })
      .join('')
  }

  const zonesHtml = ([0, 1, 2] as PitchCardZone[])
    .map((z) => {
      const hasBall = match.ballZone === z
      const selectable = myTurn && selectingOutfield && pitchCardsUi.subPendingZone === null
      const stripClass = hasBall ? (match.ballOwner === 0 ? 'is-me' : 'is-opp') : ''
      const stripText = hasBall
        ? `⚽ ${match.ballOwner === 0 ? '我方持球' : '对手持球'}${match.rebound ? ' · 二点球!' : ''}`
        : '—'
      return `<div class="pc-zone ${hasBall ? 'has-ball' : ''} ${selectable ? 'is-selectable' : ''}" ${
        selectable ? `data-action="pc-deploy-zone" data-zone="${z}"` : ''
      }>
        <div class="pc-zone-head">
          <b>${zoneLabelForPlayer(z)}</b>
          <span>我${zoneAtkPower(match, me, z)}/${zoneDefPower(match, me, z, opp)} · 敌${zoneAtkPower(match, opp, z)}/${zoneDefPower(match, opp, z, me)}</span>
        </div>
        <div class="pc-zone-side">${renderZoneSide(1, z)}</div>
        <div class="pc-ball-strip ${stripClass}">${stripText}</div>
        <div class="pc-zone-side">${renderZoneSide(0, z)}</div>
      </div>`
    })
    .join('')

  const meBuffs: string[] = []
  if (me.turnAtkBonus) meBuffs.push(`攻+${me.turnAtkBonus}`)
  if (me.turnShotBonus) meBuffs.push(`射+${me.turnShotBonus}`)
  if (me.singleShotBonus) meBuffs.push(`下脚射+${me.singleShotBonus}`)
  if (me.actionDiscount) meBuffs.push(`下张动作费-${me.actionDiscount}`)
  if (me.focusUntilRound >= match.round) meBuffs.push('门线+2')

  const handHtml = me.hand
    .map((id, idx) => {
      const c = PITCH_CARDS[id]
      const cost = effectiveCardCost(me, opp, c)
      const discounted = cost < c.cost
      const stats =
        c.type === 'player'
          ? c.pos === 'GK'
            ? `<div style="font-size:10px;opacity:.9">扑救 <b>${c.save}</b></div>`
            : `<div style="font-size:10px;opacity:.9">攻<b>${c.atk}</b> 防<b>${c.def}</b> 射<b>${c.shoot}</b> 体<b>${c.stamina}</b>${
                c.blockBonus ? ` 协<b>+${c.blockBonus}</b>` : ''
              }</div>`
          : ''
      return `<button class="pc-hand-card type-${c.type} ${pitchCardsUi.selectedHandIndex === idx ? 'is-selected' : ''}" data-action="pc-card-click" data-index="${idx}" ${
        !myTurn ? 'disabled' : ''
      }>
        <div>
          <div class="row-between" style="gap:4px">
            <b style="font-size:12px">${esc(c.name)}</b>
            <span class="pc-cost-badge ${discounted ? 'is-discount' : ''}">${cost}</span>
          </div>
          <div class="muted" style="font-size:10px;margin:2px 0">${renderCardTypeBadge(c.type, c.pos)}</div>
          ${stats}
        </div>
        <div style="font-size:11px;line-height:1.3;color:#d1fae5">${esc(c.desc)}</div>
      </button>`
    })
    .join('')

  const lastGoal = match.lastGoalEvent
  const goalBanner = lastGoal
    ? `<div class="pc-goal-banner">
        <span>[PIXEL GOAL] ${lastGoal.scorerSide === 0 ? '我方破门!!' : '对手进球!'} · ${esc(lastGoal.scorerName)}（威力 ${lastGoal.power} &gt; 防线 ${lastGoal.defense}）</span>
        <span>比分 ${lastGoal.scoreHome} : ${lastGoal.scoreAway}</span>
      </div>`
    : ''

  return `
    <div class="pc-board-layout">
      <div class="pc-board-main">
        <div class="pc-status-row is-opp">
          <div class="pc-chips">
            <b>🤖 ${esc(opp.ownerName)} · ${esc(opp.deckName)}</b>
            ${tag(COACH_STYLE_LABELS[opp.coachStyle], '')}
            <span class="pc-chip">比分 <b>${me.score} : ${opp.score}</b></span>
            <span class="pc-chip">第 <b>${match.round}</b> 回合</span>
            <span class="pc-chip">手牌 <b>${opp.hand.length}</b> · 牌库 <b>${opp.deck.length}</b></span>
          </div>
          <div class="pc-chips">
            ${opp.focusUntilRound >= match.round ? tag('保持专注 +2防线', 'warn') : ''}
            ${opp.trapId ? '<span class="pc-trap-pill">预置反制 ×1（暗置）</span>' : ''}
          </div>
        </div>

        ${goalBanner}

        <div class="pc-pitch">
          <div class="pc-goal-box">
            <small class="muted">己方球门</small>
            <div class="pc-gk-card">
              <div style="font-size:11px;font-weight:700">${esc(meGk.name)}</div>
              <div class="pc-gk-save">扑救 ${meGk.save}</div>
              <div class="muted" style="font-size:10px">${esc(meGk.desc)}</div>
            </div>
            <div class="pc-chip">总防线 <b>${meGoalDef}</b></div>
          </div>

          ${zonesHtml}

          <div class="pc-goal-box">
            <small class="muted">敌方球门</small>
            <div class="pc-gk-card is-opp">
              <div style="font-size:11px;font-weight:700">${esc(oppGk.name)}</div>
              <div class="pc-gk-save">扑救 ${oppGk.save}</div>
              <div class="muted" style="font-size:10px">${esc(oppGk.desc)}</div>
            </div>
            <div class="pc-chip">总防线 <b>${oppGoalDef}</b></div>
          </div>
        </div>

        <div class="pc-prompt">
          <span>${esc(promptText)}</span>
          ${
            pitchCardsUi.selectedHandIndex !== null || pitchCardsUi.discardMode || pitchCardsUi.subPendingZone !== null
              ? '<button class="btn small" data-action="pc-cancel-select">取消选择</button>'
              : ''
          }
        </div>

        <div class="pc-status-row is-me">
          <div class="pc-chips">
            <b>🧑‍💼 ${esc(me.ownerName)} · ${esc(me.deckName)}</b>
            <span class="pc-chip">AP <b>${me.ap}/${me.maxAp}</b></span>
            <span class="pc-chip">牌库 <b>${me.deck.length}</b> · 弃牌 <b>${me.discard.length}</b></span>
            <span class="pc-chip">外场 <b>${totalBoardOutfield(me)}/${PITCH_CARDS_MAX_BOARD_PLAYERS}</b></span>
          </div>
          <div class="pc-chips">
            ${meBuffs.length ? tag(meBuffs.join(' · '), 'good') : ''}
            ${me.trapId ? `<span class="pc-trap-pill">${esc(PITCH_CARDS[me.trapId].name)}</span>` : ''}
          </div>
        </div>

        <div class="pc-cmd-bar">
          <div class="pc-chips">
            <button class="btn small" data-action="pc-base-advance" ${!canBaseAdv ? 'disabled' : ''}>${esc(baseAdvText)}</button>
            <button class="btn small" data-action="pc-base-shot" ${!canBaseShot ? 'disabled' : ''}>${esc(baseShotText)}</button>
            <button class="btn small" data-action="pc-base-steal" ${!canBaseSteal ? 'disabled' : ''}>${esc(baseStealText)}</button>
            <button class="btn small ${pitchCardsUi.discardMode ? 'primary' : ''}" data-action="pc-toggle-discard" ${
              !myTurn || me.usedDiscardAp || !me.hand.length ? 'disabled' : ''
            }>弃牌调息 (+1 AP)</button>
            ${
              me.coinAvailable
                ? `<button class="btn small" data-action="pc-use-coin" ${!myTurn ? 'disabled' : ''}>中圈抢开 (+1 AP)</button>`
                : ''
            }
          </div>
          <div class="pc-chips">
            ${
              match.ended
                ? `<button class="btn primary" data-action="pc-start-match" data-mode="${match.mode}">再来一局</button>`
                : `<button class="btn small" data-action="pc-forfeit">认输</button>
                   <button class="btn primary" data-action="pc-end-turn" ${!myTurn ? 'disabled' : ''}>结束回合</button>`
            }
          </div>
        </div>

        <div>
          <div class="row-between" style="margin-bottom:4px">
            <small class="muted">我方手牌（${me.hand.length}/7 · 每回合抽 2 张）</small>
            <small class="muted">先入 3 球胜 ｜ 牌库耗尽且手牌打光判负</small>
          </div>
          <div class="pc-hand-grid">${handHtml || '<span class="muted">当前无手牌</span>'}</div>
        </div>
      </div>

      <aside class="pc-log-box">
        <b>实战战报</b>
        ${match.logs
          .slice(0, 35)
          .map((l) => `<div class="pc-log-row kind-${l.kind}">[R${l.round}] ${esc(l.text)}</div>`)
          .join('')}
      </aside>
    </div>
  `
}

function renderLobby(ladder: PitchCardLadderState, isRankedOpen: boolean): string {
  const tier = currentPitchCardTier(ladder)
  const defTotal = ladder.defenseReport.wins + ladder.defenseReport.losses
  const defRate = defTotal > 0 ? `${Math.round((ladder.defenseReport.wins / defTotal) * 100)}%` : '暂无防守记录'
  const summary = ladder.lastSummary
  const summaryHtml = summary
    ? `<div class="pc-prompt" style="margin-bottom:10px">
        <span>上局${summary.mode === 'ranked' ? '天梯' : '练习'}：<b>${summary.won ? '胜利' : '落败'}</b>（${summary.scoreMe}:${summary.scoreOpp} · ${summary.rounds} 回合）vs ${esc(summary.opponentName)}【${esc(summary.opponentDeckName)}】${
          summary.mode === 'ranked' ? ` · 积分 ${summary.mmrDelta >= 0 ? '+' : ''}${summary.mmrDelta}` : ''
        }</span>
      </div>`
    : ''

  return `
    ${summaryHtml}
    ${panel(
      '异步幽灵天梯大厅',
      `<div class="pad">
        <div class="pc-chips" style="margin-bottom:12px">
          ${tag(`当前段位 · ${pitchCardRankLabel(ladder.mmr)}`, 'gold')}
          <span class="pc-chip">天梯分 <b>${ladder.mmr}</b>（最高 ${ladder.peakMmr}）</span>
          <span class="pc-chip">战绩 <b>${ladder.wins}胜 ${ladder.losses}负</b></span>
          <span class="pc-chip">评级 <b>${tier ?? '未定级'}</b></span>
          <span class="pc-chip">防守捷报 <b>${ladder.defenseReport.wins} 胜 / ${defTotal} 场 (${defRate})</b></span>
        </div>
        <p class="hint" style="margin-bottom:12px">
          当前出战卡组：<b>${esc(ladder.deckName)}</b>（${COACH_STYLE_LABELS[ladder.coachStyle]} · ${ladder.deck.length}/${PITCH_CARDS_DECK_SIZE} 张）。<br/>
          异步天梯每次自动匹配相近分段的真实玩家快照或名帅样板队；你的防守卡组离线被挑战时<b>绝不扣分</b>，防守成功计入荣誉战报。
        </p>
        <div class="btn-row" style="align-items:center;flex-wrap:wrap">
          ${
            isRankedOpen
              ? '<button class="btn primary" data-action="pc-start-match" data-mode="ranked">开始正式天梯对决</button>'
              : `<button class="btn" disabled>正式天梯将于 S${PITCH_CARDS_MIN_SEASON} 开放</button>`
          }
          <button class="btn ${isRankedOpen ? '' : 'primary'}" data-action="pc-start-match" data-mode="practice">开启自由练习对局</button>
          <select id="pc-practice-opp-select" data-action="pc-change-practice-opp">
            <option value="">随机匹配名帅幽灵</option>
            ${MASTER_GHOST_SNAPSHOTS.map(
              (g) =>
                `<option value="${g.id}" ${pitchCardsUi.practiceOpponentId === g.id ? 'selected' : ''}>${esc(g.ownerName)} · ${esc(g.deckName)} (${g.mmr})</option>`,
            ).join('')}
          </select>
          <button class="btn" data-action="pc-switch-tab" data-tab="deck">编辑 24 张卡组</button>
        </div>
      </div>`,
      { flush: true },
    )}
  `
}

function renderDeckBuilder(ladder: PitchCardLadderState): string {
  const draft = ensureDeckDraft(ladder)
  const counts: Partial<Record<PitchCardId, number>> = {}
  for (const id of draft.cards) counts[id] = (counts[id] ?? 0) + 1

  const filtered = COLLECTIBLE_PITCH_CARDS.filter(
    (c) => pitchCardsUi.deckFilter === 'all' || c.type === pitchCardsUi.deckFilter,
  )

  return panel(
    `24 张标准卡组构筑（当前 ${draft.cards.length}/${PITCH_CARDS_DECK_SIZE} 张）`,
    `<div class="pad">
      <div class="pc-chips" style="margin-bottom:10px">
        <span>一键导入预设：</span>
        ${STARTER_PITCH_CARD_DECKS.map(
          (p) => `<button class="btn small" data-action="pc-load-preset" data-preset="${p.id}">${esc(p.name)}</button>`,
        ).join('')}
      </div>
      <div class="pc-chips" style="margin-bottom:12px">
        <label style="font-size:12px">卡组名：
          <input id="pc-deck-name-input" type="text" maxlength="20" value="${esc(draft.deckName)}" style="width:150px" />
        </label>
        <label style="font-size:12px">防守 AI 性格：
          <select id="pc-coach-style-select">
            ${(['high_press', 'park_bus', 'balanced'] as PitchCardCoachStyle[])
              .map((s) => `<option value="${s}" ${draft.coachStyle === s ? 'selected' : ''}>${COACH_STYLE_LABELS[s]}</option>`)
              .join('')}
          </select>
        </label>
        <button class="btn primary" data-action="pc-save-deck" ${draft.cards.length !== PITCH_CARDS_DECK_SIZE ? 'disabled' : ''}>保存卡组并同步天梯快照</button>
      </div>
      <div class="seg" style="margin-bottom:10px">
        ${(['all', 'player', 'action', 'trap', 'shout'] as const)
          .map(
            (f) =>
              `<button class="${pitchCardsUi.deckFilter === f ? 'active' : ''}" data-action="pc-deck-filter" data-filter="${f}">${
                f === 'all' ? '全部' : f === 'player' ? '球员' : f === 'action' ? '动作' : f === 'trap' ? '预置' : '喊话'
              }</button>`,
          )
          .join('')}
      </div>
      <div class="pc-deck-grid">
        ${filtered
          .map((c) => {
            const cnt = counts[c.id] ?? 0
            const max = c.isLegend ? PITCH_CARDS_MAX_COPIES_LEGEND : PITCH_CARDS_MAX_COPIES_NORMAL
            return `<div class="pc-deck-card ${cnt > 0 ? 'in-deck' : ''}">
              <div>
                <div class="row-between" style="gap:4px">
                  <b>${esc(c.name)} ${c.isLegend ? tag('王牌限1', 'gold') : ''}</b>
                  <span class="pc-cost-badge">${c.cost}</span>
                </div>
                <div class="muted" style="font-size:11px;margin:2px 0">${renderCardTypeBadge(c.type, c.pos)}${
                  c.type === 'player'
                    ? c.pos === 'GK'
                      ? ` · 扑救 ${c.save}`
                      : ` · 攻${c.atk}/防${c.def}/射${c.shoot}/体${c.stamina}${c.blockBonus ? `/协+${c.blockBonus}` : ''}`
                    : ''
                }</div>
                <div style="font-size:11px;opacity:.88">${esc(c.desc)}</div>
              </div>
              <div class="row-between">
                <span class="muted" style="font-size:12px">已编入 <b>${cnt}/${max}</b></span>
                <div class="pc-chips">
                  <button class="btn small" data-action="pc-deck-remove" data-card="${c.id}" ${cnt <= 0 ? 'disabled' : ''}>−</button>
                  <button class="btn small" data-action="pc-deck-add" data-card="${c.id}" ${
                    cnt >= max || draft.cards.length >= PITCH_CARDS_DECK_SIZE ? 'disabled' : ''
                  }>+</button>
                </div>
              </div>
            </div>`
          })
          .join('')}
      </div>
    </div>`,
    { flush: true },
  )
}

function renderRewardsTab(ladder: PitchCardLadderState, isRankedOpen: boolean): string {
  const reached = currentPitchCardTier(ladder)
  const bookUnlocked = isPitchCardBookUnlocked(ladder)
  const done = Boolean(ladder.bookChosen || ladder.bookFallbackClaimed)
  const allOwned = PITCH_CARDS_REWARD_BOOKS.every((id) => hasLegendBook(game, id, 'rainbow'))

  const rows = PITCH_CARDS_TIERS.map(
    (t) => `<tr>
      <td><b>${t.tier} · ${t.rankName}</b></td>
      <td>${esc(t.note)}</td>
      <td>${formatCoinsWan(t.totalCoins)} 金币 + ${t.totalShopPoints} 点券</td>
      <td>${reached === t.tier ? tag('当前最高档', 'gold') : ''}</td>
    </tr>`,
  ).join('')

  const bookCards = PITCH_CARDS_REWARD_BOOKS.map((bookId) => {
    const owned = hasLegendBook(game, bookId, 'rainbow')
    const chosen = ladder.bookChosen === bookId
    const sk = SKILLS[bookId]
    const disabled = !isRankedOpen || !bookUnlocked || done || (!allOwned && owned)
    return `<div class="reward-book-card">
      <div class="reward-book-meta">
        <div class="row-between" style="gap:8px">${bookTitle(legendBookLabel({ id: bookId, tier: 'rainbow' }), 'rainbow')} ${
          chosen
            ? tag('已领取', 'gold')
            : allOwned
              ? tag(`全拥有 · 折算 +${PITCH_CARDS_DUPLICATE_FALLBACK_POINTS} 点券`, 'good')
              : owned
                ? tag('已拥有彩档', '')
                : tag('二选一彩书', 'gold')
        }</div>
        ${sk?.desc ? `<small class="muted">${esc(sk.desc)}</small>` : ''}
        ${skillEffectText(bookId, 'rainbow') ? `<small class="muted">${esc(skillEffectText(bookId, 'rainbow'))}</small>` : ''}
      </div>
      <button class="btn ${!disabled ? 'primary' : 'small'}" data-action="pc-claim-book" data-book="${bookId}" ${
        disabled ? 'disabled' : ''
      }>${
        chosen
          ? '已领取'
          : done
            ? '已领完'
            : allOwned
              ? `领取 +${PITCH_CARDS_DUPLICATE_FALLBACK_POINTS} 点券`
              : owned
                ? '已拥有'
                : bookUnlocked
                  ? '领取此彩书'
                  : '未达解锁门槛'
      }</button>
    </div>`
  }).join('')

  return `
    ${panel(
      '天梯段位与赛季累计奖励（按最高档自动补发差额）',
      `<div class="pad">
        <p class="hint" style="margin-bottom:10px">已累计到账：<b>${formatCoinsWan(ladder.coinsClaimed)}</b> 金币 · <b>${ladder.shopPointsClaimed}</b> 商店点券。${
          isRankedOpen ? '' : `（当前处于 S${game.season.index}，正式天梯经济与彩书奖励将于 S${PITCH_CARDS_MIN_SEASON} 开放）`
        }</p>
        <table class="tbl">
          <thead><tr><th>档位</th><th>达成条件</th><th>累计基础奖励</th><th>状态</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`,
      { flush: true },
    )}
    ${panel(
      '本季主题彩书二选一（白金主帅 1450 分，或黄金牌师且胜满 12 场解锁）',
      `<div class="pad" style="display:grid;gap:10px">${bookCards}</div>`,
      { flush: true },
    )}
  `
}

export function renderPitchCardsScreen(opts?: { showBackToEvents?: boolean }): string {
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)
  const isRankedOpen = featuredEventForSeason(game.season.index) === 'pitch_cards'

  const body =
    pitchCardsUi.tab === 'deck'
      ? renderDeckBuilder(ladder)
      : pitchCardsUi.tab === 'rewards'
        ? renderRewardsTab(ladder, isRankedOpen)
        : ladder.activeMatch
          ? renderActiveMatchBoard(ladder.activeMatch)
          : renderLobby(ladder, isRankedOpen)

  return `
    <div class="pc-shell">
      <div class="pc-hero">
        <div class="pc-hero-meta">
          ${tag(isRankedOpen ? `S${game.season.index} 正式天梯` : 'TCG 练习桌预览', isRankedOpen ? 'gold' : 'good')}
          <span class="pc-hero-title">⚽ 绿茵牌局 · 异步卡牌天梯</span>
          <span class="muted" style="font-size:12px">段位 <b>${pitchCardRankLabel(ladder.mmr)}</b> (${ladder.mmr})</span>
        </div>
        <div class="pc-tabs">
          <div class="seg">
            <button class="${pitchCardsUi.tab === 'play' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="play">对战牌桌</button>
            <button class="${pitchCardsUi.tab === 'deck' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="deck">卡组构筑</button>
            <button class="${pitchCardsUi.tab === 'rewards' ? 'active' : ''}" data-action="pc-switch-tab" data-tab="rewards">段位奖励</button>
          </div>
          ${opts?.showBackToEvents ? '<button class="btn small" data-action="pc-close-practice">返回当前活动</button>' : ''}
        </div>
      </div>
      ${body}
    </div>
  `
}

type OfflineCommitFn = <T extends { ok: boolean; error?: string }>(fn: () => T) => T | { ok: false; error: string }

async function dispatchPitchCardsAction(
  body: SeasonEventActionBody,
  commitOffline: OfflineCommitFn,
): Promise<{ ok: boolean; error?: string }> {
  if (isOnlineMode()) {
    await seasonEventActionOnline(body)
    return { ok: true }
  }
  const r = commitOffline(() => applySeasonEventAction(game, body, Date.now()))
  if (!r.ok) return { ok: false, error: r.error }
  return { ok: true }
}

export async function handlePitchCardsUiAction(
  action: string,
  el: HTMLElement,
  commitOffline: OfflineCommitFn,
): Promise<boolean> {
  if (!action.startsWith('pc-')) return false
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ladder = ensurePitchCards(game, now)

  if (action === 'pc-switch-tab') {
    const tab = el.dataset.tab as PitchCardsTab | undefined
    if (tab === 'play' || tab === 'deck' || tab === 'rewards') {
      pitchCardsUi.tab = tab
      resetPlaySelection()
    }
    return true
  }
  if (action === 'pc-close-practice') {
    ui.pitchCardsPracticeOpen = false
    resetPlaySelection()
    return true
  }
  if (action === 'pc-cancel-select') {
    resetPlaySelection()
    return true
  }
  if (action === 'pc-deck-filter') {
    const f = el.dataset.filter as 'all' | PitchCardType | undefined
    if (f) pitchCardsUi.deckFilter = f
    return true
  }
  if (action === 'pc-load-preset') {
    const preset = STARTER_PITCH_CARD_DECKS.find((p) => p.id === el.dataset.preset)
    if (preset) {
      pitchCardsUi.deckDraft = [...preset.cards]
      pitchCardsUi.deckNameDraft = preset.name
      pitchCardsUi.coachStyleDraft = preset.coachStyle
      ui.notice = `已载入预设卡组「${preset.name}」，点击保存生效。`
    }
    return true
  }
  if (action === 'pc-deck-add' || action === 'pc-deck-remove') {
    const draft = ensureDeckDraft(ladder)
    const id = el.dataset.card as PitchCardId | undefined
    if (!id || !(id in PITCH_CARDS)) return true
    if (action === 'pc-deck-add') {
      const def = PITCH_CARDS[id]
      const max = def.isLegend ? PITCH_CARDS_MAX_COPIES_LEGEND : PITCH_CARDS_MAX_COPIES_NORMAL
      const cur = draft.cards.filter((x) => x === id).length
      if (cur < max && draft.cards.length < PITCH_CARDS_DECK_SIZE) draft.cards.push(id)
    } else {
      const idx = draft.cards.lastIndexOf(id)
      if (idx !== -1) draft.cards.splice(idx, 1)
    }
    return true
  }
  if (action === 'pc-save-deck') {
    const draft = ensureDeckDraft(ladder)
    const nameInput = document.querySelector<HTMLInputElement>('#pc-deck-name-input')
    const styleSelect = document.querySelector<HTMLSelectElement>('#pc-coach-style-select')
    const deckName = (nameInput?.value ?? draft.deckName).trim() || draft.deckName
    const coachStyle = (styleSelect?.value ?? draft.coachStyle) as PitchCardCoachStyle
    pitchCardsUi.deckNameDraft = deckName
    pitchCardsUi.coachStyleDraft = coachStyle
    try {
      const res = await dispatchPitchCardsAction(
        { action: 'pitch_cards_save_deck', deckName, coachStyle, cards: [...draft.cards] },
        commitOffline,
      )
      ui.notice = res.ok ? `卡组「${deckName}」已保存并同步为天梯防守快照！` : (res.error ?? '保存失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '保存失败'
    }
    return true
  }
  if (action === 'pc-start-match') {
    const mode = el.dataset.mode === 'ranked' ? 'ranked' : 'practice'
    const oppSel = document.querySelector<HTMLSelectElement>('#pc-practice-opp-select')
    const preferredOpponentId = mode === 'practice' ? (oppSel?.value || pitchCardsUi.practiceOpponentId || undefined) : undefined
    if (oppSel) pitchCardsUi.practiceOpponentId = oppSel.value
    try {
      const res = await dispatchPitchCardsAction(
        { action: 'pitch_cards_start', mode, preferredOpponentId },
        commitOffline,
      )
      if (!res.ok) ui.notice = res.error ?? '开局失败'
      else {
        resetPlaySelection()
        pitchCardsUi.tab = 'play'
      }
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '开局失败'
    }
    return true
  }
  if (action === 'pc-forfeit') {
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_forfeit' }, commitOffline)
      ui.notice = res.ok ? '已认输并结算本局。' : (res.error ?? '操作失败')
      resetPlaySelection()
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
    return true
  }
  if (action === 'pc-claim-book') {
    const bookId = el.dataset.book as SkillBookId | undefined
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_claim_book', bookId }, commitOffline)
      ui.notice = res.ok ? '绿茵牌局彩书奖励已成功领取！' : (res.error ?? '领取失败')
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '领取失败'
    }
    return true
  }

  // ===== 对局内动作 =====
  const sendMove = async (move: PitchCardMove) => {
    try {
      const res = await dispatchPitchCardsAction({ action: 'pitch_cards_move', move }, commitOffline)
      if (!res.ok) ui.notice = res.error ?? '无法执行此操作'
      else resetPlaySelection()
    } catch (err) {
      ui.notice = err instanceof Error ? err.message : '操作失败'
    }
  }

  if (action === 'pc-toggle-discard') {
    pitchCardsUi.discardMode = !pitchCardsUi.discardMode
    pitchCardsUi.selectedHandIndex = null
    pitchCardsUi.subPendingZone = null
    return true
  }
  if (action === 'pc-base-advance') { await sendMove({ type: 'base_advance' }); return true }
  if (action === 'pc-base-shot') { await sendMove({ type: 'base_shot' }); return true }
  if (action === 'pc-base-steal') { await sendMove({ type: 'base_steal' }); return true }
  if (action === 'pc-use-coin') { await sendMove({ type: 'use_coin' }); return true }
  if (action === 'pc-end-turn') { await sendMove({ type: 'end_turn' }); return true }

  if (action === 'pc-card-click') {
    const idx = Number(el.dataset.index)
    const match = ladder.activeMatch
    if (!match || !Number.isInteger(idx) || idx < 0 || idx >= match.sides[0].hand.length) return true
    if (pitchCardsUi.discardMode) {
      await sendMove({ type: 'discard_for_ap', handIndex: idx })
      return true
    }
    const card = PITCH_CARDS[match.sides[0].hand[idx]]
    if (card.type === 'player' && card.pos !== 'GK') {
      pitchCardsUi.selectedHandIndex = pitchCardsUi.selectedHandIndex === idx ? null : idx
      pitchCardsUi.subPendingZone = null
      return true
    }
    await sendMove({ type: 'play_card', handIndex: idx })
    return true
  }

  if (action === 'pc-deploy-zone') {
    const z = Number(el.dataset.zone) as PitchCardZone
    const match = ladder.activeMatch
    if (!match || pitchCardsUi.selectedHandIndex === null) return true
    const me = match.sides[0]
    const zoneFull = me.zones[z].length >= PITCH_CARDS_MAX_ZONE_PLAYERS
    const boardFull = totalBoardOutfield(me) >= PITCH_CARDS_MAX_BOARD_PLAYERS
    if (zoneFull || boardFull) {
      pitchCardsUi.subPendingZone = z
      return true
    }
    await sendMove({ type: 'play_card', handIndex: pitchCardsUi.selectedHandIndex, zone: z })
    return true
  }

  if (action === 'pc-sub-victim') {
    const vZ = Number(el.dataset.zone) as PitchCardZone
    const vUid = Number(el.dataset.uid)
    if (pitchCardsUi.selectedHandIndex === null || pitchCardsUi.subPendingZone === null) return true
    await sendMove({
      type: 'play_card',
      handIndex: pitchCardsUi.selectedHandIndex,
      zone: pitchCardsUi.subPendingZone,
      subVictimZone: vZ,
      subVictimUid: vUid,
    })
    return true
  }

  return false
}
