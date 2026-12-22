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
    // Everything needed to recreate the migrated database elsewhere, including rows that migrations inserted.
    dumpSchema() {
      const own = "name NOT LIKE 'sqlite_%' AND name NOT LIKE 'durable_%'";
      const tables = db.prepare(`SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND type <> 'view' AND ${own}`).all();
      // these come into being with the virtual table they belong to
      const shadows = new Set(tables.filter((t) => t.type === "shadow").map((t) => t.name));
      const statements = db.prepare(`SELECT sql, tbl_name FROM sqlite_master WHERE sql IS NOT NULL AND ${own} AND tbl_name NOT LIKE 'durable_%'`)
        .all().filter((r) => !shadows.has(r.tbl_name)).map((r) => r.sql);
      for (const { name, type } of tables.filter((t) => !shadows.has(t.name))) {
        const rows = db.prepare(`SELECT * FROM "${name}"`).all();
        if (rows.length && type === "virtual") throw new Error(`migrations filled the virtual table ${name}, which cannot be copied`);
        for (const row of rows) {
          const columns = Object.keys(row).map((c) => `"${c}"`).join(", ");
          statements.push(`INSERT INTO "${name}" (${columns}) VALUES (${Object.values(row).map(quote).join(", ")})`);
        }
      }
      const versions = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version);
      return { statements, versions };
    },
  };
}

function quote(v) {
  if (v === null) return "NULL";
  if (typeof v === "number") return String(v);
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString("hex")}'`;
  return `'${String(v).replaceAll("'", "''")}'`;
}
