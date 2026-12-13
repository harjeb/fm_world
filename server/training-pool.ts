import { fork, type ChildProcess } from 'node:child_process'
import type { TourGame, TourRequest, Tours } from '../src/game/tours/model.ts'
import os from 'node:os'
import { mergeChemistryTraining } from '../src/game/chemistry.ts'
import type { CoachBondDesignation } from '../src/game/legend-coach-bond.ts'
import type { Chemistry, GameState, Player, PlayerCard, TrainingAutoConfig, TrainingSession } from '../src/game/types.ts'
import type { runAgentBatchTraining } from './agent-batch-training.ts'

export type TrainingSettleWorkerRequest = {
  id: number
  kind: 'settle-round'
  game: GameState
  playerId: string
  now: number
}

export type TrainingBatchWorkerRequest = {
  id: number
  kind: 'batch-training'
  game: GameState
  body: Record<string, unknown>
  now: number
}

export type TrainingWorkerRequest = TrainingSettleWorkerRequest | TrainingBatchWorkerRequest
  | { id: number; kind: 'tour'; game: TourGame; action: TourRequest; at: number }

export type TrainingSettleWorkerResult =
  | {
    ok: true
    card: PlayerCard
    cardSeq: number
    chemistry?: Chemistry
    trainingAutoByPlayer?: Record<string, TrainingAutoConfig>
  }
  | {
    ok: false
    error: string
  }

export type TrainingBatchWorkerResult = {
  outcome: ReturnType<typeof runAgentBatchTraining>
  rosterEnergy?: Array<{ id: string; energy?: number; energyAt?: number }>
  training?: Record<string, TrainingSession>
  candidates?: Record<string, Player>
  cards?: PlayerCard[]
  cardSeq?: number
  recycledCardIds?: string[]
  trainingPoints?: number
  trainingBooksByPlayer?: Record<string, string[]>
  trainingAutoByPlayer?: Record<string, TrainingAutoConfig>
  chemistry?: Chemistry
  coachBond?: CoachBondDesignation
}

export type TrainingWorkerOkResponse = { id: number; ok: true; settle?: TrainingSettleWorkerResult; batch?: TrainingBatchWorkerResult; tours?: Tours }
export type TrainingWorkerResponse =
  | TrainingWorkerOkResponse
  | { id: number; ok: false; error: string }

/**
 * Strip dead multi-megabyte sections before IPC serialization while keeping all
 * training, match-exchange, book, club-bond, and card fields intact.
 */
export function buildTrainingGameSnapshot(
  game: GameState,
  options: { playerId?: string; start?: TrainingSession; cardSeq?: number } = {},
): GameState {
  const playerClub = game.world?.clubs.find((club) => club.id === 'player')
  const snapshot: GameState = {
    ...game,
    matchHistory: [],
    challengeHistory: [],
    seasonHistory: [],
    freeStars: [],
    season: {
      ...game.season,
      table: [],
      fixtures: [],
    },
    ...(game.world ? {
      world: {
        ...game.world,
        clubs: playerClub ? [playerClub] : [],
        divisions: [],
        starAges: {},
        seasonCups: undefined,
        newsEditions: undefined,
        dailyBestXI: undefined,
        dailyBestXIPerf: undefined,
      },
    } : {}),
    ...(game.pve ? {
      pve: {
        ...game.pve,
        cupSeason: undefined,
      },
    } : {}),
    seasonEvents: undefined,
    scoutReports: undefined,
    scoutExpeditions: undefined,
    appearances: undefined,
    board: undefined,
    activeMatch: undefined,
    transferOffers: undefined,
    transferNews: undefined,
    reserveStars: undefined,
    aiClubs: undefined,
  }
  const internal = snapshot as GameState & { completedTrainingRounds?: unknown; trainingStarts?: unknown; recycledCardIds?: string[] }
  delete internal.completedTrainingRounds
  delete internal.trainingStarts
  if (options.playerId && options.start) {
    snapshot.training = { [options.playerId]: options.start }
    snapshot.candidates = {}
    snapshot.cards = (game.cards ?? []).filter((card) => card.playerId === options.playerId)
    if (options.cardSeq !== undefined) snapshot.cardSeq = options.cardSeq
    delete internal.recycledCardIds
  }
  return snapshot
}

const WORKER_TIMEOUT_MS = 45_000

/**
 * Persistent low-priority child-process runner for CPU-heavy training round simulations
 * so Node's HTTP event loop stays responsive during settle-round and batch training.
 */
export class TrainingWorkerPool {
  private child: ChildProcess | null = null
  private nextId = 0
  private closed = false
  private queue: Promise<void> = Promise.resolve()
  private cancelCurrent: ((error: Error) => void) | null = null

  async tour(game: TourGame, action: TourRequest, at: number): Promise<Tours> {
    const result = await this.enqueue(id => ({ id, kind: 'tour', game, action, at }))
    if (!result.tours) throw new Error('挑战比赛未返回结果')
    return result.tours
  }

  async settleRound(game: GameState, playerId: string, now: number): Promise<TrainingSettleWorkerResult> {
    const reply = await this.enqueue((id) => ({ id, kind: 'settle-round', game, playerId, now }))
    if (!reply.settle) throw new Error('训练子进程未返回结算结果')
    return reply.settle
  }

