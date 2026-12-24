# rails-on-workers

Ruby on Rails running inside a Cloudflare Worker, on the Free plan. It is real Rails on real CRuby, compiled to
WebAssembly. There are no containers and no server behind it.

Rails takes far longer to boot than a Worker may spend starting. So Rails is booted once, at build time, and the
memory of the running process is saved. The Worker starts from that saved memory and answers its first request with
a Rails that is already up.

This is an experiment. It works, but read the [limits](#limits) before relying on it.

## What runs on it

- **A demo app** (`railsapp/`, Rails 8.1): accounts, posts with photos, comments that appear live, background jobs.
  [Try it](https://rails-on-workers.hexay123.workers.dev); what you post is deleted after a day.
- **[Writebook](https://github.com/basecamp/writebook)** (`apps/writebook/`, Rails 8.2 from the main branch): an
  existing app from 37signals, built from its own repository. Its code is unchanged; a few config files are laid over it.
- **[Redmine 7](https://www.redmine.org)** (`apps/redmine/`, Rails 8.1): a large, long-lived project tracker, with
  issues, wiki, attachments, Gantt charts and PDF export. Its code is unchanged too. What does not work: LDAP,
  webhooks, mail, repositories, thumbnails, images in PDFs, and plugins or themes added after the build.

Both apps' own tests run inside this runtime. Tests that cannot pass here are listed with the reason, and none of
the others fail:

| App | Pass | Cannot pass here |
|---|---|---|
| Writebook | 556 | [9](apps/writebook/unsupported_tests.json): threads, a second process, image resizing, direct uploads |
| Redmine | 5,677 | [94, and one file](apps/redmine/unsupported_tests.json): mostly LDAP and webhooks |

System tests, which need a browser, and one Writebook file that tests libvips are not run.

## How it works

1. **Ruby image** (`tools/image/`): Ruby 3.4 and the app's gems are cross-compiled to WebAssembly in Docker, using
   [ruby.wasm](https://github.com/ruby/ruby.wasm) and [wasmify-rails](https://github.com/palkan/wasmify-rails).
   See [image](docs/image.md).
2. **Snapshot** (`tools/snapshot/`): Node boots the app, runs its migrations and visits some pages. The memory of
   that process is then compressed into a file, and its globals are written into the WebAssembly module.
3. **App Worker** (`src/worker.mjs`): a Durable Object that hosts Rails together with its SQLite database. Its first
   request unpacks the saved memory.
4. **Router Worker** (`src/router.mjs`): the public address. It is a few hundred bytes, serves the compiled assets
   itself, and passes everything else to the Durable Object.

| Rails | Here | More |
|---|---|---|
| Active Record | SQLite in the Durable Object, with real transactions | [database](docs/database.md) |
| Active Job | A table in that database and a Durable Object alarm | [jobs](docs/jobs.md) |
| Action Cable, Turbo Streams | WebSockets that let the object sleep | [cable](docs/cable.md) |
| Active Storage | Rows in the same database, no R2 needed | [storage](docs/storage.md) |
| `Rails.cache`, `rate_limit` | A table in the same database | [database](docs/database.md) |
| `secret_key_base` | Put in place before the first request, never part of the snapshot | [snapshot](docs/snapshot.md) |

## Try it

You need Node 22, Docker, rsync, and a Cloudflare account to deploy. The checks also need Chromium. The first image
build compiles Ruby, which took 24 minutes on 4 cores and about 5 GB of disk; later ones reuse it.

    npm install
    tools/image/build.sh      # the Ruby image; again only when gems change
    npm run snapshot          # boot the demo app and save it
    tools/smoke.sh            # request a page from it in a local Worker
    npm run dev               # or keep it running at http://localhost:8787

To deploy, log in with `npx wrangler login`, then run these. The app refuses to answer until it has a secret.

    npm run deploy
    openssl rand -hex 64 | npx wrangler secret put SECRET_KEY_BASE

To run an app of your own, see [docs/apps.md](docs/apps.md).

## Limits

- **Memory.** A Worker gets 128 MB, and Ruby's memory never shrinks. The demo starts at 60 MiB, Writebook at 80 and
  Redmine at 90. With repeated uploads of almost 3 MB, Writebook levels off at 94 MiB; with PDFs as well, Redmine does at
  114. An app that goes past the limit is restarted from the snapshot, and a request running at that moment is lost.
- **One at a time.** All requests of an app go to one Durable Object, which handles them in turn.
- **Cold starts.** The first request in a new Worker takes about half a second. For the demo, 0.2 seconds of that is
  unpacking the memory and answering; the rest is Cloudflare loading the Worker.
- **Uploads** are limited to 3 MiB per request.
- **No outgoing connections** from Ruby, so no `Net::HTTP`, and no Action Mailer.
- **No threads and no other programs**, so no image variants. `Timeout.timeout` does not interrupt anything.
- **Times in the log** read 0 ms: a Worker's clock stands still while code runs. `tools/tail-one.sh` shows the real CPU time.
- **Gems with native code** must compile for WebAssembly. Nokogiri, bcrypt, Redcarpet and Commonmarker (Rust) do.
- **Keys in the snapshot.** A gem that keeps a key derived from `secret_key_base` would keep the one from build time,
  which is in this repository. The build looks for such keys and stops if it finds one.
- **Hash seed.** Ruby's is part of the snapshot, so it is the same in every copy.
- **Deploys** replace two Workers one after the other, so for some seconds a page can name a script that is not there yet.
- **Crashes.** A request that crashes Ruby returns 500 and is not retried. The next one gets a fresh copy.

## Commands

| Command | What it does |
|---|---|
| `npm run check` | All checks of the demo in parallel, including a browser |
| `tools/app.sh writebook snapshot`, `dev`, `deploy` | Build, run or deploy another app |
| `tools/backup.sh writebook save`, `load`, `rewind` | [Back up](docs/backup.md) a deployed app, or put it back to an earlier time |
| `tools/suite/run.sh writebook` | Run that app's own tests in the wasm Ruby |
| `node tools/app-check.mjs URL` | Use a deployed demo from sign-up to deletion |
| `node tools/upload-stress.mjs URL` | Whether a deployed demo's memory survives large uploads |
| `tools/cold-start.sh URL` | Redeploy repeatedly and time the first requests |
| `npx wrangler tail rails-on-workers-app` | Follow the Rails log of the deployed demo; lines can take a while to arrive |
| `tools/tail-one.sh URL` | CPU time and outcome of one live request |
| `npm run verify -- /path` | Restore the snapshot in Node and request a page |
| `node tools/snapshot/soak.mjs build/image/snapshot.wasm 3000 /posts` | Latency and memory growth over many requests |
| `node tools/snapshot/heapstat.mjs build/image/snapshot.wasm` | What the snapshot's memory is spent on |

`research/` has the notes on ruby.wasm and Workers that the design is based on.

## Licence

[MIT](LICENSE). Writebook (MIT) and Redmine (GPL v2) are not part of this repository; the build fetches each from its own,
under its own licence.
