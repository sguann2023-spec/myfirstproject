import type Database from 'better-sqlite3'

import { checkpoint } from './recordConstraintUpgrade'
import { RECORD_DELETE_TRIGGER } from './recordSchema'

const DELETE_BATCH = 2000

export interface RecordCompactionResult { removed: number; kept: number }

/**
 * Drop superseded record versions on an open connection and return their pages.
 * Only the latest record of every identity survives, tombstones included, so
 * current views and legacy-source shadowing stay identical.
 */
export function compactRecords(db: Database.Database): RecordCompactionResult {
  if (!db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='entity_records'").get()) return { removed: 0, kept: 0 }
  const total = Number((db.prepare('SELECT count(*) AS count FROM main.entity_records').get() as { count: number | bigint }).count)
  const doomed = db.prepare(`SELECT e.position AS position FROM main.entity_records e
      WHERE EXISTS (SELECT 1 FROM main.entity_records l WHERE l.entity_type=e.entity_type AND l.entity_key=e.entity_key AND l.position>e.position)
      ORDER BY e.position`).all() as Array<{ position: number | bigint }>
  if (!doomed.length) return { removed: 0, kept: total }

  db.exec('DROP TRIGGER IF EXISTS main.entity_records_no_delete')
  try {
    const remove = db.prepare('DELETE FROM main.entity_records WHERE position=?')
    const removeBatch = db.transaction((positions: Array<number | bigint>) => { for (const position of positions) remove.run(position) })
    for (let index = 0; index < doomed.length; index += DELETE_BATCH) {
      removeBatch(doomed.slice(index, index + DELETE_BATCH).map(row => row.position))
      // Folding the WAL back keeps the log from outgrowing the space the rewrite frees.
      checkpoint(db)
    }
  } finally {
    db.exec(RECORD_DELETE_TRIGGER)
  }
  // Only the record database is rewritten; attached legacy sources stay as they are.
  db.exec('VACUUM main')
  return { removed: doomed.length, kept: total - doomed.length }
}
