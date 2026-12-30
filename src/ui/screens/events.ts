import '../events.css'
import { renderClassicCup } from './classic-cup.ts'
import { renderMatchPredictionScreen } from './match-prediction.ts'
import { renderMutationBrawlScreen } from './mutation-brawl.ts'
import { renderPitchCardsScreen } from './pitch-cards.ts'
import type { ElevenFormationId, Position, SkillBookId } from '../../game/types.ts'
import { caOf } from '../../game/ca.ts'
import { mainAttrsFor } from '../../game/scale.ts'
import { attrLabel } from '../../game/data/attributes.ts'
import { SKILLS } from '../../game/data/skills.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { DETAILED_POSITION_LABELS, mainDetailedPosition } from '../../game/detailed-positions.ts'
import { FORMATIONS } from '../../game/data/formations.ts'
import { lineupRating } from '../../game/club-rating.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import {
  canPlayerJoinStage,
  currentSeasonEnvironment,
  DRAFT_REWARD_BOOKS,
  draftEventUnlockAt,
  DUPLICATE_ALL_BOOKS_SHOP_POINTS,
  enabledSeasonEventModesForSeason,
  ensureSeasonEvents,
  EVENT_STAGE_COUNT,
  eventDailyQuota,
  featuredEventForSeason,
  isDraftEventUnlocked,
  isSeasonEventModeEnabled,
  isSeasonEventsOpen,
  MAX_STAGES_PER_PLAYER,
  PENALTY_REWARD_BOOKS,
  PENALTY_STAGES,
  playerParticipatedStages,
  previewDraftRankReward,
  SEASON_EVENTS_MIN_SEASON,
  STAGE_3_REWARD_COINS,
  STAGE_6_REWARD_COINS,
  type SeasonEventMode,
} from '../../game/events/season-events.ts'
import {
  computeDraftStandings,
  DRAFT_PACK_ROUNDS,
  DRAFT_PICKS_PER_PACK,
  DRAFT_POOL_THEMES,
  DRAFT_SQUAD_TARGET,
  DRAFT_SWISS_ROUNDS,
  draftCardRarity,
  draftThemeForSeason,
  squadPositionCounts,
  type DraftCupState,
  type DraftPoolThemeId,
} from '../../game/events/draft-cup.ts'
import { environmentHudSummary, SURFACE_LABELS, WEATHER_LABELS } from '../../game/penalty/environment.ts'
import { isOnlineMode, serverNow } from '../../online.ts'
import { displayAttr } from '../../game/rating.ts'
import { bookTitle, caHeat, icon, pageHead, panel, pitchCodeBadge, tag } from '../components.ts'
import { countdownText, esc, kickoffTimeLabel } from '../format.ts'
import { game, ui } from '../state.ts'

const EVENT_TITLES: Record<SeasonEventMode, { name: string; tag: string; desc: string }> = {
  penalty: {
    name: '十二码之夜',
    tag: '第 1–9 关',
    desc: '',
  },
  classic: { name: '经典国家队杯', tag: '小组赛与淘汰赛', desc: '' },
  draft: {
    name: '星秀轮抽杯',
    tag: '2D TCG 八人轮抽瑞士轮',
    desc: '',
  },
  pitch_cards: {
    name: '绿茵牌局',
    tag: '异步卡牌天梯 TCG',
    desc: '',
  },
  match_prediction: {
    name: '每日赛事预测',
    tag: '每日 2 期 · 14:00 & 22:00',
    desc: '',
  },
  mutation_brawl: {
    name: '绿茵变异大乱斗',
    tag: '4 轮变异规则积分赛',
    desc: '',
  },
}

function renderEnvironmentCard(): string {
  const env = currentSeasonEnvironment(game)
  const info = environmentHudSummary(env)
  return `<div class="env-showcase env-showcase-compact" data-weather="${env.weather}">
    <div class="env-meta">
      <div>${tag(`S${game.season.index} 球场环境`, 'gold')} <b>${esc(env.label)}</b></div>
    </div>
    <div class="env-pills">
      ${tag(info.windText, info.hasWind ? 'warn' : '')}
      ${tag(WEATHER_LABELS[env.weather], '')}
      ${tag(SURFACE_LABELS[env.surface], 'good')}
    </div>
  </div>`
}

