import { DatabaseSync } from 'node:sqlite'

// A savepoint also works when the caller already owns a transaction. No await inside.
export function atomic<T>(db: DatabaseSync, run: () => T): T {
  db.exec('SAVEPOINT crypto_write')
  try {
    const result = run()
    db.exec('RELEASE crypto_write')
    return result
  } catch (error) {
    db.exec('ROLLBACK TO crypto_write; RELEASE crypto_write')
    throw error
  }
}

function columns(db: DatabaseSync, table: string) {
  return new Set(
    db
      .prepare('SELECT name FROM pragma_table_info(?)')
      .all(table)
      .map((r) => String(r.name)),
  )
}

// Only plugin-owned schema literals are passed here. Unversioned installs may already
// have some of the fields from earlier releases.
export function addColumns(db: DatabaseSync, table: string, definitions: string[]) {
  const present = columns(db, table)
  for (const definition of definitions) {
    const name = definition.split(' ')[0]
    if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`)
  }
}

// Treat the fresh-install DDL as the authoritative field list, even on a warm start.
function verifySchema(db: DatabaseSync, ddl: string) {
  const reference = new DatabaseSync(':memory:')
  try {
    reference.exec(ddl)
    const tables = reference
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
    for (const { name } of tables) {
      const table = String(name)
      const actual = columns(db, table)
      const missing = [...columns(reference, table)].filter((column) => !actual.has(column))
      if (missing.length) throw new Error(`${table} 缺少必要字段 ${missing.join(', ')}`)
    }
  } finally {
    reference.close()
  }
}

// Each component can be instantiated independently. Append migrations in order,
// starting at version 1. Never advance a component's version before validation.
export function migrateSchema(
  db: DatabaseSync,
  component: string,
  ddl: string,
  steps: Array<(db: DatabaseSync) => void>,
) {
  let stage = '初始化'
  try {
    atomic(db, () => {
      db.exec(
        'CREATE TABLE IF NOT EXISTS crypto_schema_versions (component TEXT PRIMARY KEY, version INTEGER NOT NULL)',
      )
      const row = db.prepare('SELECT version FROM crypto_schema_versions WHERE component=?').get(component)
      const version = Number(row?.version ?? 0)
      if (!Number.isSafeInteger(version) || version < 0 || version > steps.length) {
        throw new Error(`不支持的数据库版本 ${version}，当前支持至 ${steps.length}`)
      }
      db.exec(ddl)
      for (let index = version; index < steps.length; index++) {
        stage = `v${index} → v${index + 1}`
        steps[index](db)
      }
      stage = '校验'
      verifySchema(db, ddl)
      if (version !== steps.length) {
        db.prepare(
          'INSERT INTO crypto_schema_versions VALUES (?,?) ON CONFLICT(component) DO UPDATE SET version=excluded.version',
        ).run(component, steps.length)
      }
    })
  } catch (error) {
    throw new Error(`${component} 数据库迁移失败（${stage}）: ${String(error)}`, { cause: error })
  }
}
