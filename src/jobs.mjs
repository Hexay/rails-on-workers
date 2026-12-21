// The Active Job queue: a table in the Durable Object's own database, next to the app's tables.
// `db` is the interface from src/durable_db.mjs. Times are in milliseconds. See docs/jobs.md.
export const MAX_ATTEMPTS = 5;
const BACKOFF_MS = 5000;

export function prepareQueue(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS durable_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_at INTEGER NOT NULL, payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT)`);
}

export function enqueueJob(db, runAt, job) {
  return db.exec("INSERT INTO durable_jobs (run_at, payload) VALUES (?, ?) RETURNING id", [runAt, JSON.stringify(job)]).rows[0][0];
}

// When the next job should run, or null. Jobs out of attempts stay in the table for inspection.
export function nextRunAt(db) {
  return db.exec("SELECT MIN(run_at) FROM durable_jobs WHERE attempts < ?", [MAX_ATTEMPTS]).rows[0][0];
}

// Run up to `limit` due jobs with `perform(job)`. A job is deleted once it succeeds, so one interrupted by a
// crash or eviction runs again: jobs run at least once. Returns {done, failed}.
export function runDueJobs(db, perform, { now = Date.now(), limit = 20 } = {}) {
  const due = db.exec("SELECT id, payload, attempts FROM durable_jobs WHERE run_at <= ? AND attempts < ? ORDER BY run_at, id LIMIT ?", [now, MAX_ATTEMPTS, limit]).rows;
  let done = 0, failed = 0;
  for (const [id, payload, attempts] of due) {
    // counted before running, so that a job which kills the VM cannot be retried forever
    const retryAt = now + BACKOFF_MS * 2 ** attempts;
    db.exec("UPDATE durable_jobs SET attempts = attempts + 1, run_at = ? WHERE id = ?", [retryAt, id]);
    try {
      perform(JSON.parse(payload));
      db.exec("DELETE FROM durable_jobs WHERE id = ?", [id]);
      done++;
    } catch (e) {
      db.exec("UPDATE durable_jobs SET last_error = ? WHERE id = ?", [String(e).slice(0, 2000), id]);
      failed++;
    }
  }
  return { done, failed };
}