function renderRewardBooksPanel(): string {
  const ev = ensureSeasonEvents(game)
  const track = ev.penalty
  const books = PENALTY_REWARD_BOOKS
  const cleared9 = track.cleared >= EVENT_STAGE_COUNT
  const done = Boolean(track.chosenBook || track.shopFallbackClaimed)
  const allOwned = books.every((id) => hasLegendBook(game, id, 'rainbow'))

  const cards = books
    .map((bookId) => {
      const owned = hasLegendBook(game, bookId, 'rainbow')
      const chosen = track.chosenBook === bookId
      const sk = SKILLS[bookId]
      return `<div class="reward-book-card is-single">
        <div class="reward-book-meta">
          <div class="row-between" style="gap:8px">${bookTitle(legendBookLabel({ id: bookId, tier: 'rainbow' }), 'rainbow')} ${
            chosen ? tag('已领取', 'gold') : allOwned ? tag(`已拥有 · 折算 +${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 点券`, 'good') : tag('通关彩书 ×1', 'gold')
          }</div>
          ${sk?.desc ? `<small class="muted">${esc(sk.desc)}</small>` : ''}
          ${skillEffectText(bookId, 'rainbow') ? `<small class="muted">${esc(skillEffectText(bookId, 'rainbow'))}</small>` : ''}
        </div>
        <button class="btn ${cleared9 && !done ? 'primary' : 'small'}" data-action="event-claim-book" data-event-mode="penalty" data-book="${bookId}" ${
          !cleared9 || done ? 'disabled' : ''
        }>${
          chosen
            ? '已领取'
            : done
              ? '已领折算'
              : allOwned
                ? `领取 +${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 点券`
                : cleared9
                  ? '领取彩书'
                  : '第 9 关解锁'
        }</button>
      </div>`
    })
    .join('')

  return panel(
    `活动奖励`,
    `<div class="event-milestones pad">
      <span class="event-milestone-pill"><b>3 关</b> ${(STAGE_3_REWARD_COINS / 10_000).toFixed(0)}万金币 ${track.stage3Claimed ? tag('已发', 'good') : tag('自动', '')}</span>
      <span class="event-milestone-pill"><b>6 关</b> ${(STAGE_6_REWARD_COINS / 10_000).toFixed(0)}万金币 ${track.stage6Claimed ? tag('已发', 'good') : tag('自动', '')}</span>
      <span class="event-milestone-pill"><b>9 关</b> 彩书 ×1</span>
    </div>
    <div class="reward-books-row is-single">${cards}</div>`,
    { flush: true },
  )
}

function render3DStageEvent(now: number): string {
  const ev = ensureSeasonEvents(game, now)
  const track = ev.penalty
  const quota = eventDailyQuota(game, now)
  const stages = PENALTY_STAGES
  const currentStage = Math.min(EVENT_STAGE_COUNT, track.cleared + 1)
  const practiceAction = 'penalty-training'

  const outfielders = game.roster.filter((p) => !p.positions.GK)
  const eligible = outfielders.filter((p) => canPlayerJoinStage(track, p.id, currentStage))
  const selectedId =
    ui.eventStrikerId && outfielders.some((p) => p.id === ui.eventStrikerId)
      ? ui.eventStrikerId
      : eligible[0]?.id ?? outfielders[0]?.id ?? ''
  const strikerOptions = outfielders
    .map((p) => {
      const used = playerParticipatedStages(track, p.id)
      const full = !canPlayerJoinStage(track, p.id, currentStage)
      const shotVal = Math.round(displayAttr('shooting', p.attrs.shooting, false))
      return `<option value="${esc(p.id)}" ${p.id === selectedId ? 'selected' : ''}>${esc(p.name)} · 射术 ${shotVal} · ${used.length}/${MAX_STAGES_PER_PLAYER}关${full ? '（已满）' : ''}</option>`
    })
    .join('')

  const stageCards = stages
    .map((st) => {
      const isDone = st.stage <= track.cleared
      const isCurrent = st.stage === currentStage && track.cleared < EVENT_STAGE_COUNT
      const isLocked = st.stage > track.cleared + 1
      const hasPlayerSlot = !!selectedId && canPlayerJoinStage(track, selectedId, st.stage)
      const canStart = !isLocked && quota.remaining > 0 && !game.activeMatch && hasPlayerSlot
      return `<article class="event-stage-card ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''} ${isLocked ? 'is-locked' : ''}">
        <div>
          <div class="event-stage-top">
            <span class="event-stage-num">${String(st.stage).padStart(2, '0')}</span>
            ${isDone ? tag('已过', 'good') : isCurrent ? tag('当前', 'gold') : tag('未解锁', '')}
          </div>
          <div class="event-stage-head">
            <h4>${esc(st.title)}</h4>
            <span class="event-stage-goal">${esc(st.goalDesc)}${st.sceneDesc ? ` · ${esc(st.sceneDesc)}` : ''}</span>
          </div>
        </div>
        <button class="btn ${isCurrent ? 'primary' : 'small'}" data-action="event-start-stage" data-event-mode="penalty" data-stage="${st.stage}" ${
          canStart ? '' : 'disabled'
        }>${isLocked ? '未解锁' : quota.remaining <= 0 ? '今日次数已完' : !hasPlayerSlot ? '需换球员' : isDone ? '重打' : '出战'}</button>
      </article>`
    })
    .join('')

  return `
    ${renderEnvironmentCard()}
    <div class="toolbar event-lineup-bar">
      <div class="event-striker-pick">
        <span class="muted">主罚手</span>
        <select id="event-striker-select">${strikerOptions || '<option value="">暂无外场球员</option>'}</select>
        ${tag(`每人限 ${MAX_STAGES_PER_PLAYER} 关`, '')}
        ${tag('活动专用门将', '')}
      </div>
      <button class="btn small" data-action="${practiceAction}">${icon('play', 14)}自由练习</button>
    </div>
    ${panel(
      `关卡进度 ${track.cleared}/${EVENT_STAGE_COUNT} · 今日 ${quota.remaining}/${quota.limit} 次`,
      `<div class="event-stage-grid">${stageCards}</div>`,
      { flush: true },
    )}
    ${renderRewardBooksPanel()}
  `
}

function primaryPositionOf(positions: Record<Position, number>): Position {
  if (positions.GK > 0) return 'GK'
  return (['CB', 'W', 'CM', 'ST'] as Position[]).sort((a, b) => positions[b] - positions[a])[0]
}

function primaryDetailedBadge(p: import('../../game/types.ts').Player): string {
  const pos = mainDetailedPosition(p)
  if (!pos) return esc(primaryPositionOf(p.positions))
  return `${pitchCodeBadge(pos)} <span>${esc(DETAILED_POSITION_LABELS[pos])}</span>`
}

function renderDraftPhase(draft: DraftCupState): string {
  const theme = DRAFT_POOL_THEMES[draft.themeId]
  const playerSeat = draft.seats[0]
  const counts = squadPositionCounts(playerSeat.players)
  const currentPack = draft.seatPacks[0] ?? []
  const passDir = draft.packRound % 2 === 1 ? '顺时针传给下家 AI →' : '← 逆时针传给上家 AI'

  const podSeats = draft.seats
    .map(
      (s) => `<div class="draft-seat-chip ${s.isPlayer ? 'is-player' : ''}">
        <b>${s.seat + 1}号位 · ${esc(s.isPlayer ? '你' : s.name)}</b>
        <small>${esc(s.coachTitle)} · 已选 ${s.players.length}/${DRAFT_SQUAD_TARGET}</small>
      </div>`,
    )
    .join('')

  const packCards = currentPack
    .map((card) => {
      const isGk = card.positions.GK > 0
      const ca = caOf(card.attrs, isGk)
      const rarity = draftCardRarity(ca)
      const topAttrs = [...mainAttrsFor(isGk)]
        .sort((a, b) => card.attrs[b] - card.attrs[a])
        .slice(0, 4)
      const skillsHtml = card.skills
        .map((skId) => {
          const tier = card.skillTiers?.[skId] ?? 'silver'
          return tag(esc(SKILLS[skId]?.name ?? skId), `skill-${tier}`)
        })
        .join('')
      return `<article class="draft-card" data-rarity="${rarity}">
        <div>
          <div class="draft-card-head">
            <div>
              <b>${esc(card.name)}</b> <small class="muted">${card.age}岁</small>
              <div class="muted small" style="margin-top:2px">${primaryDetailedBadge(card)}</div>
            </div>
            <div style="text-align:right">
              ${caHeat(ca)}
              <div style="margin-top:3px">${tag(rarity === 'rainbow' ? '传世彩卡' : rarity === 'gold' ? '核心金卡' : '成型银卡', rarity === 'rainbow' ? 'gold' : '')}</div>
            </div>
          </div>
          <div class="draft-card-attrs" style="margin-top:10px">
            ${topAttrs.map((k) => `<span>${esc(attrLabel(k))} <b>${Math.round(card.attrs[k])}</b></span>`).join('')}
          </div>
          <div class="draft-card-skills" style="margin-top:10px">${skillsHtml}</div>
        </div>
        <button class="btn primary" data-action="draft-pick-card" data-card="${esc(card.id)}">选入麾下（余 ${currentPack.length - 1} 张传给 AI）</button>
      </article>`
    })
    .join('')

  const draftedSummary = playerSeat.players.length
    ? `<div class="table-scroll"><table class="dt"><thead><tr><th>#</th><th>球员</th><th>位置</th><th>年龄</th><th class="num">成品 CA</th><th>携带技能</th></tr></thead><tbody>${playerSeat.players
        .map((p, idx) => {
          const ca = caOf(p.attrs, p.positions.GK > 0)
          return `<tr><td>${idx + 1}</td><td><b>${esc(p.name)}</b></td><td>${primaryDetailedBadge(p)}</td><td>${p.age}</td><td class="num">${caHeat(ca)}</td><td>${p.skills.map((s) => esc(SKILLS[s]?.name ?? s)).join('、')}</td></tr>`
        })
        .join('')}</tbody></table></div>`
    : '<p class="muted pad">请从上方首包 12 名成品球员中挑走第 1 人！</p>'

  return `
    ${panel(
      `八人同桌轮抽台 · 第 ${draft.packRound}/${DRAFT_PACK_ROUNDS} 包 · 第 ${draft.pickInPack}/${DRAFT_PICKS_PER_PACK} 抓（${passDir}）`,
      `<div class="draft-pos-bar">
        ${tag(theme.label, 'gold')}
        <span>${esc(theme.ruleNote)}</span>
        <span style="margin-left:auto"><b>已选 ${playerSeat.players.length} / ${DRAFT_SQUAD_TARGET} 人</b>：门将 <b>${counts.GK}</b>（建议2）· 中卫 <b>${counts.CB}</b> · 边路 <b>${counts.W}</b> · 中场 <b>${counts.CM}</b> · 前锋 <b>${counts.ST}</b></span>
      </div>
      <div class="draft-pod-bar">${podSeats}</div>`,
      { flush: true },
    )}
    ${panel(
      `当前传到你面前的卡包（共 ${currentPack.length} 人可选 · CA 800–1400 满培养成品卡）`,
      `<div class="draft-pack-grid">${packCards}</div>`,
      { flush: true },
    )}
    ${panel(`已选入阵名单（${playerSeat.players.length} / ${DRAFT_SQUAD_TARGET}）`, draftedSummary, { flush: true })}
  `
}

function renderSwissAndFinishedPhase(draft: DraftCupState, now: number): string {
  const ev = ensureSeasonEvents(game, now)
  const theme = DRAFT_POOL_THEMES[draft.themeId]
  const standings = computeDraftStandings(draft)
  const playerRow = standings.find((r) => r.isPlayer)!
  const playerSeat = draft.seats[0]
  const formation = FORMATIONS[playerSeat.lineup.formationId]
  const playerRankScore = Math.round(lineupRating(playerSeat.players, playerSeat.lineup))
  const currentFixtures = draft.fixtures.filter((f) => f.round === draft.swissRound)
  const completedFixtures = draft.fixtures.filter((f) => f.played).reverse()

  const standingsHtml = `<div class="table-scroll"><table class="dt"><thead><tr><th>名次</th><th>轮抽战队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>进/失</th><th>净胜</th><th class="num" title="交手对手总积分">对手分</th><th class="num">积分</th><th class="num">首发 RANK</th></tr></thead><tbody>${standings
    .map((row) => {
      const seat = draft.seats.find((s) => s.id === row.teamId)!
      const rk = Math.round(lineupRating(seat.players, seat.lineup))
      return `<tr class="${row.isPlayer ? 'own-row' : ''}"><td><b>#${row.rank}</b></td><td><b>${esc(row.name)}</b> <small class="muted">${esc(seat.coachTitle)}</small></td><td>${row.played}</td><td>${row.won}</td><td>${row.drawn}</td><td>${row.lost}</td><td>${row.gf}:${row.ga}</td><td>${row.gd >= 0 ? `+${row.gd}` : row.gd}</td><td class="num">${row.buchholz}</td><td class="num strong">${row.points}</td><td class="num">${rk}</td></tr>`
    })
    .join('')}</tbody></table></div>`

  const currentRoundPanel =
    draft.phase === 'swiss'
      ? panel(
          `瑞士轮 · 第 ${draft.swissRound} / ${DRAFT_SWISS_ROUNDS} 轮对阵（同分优先配对 · 不重复交手）`,
          `<div class="rows">${currentFixtures
            .map((f) => {
              const h = draft.seats.find((s) => s.id === f.homeId)!
              const a = draft.seats.find((s) => s.id === f.awayId)!
              const mine = h.isPlayer || a.isPlayer
              return `<div class="row-line ${mine ? 'own-row' : ''}"><span>${mine ? tag('本轮焦点', 'gold') : ''} <b>${esc(h.name)}</b> vs <b>${esc(a.name)}</b></span><span>${
                f.played && f.score ? `<b>${f.score.home}:${f.score.away}</b>` : '待开赛'
              }</span></div>`
            })
            .join('')}</div>
          <div class="btn-row pad">
            <button class="btn primary" data-action="draft-play-live" ${game.activeMatch ? 'disabled' : ''}>${icon('play', 14)}进入 2D 直播执教本轮（支持换人/变阵/场边喊话）</button>
            <button class="btn" data-action="draft-sim-round" ${game.activeMatch ? 'disabled' : ''}>${icon('skip', 14)}一键快速结算第 ${draft.swissRound} 轮</button>
          </div>`,
          { flush: true },
        )
      : (() => {
          const preview = previewDraftRankReward(game, playerRow.rank)
          const savedBook =
            ui.draftChosenBookId &&
            DRAFT_REWARD_BOOKS.includes(ui.draftChosenBookId) &&
            !hasLegendBook(game, ui.draftChosenBookId, 'rainbow')
              ? ui.draftChosenBookId
              : null
          const selectedBook =
            savedBook ?? DRAFT_REWARD_BOOKS.find((id) => !hasLegendBook(game, id, 'rainbow')) ?? DRAFT_REWARD_BOOKS[0]
          const deltaParts: string[] = []
          if (preview.moneyDelta > 0) deltaParts.push(`<b>+${preview.moneyDelta.toLocaleString()} 金币</b>（进俱乐部自有余额）`)
          if (preview.rankPointsDelta > 0) deltaParts.push(`<b>+${preview.rankPointsDelta} 商店点券</b>（商店页查看）`)
          if (preview.canClaimBook) {
            deltaParts.push(
              preview.allBooksOwned
                ? `<b>+${preview.bookFallbackPoints} 商店点券</b>（3 本彩书已全拥有，自动折算）`
                : '<b>自选主题彩书 ×1</b>（库存→技能书查看）',
            )
          }
          const statusLine = draft.rewardClaimed
            ? `<p class="muted" style="margin:0 0 10px">本轮奖励已入账（单赛季按最高名次差额补领；本季已领最高：第 ${ev.draftBestRankRewarded ?? playerRow.rank} 名${ev.draftBookChosen ? ' · 已领彩书/折算' : ''}）。金币已计入俱乐部顶部「余额」，点券在「商店」查看，彩书在「库存→技能书」查看。</p>`
            : preview.hasAnyReward
              ? `<p style="margin:0 0 10px">${
                  preview.prevBestRank
                    ? `本季已领过第 ${preview.prevBestRank} 名奖励，本次刷新至 <b>第 ${playerRow.rank} 名</b>，可补领差额：`
                    : '本轮实际可领：'
                }${deltaParts.join(' + ')}。</p>`
              : `<p class="muted" style="margin:0 0 10px">${
                  preview.prevBestRank === 1
                    ? '本赛季已领过最高名次（第 1 名）的全部奖励，本轮无可补领差额（金币在俱乐部顶部「余额」，点券在「商店」，彩书在「库存→技能书」查看）。'
                    : `本赛季已领过第 ${preview.prevBestRank} 名奖励（单赛季按最高名次差额补领），本次第 ${playerRow.rank} 名无可补领差额；刷出更高名次可补领差额。`
                }</p>`
          const bookControl =
            !draft.rewardClaimed && preview.canClaimBook
              ? preview.allBooksOwned
                ? `<p class="muted small" style="margin:0 0 10px">前两名专属 3 本彩书（${DRAFT_REWARD_BOOKS.map((id) => legendBookLabel({ id, tier: 'rainbow' })).join(' / ')}）你均已拥有，领取时将自动折算 <b>+${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 商店点券</b>。</p>`
                : `<div class="form-row" style="max-width:420px;margin-bottom:10px"><label>前两名专属彩书三选一</label><select id="draft-reward-book">${DRAFT_REWARD_BOOKS.map(
                    (id) =>
                      `<option value="${id}" ${id === selectedBook ? 'selected' : ''} ${hasLegendBook(game, id, 'rainbow') ? 'disabled' : ''}>${legendBookLabel({ id, tier: 'rainbow' })}${hasLegendBook(game, id, 'rainbow') ? '（已拥有）' : ''}</option>`,
                  ).join('')}</select></div>`
              : ''
          const buttonDisabled = draft.rewardClaimed || !preview.hasAnyReward
          const buttonLabel = draft.rewardClaimed
            ? '本轮奖励已入账'
            : !preview.hasAnyReward
              ? '本季同档/更高奖励已领'
              : preview.prevBestRank
                ? '补领名次差额奖励'
                : '领取瑞士轮排名奖励'
          return panel(
            `瑞士轮全部结束 · 最终第 ${playerRow.rank} 名奖励结算`,
            `<div class="pad">
              <p style="margin:0 0 8px">你在 8 支轮抽战队中位列 <b>第 ${playerRow.rank} 名</b>（${playerRow.won}胜 ${playerRow.drawn}平 ${playerRow.lost}负 · ${playerRow.points} 分）！本档基础奖励：<b>${preview.baseMoney.toLocaleString()} 金币</b> + <b>商店点券 +${preview.baseShopPoints}</b>${preview.baseCanPickBook ? ' + <b>自选主题彩书 ×1</b>' : ''} <small class="muted">（单赛季按最高名次差额补领，彩书每季限 1 次）</small></p>
              ${statusLine}
              ${bookControl}
              <div class="btn-row">
                <button class="btn primary" data-action="draft-claim-reward" ${buttonDisabled ? 'disabled' : ''}>${buttonLabel}</button>
              </div>
            </div>`,
            { flush: true },
          )
        })()

  // 20-player lineup & bench swap table
  const starterMap = new Map(playerSeat.lineup.starters.map((s) => [s.playerId, formation.slots.find((sl) => sl.id === s.slotId)?.label ?? '首发']))
  const benchSet = new Set(playerSeat.lineup.bench)
  const swapAnchor = ui.draftSwapPlayerId
  const squadRows = playerSeat.players
    .map((p) => {
      const isGk = p.positions.GK > 0
      const ca = caOf(p.attrs, isGk)
      const slotLabel = starterMap.get(p.id)
      const statusTag = slotLabel ? tag(`首发 · ${slotLabel}`, 'good') : benchSet.has(p.id) ? tag('替补席', '') : tag('轮换待命', '')
      const selected = swapAnchor === p.id
      return `<tr class="draft-squad-row ${selected ? 'is-swap-selected' : ''}">
        <td>${statusTag}</td>
        <td><b>${esc(p.name)}</b> <small class="muted">${p.age}岁</small></td>
        <td>${primaryDetailedBadge(p)}</td>
        <td class="num">${caHeat(ca)}</td>
        <td>${Math.round(p.condition ?? 100)}%</td>
        <td>${p.skills.map((s) => esc(SKILLS[s]?.name ?? s)).join('、')}</td>
        <td>${
          draft.phase === 'swiss'
            ? `<button class="btn small ${selected ? 'primary' : ''}" data-action="draft-swap-pick" data-player="${esc(p.id)}">${
                selected ? '取消选中' : swapAnchor ? '与此人互换位置' : '调整上场'
              }</button>`
            : ''
        }</td>
      </tr>`
    })
    .join('')

  const formations: ElevenFormationId[] = ['4-3-3', '4-4-2', '4-4-1-1', '4-2-3-1', '3-4-2-1', '3-5-2', '5-3-2', '4-1-4-1']

  return `
    ${currentRoundPanel}
    ${panel(`瑞士轮实时积分榜（本季卡池：${theme.label} · ${theme.ruleNote}）`, standingsHtml, { flush: true })}
    ${panel(
      `你的 20 人轮抽阵容排布 · 首发总 RANK ${playerRankScore}`,
      `${
        draft.phase === 'swiss'
          ? `<div class="toolbar">
              <span>切换阵型</span>
              <div class="seg">${formations
                .map(
                  (fid) =>
                    `<button class="${playerSeat.lineup.formationId === fid ? 'active' : ''}" data-action="draft-set-formation" data-formation="${fid}">${fid}</button>`,
                )
                .join('')}</div>
              <button class="btn small" data-action="draft-auto-best">一键重排最强 11 人</button>
              <small class="muted">点选任意两名球员即可互换首发/替补席位</small>
            </div>`
          : ''
      }
      <div class="table-scroll"><table class="dt"><thead><tr><th>席位</th><th>球员</th><th>擅长位置</th><th class="num">成品 CA</th><th>体能</th><th>成型技能组</th><th></th></tr></thead><tbody>${squadRows}</tbody></table></div>`,
      { flush: true },
    )}
    ${
      completedFixtures.length
        ? panel(
            `已完赛战报（玩家场次支持完整 2D 录像回放）`,
            `<div class="rows">${completedFixtures
              .map((f) => {
                const h = draft.seats.find((s) => s.id === f.homeId)!
                const a = draft.seats.find((s) => s.id === f.awayId)!
                const scorers = f.scorers?.length ? ` · 进球：${f.scorers.map((s) => `${s.name}${s.goals > 1 ? `×${s.goals}` : ''}`).join('、')}` : ''
                return f.matchRecordId
                  ? `<button class="row-btn result-row" data-action="open-review" data-record="${esc(f.matchRecordId)}">${tag(`第${f.round}轮`, 'gold')}<span class="result-teams"><b>${esc(h.name)} ${f.score!.home}:${f.score!.away} ${esc(a.name)}</b><small class="muted">${esc(scorers)}</small></span><span class="muted small">看 2D 回放 ${icon('right', 12)}</span></button>`
                  : `<div class="row-line"><span>第${f.round}轮 · ${esc(h.name)} <b>${f.score!.home}:${f.score!.away}</b> ${esc(a.name)}</span><small class="muted">${esc(scorers)}</small></div>`
              })
              .join('')}</div>`,
            { flush: true },
          )
        : ''
    }
  `
}

function unlockCountdownLabel(ms: number): string {
  if (ms <= 0) return '即将解锁'
  const totalMin = Math.ceil(ms / 60_000)
  if (totalMin < 60) return countdownText(ms)
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  return mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`
}

