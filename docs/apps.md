# Running another app

An app stays in its own repository. `apps/<name>/` holds what is needed to run it here; `apps/writebook/` is the example.

| File | Content |
|---|---|
| `upstream` | Git URL and commit |
| `Gemfile`, `Gemfile.lock` | The app's gems that can run here, in the groups `default` and `wasm`, plus `wasmify-rails`, `tzinfo-data` and `nokogiri` with `force_ruby_platform: true` |
| `config/` | Files laid over the app's own `config/` |
| `config/environments/wasm.rb` | Loads the app's production settings, then calls `WorkerEnvironment.apply(config)` |
| `config/worker.rb` | `SnapshotWarmup.paths`: pages to visit before the snapshot, so that their code is loaded |
| `worker.mjs`, `wrangler.jsonc`, `router.jsonc` | The two Workers |
| `unsupported_tests.json` | Tests of the app that cannot pass here, with the reason |

Then:

    APP=apps/<name> tools/image/build.sh
    tools/app.sh <name> snapshot
    tools/suite/run.sh <name>
    PORT=8787 tools/app.sh <name> dev

The app needs no `database.yml` or `storage.yml` entry: `WorkerEnvironment` selects the database, cache, jobs, cable and
storage of this runtime.

## Deploying

    tools/app.sh <name> deploy
    openssl rand -hex 64 | npx wrangler secret put SECRET_KEY_BASE -c apps/<name>/wrangler.jsonc

If the first visitor can claim an administrator account, as in Writebook, deploy the two Workers by hand instead: first
`wrangler.jsonc`, then the secret, then `router.jsonc`, which makes the app public. Set up the account right after that.

## When the snapshot build stops

- **"still derived from the build-time secret"** names an object that kept a key. Clear it in `config/worker.rb`:
  `WorkerBridge.on_secret { SomeClass.instance_variable_set(:@key, nil) }`. The block runs when the real secret arrives.
- **"warm-up of /path got 500"** means the page fails. The error is in the output above it.
- **A missing constant or file** is usually a gem that expects something WebAssembly lacks. See
  [image.md](image.md) for what is already filled in.

## Checking Writebook

`apps/writebook/check.mjs` uses a Writebook from its first setup to signing out. `browser-check.mjs` does the same for
live updates in a browser, and `upload-stress.mjs` for memory. All three sign in as an administrator that `check.mjs`
creates, so they are only for a deployment of your own.
