// Durable Object storage as the database interface src/host.mjs expects.
export function durableDb(storage) {
  const sql = storage.sql;
  return {
    exec(query, binds = []) {
      const cursor = sql.exec(query, ...binds);
      const rows = cursor.raw().toArray();
      // rowsWritten also counts index writes, so ask SQLite for the row count
      const changes = cursor.rowsWritten > 0 ? sql.exec("SELECT changes() AS c").one().c : 0;
      return { cols: cursor.columnNames, rows, changes };
    },
    transaction: (fn) => storage.transactionSync(fn),
  };
}

// Tables of this runtime rather than the app: the job queue (src/jobs.mjs), the cache (durable_cache_store.rb) and
// uploaded files (durable_service.rb).
// Rails migrations do not know them; names start with durable_ so that dumpSchema can leave them out.
export function prepareInternalTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS durable_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_at INTEGER NOT NULL, payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS durable_cache (
    id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL, expires_at REAL)`);
  db.exec("CREATE TABLE IF NOT EXISTS durable_files (key TEXT PRIMARY KEY, data BLOB NOT NULL)");
}

// schema: {statements: [sql...], versions: [string...]} captured at build time. Creates the schema in an
// empty database. Returns true if an existing database lacks some of the versions and needs Rails to migrate it.
export function prepareDatabase(db, schema) {
  const existing = db.exec("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").rows;
  if (!existing.length) {
    db.transaction(() => { for (const statement of schema.statements) db.exec(statement); });
    return false;
  }
  const applied = new Set(db.exec("SELECT version FROM schema_migrations").rows.map(([version]) => version));
  return schema.versions.some((version) => !applied.has(version));
}
