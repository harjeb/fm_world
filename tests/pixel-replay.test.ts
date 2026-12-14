import { describe, expect, it } from 'vitest'
import { pixelClips } from '../src/game/pixel/replay.ts'
import { renderPixels } from '../src/ui/pixel/render.ts'
import type { MatchRecord } from '../src/game/types.ts'

const record = {
  id: 'demo',
  homeName: 'A',
  awayName: 'B',
  playerStats: [],
  score: { home: 2, away: 0 },
  keyEvents: [{ type: 'save', team: 'away', seq: 2, clock: 230, text: '门将 扑出射门' }],
  goalDetails: [210, 245].map((clock) => ({
    playerId: '9',
    playerName: '9',
    number: 0,
    assistName: '8',
    side: 'home',
    clock,
    origin: { x: 86, y: 30 },
    distance: 15,
    bodyPart: 'left',
    technique: 'power',
    situation: 'open',
    target: 'top_right',
  })),
} as unknown as MatchRecord
describe('像素战报', () => {
  it('无事件时不生成虚构镜头', () => expect(pixelClips({ ...record, keyEvents: [], goalDetails: [] })).toEqual([]))
  it('按原进球下标定位并保留门将队别和零号', () => {
    const clips = pixelClips(record)
    expect(clips.map((c) => c.goalIndex)).toEqual([0, undefined, 1])
    expect(clips[1].side).toBe('home')
    expect(clips[2].striker.number).toBe(0)
    expect(clips[2].scoreBefore.home).toBe(1)
    expect(clips[2].scoreAfter.home).toBe(2)
  })
  it('倒拖后同一时刻像素一致', () => {
    const [c] = pixelClips(record)
    for (const cam of [0, 1, 2]) {
      const buf = new Uint8Array(240 * 135)
      renderPixels(buf, 240, c, c.leadInSec, cam)
      const expected = buf.slice()
      expect(new Set(buf).size).toBe(5)
      renderPixels(buf, 240, c, c.totalSec, cam)
      expect(buf.some((v, i) => v !== expected[i])).toBe(true)
      renderPixels(buf, 240, c, c.leadInSec, cam)
      expect(buf.every((v, i) => v === expected[i])).toBe(true)
    }
  })
})