function renderDraftLockedPreview(unlockAt: number, now: number): string {
  const preview = draftThemeForSeason(game.season.index)
  const unlockText = kickoffTimeLabel(unlockAt)
  return `
    ${panel(
      `活动将在北京时间 ${unlockText} 正式解锁`,
      `<div class="pad" style="line-height:1.75">
        <p style="margin:0 0 8px"><b>S${game.season.index} 首轮将于北京时间 ${esc(unlockText)} 开赛，届时将同步解锁「星秀轮抽杯」（还剩 ${esc(unlockCountdownLabel(unlockAt - now))}）。</b></p>
        <p style="margin:0 0 8px"><b>本季主题卡池：${esc(preview.label)}</b> — ${esc(preview.summary)}</p>
        <ul style="margin:0;padding-left:18px;color:var(--text-2)">
          <li><b>八人传包轮抽</b>：你与 7 位 AI 教练同桌传包选卡，两轮大包选满 <b>20 名球员</b>组队。</li>
          <li><b>全员满练神卡</b>：CA <b>800–1400</b> 成品卡自带 3–5 项银/金/彩技能，公平竞技、不消耗本队体能。</li>
          <li><b>2D 瑞士轮决胜</b>：4 轮瑞士轮支持 2D 实况指挥或一键结算，按最终名次领取金币、点券与前两名专属彩书。</li>
        </ul>
        <div class="btn-row" style="margin-top:14px"><button class="btn" data-nav="challenge">返回挑战页</button></div>
      </div>`,
      { flush: true },
    )}
  `
}

