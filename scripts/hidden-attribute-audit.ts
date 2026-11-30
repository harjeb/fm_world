import { startTrainingWithSupport, runAutoTraining, startSingleChallenge, restoreActiveEngine } from '../src/game/actions.ts'
import { caOf } from '../src/game/ca.ts'
import { PLAYER_SEEDS, createPlayerFromSeed } from '../src/game/data/players.ts'
import { economyOf } from '../src/game/economy.ts'
import { isMainAttr } from '../src/game/scale.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ALL_ATTRIBUTES, FIELD_ATTRIBUTES, type AttrKey, type Player } from '../src/game/types.ts'

/** 同球员、同种子、同设施比较旧规则与新规则；不访问或修改线上存档。 */
const now = Date.UTC(2026, 10, 29, 3)
const base = createInitialGame(211)
const stars = [
  ...PLAYER_SEEDS.filter(player => player.pos === 'GK' && player.tier >= 4).slice(0, 1),
  ...PLAYER_SEEDS.filter(player => player.pos !== 'GK' && player.tier >= 4).slice(0, 5),
].map(createPlayerFromSeed)

type Outcome = { candidate: Player; hidden: readonly AttrKey[]; initialCa: number; finalCa: number }
function simulate(star: Player, index: number, stage: number, legacy: boolean, points = 0): Outcome {
  const game = structuredClone(base)
  game.season.index = 3
  game.trainingPoints = points
  const economy = economyOf(game)
  for (const key of ['stadium', 'academy', 'medical', 'shop', 'sponsor', 'psychology', 'tactics'] as const) economy[key] = stage
  const player = structuredClone(star)
  const gk = player.positions.GK > 0
  const oldSlot = game.roster.find(item => (item.positions.GK > 0) === gk)!
  player.id = oldSlot.id
  game.roster[game.roster.indexOf(oldSlot)] = player
  const initialCa = caOf(player.attrs, gk)
  const started = startTrainingWithSupport(game, player.id, 30_000 + index * 10, [], points, false, now)
  if (!started.ok) throw new Error(started.error)
  if (legacy) delete game.training[player.id].hiddenCeilingVersion
  const run = runAutoTraining(game, player.id, 160, { preferEquippedBooks: true, now, persist: false })
  if (!run.ok || !run.completed) throw new Error(run.error ?? '培养未完成')
  const candidate = game.training[player.id].candidate
  const hidden = (gk ? ALL_ATTRIBUTES : FIELD_ATTRIBUTES).filter(key => !isMainAttr(key, gk))
  return { candidate, hidden, initialCa, finalCa: caOf(candidate.attrs, gk) }
}

for (const stage of [5, 15, 25]) {
  const comparisons = stars.map((star, index) => ({ old: simulate(star, index, stage, true), next: simulate(star, index, stage, false) }))
  const changes = comparisons.map(({ old, next }) => next.finalCa - old.finalCa)
  const overflow = comparisons.flatMap(({ next }) => next.hidden.map(key => next.candidate.attrs[key]))
  const changedMain = comparisons.filter(({ old, next }) => ALL_ATTRIBUTES.some(key =>
    isMainAttr(key, next.candidate.positions.GK > 0) && old.candidate.attrs[key] !== next.candidate.attrs[key])).length
  console.log(JSON.stringify({
    facilityStage: stage, sampleCards: comparisons.length, initialCaUnchanged: comparisons.every(({ old, next }) => old.initialCa === next.initialCa),
    mainAttrsChangedCards: changedMain, averageNewCaChange: Math.round(changes.reduce((sum, item) => sum + item, 0) / changes.length * 100) / 100,
    minNewCaChange: Math.round(Math.min(...changes) * 100) / 100, maxNewCaChange: Math.round(Math.max(...changes) * 100) / 100,
    hiddenOver20: overflow.filter(value => value > 20).length, hiddenAt40: overflow.filter(value => value >= 40 - 1e-9).length,
  }))
}

if (process.argv.includes('--stress')) {
  const stressPlayers = [
    ...PLAYER_SEEDS.filter(player => player.pos === 'GK' && player.tier >= 4).slice(0, 2),
    ...PLAYER_SEEDS.filter(player => player.pos !== 'GK' && player.tier >= 4).slice(0, 10),
  ].map(createPlayerFromSeed)
  const results = stressPlayers.map((player, index) => simulate(player, index + 500, 25, false, 30))
  const hidden = results.flatMap(({ hidden, candidate }) => hidden.map(key => candidate.attrs[key]))
  const teamworks = results.map(({ candidate }) => candidate.attrs.teamwork)
  console.log(JSON.stringify({
    scenario: 'max-facilities-30-points', sampleCards: results.length,
    hiddenOver20: hidden.filter(value => value > 20).length, hiddenAt40: hidden.filter(value => value >= 40 - 1e-9).length,
    minTeamwork: Math.round(Math.min(...teamworks) * 10) / 10, maxTeamwork: Math.round(Math.max(...teamworks) * 10) / 10,
  }))
}

// 极端对照：整支队伍所有非主属性从 20 换到 30，其余条件和比赛种子完全相同。
if (process.argv.includes('--matches')) {
  const dateNow = Date.now
  Date.now = () => Date.UTC(2026, 10, 20, 8)
  try {
    const scores: { home: number; away: number }[][] = []
    const matchCount = Math.max(1, Math.min(200, Number(process.env.MATCH_COUNT) || 12))
    for (let seed = 1; seed <= matchCount; seed++) {
      const pair = []
      for (const value of [20, 30]) {
        const game = createInitialGame(seed * 100 + 7)
        for (const player of game.roster) {
          const gk = player.positions.GK > 0
          for (const key of gk ? ALL_ATTRIBUTES : FIELD_ATTRIBUTES) if (!isMainAttr(key, gk)) player.attrs[key] = value
        }
        const started = startSingleChallenge(game, game.aiTeams[0].id)
        if (!started.ok) throw new Error(started.error)
        pair.push(restoreActiveEngine(game)!.simulate().score)
      }
      scores.push(pair)
    }
    const goalDifference = (index: number) => scores.reduce((sum, pair) => sum + pair[index].home - pair[index].away, 0)
    console.log(JSON.stringify({ scenario: 'extreme-all-hidden-20-vs-30', pairedMatches: scores.length,
      winsAt20: scores.filter(pair => pair[0].home > pair[0].away).length, winsAt30: scores.filter(pair => pair[1].home > pair[1].away).length,
      goalDifferenceAt20: goalDifference(0), goalDifferenceAt30: goalDifference(1),
    }))
  } finally {
    Date.now = dateNow
  }
}
