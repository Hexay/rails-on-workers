# Cloudflare Workers platform constraints for CRuby-on-wasm (as of 2026-12-19)

Scope: Cloudflare side only (workerd isolates, not Containers). Every claim carries its source.
Evidence classes used below:

- **DOC** = developers.cloudflare.com page (fetched 2026-12-19 as `/index.md`).
- **SRC** = workerd source at commit `12d79f4236ce9115700f348e7fb9dbd31246c6fc` (2026-12-16),
  base URL `https://github.com/cloudflare/workerd/blob/12d79f4236ce9115700f348e7fb9dbd31246c6fc/`.
- **PROBE** = a throwaway Worker I ran on the open-source `workerd` npm build `2026-12-17`
  (V8 `16.0.141.12`), compat date `2026-11-01`. Local workerd is not production: resource limits
  (128 MB, 1 s startup, CPU) are NOT enforced locally, and production may set extra flags.
- **UNCONFIRMED** = no primary source found; treat as open question.

---

## 1. Worker size limits

| Item | Value | Source |
| --- | --- | --- |
| Worker size, Free and Paid | **64 MiB uncompressed** | DOC https://developers.cloudflare.com/workers/platform/limits/#worker-size |
| Compressed (gzip) cap | **None any more.** "There is no compressed size limit. Only the uncompressed bundle size counts." | same |
| Previous caps (removed 2026-09-04) | 3 MB gzip Free / 10 MB gzip Paid | https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/ |
| What is measured | Wrangler's `Total Upload` figure (`wrangler deploy --outdir bundled/ --dry-run`); gzip figure is informational | limits page, same anchor |
| Over-limit error | code `10027` (third-party test, not in the Cloudflare page I read) | UNCONFIRMED from primary; https://dev.classmethod.jp/en/articles/cloudflare-workers-64mib-size-limit/ |

- **.wasm modules count.** The cap is on the uploaded bundle (`Total Upload`), which includes every
  module of every type. The docs' advice for reducing size is to move "configuration files, static
  assets, and binary data" out to KV/R2/D1/Static Assets, i.e. those are outside the cap.
  https://developers.cloudflare.com/workers/platform/limits/#worker-size
- **Static Assets are outside the cap**, with their own limits: 20,000 files (Free) / 100,000 files
  (Paid, Wrangler >= 4.34.0) per Worker version, **25 MiB per file**.
  https://developers.cloudflare.com/workers/platform/limits/ (Static Assets section)
- **Number of modules per Worker: UNCONFIRMED.** Not stated on the limits page.
- Environment variables: 64 (Free) / 128 (Paid) per Worker, 5 KB each. Same page.
- Workers per account: 100 (Free) / 500 (Paid). Same page.

Ways to exceed 64 MiB:

- **Service bindings** to split across Workers: explicitly recommended on the limits page. Each
  Worker is a separate isolate with its own 128 MB and its own startup; a wasm linear memory cannot
  be shared across them, so this splits *services*, not one Ruby VM.
- **Dynamic Workers / Worker Loader** (`env.LOADER.get(id, cb)` / `.load(code)`): open beta since
  2026-03-24, Workers Paid only. The parent supplies modules at runtime, including
  `{wasm: ArrayBuffer}` and `{data: ArrayBuffer}`; code can be fetched from R2/KV in the async
  callback. Priced $0.002 per unique Worker loaded per day (ID+code), waived during beta, plus
  normal CPU/invocations. Default limits are the plan limits; `limits: {cpuMs, subRequests}` can
  only lower them.
  - https://developers.cloudflare.com/changelog/post/2026-03-24-dynamic-workers-open-beta
  - https://blog.cloudflare.com/dynamic-workers
  - https://developers.cloudflare.com/dynamic-workers/api-reference/
  - https://developers.cloudflare.com/dynamic-workers/usage/limits/
  - https://developers.cloudflare.com/dynamic-workers/pricing/
  - **Size limit of dynamically loaded code: UNCONFIRMED** (no number in those pages).
  - This is the only documented way to turn *runtime bytes* into a wasm module outside global
    scope (see section 4).
- **Workers for Platforms**: unlimited number of scripts; per-script size limit not found stated
  separately, so assume the normal Worker limit. UNCONFIRMED.
  https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/limits/

## 2. Startup limits

- **1 second**, Free and Paid. "A Worker must parse and execute its global scope (top-level code
  outside of handlers) within 1 second."
  https://developers.cloudflare.com/workers/platform/limits/#worker-startup-time