function renderDraftEvent(now: number): string {
  const unlockAt = draftEventUnlockAt(game)
  if (unlockAt !== undefined && !isDraftEventUnlocked(game, now)) {
    return renderDraftLockedPreview(unlockAt, now)
  }
  const ev = ensureSeasonEvents(game, now)
  const quota = eventDailyQuota(game, now)
  const seasonDefaultTheme = draftThemeForSeason(game.season.index)
  const draft = ev.draft
  const activeTheme = draft ? DRAFT_POOL_THEMES[draft.themeId] : seasonDefaultTheme
  const selectedTheme: DraftPoolThemeId = ui.draftThemePreview ?? activeTheme.id

  const themeSelector = `<div class="toolbar">
    <span>赛季卡池词条（不用天气场地，每季换主题构筑）</span>
    <select id="draft-theme-select">${(Object.keys(DRAFT_POOL_THEMES) as DraftPoolThemeId[])
      .map((id) => `<option value="${id}" ${id === selectedTheme ? 'selected' : ''}>${DRAFT_POOL_THEMES[id].label}（${DRAFT_POOL_THEMES[id].ruleNote}）</option>`)
      .join('')}</select>
    <button class="btn ${!draft ? 'primary' : 'small'}" data-action="draft-start-new" ${
      draft && quota.remaining <= 0 ? 'disabled' : ''
    }>${!draft ? '免费开启本季首轮八人轮抽' : quota.remaining <= 0 ? '今日重抽次数已用完' : '开启新一轮轮抽（扣1次挑战）'}</button>
  </div>`

  if (!draft) {
    const preview = DRAFT_POOL_THEMES[selectedTheme]
    return `
      ${themeSelector}
      ${panel(
        `2D 星秀轮抽杯 · 玩法说明（本季主题：${preview.label}）`,
        `<div class="pad" style="line-height:1.75">
          <p style="margin:0 0 8px"><b>${esc(preview.summary)}</b></p>
          <ul style="margin:0;padding-left:18px;color:var(--text-2)">
            <li><b>八人传包轮抽</b>：你与 7 位不同战术流派的 AI 教练同桌。第一包打开 <b>12 名球员</b>，你先选走 1 人，剩余 11 人传给下家 AI，同时接过上家传来的 11 人包继续选；两轮大包各抓 10 人，每人选满 <b>20 名球员</b>组队。</li>
            <li><b>全员满练神卡</b>：所有候选均为练好后的成品卡，CA 介于 <b>800–1400</b> 之间，自带 3–5 项成型银/金/彩技能；仅在本活动内公平竞技，不带回正式联赛，也不消耗本队体能。</li>
            <li><b>2D 瑞士轮决胜</b>：8 支队伍进行 <b>${DRAFT_SWISS_ROUNDS} 轮瑞士轮</b>（同战绩优先配对、不重复交手），可亲自进入 <b>2D 实况球场</b> 临场换人喊话，也可一键快速结算；按最终名次领取金币、点券与前两名专属主题彩书！</li>
          </ul>
        </div>`,
        { flush: true },
      )}
    `
  }

  return `${themeSelector}${draft.phase === 'drafting' ? renderDraftPhase(draft) : renderSwissAndFinishedPhase(draft, now)}`
}