  async batchTraining(game: GameState, body: Record<string, unknown>, now: number): Promise<TrainingBatchWorkerResult> {
    const reply = await this.enqueue((id) => ({ id, kind: 'batch-training', game, body, now }))
    if (!reply.batch) throw new Error('训练子进程未返回批量培养结果')
    return reply.batch
  }

  private enqueue(makeRequest: (id: number) => TrainingWorkerRequest): Promise<TrainingWorkerOkResponse> {
    const run = this.queue.then(() => {
      if (this.closed) throw new Error('训练计算队列已关闭')
      return this.runInWorker(makeRequest(++this.nextId))
    })
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private ensureWorker(): ChildProcess {
    if (this.child) return this.child
    const compiled = import.meta.url.endsWith('.mjs') || import.meta.url.endsWith('.js')
    const workerUrl = new URL(compiled ? './training-worker.mjs' : './training-worker.ts', import.meta.url)
    const child = fork(workerUrl, [], {
      execArgv: compiled ? ['--max-old-space-size=256'] : ['--import', 'tsx', '--max-old-space-size=256'],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced',
      env: {
        PATH: process.env.PATH,
        LANG: process.env.LANG,
        TZ: process.env.TZ,
        NODE_ENV: 'production',
        UV_THREADPOOL_SIZE: '1',
        GOMAXPROCS: '1',
        RAYON_NUM_THREADS: '1',
      },
    })
    try { if (child.pid) os.setPriority(child.pid, 10) } catch { /* Non-POSIX platforms keep normal priority. */ }
    child.stderr?.on('data', (data) => console.error(String(data).trim()))
    this.child = child
    return child
  }

  private runInWorker(request: TrainingWorkerRequest): Promise<TrainingWorkerOkResponse> {
    const child = this.ensureWorker()
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        clearTimeout(timeout)
        child.off('message', onMessage)
        child.off('exit', onExit)
        child.off('error', onError)
        this.cancelCurrent = null
      }
      const fail = (error: Error, killWorker = false) => {
        if (settled) return
        settled = true
        cleanup()
        if (killWorker) this.stopWorker()
        reject(error)
      }
      const timeoutMessage = request.kind === 'tour' ? '挑战比赛模拟超时，请重试' : '批量培养计算超时'
      const timeout = setTimeout(() => fail(new Error(timeoutMessage), true), WORKER_TIMEOUT_MS)
      const onError = (error: Error) => fail(error, true)
      const onExit = (code: number | null) => {
        if (this.child === child) this.child = null
        fail(new Error(`训练计算子进程退出 (${code})`))
      }
      const onMessage = (reply: TrainingWorkerResponse) => {
        if (!reply || reply.id !== request.id) return
        if (settled) return
        settled = true
        cleanup()
        if (reply.ok) resolve(reply)
        else reject(new Error(reply.error))
      }
      this.cancelCurrent = (error) => fail(error)
      child.on('message', onMessage)
      child.once('exit', onExit)
      child.once('error', onError)
      child.send(request, (error) => {
        if (error) fail(error, true)
      })
    })
  }

  private stopWorker(): void {
    const child = this.child
    this.child = null
    if (child) {
      child.removeAllListeners('exit')
      child.kill()
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.cancelCurrent?.(new Error('训练计算队列已关闭'))
    this.stopWorker()
  }
}

export function applyBatchTrainingWorkerResult(
  game: GameState,
  reply: TrainingBatchWorkerResult,
  snapshotPoints: number,
  at: number,
): void {
  if (reply.rosterEnergy?.length) {
    const byId = new Map(reply.rosterEnergy.map((item) => [item.id, item]))
    for (const player of game.roster) {
      const next = byId.get(player.id)
      if (!next) continue
      if (next.energy !== undefined) player.energy = next.energy
      if (next.energyAt !== undefined) player.energyAt = next.energyAt
    }
  }
  if (reply.training) game.training = reply.training
  if (reply.candidates) game.candidates = reply.candidates
  if (reply.cards) game.cards = reply.cards
  if (reply.cardSeq !== undefined) game.cardSeq = Math.max(game.cardSeq ?? 0, reply.cardSeq)
  if (reply.recycledCardIds?.length) {
    const ledger = game as GameState & { recycledCardIds?: string[] }
    ledger.recycledCardIds = [...new Set([...(ledger.recycledCardIds ?? []), ...reply.recycledCardIds])]
  }
  if (reply.trainingPoints !== undefined) {
    const delta = reply.trainingPoints - snapshotPoints
    game.trainingPoints = Math.max(0, (game.trainingPoints ?? 0) + delta)
  }
  if (reply.trainingBooksByPlayer) game.trainingBooksByPlayer = reply.trainingBooksByPlayer
  if (reply.trainingAutoByPlayer) game.trainingAutoByPlayer = reply.trainingAutoByPlayer
  if (reply.coachBond) game.coachBond = reply.coachBond
  const rosterIds = new Set(game.roster.map((player) => player.id))
  mergeChemistryTraining(game, reply.chemistry, rosterIds, at, game.season.gameDayMs, { prune: false })
}

