// Save, load or rewind an app's database through src/backup_worker.mjs. Run by tools/backup.sh.
// usage: BACKUP_TOKEN=... node tools/backup/client.mjs base-url save file | load file | rewind time | undo bookmark
import { existsSync, openSync, closeSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import { decode, encode } from "../../src/backup_json.mjs";
import { complete, describe, readPage, writePage } from "../../src/database_copy.mjs";

const [base, command, argument] = process.argv.slice(2);
const ATTEMPTS = 5;

async function call(method, ...args) {
  const body = encode({ method, args }, (bytes) => Buffer.from(bytes).toString("base64"));
  for (let attempt = 0; attempt < 90; attempt++) {
    const response = await fetch(base, { method: "POST", body, headers: { authorization: `Bearer ${process.env.BACKUP_TOKEN}` } }).catch(() => null);
    if (response?.headers.has("x-backup")) {
      const { result, error } = decode(await response.text(), (text) => new Uint8Array(Buffer.from(text, "base64")));
      if (error) throw new Error(`${method}: ${error}`);
      return result;
    }
    await pause(1000); // the new address is not known everywhere yet; every call can be repeated
  }
  throw new Error("the temporary Worker does not answer");
}

// It always answers with an error, as the object that would answer is gone.
async function restart() {
  await call("restart").catch(() => {});
  await call("describe");
}

const open = (file, options = {}) => {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false, ...options });
  const query = (sql, ...binds) => {
    const statement = db.prepare(sql);
    if (/^(SELECT|PRAGMA)/.test(sql)) return statement.iterate(...binds);
    statement.run(...binds);
    return [];
  };
  return { db, query };
};
const summary = ({ tables }) => `${tables.length} tables, ${tables.reduce((sum, { count }) => sum + count, 0)} rows`;

// Returns false if the app wrote something meanwhile, as the copy would then mix two moments.
async function copyOnce(file) {
  rmSync(file, { force: true });
  closeSync(openSync(file, "w", 0o600)); // it holds password hashes and sessions
  const { db, query } = open(file);
  try {
    const description = await call("describe");
    db.exec("BEGIN");
    for (const { sql } of description.tables) query(sql);
    for (const table of description.tables) {
      for (let after = null, done = false; !done;) {
        const page = await call("read", table, after);
        if (page.version !== description.version) return false;
        writePage(query, table, page.rows);
        ({ done } = page);
        after = page.rows.at(-1)?.[0] ?? null;
      }
    }
    complete(query, description);
    db.exec("COMMIT");
    const [{ integrity_check: verdict }] = db.prepare("PRAGMA integrity_check").all();
    if (verdict !== "ok") throw new Error(verdict);
    console.log(`saved ${summary(description)} to ${argument}`);
    return true;
  } finally {
    db.close();
  }
}

async function save() {
  if (existsSync(argument)) throw new Error(`${argument} exists already`);
  const part = `${argument}.part`;
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      if (await copyOnce(part)) return renameSync(part, argument);
      console.log("the app was used meanwhile, starting over");
    }
    throw new Error("the app is too busy to be copied");
  } finally {
    rmSync(part, { force: true });
  }
}

async function load() {
  const { db, query } = open(argument, { readOnly: true });
  const description = describe(query);
  if (!description.tables.some(({ name }) => name === "schema_migrations")) throw new Error(`${argument} is not a saved Rails database`);
  const { undo } = await call("startLoad", description.tables);
  if (undo) console.log(`to undo this, run the same command with: undo ${undo}`);
  for (const table of description.tables) {
    for (let after = null, done = false; !done;) {
      const page = readPage(query, table, after);
      if (page.rows.length) await call("write", table, page.rows);
      ({ done } = page);
      after = page.rows.at(-1)?.[0] ?? null;
    }
  }
  db.close();
  await call("finishLoad", description);
  await restart();
  console.log(`loaded ${summary(description)} from ${argument}`);
}

async function rewind(to) {
  const { undo } = await call("rewind", to);
  await restart();
  console.log(`done. To undo this, run the same command with: undo ${undo}`);
}

function parseTime(text) {
  const time = Date.parse(text);
  if (Number.isNaN(time)) throw new Error(`not a time: ${text}`);
  if (time >= Date.now()) throw new Error("that time has not come yet");
  return time;
}

const commands = { save, load, rewind: () => rewind({ time: parseTime(argument) }), undo: () => rewind({ bookmark: argument }) };
try {
  await commands[command]();
} catch (e) {
  console.error(`failed: ${e.message}`);
  process.exit(1);
}
