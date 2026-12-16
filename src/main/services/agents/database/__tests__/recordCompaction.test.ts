import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { configureDatabase } from '../legacyRecordMigration'
import { PersistentRecordStore } from '../persistentRecordStore'
import { compactRecords } from '../recordCompaction'
import { initializeRecords } from '../recordSchema'

const seed = (filename: string, rows: Array<[string, string, string, string]> = [
  ['agent_message_parts', '["a"]', 'put', '{"v":1}'],
  ['agent_message_parts', '["a"]', 'put', '{"v":2}'],
  ['agent_message_parts', '["a"]', 'put', '{"v":3}'],
  ['sessions', '["b"]', 'put', '{"id":"b"}'],
  ['sessions', '["b"]', 'delete', '{"id":"b"}'],
  ['sessions', '["c"]', 'put', '{"id":"c"}']
]): void => {
  const db = new Database(filename)
  try {
    configureDatabase(db)
    initializeRecords(db)
    const insert = db.prepare('INSERT INTO entity_records(entity_type,entity_key,operation,payload) VALUES (?,?,?,?)')
    for (const row of rows) insert.run(...row)
  } finally {
    db.close()
  }
}

describe('compactRecords', () => {
  let directory: string
  let filename: string
  let db: Database.Database

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'record-compaction-'))
    filename = path.join(directory, 'records.db')
    seed(filename)
    db = new Database(filename)
    configureDatabase(db)
  })

  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('keeps only the latest record per identity, tombstones included', () => {
    expect(compactRecords(db)).toEqual({ removed: 3, kept: 3 })
    expect(db.prepare('SELECT entity_key, operation, payload FROM main.entity_records ORDER BY position').all()).toEqual([
      { entity_key: '["a"]', operation: 'put', payload: '{"v":3}' },
      { entity_key: '["b"]', operation: 'delete', payload: '{"id":"b"}' },
      { entity_key: '["c"]', operation: 'put', payload: '{"id":"c"}' }
    ])
  })

  it('restores record immutability after compacting', () => {
    compactRecords(db)
    expect(() => db.prepare('DELETE FROM main.entity_records WHERE position=(SELECT min(position) FROM main.entity_records)').run())
      .toThrow(/immutable/)
  })

  it('leaves history untouched when nothing is superseded', () => {
    db.close()
    rmSync(filename, { force: true })
    seed(filename, [['sessions', '["c"]', 'put', '{"id":"c"}']])
    db = new Database(filename)
    configureDatabase(db)
    expect(compactRecords(db)).toEqual({ removed: 0, kept: 1 })
    expect(db.prepare('SELECT count(*) AS count FROM main.entity_records').get()).toEqual({ count: 1 })
  })

  it('reports nothing for a database without records', () => {
    db.close()
    rmSync(filename, { force: true })
    db = new Database(filename)
    expect(compactRecords(db)).toEqual({ removed: 0, kept: 0 })
  })
})

describe('compactStorage on an open overlay store', () => {
  const schema = 'CREATE TABLE parents(id TEXT PRIMARY KEY,name TEXT NOT NULL);'
  let directory: string
  let legacy: string
  let store: PersistentRecordStore

  beforeEach(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'record-compaction-overlay-'))
    const migrationDir = path.join(directory, 'schema')
    mkdirSync(path.join(migrationDir, 'meta'), { recursive: true })
    writeFileSync(path.join(migrationDir, 'meta', '_journal.json'), JSON.stringify({ entries: [{ idx: 0, tag: 'initial' }] }))
    writeFileSync(path.join(migrationDir, 'initial.sql'), schema)
    legacy = path.join(directory, 'legacy.db')
    const source = new Database(legacy)
    try { source.exec(`${schema} INSERT INTO parents VALUES ('old','old');`) } finally { source.close() }
    store = await PersistentRecordStore.openOverlay(path.join(directory, 'records.db'), 'bigint', undefined, { legacyPaths: [legacy], migrationDir })
  })

  afterEach(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })

  const names = (): unknown[] => store.execute('SELECT id,name FROM parents ORDER BY id').rows.map(row => [...row])

  it('drops superseded versions without changing current rows or the legacy source', () => {
    store.execute("INSERT INTO parents(id,name) VALUES ('p','one')")
    store.execute("UPDATE parents SET name='two' WHERE id='p'")
    store.execute("UPDATE parents SET name='three' WHERE id='p'")

    expect(store.compactStorage()).toEqual({ removed: 2, kept: 1 })
    expect(names()).toEqual([['old', 'old'], ['p', 'three']])
    expect(store.execute("SELECT name FROM main.sqlite_master WHERE type='trigger' AND name='entity_records_no_delete'").rows).toHaveLength(1)

    store.execute("UPDATE parents SET name='four' WHERE id='p'")
    expect(names()).toEqual([['old', 'old'], ['p', 'four']])
    const source = new Database(legacy, { readonly: true })
    try { expect(source.prepare('SELECT id,name FROM parents').all()).toEqual([{ id: 'old', name: 'old' }]) } finally { source.close() }
  })
})
