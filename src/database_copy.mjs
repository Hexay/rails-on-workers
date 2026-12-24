// Read a whole SQLite database piece by piece, and build it again elsewhere. The same code runs in the Durable Object
// (src/backup.mjs) and in Node (tools/backup/client.mjs). `query(sql, ...binds)` returns the rows as objects, lazily.
const PAGE_BYTES = 2 ** 20;
const PAGE_ROWS = 1000;
export const LOADING = "durable_loading";

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const ours = (name) => !/^(sqlite_|_cf_)/.test(name) && name !== LOADING;

// Tables that others refer to come first, as a Durable Object always enforces foreign keys.
function parentsFirst(tables) {
  const byName = new Map(tables.map((table) => [table.name, table]));
  const ordered = new Set();
  const visiting = new Set();
  const visit = (table) => {
    if (ordered.has(table) || visiting.has(table)) return;
    visiting.add(table);
    for (const parent of table.parents) if (byName.has(parent)) visit(byName.get(parent));
    ordered.add(table);
  };
  tables.forEach(visit);
  return [...ordered];
}

// Returns {tables: [{name, sql, columns, parents, count}], later: [sql...], sequences: [[table, last id]...]}.
export function describe(query) {
  const master = [...query("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL")];
  const sqlOf = new Map(master.filter(({ type }) => type === "table").map(({ name, sql }) => [name, sql]));
  // a search index's own shadow tables are left out: filling the index fills them
  const names = [...query("PRAGMA table_list")]
    .filter(({ schema, type, name }) => schema === "main" && (type === "table" || type === "virtual") && ours(name))
    .map(({ name }) => name).sort();
  const tables = names.map((name) => ({
    name,
    sql: sqlOf.get(name),
    columns: [...query(`PRAGMA table_info(${quote(name)})`)].map((column) => column.name),
    parents: [...query(`PRAGMA foreign_key_list(${quote(name)})`)].map((key) => key.table).filter((parent) => parent !== name),
    count: [...query(`SELECT COUNT(*) AS n FROM ${quote(name)}`)][0].n,
  }));
  const later = master.filter(({ type, name }) => type !== "table" && ours(name)).map(({ sql }) => sql);
  const sequences = sqlOf.has("sqlite_sequence")
    ? [...query("SELECT name, seq FROM sqlite_sequence ORDER BY name")].filter(({ name }) => ours(name)).map(({ name, seq }) => [name, seq])
    : [];
  return { tables: parentsFirst(tables), later, sequences };
}

// The rows after the rowid `after` (null for the start), up to about 1 MiB: {rows: [[rowid, ...values]...], done}.
// Gotcha: every query is read to its end, as a table with an unfinished one cannot be dropped later.
export function readPage(query, { name, columns }, after) {
  const from = `FROM ${quote(name)} WHERE ${after === null ? "?1 IS NULL" : "rowid > ?1"}`;
  const length = columns.map((column) => `COALESCE(LENGTH(${quote(column)}), 0)`).join(" + ");
  const sizes = [...query(`SELECT rowid AS r, ${length} AS size ${from} ORDER BY rowid LIMIT ${PAGE_ROWS}`, after)];
  if (!sizes.length) return { rows: [], done: true };
  let bytes = 0;
  const full = sizes.findIndex(({ size }) => (bytes += size) >= PAGE_BYTES);
  const last = full === -1 ? sizes.length - 1 : full;

  const list = columns.map((column, i) => `${quote(column)} AS c${i}`).join(", ");
  const rows = [...query(`SELECT rowid AS r, ${list} ${from} AND rowid <= ?2 ORDER BY rowid`, after, sizes[last].r)]
    .map((row) => [row.r, ...columns.map((_, i) => row[`c${i}`])]);
  // JavaScript has rounded it already
  const rounded = (value) => typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER;
  if (rows.some((row) => row.some(rounded))) throw new Error(`${name} has a number too large to copy exactly`);
  return { rows, done: last === sizes.length - 1 && sizes.length < PAGE_ROWS };
}

export function dropAll(query) {
  for (const { type, name } of [...query("SELECT type, name FROM sqlite_master WHERE type IN ('view', 'trigger')")]) {
    if (ours(name)) query(`DROP ${type} IF EXISTS ${quote(name)}`);
  }
  for (const { name } of describe(query).tables.reverse()) query(`DROP TABLE ${quote(name)}`);
}

// Repeating a page does no harm.
export function writePage(query, { name, columns }, rows) {
  const into = ["rowid", ...columns.map(quote)].join(", ");
  const sql = `INSERT OR REPLACE INTO ${quote(name)} (${into}) VALUES (${["?", ...columns.map(() => "?")].join(", ")})`;
  for (const row of rows) query(sql, ...row);
}

// Everything that is quicker or safer once the rows are there. Throws if any row is missing.
export function complete(query, { tables, later, sequences }) {
  for (const { name, count } of tables) {
    const [{ n }] = [...query(`SELECT COUNT(*) AS n FROM ${quote(name)}`)];
    if (n !== count) throw new Error(`${name} has ${n} rows instead of ${count}`);
  }
  for (const sql of later) query(sql);
  for (const [name, seq] of sequences) {
    query("DELETE FROM sqlite_sequence WHERE name = ?", name);
    query("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", name, seq);
  }
  const orphans = [...query("PRAGMA foreign_key_check")].length;
  if (orphans) throw new Error(`${orphans} rows refer to rows that are missing`);
}
