// Save an app, use it some more, load the copy, and compare. Run by tools/backup/check.sh.
// usage: BACKUP_TOKEN=... node tools/backup/check.mjs base-url command-that-writes-something...
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "../../src/database_copy.mjs";

const [base, ...use] = process.argv.slice(2);
const url = `${base}/__backup`;
const dir = mkdtempSync(join(tmpdir(), "backup-check-"));
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}${got === want ? "" : `: ${got} (want ${want})`}`);
};
const run = (command, args) => {
  try {
    return execFileSync(command, args, { stdio: ["ignore", "pipe", "inherit"] }).toString();
  } catch (e) {
    console.log(e.stdout.toString());
    throw e;
  }
};
const client = (...args) => run("node", ["--no-warnings", "tools/backup/client.mjs", url, ...args]);

// Every table, row, index and counter, as text.
const contents = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  const query = (sql) => db.prepare(sql).iterate();
  const { tables, later, sequences } = describe(query);
  const rows = tables.map(({ name }) => [name, [...query(`SELECT rowid AS rowid_, * FROM "${name}" ORDER BY rowid`)]
    .map((row) => Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v]))]);
  db.close();
  return JSON.stringify([tables.map(({ name, sql }) => [name, sql]), later.sort(), sequences, rows]);
};
const save = (name) => {
  const file = join(dir, name);
  client("save", file);
  return file;
};

try {
  run(use[0], use.slice(1));
  const first = save("first");
  run(use[0], use.slice(1));
  check("using the app changes its database", contents(save("changed")) !== contents(first), true);
  console.log(client("load", first).trim());
  check("loading brings everything back", contents(save("loaded")) === contents(first), true);
  check("the app runs on it", (await fetch(`${base}/up`).then((r) => (r.status === 404 ? fetch(`${base}/login`) : r))).status, 200);
  const refused = await fetch(url, { method: "POST", body: '{"method":"describe","args":[]}', headers: { authorization: "Bearer wrong" } });
  check("a wrong token is refused", refused.status, 403);
  run(use[0], use.slice(1));
  check("the app can be used after it", true, true);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