export function renderSeasonEvents(): string {
  if (!isSeasonEventsOpen(game)) {
    return `${pageHead({
      kicker: `SEASON EVENT · 第 ${game.season.index} 赛季`,
      title: '十二码之夜',
      sub: `点球活动将于第 ${SEASON_EVENTS_MIN_SEASON} 赛季（S3）正式开放。`,
    })}${panel(
      '活动暂未开放',
      `<p class="hint pad">当前处于第 ${game.season.index} 赛季，点球活动「十二码之夜」与 3D 训练场将在第 ${SEASON_EVENTS_MIN_SEASON} 赛季（S3）解锁。</p><div class="btn-row pad"><button class="btn" data-nav="challenge">返回挑战页</button></div>`,
      { flush: true },
    )}`
  }
  if (ui.pitchCardsPracticeOpen && featuredEventForSeason(game.season.index) !== 'pitch_cards') {
    return renderPitchCardsScreen({ showBackToEvents: true })
  }
  if (featuredEventForSeason(game.season.index) === 'mutation_brawl') return renderMutationBrawlScreen()
  if (featuredEventForSeason(game.season.index) === 'match_prediction') return renderMatchPredictionScreen()
  if (featuredEventForSeason(game.season.index) === 'pitch_cards') return renderPitchCardsScreen()
  if (featuredEventForSeason(game.season.index) === 'classic') return renderClassicCup()
  const now = isOnlineMode() ? serverNow() : Date.now()
  const ev = ensureSeasonEvents(game, now)
  const quota = eventDailyQuota(game, now)
  const enabledModes = enabledSeasonEventModesForSeason(game.season.index)
  const featured = featuredEventForSeason(game.season.index)
  const activeMode: SeasonEventMode =
    ui.seasonEventMode && isSeasonEventModeEnabled(ui.seasonEventMode, game.season.index) ? ui.seasonEventMode : featured
  const meta = EVENT_TITLES[activeMode]
  const draftUnlocked = activeMode !== 'draft' || isDraftEventUnlocked(game, now)
  const draftUnlockAt = draftEventUnlockAt(game)
  const summaryStatus = activeMode === 'draft'
    ? !draftUnlocked && draftUnlockAt !== undefined
      ? `将于 ${kickoffTimeLabel(draftUnlockAt)} 解锁`
      : !ev.draft
        ? `未开抽 · ${draftThemeForSeason(game.season.index).label}`
        : ev.draft.phase === 'drafting'
          ? `轮抽中 · ${ev.draft.seats[0].players.length}/${DRAFT_SQUAD_TARGET} 人`
          : ev.draft.phase === 'swiss'
            ? `瑞士轮第 ${ev.draft.swissRound}/${DRAFT_SWISS_ROUNDS} 轮`
            : `已完赛 · 最佳第 ${ev.draft.bestRank ?? computeDraftStandings(ev.draft).find((r) => r.isPlayer)?.rank ?? 8} 名`
    : `${ev.penalty.cleared}/${EVENT_STAGE_COUNT} 关`

  return `
    <div class="events-hero">
      <div class="events-hero-main">
        <div class="events-hero-strip">
          ${tag(`S${game.season.index} 活动`, 'gold')}
          <b class="events-hero-title">${esc(meta.name)}</b>
          <span class="events-sep">｜</span>
          <span>进度 <b>${esc(summaryStatus)}</b></span>
          <span class="events-sep">｜</span>
          ${!draftUnlocked && draftUnlockAt !== undefined
            ? `<span>距开赛 <b>${esc(unlockCountdownLabel(draftUnlockAt - now))}</b></span>`
            : `<span>次数 <b>${quota.remaining}/${quota.limit}</b> <small class="muted">(${esc(countdownText(quota.resetAt - now))})</small></span>`}
        </div>
      </div>
      ${
        enabledModes.length > 1
          ? `<div class="seg" aria-label="切换活动玩法">
        ${enabledModes.map(
          (m) =>
            `<button class="${activeMode === m ? 'active' : ''}" data-action="switch-event-mode" data-event-mode="${m}">${EVENT_TITLES[m].name}${featured === m ? ' · 本季主打' : ''}</button>`,
        ).join('')}
      </div>`
          : ''
      }
    </div>
    ${activeMode === 'draft' ? renderDraftEvent(now) : render3DStageEvent(now)}
  `
}
