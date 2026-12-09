import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { SET_PIECE_ROUTINES_VERSION, defaultSetPieceRoutines } from '../src/game/set-piece-routines.ts'
import type { GameState } from '../src/game/types.ts'

const dirs: string[] = []
const apps = new Set<AppServer>()
const now = () => Date.UTC(2026, 11, 8, 1)
afterEach(async () => {
  for (const app of apps) await app.shutdown()
  apps.clear()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})
async function start(dir: string) {
  const app = createAppServer({ dataDir: dir, tickMs: 0, now })
  apps.add(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
}
const headers = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })
type State = { game: GameState; revision: number }
async function register(base: string, username: string): Promise<State & { token: string }> {
  const response = await fetch(`${base}/api/register`, { method: 'POST', headers: headers(''), body: JSON.stringify({ username, password: 'local-test-123' }) })
  expect(response.status).toBe(201)
  return response.json()
}
async function save(base: string, token: string, state: State) {
  return fetch(`${base}/api/game`, {
    method: 'PUT', headers: headers(token), body: JSON.stringify({ game: state.game, baseRevision: state.revision }),
  })
}

describe('set-piece routine online authority', () => {
  it('rejects invalid v2 routines and persists a valid sanitized plan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-set-piece-online-'))
    dirs.push(dir)
    const base = await start(dir)
    const coach = await register(base, 'set_piece_a')
    const state = coach

    const invalid = structuredClone(state) as unknown as State
    invalid.game.lineup.setPieceRoutines = { version: SET_PIECE_ROUTINES_VERSION, routines: [], active: {} }
    expect((await save(base, coach.token, invalid)).status).toBe(400)

    const valid = structuredClone(state) as unknown as State
    valid.game.lineup.setPieceRoutines = defaultSetPieceRoutines()
    valid.game.lineup.setPieceRoutines.routines[0].name = '角球近点'
    expect((await save(base, coach.token, valid)).status).toBe(200)
    const after = await (await fetch(`${base}/api/game`, { headers: headers(coach.token) })).json() as State
    expect(after.game.lineup.setPieceRoutines?.version).toBe(SET_PIECE_ROUTINES_VERSION)
    expect(after.game.lineup.setPieceRoutines?.routines[0].name).toBe('角球近点')
  })

  it('migrates an old client save without the new field instead of losing the old plan', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-set-piece-online-'))
    dirs.push(dir)
    const base = await start(dir)
    const coach = await register(base, 'set_piece_b')
    const state = structuredClone(coach) as unknown as State
    state.game.lineup.setPiecePlan = { corners: { delivery: 'near_post' } }
    delete state.game.lineup.setPieceRoutines
    expect((await save(base, coach.token, state)).status).toBe(200)
    const after = await (await fetch(`${base}/api/game`, { headers: headers(coach.token) })).json() as State
    expect(after.game.lineup.setPiecePlan?.corners?.delivery).toBe('near_post')
    expect(after.game.lineup.setPieceRoutines?.version).toBe(SET_PIECE_ROUTINES_VERSION)
    expect(after.game.lineup.setPieceRoutines?.routines.find(routine => routine.kind === 'corner')?.sides.left.target).toBe('near')
  })
})
