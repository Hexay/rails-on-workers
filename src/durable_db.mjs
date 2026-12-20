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

// schema: {statements: [sql...]} captured at build time. Only applied to an empty database.
// TODO: apply new migrations to a database that already has a schema.
export function applySchema(db, schema) {
  const existing = db.exec("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").rows;
  if (existing.length) return;
  db.transaction(() => { for (const statement of schema.statements) db.exec(statement); });
}
