import type { DatabaseSync } from 'node:sqlite'
import type { AccountPart, MatchDetailWrite, SeasonFixturesWrite } from './account-parts.ts'
import type { WorldPartRow } from './world-parts.ts'

export function prepareAccountParts(db: DatabaseSync): (id: string, parts: readonly AccountPart[]) => void
export function prepareColdDataWriters(db: DatabaseSync): (
  id: string,
  matchDetails?: readonly MatchDetailWrite[],
  seasonFixtures?: readonly SeasonFixturesWrite[],
  prunedMatchIds?: readonly string[],
) => void
export function prepareWorldPartsWriter(db: DatabaseSync): (
  upserts?: readonly WorldPartRow[],
  deletes?: readonly string[],
) => void
