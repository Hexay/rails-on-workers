// Check src/database_copy.mjs on what real apps rarely have: long tables, large rows, odd names and values, cycles.
// usage: node tools/backup/copycheck.mjs
import { DatabaseSync } from "node:sqlite";
import { decode, encode } from "../../src/backup_json.mjs";
import { complete, describe, dropAll, readPage, writePage } from "../../src/database_copy.mjs";

const open = () => {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  return (sql, ...binds) => {
    const statement = db.prepare(sql);
    if (/^(SELECT|PRAGMA)/.test(sql)) return statement.iterate(...binds);
    statement.run(...binds);
    return [];
  };
};
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}${got === want ? "" : `: ${got} (want ${want})`}`);
};

const source = open();
for (const sql of [
  "CREATE TABLE a_child (id INTEGER PRIMARY KEY, p INTEGER REFERENCES z_parent(id))",
  "CREATE TABLE z_parent (id INTEGER PRIMARY KEY AUTOINCREMENT, self INTEGER REFERENCES z_parent(id))",
  'CREATE TABLE "odd ""name" ("a ""b" TEXT, "select" BLOB, n REAL, up TEXT GENERATED ALWAYS AS (upper("a ""b")))',
  "CREATE TABLE empty (x)",
  "CREATE TABLE long (n)",
  "CREATE TABLE big (data BLOB)",
  "CREATE VIRTUAL TABLE search USING fts5(title, body, tokenize='porter')",
  "CREATE INDEX by_n ON long (n)",
  "CREATE VIEW v AS SELECT n FROM long",
  "CREATE TRIGGER t AFTER INSERT ON long BEGIN INSERT INTO empty VALUES (1); END",
]) source(sql);
source("DROP TRIGGER t"); // so that filling `long` leaves `empty` empty
source("WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 2500) INSERT INTO long SELECT n FROM c");
source("CREATE TRIGGER t AFTER INSERT ON long BEGIN INSERT INTO empty VALUES (1); END");
source("INSERT INTO long (rowid, n) VALUES (-5, NULL)");
source("DELETE FROM empty");
source("INSERT INTO z_parent VALUES (1, NULL), (2, 1), (9, 2)");
source("DELETE FROM z_parent WHERE id = 9");
source("INSERT INTO a_child VALUES (1, 2)");
source('INSERT INTO "odd ""name" ("a ""b", "select", n) VALUES (?, ?, ?), (NULL, NULL, NULL), (\'\', x\'\', -0.5)', "é\n'\"", new Uint8Array([0, 255, 7]), 1.25);
for (let i = 0; i < 5; i++) source("INSERT INTO big VALUES (randomblob(700000))");
source("INSERT INTO search (rowid, title, body) VALUES (3, 'running dogs', 'x'), (70, 'cats', NULL)");

const wire = (value) => decode(encode(value, (b) => Buffer.from(b).toString("base64")), (t) => new Uint8Array(Buffer.from(t, "base64")));
const copy = (from, to) => {
  const description = wire(describe(from));
  for (const { sql } of description.tables) to(sql);
  let pages = 0;
  for (const table of description.tables) {
    for (let after = null, done = false; !done; pages++) {
      const page = wire(readPage(from, table, after));
      for (let twice = 0; twice < 2; twice++) writePage(to, table, page.rows); // as after a lost reply
      ({ done } = page);
      after = page.rows.at(-1)?.[0] ?? null;
    }
  }
  complete(to, description);
  return pages;
};
const dump = (query) => {
  const { tables, later, sequences } = describe(query);
  const all = tables.map(({ name }) => [name, [...query(`SELECT rowid AS rowid_, * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`)]]);
  return encode([tables, later.sort(), sequences, all], (b) => Buffer.from(b).toString("base64"));
};

const target = open();
target("CREATE TABLE old (x)");
target("CREATE VIRTUAL TABLE old_search USING fts5(y)");
dropAll(target);
check("the old tables are gone", describe(target).tables.length, 0);
check("several pages were needed", copy(source, target) > 10, true);
check("the copy is the same", dump(target) === dump(source), true);
check("parents come first", describe(source).tables.map(({ name }) => name).join().match(/z_parent.*a_child/) !== null, true);
check("the search index works", [...target("SELECT rowid FROM search WHERE search MATCH 'dog'")][0]?.rowid, 3);
target("INSERT INTO z_parent (self) VALUES (1)");
check("a deleted id is not used again", [...target("SELECT MAX(id) AS id FROM z_parent")][0].id, 10);

const refuses = (name, pattern, work) => {
  let message = "nothing";
  try { work(); } catch (e) { message = e.message; }
  check(name, pattern.test(message) || message, true);
};
source("INSERT INTO long VALUES (9007199254740993)");
refuses("a number it would change is refused", /too large/, () => copy(source, open()));
source("DELETE FROM long WHERE n > 1000000");
refuses("a missing row is noticed", /rows instead of/, () => {
  const description = describe(source);
  const partial = open();
  for (const { sql } of description.tables) partial(sql);
  complete(partial, description);
});
process.exit(failures ? 1 : 0);
