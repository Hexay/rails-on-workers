# Background jobs: Active Job on Durable Object alarms

`perform_later` stores the job in `durable_jobs`, a table in the app's own database, and the Durable Object's
alarm runs it. Pieces: `ruby/durable_alarm_adapter.rb` (enqueue), `src/jobs.mjs` (queue), `src/worker.mjs`
(alarm). Rails sees an ordinary queue adapter, so `set(wait:)`, `retry_on` and `discard_on` work.

- **Transactional.** The row is written in the caller's transaction: a rollback also discards the job.
- **At least once.** A job is deleted after it succeeds, so one interrupted by an eviction or a VM crash runs
  again. Write jobs that can be repeated safely.
- **Failures.** A job that raises past `retry_on` is retried up to `MAX_ATTEMPTS` times with growing delays,
  then stays in the table with its `last_error`. Attempts are counted before running, so a job that crashes the
  VM cannot loop forever.
- **Shared time.** Jobs and requests use the same single-threaded object: a slow job delays requests.
- **Scheduling.** The alarm is set after every request, including failed ones, and after every run.

There is no recurring schedule. The demo's `RemoveExpiredJob` shows a way without one: each new account or post queues a
cleanup for a day later, so the object can sleep until then.

There are no queue priorities, and queue names are ignored. `tools/snapshot/jobcheck.mjs` checks all of the above
except eviction.