- Raised from **400 ms to 1 s on 2025-10-10**.
  https://developers.cloudflare.com/changelog/post/2025-10-10-increased-startup-time/
- **It is CPU time, checked at deploy validation.** Rejection error is `Script startup exceeded CPU
  time limit`, code `10021`; Wrangler then emits a CPU profile; `wrangler check startup` profiles
  it locally. `wrangler deploy` / `wrangler versions upload` print `startup_time_ms`. Same anchor.
- In workerd the startup limit is a scope (`LimitEnforcer::enterStartupJs`) wrapped around
  top-level evaluation; there is a separate `enterStartupPython` scope for Python Workers.
  The production values behind each scope are not in the open-source tree.
  SRC `src/workerd/io/limit-enforcer.h` L44-57, `src/workerd/io/worker.c++` ~L2664-2672.
  Whether Python gets a larger startup budget than 1 s: UNCONFIRMED.
- **Does wasm instantiation count?** Anything executed in global scope counts, so
  `new WebAssembly.Instance(...)`, running `_start`/`ruby_init`, and `new WebAssembly.Module(bytes)`
  at top level are all inside the measured scope (follows from the definition above + SRC).
  Whether V8's compile of a *statically imported* `.wasm` module is charged to the 1 s:
  UNCONFIRMED. The wasm docs only say "The larger your Worker is, the longer it may take your
  Worker to start." https://developers.cloudflare.com/workers/runtime-apis/webassembly/
