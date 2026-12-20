# rails-on-workers

Real Ruby on Rails (CRuby compiled to WebAssembly) running inside a Cloudflare Worker, on the Free plan.

## How it works

1. **Image** (`tools/image/`): `wasmify-rails`/`rbwasm` cross-compile Ruby 3.4 with the app's gems. Runs
   in Docker on the build box. Outputs the interpreter and the gem/stdlib file tree under `build/`.
2. **Snapshot** (`tools/snapshot/`): boots the Rails app once in Node, runs migrations and warm-up
   requests, then bakes the VM's linear memory and globals into a new wasm module. Gem files exist only at
   this stage; they never enter Ruby's memory or the Worker.
3. **Worker** (`src/`): instantiates the snapshot in global scope, which restores an already-booted Rails
   without running any Ruby. Requests go to a Durable Object that hosts the VM and its SQLite database.
   See `docs/database.md`.

## Commands

| Command | What it does |
|---|---|
| `tools/image/remote.sh start` then `wait`, `fetch` | Rebuild the Ruby image on buildbox (only when gems change) |
| `npm run snapshot` | Boot the app in `railsapp/` and write `build/image/snapshot.*` |
| `npm run verify -- /path 'POST:/path:form=body'` | Restore the snapshot in Node and serve requests |
| `tools/smoke.sh [cmd {}]` | Run in local workerd; `{}` is the base URL |
| `tools/crud-check.sh URL` | Session + CSRF + database round trip |
| `npm run deploy` | Snapshot, then `wrangler deploy` |
| `tools/tail-one.sh URL` | CPU time and outcome of one live request |

After a fresh image fetch, rebuild the inputs the snapshot needs: `node tools/strip.mjs` on the unpacked
interpreter to get `build/image/ruby-bare.wasm`, and `node tools/extract-vfs.mjs build/image/app.wasm build/fs`.

## Known limits

- Code paths not exercised at build time can hit a missing file. Framework autoloads are resolved and a
  2 MiB pack of unloaded framework files ships as a fallback, but the standard library is not included.
- `secret_key_base` is the hard-coded value from `config/environments/wasm.rb`. Sessions are forgeable
  until it comes from a Worker secret.
- Ruby's hash seed is frozen into the snapshot (the PRNG is reseeded per isolate).
- No threads, sockets, Action Cable, Active Storage or background jobs. Static assets are not served.
- Schema changes on an existing database are not applied.
