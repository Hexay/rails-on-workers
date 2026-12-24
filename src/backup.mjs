import { LOADING, complete, describe, dropAll, readPage, writePage } from "./database_copy.mjs";

// Saves, replaces or rewinds the database of a Durable Object, for tools/backup.sh. No public Worker calls this: it can
// only be reached through a binding, which the tool gives to a temporary Worker (src/backup_worker.mjs).
// See docs/backup.md
export class Backup {
  static METHODS = ["describe", "read", "startLoad", "write", "finishLoad", "rewind", "restart"];
  #storage;
  #restart;
  #session = crypto.randomUUID();

  constructor(ctx, resetRuntime) {
    this.#storage = ctx.storage;
    this.#restart = () => { resetRuntime(); ctx.abort("restarted by tools/backup.sh"); };
    // kept in the database, so that an interrupted load is still known about after a restart
    this.loading = [...this.#query("SELECT 1 FROM sqlite_master WHERE name = ?", LOADING)].length > 0;
  }

  #query = (sql, ...binds) =>
    this.#storage.sql.exec(sql, ...binds.map((value) => (ArrayBuffer.isView(value) ? value.slice().buffer : value)));

  // Differs whenever something was written since, so that a copy made in several steps can be told to be of one moment.
  #version() {
    return `${this.#session} ${this.#query("SELECT total_changes() AS n").one().n}`;
  }

  #change(work) {
    if (!this.loading) throw new Error("no load has been started");
    this.#storage.transactionSync(() => {
      this.#query("PRAGMA defer_foreign_keys = ON");
      work();
    });
  }

  describe() { return { ...describe(this.#query), version: this.#version() }; }

  read(table, after) { return { ...readPage(this.#query, table, after), version: this.#version() }; }

  // Empties the database and creates `tables`. Until finishLoad the app answers 503. Returns the bookmark to undo it with,
  // which is null where there is no history, as in local development.
  async startLoad(tables) {
    let undo = null;
    if (this.loading) undo = this.#query(`SELECT undo FROM ${LOADING}`).one().undo;
    else {
      try { undo = await this.#storage.getCurrentBookmark(); } catch (e) { console.warn("no undo", String(e)); }
      this.#storage.transactionSync(() => {
        this.#query(`CREATE TABLE ${LOADING} (undo TEXT)`);
        this.#query(`INSERT INTO ${LOADING} VALUES (?)`, undo);
      });
      this.loading = true;
    }
    this.#change(() => {
      dropAll(this.#query);
      for (const { sql } of tables) this.#query(sql);
    });
    return { undo };
  }

  write(table, rows) { this.#change(() => writePage(this.#query, table, rows)); }

  // `loading` stays true until the restart, as Rails still remembers things from the old database.
  finishLoad(description) {
    this.#change(() => {
      complete(this.#query, description);
      this.#query(`DROP TABLE ${LOADING}`);
    });
  }

  // Takes effect at the restart. to: {time: milliseconds} or {bookmark}. Returns the bookmark to undo it with.
  async rewind({ time, bookmark }) {
    const target = bookmark ?? await this.#storage.getBookmarkForTime(time);
    return { undo: await this.#storage.onNextSessionRestoreBookmark(target) };
  }

  // Never returns: the caller sees an error.
  restart() { this.#restart(); }
}
