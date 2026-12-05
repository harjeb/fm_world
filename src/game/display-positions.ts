import { DETAILED_POSITIONS, detailedPositionValue, isDetailedPosition, normalizePitchPosition, type MainDetailedPositionSource } from './detailed-positions.ts'
import type { DetailedPosition, GameState } from './types.ts'

export const DISPLAY_POSITION_MIN = 70

type DisplayPositionsGame = Pick<GameState, 'roster' | 'playerDisplayPositions'>
type DisplayPositionPlayer = MainDetailedPositionSource & { id?: string }

function canDisplayPosition(player: MainDetailedPositionSource, position: DetailedPosition): boolean {
  return (player.positions.GK > 0) === (position === 'GK') && detailedPositionValue(player, position) >= DISPLAY_POSITION_MIN
}

export function displayPositionOptions(player: MainDetailedPositionSource): DetailedPosition[] {
  return DETAILED_POSITIONS.filter(position => canDisplayPosition(player, position))
    .sort((a, b) => detailedPositionValue(player, b) - detailedPositionValue(player, a))
}

/** Invalid for the current card? Fall back to automatic display until usable again. */
export function customDisplayPosition(game: DisplayPositionsGame | undefined, player: DisplayPositionPlayer): DetailedPosition | undefined {
  if (!game?.roster?.length) return undefined
  const raw = player.id && game.playerDisplayPositions?.[player.id]
  const position = normalizePitchPosition(raw)
  return isDetailedPosition(position) && canDisplayPosition(player, position) && game.roster.some(own => own.id === player.id) ? position : undefined
}

/** Club-private display preference. Never changes a player build, attributes, or lineup. */
export function setPlayerDisplayPosition(game: DisplayPositionsGame, playerId: string, position: unknown): { ok: boolean; changed?: boolean; error?: string } {
  const player = game.roster.find(item => item.id === playerId)
  if (!player) return { ok: false, error: '只能为本队球员设置显示位置。' }
  const normalized = position === null ? null : normalizePitchPosition(position)
  if (normalized !== null && (!isDetailedPosition(normalized) || !canDisplayPosition(player, normalized))) {
    return { ok: false, error: `请从当前球员卡熟练度 ${DISPLAY_POSITION_MIN} 及以上的位置中选择。` }
  }
  if ((game.playerDisplayPositions?.[playerId] ?? null) === normalized) return { ok: true }
  const next = { ...game.playerDisplayPositions }
  if (normalized === null) delete next[playerId]
  else next[playerId] = normalized
  game.playerDisplayPositions = next
  return { ok: true, changed: true }
}