- **Global-scope restrictions (PROBE, and the error text is the runtime's own):**
  - `crypto.getRandomValues()` throws: "Disallowed operation called within global scope.
    Asynchronous I/O (ex: fetch() or connect()), setting a timeout, and generating random values are
    not allowed within global scope."
  - `Date.now()` returned `0` at global scope.
  - A module with an unsettled top-level `await` fails to start ("Top-level await in module is
    unsettled"); `WebAssembly.compile(bytes)` started at top level was still pending when the
    first request ran. Use the synchronous constructors or static imports at startup.
  - Consequence: a Ruby VM booted in global scope gets no entropy and no clock.

## 3. Memory and CPU

Memory:

- **128 MB per isolate**, both plans, "including the JavaScript heap and WebAssembly allocations.
  This limit is per-isolate, not per-invocation."
  https://developers.cloudflare.com/workers/platform/limits/#memory
- When exceeded: "the Workers runtime lets in-flight requests complete and creates a new isolate
  for subsequent requests. During extremely high load, the runtime may cancel some incoming
  requests." Client-facing failure is Error 1102 `Worker exceeded resource limits`; outcome
  `exceededMemory`. Same anchor.
- **Durable Objects: same 128 MB, and it can be shared.** "If your account creates many instances
  of a single Durable Object class, Durable Objects may run in the same isolate on the same
  physical machine and share the 128 MB of memory."
  https://developers.cloudflare.com/durable-objects/platform/pricing/ (footnote 5)
- No documented way to raise 128 MB. UNCONFIRMED whether any enterprise override exists.
- PROBE: local workerd let a `WebAssembly.Memory` grow to and touch 250 MB, so local runs will not
  catch a memory overrun.

CPU time (waiting on I/O does not count):

| Invocation | Free | Paid | Source |
| --- | --- | --- | --- |
| HTTP request | 10 ms | 30 s default, configurable to **5 min** (`limits.cpu_ms = 300_000`) | https://developers.cloudflare.com/workers/platform/limits/#cpu-time |
| Cron Trigger | 10 ms | 30 s default / 5 min max for intervals < 1 h; 15 min for intervals >= 1 h | same |
| Queue consumer | (plan limit) | 30 s default, configurable to 5 min; 15 min wall | https://developers.cloudflare.com/queues/platform/limits/ |
| Durable Object (request, WS message, alarm) | n/a | 30 s default, configurable to 5 min; budget resets per incoming request/message; alarm 15 min wall | https://developers.cloudflare.com/durable-objects/platform/limits/ |

- 5-minute CPU introduced 2025-03-25:
  https://developers.cloudflare.com/changelog/post/2025-03-25-higher-cpu-limits/
- Exceeding: Error 1102, outcome `exceededCpu`. Limits page.
- **Free plan's 10 ms CPU per request makes Free unusable for a Ruby VM request path.**
- Subrequests: 50 (Free) / 10,000 default, configurable up to 10M (Paid).
  https://developers.cloudflare.com/changelog/post/2026-02-11-subrequests-limit/

## 4. WebAssembly feature support

Runtime: V8 **16.0.141.12** in workerd `2026-12-17` (SRC `build/deps/v8.MODULE.bazel`; PROBE
`workerd --version`). Docs policy: "Workers supports the same set of features that are available
in Google Chrome", runtime updated at least weekly to at least Chrome stable's V8.
https://developers.cloudflare.com/workers/runtime-apis/webassembly/ ,
https://developers.cloudflare.com/workers/runtime-apis/web-standards/#javascript-standards

**Compiling runtime bytes**

- Docs: `eval`, `new Function`, `WebAssembly.compile`, `compileStreaming`, `instantiate(buffer)`,
  `instantiateStreaming` are "not allowed"; `instantiate()` "only supports pre-compiled modules".
  (web-standards page above.)
- Actual rule (SRC + PROBE): wasm codegen is tied to the eval permission
  (`IsolateBase::allowWasmCallback` returns `evalAllowed`, SRC `src/workerd/jsg/setup.c++` ~L997),
  and eval is enabled **during startup only** by compat flag `allow_eval_during_startup`, default
  from compat date **2025-06-01** (SRC `src/workerd/io/compatibility-date.capnp`
  `allowEvalDuringStartup @89`; `src/workerd/io/worker.c++` ~L2659-2665, rationale: startup is
  deterministic so the input is reproducible).
  - Global scope: `new WebAssembly.Module(bytes)` + `new WebAssembly.Instance` => **ok** (PROBE).
  - Inside a handler: `new WebAssembly.Module(bytes)` and `WebAssembly.compile(bytes)` =>
    **"Wasm code generation disallowed by embedder"** (PROBE).
  - `allow_insecure_inefficient_logged_eval` (always-eval) is `$experimental`: not deployable.
  - The `UnsafeEval` binding (`src/workerd/api/unsafe.c++`) is workerd/local-dev only.
    Production availability: UNCONFIRMED (assume no).
  - Bytes available at startup can only come from the bundle (`Data` modules), since I/O is banned
    in global scope. So runtime compile-at-startup does not escape the 64 MiB cap.
  - Outside startup the only route for runtime bytes is a Dynamic Worker `{wasm: ArrayBuffer}`
    module (section 1).

**Proposal support** (PROBE: `WebAssembly.validate` on hand-encoded modules / `typeof` checks;
identical results at startup and in a handler)

| Feature | Result | Notes |
| --- | --- | --- |
| SIMD (fixed 128) | yes | also DOC: "SIMD is supported on Workers" |
| Tail calls (`return_call`) | yes | validated and instantiated |
| Exception handling, legacy (`try`) | yes | validates |
| Exception handling, exnref (`try_table`) | yes | validates; `WebAssembly.Tag`, `Exception`, `JSTag` present |
| **JSPI** | **yes, no flag** | `WebAssembly.Suspending` and `WebAssembly.promising` are functions. Pyodide in workerd uses it (`callPromising`, `promising: true` in SRC `src/pyodide/python-entrypoint-helper.ts`; tests in `src/pyodide/tests/jspi/`) |
| memory64 | yes | i64-indexed memory validates. Pointless under a 128 MB cap |
| Wasm GC | yes | struct type validates |
| Multi-memory | yes | validates |
| Threads | **no** | DOC: "Threading is not possible in Workers. Each Worker runs in a single thread, and the Web Worker API is not supported." `SharedArrayBuffer` and shared `WebAssembly.Memory` exist as objects (PROBE) but there is nothing to share with; `Atomics.wait` is disabled (SRC `setup.c++` ~L544) |
| Component model | no native support | V8 has none; components must be transpiled (jco) to core wasm + JS. No Cloudflare doc on this: UNCONFIRMED beyond "not in V8" |
| Source-phase imports of wasm (`import source m from "./x.wasm"`) | enabled | SRC `setup.c++` L173 `--js-source-phase-imports` |

JSPI was only checked for API presence plus Pyodide's production use, not exercised end to end with
a non-Emscripten module in this research.

## 5. WASI

- DOC: "WASI support is experimental on Cloudflare Workers, with only some syscalls implemented",
  pointing to `cloudflare/workers-wasi` and the 2022 blog post.
  https://developers.cloudflare.com/workers/runtime-apis/webassembly/ ,
  https://blog.cloudflare.com/announcing-wasi-on-workers/
- `@cloudflare/workers-wasi`: npm version **0.0.5**; repo not archived but effectively dormant
  (last functional commits 2022-02, one housekeeping commit 2024-09). WASI preview1 only, in-memory
  FS, asyncify-based. https://github.com/cloudflare/workers-wasi
- **No native WASI in workerd.** `node:wasi` exists as a module (default from compat date
  2025-12-04, flag `enable_nodejs_wasi_module`) but is a stub: the `WASI` constructor throws
  `ERR_METHOD_NOT_IMPLEMENTED('WASI')`. SRC `src/node/wasi.ts`;
  https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- `nodejs_compat` itself is default as of compat date **2026-08-04** (PROBE: workerd startup
  message).
- In practice people bring a userland preview1 shim. `@bjorn3/browser_wasi_shim` is what ruby.wasm
  uses in browsers; I found no Cloudflare primary source endorsing a shim. UNCONFIRMED as a
  Cloudflare-side fact (the Ruby-side agent should confirm it runs under workerd).
- WASI has no `dlopen`; Cloudflare called this out as the reason Pyodide uses Emscripten dynamic
  linking rather than WASI. https://blog.cloudflare.com/python-workers/

## 6. How Python Workers fit Django/FastAPI under these limits

**Interpreter is supplied by the runtime, not the user bundle.**

- "Just like with JavaScript Workers, with Python Workers we provide the runtime for you."
  Wrangler uploads the Python code; the runtime injects Pyodide into the isolate. Pyodide core is
  ~6.4 MB. Interpreter and native modules are separate wasm modules linked at runtime so their code
  can be shared between Workers on a machine. https://blog.cloudflare.com/python-workers/
- Pyodide is compiled into / fetched by workerd and selected by compat flag: `python_workers`,
  `python_workers_20250116`, `python_workers_20260610` (Pyodide 314.0.4, CPython 3.14.2,
  Emscripten 5.0.3). SRC `src/workerd/io/compatibility-date.capnp`; `src/pyodide/README.md`.
- Python gets privileges user wasm does not: Pyodide's loader is allowed to create wasm modules at
  runtime through an internal allow-listed `newWasmModule` wrapper
  (SRC `src/pyodide/internal/builtin_wrappers.ts`), and Python startup has its own limit scope
  (`enterStartupPython`).

**Packages are vendored into the Worker now.**

- `pywrangler` (repo `cloudflare/workers-py`) reads `pyproject.toml`, uses `uv` to install
  Pyodide-compatible wheels into a `python_modules` folder inside the Worker, then calls wrangler.
  "Your dependencies will get bundled with your worker automatically on deployment."
  https://developers.cloudflare.com/workers/languages/python/packages/ ,
  https://blog.cloudflare.com/python-workers-advancements/
- So Django/FastAPI source counts against the Worker's own 64 MiB; only the interpreter + stdlib
  are free. (The 2024 design had the runtime provide a fixed list of built-in packages; flag
  `python_workers_force_new_vendor_path` marks the move to `python_modules`. SRC compat file.)
- Native-extension packages must be built for the PyEmscripten platform (PEP 783, cibuildwheel).
  https://blog.cloudflare.com/python-workers-ga/

**Memory snapshots.**

- Deploy flow: upload code + packages, validate, create an isolate with Pyodide, run the entrypoint
  and its top-level imports, then snapshot "the Worker's WebAssembly linear memory"; the snapshot
  is deployed "alongside your Worker's Python code"; a cold start loads the snapshot instead of
  running Python startup.
  https://developers.cloudflare.com/workers/languages/python/how-python-workers-work/
- Two kinds in source: **baseline** snapshot (interpreter + a fixed import list, taken before user
  files are mounted, shared, identified by hash per Pyodide release) and **dedicated** snapshot
  (taken after the user's top level runs, per Worker). Flag `python_dedicated_snapshot`, default
  from 2025-10-16: "The snapshot will be stored inside the resulting WorkerBundle of the Worker.
  The snapshot will be taken after the top-level execution of the Worker."
  SRC `src/pyodide/internal/snapshot.ts` (L1055-1090), `src/workerd/api/pyodide/pyodide.h`
  (`CreateBaselineSnapshot`, `MemorySnapshotSource`), compat file `pythonDedicatedSnapshot @110`.
  A separate "package snapshot" tier is not visible in current source: UNCONFIRMED / historical.
- Whether the dedicated snapshot counts toward the user's 64 MiB: UNCONFIRMED.
- What a linear-memory snapshot does not capture, and how they patch it
  (https://blog.cloudflare.com/python-workers-advancements/ + `snapshot.ts`):
  - Function table: dynamic libraries are reloaded in the recorded order, a patched allocator
    places their metadata at the same addresses, table base is asserted equal.
  - JS references held by Python: only objects reachable from `globalThis` by property path are
    recorded and replayed; anything else fails the deploy with a user error.
- **Entropy** (same blog + SRC `src/pyodide/internal/topLevelEntropy/entropy_patches.py`):
  - `getentropy()` -> `crypto.getRandomValues()` throws at top level and would be fatal, so it is
    patched.
  - Hash seed is fixed at startup and cannot be changed later: every isolate of a Worker shares one
    hash seed. Judged acceptable for hash seeds, not for RNG seeds.
  - PRNGs: seeded with a fixed "poison seed" at deploy; RNG APIs are replaced by overlays that fail
    the deploy if user top-level code calls them; snapshot taken; at runtime the PRNG state is
    asserted unchanged (`python_check_rng_state`, default 2025-12-16) and **reseeded before the
    first request handler runs**.
- **Published cold starts** (httpx + fastapi + pydantic): Python Workers **1.027 s** mean, vs AWS
  Lambda 2.502 s (no SnapStart), Cloud Run 3.069 s. About 10 s without snapshots, about 1 s with.
  https://blog.cloudflare.com/python-workers-advancements/ . The 2024 post claimed "below 1 second"
  for a basic Worker. The GA post publishes no new numbers.
- Cold starts are also avoided by request sharding to already-warm isolates (enabled first for
  Python). Same 2025 post.

**Frameworks and sync-over-async.**

- GA 2026-09-21. WSGI/ASGI connectors shipped 2026-09-02: `from workers import wsgi, asgi`;
  `Default = wsgi.entrypoint(get_wsgi_application())` for Django/Flask, `asgi.entrypoint(app)` for
  FastAPI/Starlette.
  https://blog.cloudflare.com/python-workers-ga/ ,
  https://developers.cloudflare.com/changelog/post/2026-09-02-python-workers-web-framework-support/
- Synchronous Python blocking on async JS uses **JSPI** (`pyodide.ffi.run_sync`, the handler is
  entered via `callPromising`). SRC `python-entrypoint-helper.ts`, `src/pyodide/tests/jspi/`;
  2024 post ("WebAssembly stack switching").
- Databases: D1 binding, Durable Objects, and Hyperdrive Postgres/MySQL through a socket bridge
  that maps Python sockets onto the Workers `connect()` API. GA post.

**Is any of it reusable by a third-party wasm runtime? No public hook.**

- The snapshot code path is Pyodide-specific (`src/pyodide/`, `api/pyodide/`), keyed on Python
  compat flags, and uploads are gated ("bundles containing Python modules are restricted in EWC",
  compat file comment on `pythonWorkers`). No documented API lets a user Worker ask the platform to
  snapshot its wasm memory at deploy or to have a non-Python interpreter supplied by the runtime.
  Absence of such an API is inferred from docs + source, i.e. UNCONFIRMED as a hard "never".
- workerd is also growing a **V8 startup snapshot** ("zygote") mechanism behind an autogate
  (`STARTUP_SNAPSHOT`): it snapshots the JS heap after top-level evaluation. It currently refuses
  WebAssembly objects in the zygote unless the snapshot config says it can hold them
  ("PREPARE_SNAPSHOT: the zygote tried to use WebAssembly"). Undocumented, not announced.
  SRC `src/workerd/jsg/snapshot.h`, `src/workerd/jsg/setup.c++` L187-217, L696,
  `src/workerd/jsg/setup.h` L655-662. Production status: UNCONFIRMED.
- What *is* reusable is the technique, done at build time by the user: pre-initialize the wasm
  module (Wizer or equivalent), ship the pre-initialized `.wasm` in the bundle, and reseed
  RNG/clock on first request. The entropy and function-table/JS-reference problems above apply
  equally.

## 7. Databases: which are synchronous

| Store | API | Sync? | Limits | Source |
| --- | --- | --- | --- | --- |
| **Durable Object SQLite** | `ctx.storage.sql.exec(query, ...bindings)` returns a cursor synchronously; `ctx.storage.kv.*` sync KV; `ctx.storage.transactionSync(cb)` | **Yes** | 10 GB per object (Paid); account storage unlimited (Paid) / 5 GB (Free); row/string/BLOB 8 MB; statement 100 KB; 100 bound params; 100 columns; 32 args per SQL function; LIKE/GLOB pattern 50 bytes | https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/ , https://developers.cloudflare.com/durable-objects/platform/limits/ |
| D1 | `await env.DB.prepare(...).bind(...).run()` / `.batch()` | **No** (promises) | 10 GB per DB (Paid) / 500 MB (Free); row/string/BLOB 2 MB; statement 100 KB; 100 bound params; 100 columns; query 30 s; result 50 MB; 1000 queries per invocation (Paid) / 50 (Free) | https://developers.cloudflare.com/d1/worker-api/prepared-statements/ , https://developers.cloudflare.com/d1/platform/limits/ |
| Hyperdrive | TCP socket (`connect()`) to Postgres/MySQL through a pooler | **No** (socket I/O) | query 60 s; cached response 50 MB; ~20 origin connections (Free) / up to 1,500 (Paid); 10 / 100 configs | https://developers.cloudflare.com/hyperdrive/platform/limits/ |

- Confirmed: **only DO SQLite (and DO sync KV) can be called from inside wasm without suspending.**
- `sql.exec()` cannot run `BEGIN`/`SAVEPOINT`; use `transactionSync()` (sync) or `transaction()`.
  Cursors must be consumed before the next `await`. SQLite storage API page.
- Free-plan per-object DO storage figure (1 GB was mentioned in a page FAQ summary): UNCONFIRMED.
- D1 and Hyperdrive are reachable from synchronous Ruby only via JSPI (available, section 4) or
  Asyncify.

## 8. Prior art: CRuby / ruby.wasm on Workers

- **No issue in `ruby/ruby.wasm` mentions Cloudflare** (`gh search issues --repo ruby/ruby.wasm
  cloudflare` returned nothing, 2026-12-19). No Cloudflare doc or blog covers Ruby.
- **dragoshouse/railwork** https://github.com/dragoshouse/railwork : "Rails 8 and Rack on CRuby 3.3
  compiled to `wasm32-wasip1`" on Workers with D1/Postgres. Pipeline per its README: "Rust / CRuby
  wasm32-wasip1 -> in-binary Asyncify -> Wizer snapshot -> WinterCG JSPI host". Self-reported:
  pruned wasm 11.00 MiB, cold start 12 ms median on local workerd, ~20 MB isolate memory estimate.
  Stated gaps: stock Rails 8 bundle may not boot, native gems (nokogiri, sqlite3, pg, puma)
  unsupported, read-only embedded VFS, no ActionCable, D1 writes buffered into one `db.batch` with
  read-after-write errors, Wizer preload must not need secrets/network.
  **Caveat: repo created 2026-12-16 (three days old), 6 stars, 37 commits, numbers from a local
  fixture and not from production. All figures UNCONFIRMED; treat as a design reference, not
  evidence.**
- 2023 memo (ruby.wasm 3.2 + wasi-vfs): packed module ~16 MB, never deployed because of the then
  1 MB limit. Historical only.
  https://scrapbox.io/razokulover-tech-memo/Cloudflare_Workers%E3%81%A7Ruby_via_WebAssembly%E3%82%92%E5%8B%95%E3%81%8B%E3%81%9D%E3%81%86%E3%81%A8%E8%AA%BF%E3%81%B9%E3%81%9F
- Recurring failure for wasm ports generally: loaders that compile embedded bytes at request time
  hit "Wasm code generation disallowed by embedder" (reproduced in PROBE; e.g.
  https://github.com/wlearn-org/lightgbm-wasm/issues/7).
- PicoRuby/mruby-on-Workers write-ups exist but are out of scope.

## Design-relevant summary

1. Budget is 64 MiB uncompressed for wasm + Ruby stdlib + gems + app, 128 MB for JS heap + wasm
   linear memory, 1 s CPU for everything in global scope.
2. The Ruby VM cannot boot from scratch inside 1 s with Rails loaded and nothing in the platform
   will snapshot it for you. Options: build-time pre-initialization shipped in the bundle, or lazy
   boot inside the first request (CPU budget 30 s default, 5 min max on Paid) at the cost of a slow
   cold start.
3. Global scope has no entropy, no clock, no I/O; request scope has no runtime wasm compilation.
   Wasm modules must be static imports (or compiled synchronously from bundled bytes at startup),
   and RNG/hash seeding must be redone on first request.
4. JSPI is on, so synchronous Ruby can block on D1/fetch/Hyperdrive; DO SQLite needs no suspension
   at all.
