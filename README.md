# rails-on-workers

Real Ruby on Rails (CRuby compiled to WebAssembly) running inside a Cloudflare Worker, on the Free plan.

## How it works

1. **Image** (`tools/image/`): `wasmify-rails`/`rbwasm` cross-compile Ruby 3.4 with the app's gems. Runs
   in Docker on the build box. Outputs the interpreter and the gem/stdlib file tree under `build/`.
2. **Snapshot** (`tools/snapshot/`): boots the Rails app once in Node, runs migrations and warm-up
   requests, then bakes the VM's globals into a new wasm module and compresses its memory into an image.
   Loaded gem files exist only at this stage; unloaded ones ship as a small pack of lazily read files.
3. **App Worker** (`src/worker.mjs`): instantiates the module and unpacks the image in global scope, which restores an
   already-booted Rails without running any Ruby. Requests are served by a Durable Object that hosts the
   VM and its SQLite database. See `docs/database.md`.
4. **Router Worker** (`src/router.mjs`): the public entry point. It is separate so that new edge isolates
   load a few hundred bytes instead of the whole snapshot. It also serves `public/` and the compiled
   assets as Workers static assets (`build/public`, written by the snapshot build), without running Rails.

See `docs/snapshot.md` for memory, CPU, secrets and randomness in a restored VM, `docs/jobs.md` for Active Job,
`docs/cable.md` for live updates, and `docs/storage.md` for file uploads.
The demo app in `railsapp/` has accounts, posts with images, and comments; its `Gemfile` decides which gems are in the image.

## Setup

The app Worker refuses to serve until it has a secret:

    openssl rand -hex 64 | npx wrangler secret put SECRET_KEY_BASE

Local runs read it from `.dev.vars`, which `tools/smoke.sh` creates.

## Commands

| Command | What it does |
|---|---|
| `tools/image/remote.sh start` then `wait`, `fetch` | Rebuild the Ruby image on buildbox (gems, patches or stack size changed) |
| `npm run snapshot` | Boot the app in `railsapp/` and write `build/image/snapshot.*` |
| `npm run check` | All checks below in parallel: isolation, lazy files, crash recovery, jobs, cache, storage, and the app in local workerd |
| `npm run verify -- /path 'POST:/path:form=body'` | Restore the snapshot in Node and serve requests |
| `node tools/snapshot/soak.mjs build/image/snapshot.wasm 3000 /posts` | Latency, memory growth and leaked bytes per request |
| `node tools/snapshot/heapstat.mjs build/image/snapshot.wasm` | What the snapshot's memory is spent on |
| `tools/smoke.sh [cmd {}]` | Run in local workerd; `{}` is the base URL |
| `node tools/app-check.mjs URL` | Sign up, post, comment, upload, background job; deletes the account it made |
| `node tools/upload-stress.mjs URL [uploads]` | Whether a deployment's memory survives full-size uploads |
| `node tools/browser-check.mjs URL` | Live updates and posting a photo, in headless Chromium |
| `tools/cold-start.sh URL [samples]` | Redeploy repeatedly and time the first requests |
| `npm run deploy` | Snapshot, check, then deploy both Workers |
| `tools/tail-one.sh URL` | CPU time and outcome of one live request |

After an image fetch, make the interpreter the snapshot starts from:
`node tools/strip.mjs build/image/ruby-unpacked.wasm build/image/ruby-bare.wasm`. If gems changed, also
refresh the file tree: `node tools/extract-vfs.mjs build/image/app.wasm build/fs`.

## Known limits

- Ruby files the snapshot did not load are read from a compressed pack on first use, which costs CPU in
  that request. A few development gems and standard libraries are left out (`tools/snapshot/lazyfs.mjs`).
- Ruby's hash seed is frozen into the snapshot, so it is the same in every isolate.
- A gem or initializer that derives its own key from `secret_key_base` at boot keeps the build-time placeholder,
  which is a security hole. Add it to `install_gem_secrets` in `src/boot.rb` and to `isolation.mjs`.
- No threads, outgoing sockets or Action Mailer. Action Cable and Active Storage have limits, see their docs.
- The two Workers deploy one after the other, so for some seconds a page can name a script that is not there yet.
- The first request after an idle period or deploy takes over half a second, nearly all of it Cloudflare loading
  and starting the Worker rather than Ruby. Measure with `tools/cold-start.sh`.
- A request that crashes the VM returns 500 and is not retried; the next one gets a fresh VM.
