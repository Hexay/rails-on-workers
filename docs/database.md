# Database: ActiveRecord on Durable Object SQLite

Rails runs inside a Durable Object (`RailsApp` in `src/worker.mjs`) because `ctx.storage.sql.exec` is the
only synchronous database API on Workers, and ActiveRecord is synchronous.

## Queries

`ruby/active_record/connection_adapters/durable_sqlite_adapter.rb` subclasses Rails' SQLite3 adapter and
replaces the raw connection. A query is a synchronous host call:

1. Ruby writes `{sql, binds, batch}` as JSON to the virtual file `/__host/in`.
2. Ruby opens `/__host/sql`; the open handler in `src/host.mjs` runs the query and makes the reply the
   file's content.

Files are used instead of the `js` gem so that no JavaScript object handles live in the Ruby heap, which
keeps the VM snapshot-safe. A host-call handler must never call back into Ruby: Ruby opens files without
its VM lock, and re-entering there corrupts the VM (`cfp consistency error`).

## Transactions

Durable Object SQLite rejects `BEGIN`, `COMMIT`, `ROLLBACK` and `SAVEPOINT`; a transaction exists only
as the callback of `ctx.storage.transactionSync(fn)`, and nesting that call gives a savepoint.

Ruby therefore runs each unit of work in a fiber (`WorkerBridge.start`), and the adapter wraps
`TransactionManager#within_new_transaction`, the one block-shaped place where ActiveRecord opens a real
transaction or savepoint:

1. Ruby yields `txn_begin` out of the fiber.
2. `drive` in `src/host.mjs` calls `db.transaction` and resumes the fiber inside the callback.
3. ActiveRecord runs the block. Its own begin/commit/savepoint statements are no-ops; a rollback only
   marks the current frame.
4. Ruby yields `txn_end` with commit or rollback. `drive` returns from the callback, or throws to roll
   it back, then resumes the fiber. Any exception from the block is re-raised after that.

All JavaScript-to-Ruby calls stay at depth one, so there is no nested VM operation.

Limits: a fiber switch inside a transaction block from another fiber (for example external `Enumerator#next`)
would yield to the wrong place. Transaction isolation levels are ignored.

## Schema

Migrations run at build time against an in-memory SQLite (`tools/snapshot/nodesql.mjs`). The resulting
schema and its migration versions are written to `build/image/snapshot.meta.json`. When a Durable Object
starts (`prepareDatabase` in `src/durable_db.mjs`):

- an empty database gets the final schema directly, with any rows the migrations inserted, without running Ruby;
- a database missing some of the versions is migrated by Rails before the first request is served. If a
  migration fails, that migration rolls back, requests return 500, and the next request tries again.

Tables named `durable_*` belong to this runtime, not the app: the job queue, uploaded files and `Rails.cache`. The cache store
(`ruby/active_support/cache/durable_cache_store.rb`) keeps entries, and therefore `rate_limit` counts, when the
isolate is replaced. Every cache write is a database write and counts towards the plan's daily limit.

Durable Objects reject temporary tables, so the adapter makes Rails' table rebuilds use an ordinary table.
