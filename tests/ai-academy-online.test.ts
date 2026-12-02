import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import { readStoredWorld } from './account-storage-helpers.ts'

it('全新共享世界每支 AI 队提拔一次，服务器重启沿用同一青年名单', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'fm-ai-academy-'))
  const options = { dataDir, tickMs: 0, now: () => 1_800_000_000_000 }
  try {
    createAppServer(options).close()
    const first = readStoredWorld(dataDir)
    const youthByClub = (stored: typeof first) => Object.fromEntries(Object.entries(stored.teams ?? {}).map(([id, team]) => [id,
      team.players.filter((player) => player.age === 16 && player.youthOrigin?.aiIntake?.seasonIndex === 1).map((player) => player.id),
    ]))
    const original = youthByClub(first)
    expect(Object.keys(original)).toHaveLength(first.world.clubs.length)
    for (const ids of Object.values(original)) expect(ids).toHaveLength(1)
    createAppServer(options).close()
    expect(youthByClub(readStoredWorld(dataDir))).toEqual(original)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
}, 30_000)
