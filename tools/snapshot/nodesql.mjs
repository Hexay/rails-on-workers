// Build-time stand-in for Durable Object SQLite, same interface as src/durable_db.mjs.
import { DatabaseSync } from "node:sqlite";

export function nodeDb() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  return {
    exec(query, binds = [], batch = false) {
      if (batch) { db.exec(query); return { cols: [], rows: [], changes: 0 }; }
      const statement = db.prepare(query);
      const cols = statement.columns().map((c) => c.name);
      if (!cols.length) return { cols, rows: [], changes: Number(statement.run(...binds).changes) };
      const rows = statement.all(...binds).map((row) => cols.map((c) => row[c]));
      return { cols, rows, changes: Number(db.prepare("SELECT changes() AS c").get().c) };
    },
    transaction(fn) {
      const name = `sp${depth++}`;
      db.exec(`SAVEPOINT ${name}`);
      try {
        fn();
        db.exec(`RELEASE ${name}`);
      } catch (e) {
        db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
        throw e;
      } finally {
        depth--;
      }
    },
    // Everything needed to recreate the migrated, empty database elsewhere.
    dumpSchema() {
      const statements = db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND tbl_name NOT LIKE 'durable_%'").all().map((r) => r.sql);
      const quote = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
      for (const table of ["schema_migrations", "ar_internal_metadata"]) {
        for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
          statements.push(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(quote).join(", ")})`);
        }
      }
      const versions = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version);
      return { statements, versions };
    },
  };
}
