import { expect, it } from 'vitest'
import { SpectateRooms } from '../server/spectate-room.ts'
import { SPECTATE_ROOM_MESSAGE_LIMIT } from '../src/game/spectate.ts'

it('keeps a bounded history after full time and expires it without reopening the room', () => {
  const rooms = new SpectateRooms<string>()
  const matchId = 'cup-match'
  rooms.join(matchId, 'viewer', 1)
  for (let i = 0; i <= SPECTATE_ROOM_MESSAGE_LIMIT; i++) {
    rooms.append(matchId, { id: `msg-${i}`, matchId, userId: 'u', userName: '观众', clubName: '测试队', text: '好球', at: 2 + i })
  }

  rooms.finish(matchId, 1_000)
  expect([...rooms.subscribers(matchId)]).toEqual([])
  expect([...rooms.activeMatchIds()]).toEqual([])
  expect(rooms.recent(matchId)).toHaveLength(SPECTATE_ROOM_MESSAGE_LIMIT)
  expect(rooms.recent(matchId)[0].id).toBe('msg-1')
  expect(rooms.recent(matchId).at(-1)?.id).toBe(`msg-${SPECTATE_ROOM_MESSAGE_LIMIT}`)

  rooms.finish(matchId, 1_500)
  rooms.pruneStale(1_501, 500)
  expect(rooms.recent(matchId)).toEqual([])
})
