# Ruby side: CRuby on WebAssembly for a Cloudflare Worker (research, 2026-12-19)

Conventions:

- Every claim is followed by its source URL.
- **MEASURED** = measured in this session on the devbox with Node v22.22.1 (V8) against published artifacts. Not workerd; treat timings as indicative only.
- **DERIVED** = arithmetic on sourced numbers.
- **UNCONFIRMED** = not verified against a primary source in this session.
- Source checkouts read: ruby/ruby.wasm `main` @ `58a51e1` (2026-09-13), palkan/wasmify-rails `main` @ `296a374` (2026-07-24).

---

## 1. ruby.wasm current state

### Releases and Ruby versions

- Latest stable release: **2.10.1**, published 2026-08-01. Nightly prereleases are cut daily (latest `2026-12-19-a`). https://api.github.com/repos/ruby/ruby.wasm/releases/latest , https://github.com/ruby/ruby.wasm/releases
- Gems at the same version: `ruby_wasm` 2.10.1 (the `rbwasm` CLI), `js` 2.10.1. https://rubygems.org/gems/ruby_wasm , https://rubygems.org/gems/js
- Ruby sources pinned by `rbwasm` 2.10.1: `head` (ruby/ruby master, wasi-sdk 24), `4.0` = 4.0.0 (wasi-sdk 24), `3.4` = 3.4.1 (wasi-sdk 22), `3.3` = 3.3.3 (wasi-sdk 22), `3.2` = 3.2.4 (wasi-sdk 22). Default `--ruby-version` is still `"3.3"`. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- Targets: `wasm32-unknown-wasip1` (main), `wasm32-unknown-emscripten` ("not well tested"), `wasm32-unknown-wasip2` (builder dir exists; head only, experimental component model). https://github.com/ruby/ruby.wasm/blob/main/README.md , https://github.com/ruby/ruby.wasm/tree/main/builders
- Stated limitations: no `Thread` on WASI, no networking, no process spawn. https://github.com/ruby/ruby.wasm/blob/main/README.md , https://github.com/ruby/ruby/blob/master/wasm/README.md

### npm packages (registry metadata, version 2.10.1)

| Package | unpackedSize (bytes) | files | Notes |
| --- | --- | --- | --- |
| `@ruby/wasm-wasi` | 481,676 | 50 | JS host library only (RubyVM, WASI glue); deps `tslib`, `@bjorn3/browser_wasi_shim` |
| `@ruby/4.0-wasm-wasi` | 103,507,247 | 20 | Ruby 4.0.0 |
| `@ruby/3.4-wasm-wasi` | 97,240,399 | 20 | Ruby 3.4.1 |
| `@ruby/3.3-wasm-wasi` | 106,782,563 | 20 | Ruby 3.3.3 |
| `@ruby/3.2-wasm-wasi` | 96,601,792 | 20 | Ruby 3.2.4 |
| `@ruby/head-wasm-wasi` | 107,581,012 | 20 | master |
| `@ruby/head-wasm-emscripten` | 37,045,102 | 5 | Emscripten |

Sources: https://registry.npmjs.org/@ruby%2fwasm-wasi , https://registry.npmjs.org/@ruby%2f4.0-wasm-wasi , https://registry.npmjs.org/@ruby%2f3.4-wasm-wasi , https://registry.npmjs.org/@ruby%2f3.3-wasm-wasi , https://registry.npmjs.org/@ruby%2f3.2-wasm-wasi , https://registry.npmjs.org/@ruby%2fhead-wasm-wasi , https://registry.npmjs.org/@ruby%2fhead-wasm-emscripten

- `@ruby/3.5-wasm-wasi`, `@ruby/4.1-wasm-wasi`, `@ruby/head-wasm-wasip2` return 404 on npm (the wasip2 package exists only as a GitHub release tarball). https://registry.npmjs.org/@ruby%2fhead-wasm-wasip2

### Files inside the npm packages (MEASURED from the published tarballs)

Each `@ruby/X-wasm-wasi` package ships three wasm files in `dist/`:

| File | 4.0 (bytes) | 3.4 (bytes) | 3.3 (bytes) |
| --- | --- | --- | --- |
| `ruby.wasm` (no stdlib) | 17,219,023 | 16,655,034 | 16,296,167 |
| `ruby.wasm` gzip -9 | 5,092,027 | 4,958,378 | 4,942,401 |
| `ruby+stdlib.wasm` | 32,555,374 | 30,635,497 | 36,018,798 |
| `ruby+stdlib.wasm` gzip -9 | 10,082,145 | 8,951,128 | 10,971,006 |
| `ruby.debug+stdlib.wasm` | 53,237,719 | 49,454,737 | 53,972,485 |

- zstd -19 for 4.0: `ruby.wasm` 3,426,292; `ruby+stdlib.wasm` 7,481,500 (brotli not measured; no `brotli` binary on the box).
- Tarballs: https://registry.npmjs.org/@ruby/4.0-wasm-wasi/-/4.0-wasm-wasi-2.10.1.tgz , https://registry.npmjs.org/@ruby/3.4-wasm-wasi/-/3.4-wasm-wasi-2.10.1.tgz , https://registry.npmjs.org/@ruby/3.3-wasm-wasi/-/3.3-wasm-wasi-2.10.1.tgz
- Section breakdown of 4.0 (MEASURED): code section 12,262,026 bytes in both files; data section 4,914,176 (`ruby.wasm`) vs 20,250,527 (`ruby+stdlib.wasm`). DERIVED: the interpreter is ~12.3 MB code + ~4.9 MB static data; the stdlib VFS image is ~15.3 MB and lives in data segments, i.e. **in linear memory at instantiation**.
- Declared minimum memory (MEASURED): 4.0 `ruby.wasm` 334 pages (20.9 MiB), `ruby+stdlib.wasm` 570 pages (35.6 MiB); 3.4 stdlib 549 pages (34.3 MiB); 3.3 stdlib 638 pages (39.9 MiB). No maximum is declared.

How the three files are produced (`rakelib/packaging.rake`): `rbwasm build --no-stdlib` gives `ruby.wasm`; a default `rbwasm build` gives `ruby.debug+stdlib.wasm`; `wasm-opt --strip-debug` is then run on both, the second becoming `ruby+stdlib.wasm`. https://github.com/ruby/ruby.wasm/blob/main/rakelib/packaging.rake

- So the npm `ruby.wasm` is the **full** extension profile with the `.rb` stdlib removed, not the "minimal" profile. MEASURED: `require "json"` and `require "time"` raise `LoadError` on it.
- DERIVED: debug info is ~20.7 MB of a default 4.0 `rbwasm build` output (53.2 MB vs 32.6 MB). `rbwasm build` does not strip it.

### GitHub release assets (2.10.1, bytes)

| Asset | Size |
| --- | --- |
| `ruby-4.0-wasm32-unknown-wasip1-full.tar.gz` | 27,554,496 |
| `ruby-4.0-wasm32-unknown-wasip1-minimal.tar.gz` | 24,471,903 |
| `ruby-4.0-wasm32-unknown-emscripten-full.tar.gz` | 12,588,825 |
| `ruby-3.4-wasm32-unknown-wasip1-full.tar.gz` | 25,134,606 |
| `ruby-3.4-wasm32-unknown-wasip1-minimal.tar.gz` | 22,169,455 |
| `ruby-3.3-wasm32-unknown-wasip1-full.tar.gz` | 26,150,623 |
| `ruby-3.3-wasm32-unknown-wasip1-minimal.tar.gz` | 22,991,183 |
| `ruby-3.2-wasm32-unknown-wasip1-full.tar.gz` | 23,171,866 |
| `ruby-3.2-wasm32-unknown-wasip1-minimal.tar.gz` | 19,981,706 |
| `ruby-head-wasm32-unknown-wasip1-full.tar.gz` | 28,513,748 |
| `ruby-head-wasm32-unknown-wasip1-minimal.tar.gz` | 25,306,382 |
| `ruby-head-wasm-wasip2-2.10.1.tgz` | 24,097,088 |
| `ruby-head-wasm-emscripten-2.10.1.tgz` | 10,695,191 |
| `ruby-4.0-wasm-wasi-2.10.1.tgz` (npm tarball) | 33,032,852 |
| `ruby-wasm-wasi-2.10.1.tgz` (npm tarball) | 86,655 |
| `ruby.wasm` (standalone, head) | 98,955,242 |
| `irb.wasm` (standalone) | 99,269,489 |

Source: https://api.github.com/repos/ruby/ruby.wasm/releases/latest

- The `-full`/`-minimal` tarballs are install trees (binary + `lib/` + headers + `libruby-static.a`), not single modules; the tarball size is not the module size. Contents not unpacked in this session (UNCONFIRMED beyond the README description).

### Build profiles

- **minimal**: "No standard extension libraries (like `json`, `yaml`, or `stringio`)". `default_exts = ""`. https://github.com/ruby/ruby.wasm/blob/main/README.md , https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- **full**: all standard extension libraries, statically linked. For 3.4/4.0/head: `cgi/escape, continuation, coverage, date, digest/*, etc, fcntl, json, json/generator, json/parser, objspace, pathname, psych, rbconfig/sizeof, ripper, stringio, strscan, monitor, zlib, openssl`. 3.2/3.3 add `bigdecimal, dbm, fiber, gdbm, nkf, racc/cparse`. Extra exts can be appended via env `RUBY_WASM_ADDITIONAL_EXTS`. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- **+stdlib** is orthogonal to the profile: whether the `.rb` standard library tree is packed into the module's virtual filesystem.

### `rbwasm build` toolchain

- Commands: `rbwasm build` and `rbwasm pack` only. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- Custom build with gems: run `bundle exec rbwasm build -o ruby.wasm` in a directory with a `Gemfile`. The CLI reads `Bundler.definition` with `force_ruby_platform: true`, builds each gem's C extension with the wasi-sdk, statically links them into the interpreter (`link_gem_exts`), copies gem files under `/bundle`, generates `/bundle/setup.rb` (plain `$:.unshift` lines, no Bundler at runtime), and packs `/bundle` and `/usr` into the module with wasi-vfs. `ruby_wasm` and `bundler` are always excluded. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/packager.rb , https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/packager/file_system.rb
- Flags that reduce size:
  - `--build-profile minimal`: no extension libraries.
  - `--no-stdlib`: deletes the whole Ruby root except `rbconfig.rb`.
  - `--without-stdlib enc`: the only supported component; removes all encoding `.so` except `encdb.so`/`transdb.so`.
  - `--disable-gems`: skips the Bundler definition, so no gems are packaged (it is not Ruby's `--disable-gems`).
  - Always removed: `libruby-static.a`, `usr/local/bin/ruby`, `usr/local/include`, and `**/*.so` in static builds.
  - Source: https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb , https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/packager/file_system.rb
- Other flags: `--ruby-version` (alias or a local source dir), `--target`, `-p/--patch`, `--remake`, `--reconfigure`, `--clean`, `--save-temps`, `--dest-dir`, `--format`, `--print-ruby-cache-key`. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- There is **no strip flag and no size-optimisation flag**. The static build passes `debugflags=-g` and `wasmoptflags=-O3 -g --pass-arg=asyncify-ignore-imports`; stripping is a separate manual `wasm-opt --strip-debug`. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/packager/core.rb , https://github.com/ruby/ruby.wasm/blob/main/rakelib/packaging.rake
- Linker settings: `--stack-first`, `-z stack-size=16777216` (a 16 MiB C stack inside linear memory). https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/packager/core.rb
- Experimental env switches: `RUBY_WASM_EXPERIMENTAL_DYNAMIC_LINKING=1`, `RUBY_WASM_EXPERIMENTAL_COMPONENT_MODEL=1` (PIC build, wasi-virt instead of wasi-vfs, `asyncify-relocatable`). https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/feature_set.rb
- Ruby core requirement: WASI SDK 14+, Binaryen 106+; the upstream post-link step is `wasm-opt --asyncify`. https://github.com/ruby/ruby/blob/master/wasm/README.md , https://github.com/ruby/ruby/blob/master/configure.ac
- The Asyncify `wasm-opt` pass is slow (about 52-56 s per run in the tracking issue, as reported by a search summary; UNCONFIRMED by direct read). https://github.com/ruby/ruby.wasm/issues/230
- Building a Rails-sized module: "Ruby build done in 47.37s" in the web.dev example; "up to 20 minutes" for an initial build on an Intel Core Ultra 155H per the TutorialKit.rb report. https://web.dev/blog/ruby-on-rails-on-webassembly , https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward

---

## 2. setjmp/longjmp, fibers, GC stack scanning

### Today: Asyncify for all three

- `wasm/setjmp.c` header: "a WebAssembly userland setjmp/longjmp implementation based on Binaryen's Asyncify ... this is super expensive because Asyncify inserts many glue code ... This implementation will be replaced with future stack-switching feature." https://github.com/ruby/ruby/blob/master/wasm/setjmp.c
- `wasm/fiber.c`: "a ucontext-like userland context switching API for WebAssembly based on Binaryen's Asyncify ... not much efficient and will be replaced with future stack-switching feature." https://github.com/ruby/ruby/blob/master/wasm/fiber.c
- `wasm/machine.c`: `rb_wasm_scan_locals` unwinds with `asyncify_start_unwind` into a buffer and rewinds, so the conservative GC can see wasm locals. https://github.com/ruby/ruby/blob/master/wasm/machine.c
- Buffer sizes: setjmp 8192 bytes, fiber 6144 bytes, scan 6144 bytes. https://github.com/ruby/ruby/blob/master/wasm/setjmp.h , https://github.com/ruby/ruby/blob/master/wasm/fiber.h , https://github.com/ruby/ruby/blob/master/wasm/machine.c
- ruby/ruby master `configure.ac` still has `coroutine_type=asyncify` and `POSTLINK="$(WASMOPT) --asyncify ..."` for WASI, `-sASYNCIFY` for Emscripten. No wasm exception handling or JSPI path exists upstream as of today. https://github.com/ruby/ruby/blob/master/configure.ac
- ruby.wasm `main` has no JSPI, `WebAssembly.Suspending` or `promising` usage (grep of the checkout); the `js` gem's C glue drives the Asyncify unwind/rewind loop itself. https://github.com/ruby/ruby.wasm/blob/main/packages/gems/js/ext/js/witapi-core.c

Consequence in the JS host: "Asyncify cannot scan the Wasm stack above the JS frame", so nested `JS -> Ruby -> JS -> Ruby` frames are tracked and, inside them, fiber switches, uncaught exceptions and continuations are a fatal error ("Ruby APIs that may rewind the VM stack are prohibited under nested VM operation"). https://github.com/ruby/ruby.wasm/blob/main/packages/npm-packages/ruby-wasm-wasi/src/vm.ts

### Proposed move to JSPI + wasm exception handling (not merged)

Issue #675, opened 2026-12-06 by a third party (not a maintainer), open, one non-maintainer comment: https://github.com/ruby/ruby.wasm/issues/675

- Approach: `setjmp` via wasm exception handling (`-mllvm -wasm-enable-sjlj -mexception-handling`, wasi-sdk 34), each Fiber is a JSPI stack (`WebAssembly.Suspending` / `WebAssembly.promising`), GC roots via Binaryen 131 `--flatten --coalesce-locals --spill-pointers` instead of Asyncify, or an "idle GC" mode that only collects between requests.
- Reported speed (Ruby 4.0, Node 26.13, microbenchmarks): 1.8x to 2.6x faster than ruby.wasm 2.10.1 with JSPI + pointer spilling; about 2x to 3.5x with idle GC. Examples: `raise`/`rescue` x20,000: 153 ms to 60 ms; 300,000 allocations: 365 ms to 199 ms.
- Reported size (their module with extensions and the `js` gem, raw, stripped): **8.8 MB Asyncify, 7.6 MB JSPI + spilling, 4.8 MB JSPI + idle GC**. DERIVED: Asyncify instrumentation plus GC spill code is roughly 45% of that module's bytes.
- Under current Asyncify, `rb_ensure`/`rb_protect`/`rb_rescue`/`rb_block_call` are "10 to 50 times slower than native because each one unwinds to the root"; a separate patch fixes much of that without JSPI.
- Stated limits: fibers only switch inside code entered through `WebAssembly.promising`; needs JSPI and wasm EH in the engine. The issue asserts JSPI is in Chrome 137+, Firefox 153+, Safari 27+, Node 26+ (UNCONFIRMED; workerd support is for the Cloudflare-side research to settle).
- Status: an experiment with AI-written C, by the author's own statement. No maintainer response yet. Treat as a possible future, not something to build on.

### Asyncify overhead summary

- Size: no official figure. The only hard data point is the 8.8 MB vs 4.8-7.6 MB comparison above. https://github.com/ruby/ruby.wasm/issues/675
- Speed: "Every call pays for a check whether anything unwinds or not" (issue text); ruby core calls it "super expensive". https://github.com/ruby/ruby.wasm/issues/675 , https://github.com/ruby/ruby/blob/master/wasm/setjmp.c
- Known side effects cited in the issue: slow `wasm-opt` (#230) and Safari stack overflows (#532). https://github.com/ruby/ruby.wasm/issues/230 , https://github.com/ruby/ruby.wasm/issues/532
- Asyncify needs nothing from the engine: it is plain wasm MVP code, so it works wherever wasm works, including engines without JSPI.

---

## 3. Startup

### Bare VM (MEASURED, Node v22.22.1, `DefaultRubyVM` from `@ruby/wasm-wasi` 2.10.1)

| Module | `WebAssembly.compile` | instantiate + `ruby_init` | linear memory after init |
| --- | --- | --- | --- |
| 4.0 `ruby.wasm` | 13 ms | 114 ms | 305.0 MiB (see below) |
| 4.0 `ruby+stdlib.wasm` | 17 ms | 113-118 ms | 319.8 MiB (see below) |
| 3.4 `ruby.wasm` | n/a | 52 ms | 53.5 MiB |
| 3.4 `ruby+stdlib.wasm` | 17 ms | 149-177 ms | 69.5 MiB |
| 3.3 `ruby+stdlib.wasm` | 17 ms | 155 ms | 74.6 MiB |

- `WebAssembly.compile` returns early in V8 (lazy/baseline tiering), so the compile column understates total compile cost; real cost is paid during init and first calls.
- Requiring `json, set, time, securerandom, erb, uri, logger, yaml` afterwards: 70-80 ms more.
- **Ruby 4.0 memory anomaly (MEASURED):** the stock 4.0 modules grow linear memory to ~305 MiB during init when the module has no declared maximum. After patching the memory section to a maximum of 1536 pages (96 MiB) or 2048 pages (128 MiB), the same module boots fine at **63.8 MiB** and runs (allocating 200,000 strings took it to 85.1 MiB). So it is an opportunistic reservation that falls back when `memory.grow` fails. Root cause not identified (UNCONFIRMED). Ruby 3.3/3.4 do not do this. A third-party Workers project independently caps the 4.0 module at 96 MiB with Binaryen. https://github.com/syumai/sandbox-workers/blob/main/docs/languages.md
- Ruby core's own note: first run under wasmtime "may take a long time (~20 sec) ... for JIT compilation". https://github.com/ruby/ruby/blob/master/wasm/README.md

### Real Rails app (MEASURED)

Artifact: the public Writebook-on-Wasm demo, `https://writebook-on-wasm.fly.dev/app.wasm` (Evil Martians' Rails-on-Wasm handbook site; Ruby 3.3.3, Rails 7.2.1, built with wasmify-rails; needs `@ruby/wasm-wasi` 2.6.x ABI). Booted in Node with the same sequence as wasmify-rails `src/vm.js`, `ACTIVE_RECORD_ADAPTER=nulldb`.

| Phase | Time | Linear memory after |
| --- | --- | --- |
| read + `WebAssembly.compile` | 87-126 ms | n/a |
| instantiate + WASI init | 28 ms | 100.7 MiB (declared minimum: 1611 pages) |
| `ruby_init` + `-r/bundle/setup` | 267 ms | 135.2 MiB |
| `require "/rails/config/application.rb"` (Bundler.require of all gems) | 2,027 ms | 260.9 MiB |
| `Rails.application.initialize!` (production-like, eager load) | 1,675 ms | 268.3 MiB |
| **Total cold boot** | **about 4.0 s** | **268 MiB** |

- After boot: 2,591 loaded features, 360,048 live heap slots, 198 heap pages.
- This is a full app (`rails/all` plus Writebook's gems), not a minimal one; it is an upper bound, not the floor. No published prebuilt minimal-Rails wasm was found to measure the floor.
- No primary source states a Rails-under-wasm boot time. The TutorialKit.rb report only says "Ruby projects are slower to boot" and that tarball extraction adds "5-10 seconds" on cold start versus "Instant" for build-time embedding. https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward
- Closest edge data point: Sinatra on Fastly Compute averaged 1,100 ms per response, Roda 350 ms, a bare Rack demo 250 ms, where each request is a fresh instance (RubyKaigi 2024, K. Sawada, slide 52). https://speakerdeck.com/remore/turning-cdn-edge-into-a-rack-web-server-with-ruby-dot-wasm

### Pre-initialisation / snapshots

- **No Wizer flag or documented snapshot workflow in `rbwasm`.** Its only commands are `build` and `pack`. https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb
- `rbwasm pack` is the wasi-vfs CLI. "`wasi-vfs pack` command is a wrapper of wizer ... The initialization process scans the mapped directories, then copies them into in-memory virtual filesystem." So Wizer is already in the pipeline, but only to snapshot the filesystem image, before Ruby's VM is initialised. https://github.com/kateinoigakukun/wasi-vfs/blob/main/README.md
- wasi-vfs is read-only at runtime ("wasi-vfs is a read-only filesystem", Sawada slides) and every packed byte sits in linear memory (measured above). https://speakerdeck.com/remore/turning-cdn-edge-into-a-rack-web-server-with-ruby-dot-wasm
- Evidence that snapshots capture host state: ruby.wasm PR #609 "Update wasi-vfs to stop encoding host env vars in the module" (2025-10-03). https://github.com/ruby/ruby.wasm/pull/609
- Shopify Ruvy is the only project that Wizer-snapshots an initialised CRuby VM. Its README: "Ruvy aims to initialize the ruby VM using wizer"; "using code in the preload directory is the only way to add dependencies and large parts of the standard library are not available"; modules exceed the Shopify Functions size limit. Last push 2026-01-27. https://github.com/Shopify/ruvy
  - Shopify's blog claims about 20% runtime gain and about 70% less wasmtime compile time versus ruby.wasm (via search summary; UNCONFIRMED by direct read). https://shopify.engineering/introducing-ruvy
- No primary source documents snapshotting a **booted Rails app**. Known or likely hazards:
  - File descriptors: a snapshot restore depends on the fd table being identical. Documented for another interpreter on Workers: "Heap restore depends on the open file-descriptor table, at the same fd numbers ... Dropping `/dev/urandom`'s fd alone throws". https://github.com/drupflare/cartridge
  - Environment variables frozen into the image (PR #609 above).
  - Random seeds, hash seed, `Process.clock_gettime` baselines, `secret_key_base`-derived keys, and anything memoised from `Time.now` would be frozen at build time. UNCONFIRMED: reasoning, no source found.
  - The `js` gem holds references to live JS objects (`JS.global`, `JS::Object` handles); those cannot survive a snapshot, so the snapshot must be taken before any JS interop or the handles must be re-created. UNCONFIRMED: reasoning.
  - Asyncify state: the snapshot must be taken with no unwind in progress, i.e. from the host between calls. UNCONFIRMED: reasoning.
  - Size: a snapshot of the booted Writebook heap would embed up to ~268 MiB of memory image (Wizer "will often increase the size of the Wasm module's Data section"). https://github.com/bytecodealliance/wizer/blob/main/README.md

---

## 4. wasmify-rails

### What it is

- Gem `wasmify-rails` 0.5.0 (2026-07-21), by Evil Martians (palkan); depends on `ruby_wasm >= 2.6, < 3.0` and `js >= 2.6, < 3.0`. https://rubygems.org/gems/wasmify-rails , https://github.com/palkan/wasmify-rails/blob/main/wasmify-rails.gemspec
- It is a thin wrapper: `Builder` shells into `RubyWasm::CLI` (`rbwasm build --ruby-version X --target wasm32-unknown-wasip1`), `Packer` shells out to `wasi-vfs pack` to add `app, lib, config, db, public` plus `Gemfile, config.ru, .ruby-version, Rakefile` under `/rails`. https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/builder.rb , https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/packer.rb
- Rake tasks: `wasmify:install`, `wasmify:build:core`, `wasmify:build:core:verify`, `wasmify:pack:core`, `wasmify:pack:core:verify`, `wasmify:pwa`, `wasmify:pack`. https://github.com/palkan/wasmify-rails/blob/main/README.md
- It adds a `wasm` Rails environment derived from production: `enable_reloading = false`, `cache_store = :memory_store`, Active Job `:inline`, mailer `:null`, Active Storage variant processor `:null`, hard-coded `secret_key_base = "wasm-secret"`. https://github.com/palkan/wasmify-rails/blob/main/lib/generators/wasmify/install/templates/config/environments/wasm.rb
- It pins newer Ruby patch releases than ruby.wasm does: 3.3.11, 3.4.8, 4.0.2. https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/builder.rb

### Bundle sizes

- **Source of the ~76 MB figure:** the web.dev article (2025-01-31), a Rails 8.0.1 "blog in 15 minutes" app on Ruby 3.3: core module "Size: 73.77 MB", then "Packed the application to pwa/app.wasm Size: 76.2 MB". Republished by Evil Martians. https://web.dev/blog/ruby-on-rails-on-webassembly , https://evilmartians.com/chronicles/ruby-on-rails-on-webassembly-a-guide-to-full-stack-in-browser-action
- README example: core "Size: 77.92 MB", packed "Size: 103 MB". https://github.com/palkan/wasmify-rails/blob/main/README.md
- TutorialKit.rb: single "~80MB Wasm binary" (Ruby + Rails + gems), or a "~15 MB" component plus a gems tarball. https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward
- All of these are raw, uncompressed, and **include DWARF debug info**; neither article gives a compressed figure.

What is in the bytes. MEASURED on the Writebook demo module (117,933,307 bytes raw):

| Part | Bytes | Share |
| --- | --- | --- |
| code section (interpreter + statically linked exts, Asyncify-instrumented) | 11,436,807 | 9.7% |
| data section (interpreter static data + VFS: stdlib, gems, app, `public/`) | 87,973,794 | 74.6% |
| `.debug_*` + `name` custom sections | about 18.5 MB | 15.7% |

- Transfer sizes as served by the demo: 60,586,715 bytes gzip, 53,583,046 bytes brotli. Local recompression: gzip -9 48,382,700; zstd -19 40,269,205. https://writebook-on-wasm.fly.dev/app.wasm
- DERIVED split for the 73.77 MB blog core (Ruby 3.3): about 16.3 MB interpreter (code + static data), about 19.7 MB stdlib VFS, about 18 MB debug info (the 3.3 `ruby.debug+stdlib.wasm` is 54.0 MB vs 36.0 MB stripped), leaving about 20 MB for Rails and its gem dependencies; the app itself added 2.4 MB. Stripping debug info alone would bring the blog to roughly 58 MB raw.
- Nothing in wasmify-rails strips, minifies or prunes gem files (tests, docs, locale data are packed as-is). https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/packer.rb

### Gems and native extensions

Default `config/wasmify.yml`: https://github.com/palkan/wasmify-rails/blob/main/lib/generators/wasmify/install/templates/config/wasmify.yml

- `exclude_gems` (not built from the Gemfile): `bigdecimal` ("remove on Ruby 3.4+"), `nio4r`, `io-console`, `psych`, `date`, `json`, `prism` ("breaks parsing Ruby blocks/procs"), `nokogiri`, `racc`, `openssl`.
- `ignore_gem_extensions` (C ext skipped, Ruby source kept): `websocket-driver`.

Per gem:

| Gem | Status under wasmify-rails | Source |
| --- | --- | --- |
| json, psych, date, zlib, openssl, stringio, strscan, digest | Work: they come from ruby.wasm's statically linked `full` profile, not from the Gemfile. MEASURED: all appear in `Gem.loaded_specs` of the booted Writebook module | https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb |
| bigdecimal | Built into 3.2/3.3 `full` profile; on 3.4+ it is a bundled gem and must be compiled via the Gemfile | https://github.com/ruby/ruby.wasm/blob/main/lib/ruby_wasm/cli.rb |
| nokogiri | **Stubbed**: a 165-line Ruby shim, "a minimal Nokogiri stub to make Action Text basic features work (no embeddings)"; TutorialKit.rb instead uses a "custom Wasm-compatible fork" | https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/shims/nokogiri.rb , https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward |
| rails-html-sanitizer | Replaced by a 169-line shim | https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/shims/rails-html-sanitizer.rb |
| sqlite3 | **Stubbed** (empty `sqlite3.rb`); the adapter talks to JS | https://github.com/palkan/wasmify-rails/blob/main/lib/active_record/connection_adapters/sqlite3_wasm_adapter.rb |
| pg | **Stubbed** by `pglite_shims/pg.rb`; adapter talks to PGlite in JS | https://github.com/palkan/wasmify-rails/blob/main/lib/active_record/connection_adapters/pglite_adapter.rb |
| nio4r | **Stubbed** (empty `nio.rb`); forked build in TutorialKit.rb | https://github.com/palkan/wasmify-rails/tree/main/lib/wasmify/rails/shims |
| websocket-driver | C ext ignored, pure-Ruby path used | wasmify.yml above |
| socket | Shim that raises `NotImplementedError`; `Socket.gethostname` returns `"localhost"` | https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/shims/socket.rb |
| io/console, io/wait, ipaddr | Shims | https://github.com/palkan/wasmify-rails/tree/main/lib/wasmify/rails/shims |
| bootsnap | Disabled: the install generator rewrites `config/boot.rb` to skip it | https://github.com/palkan/wasmify-rails/blob/main/lib/generators/wasmify/install/install_generator.rb |
| prism | Excluded as a gem ("breaks parsing Ruby blocks/procs") | wasmify.yml above |
| bcrypt, msgpack | Not mentioned anywhere in the repo (grep). UNCONFIRMED whether they compile | https://github.com/palkan/wasmify-rails |
| oj | "custom Wasm-compatible fork" in TutorialKit.rb | https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward |

Runtime patches in `wasmify/rails/shim.rb`: `Thread.new` is replaced by a `Fiber` whose `join`/`value` resume it; `Bundler.require` is replaced by plain requires of the `:wasm` group; `Kernel#gem` is a no-op; `at_exit` is reimplemented; `FileUtils.touch` is rewritten; `bundler/setup` is marked as loaded. https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/shim.rb

### Database

All three adapters call out of the wasm module; no database engine is compiled into the Ruby module.

- `sqlite3_wasm`: subclasses Rails' `SQLite3Adapter`; `exec` is a **synchronous** call `JS.global[:sqlite4rails].exec(sql)` returning `{cols, rows}`; `changes()` likewise. The JS side wraps the official SQLite wasm build's `db.exec`. `execute_batch2` is not implemented. https://github.com/palkan/wasmify-rails/blob/main/lib/active_record/connection_adapters/sqlite3_wasm_adapter.rb , https://github.com/palkan/wasmify-rails/blob/main/src/active_record.js
- `pglite`: `JS.global[:pglite4rails].query(sql, params.to_js).await`: **asynchronous**, so it needs the async request path (below). https://github.com/palkan/wasmify-rails/blob/main/lib/active_record/connection_adapters/pglite_adapter.rb
- `nulldb`: no-op adapter for build verification and tests; the default when `ACTIVE_RECORD_ADAPTER` is unset. https://github.com/palkan/wasmify-rails/blob/main/lib/generators/wasmify/install/install_generator.rb

### How requests get in (no socket server)

- JS `RackHandler.process(request)` turns a `fetch` `Request` into Ruby source text: `Rack::MockRequest.env_for(url, headers.merge(method:, input:))`, then `Rack::Response[*Rails.application.call(env)]`, concatenates the body into one String, and returns `{status, headers, body}` converted with `.toJS()`. https://github.com/palkan/wasmify-rails/blob/main/src/rack.js
- Sync mode: `vm.eval(command)`. Async mode (`async: true`): `vm.eval("proc do ... end")` then `await proc.callAsync("call")`. https://github.com/palkan/wasmify-rails/blob/main/src/rack.js
- Requests are strictly serialised by a `RequestQueue` ("to prevent concurrent requests from hitting rails.wasm"). https://github.com/palkan/wasmify-rails/blob/main/src/rack.js
- Rough edges visible in the code: headers and body are interpolated into Ruby source via `%q[...]`; request body is text only; multipart uploads are converted to data URIs and decoded by `Rack::DataUriUploads`; image responses are base64-encoded in Ruby and decoded in JS; no streaming; cookies go through the browser `cookieStore`. https://github.com/palkan/wasmify-rails/blob/main/src/rack.js
- Second path (0.3.2+): `Rack::WASI::IncomingHandler` "mimicking `wasi/http:proxy` interface", reading the request from a JS global object, with a `Rackup::Handler::WASIServer` (`rackup` handler `:wasi`) that calls `JS.global[:externalCommands].server(port)`. This is what the in-browser tutorial uses to make `rails server` work. Text bodies only. https://github.com/palkan/wasmify-rails/blob/main/lib/rack/wasi/incoming_handler.rb , https://github.com/palkan/wasmify-rails/blob/main/lib/rackup/handler/wasi.rb
- Boot sequence in JS: `vm.initialize(["app.wasm", "-W0", "-e_=0", "-EUTF-8", "-r/bundle/setup"])`, then `require "/rails/config/application.rb"; Rails.application.initialize!`. It has to create `/dev/null` by hand (ruby.wasm issue #556). https://github.com/palkan/wasmify-rails/blob/main/src/vm.js

### Runtimes it has run on

- Browser Service Worker (the generated Vite PWA): primary target. https://github.com/palkan/wasmify-rails/tree/main/lib/generators/wasmify/pwa/templates/pwa
- wasmtime CLI: used only by the `:verify` tasks (`wasmtime run --dir ./storage::/rails/storage app.wasm -W0 -r/bundle/setup -e ...`). https://github.com/palkan/wasmify-rails/blob/main/lib/wasmify/rails/wasmtimer.rb
- WebContainers (Node.js running in the browser) for TutorialKit.rb / the interactive Rails Getting Started tutorial. https://evilmartians.com/chronicles/tutorialkit-rb-the-ruby-wasm-journey-goes-onward
- Node v22 directly: MEASURED above (works with `@bjorn3/browser_wasi_shim`).
- No edge runtime: nothing in the repo, README or changelog mentions Cloudflare, Fastly, Deno Deploy or workerd. Roadmap lists only OPFS Active Storage, background jobs, WASI Preview 2. https://github.com/palkan/wasmify-rails/blob/main/README.md

---

## 5. Calling JS from Ruby: sync vs async

- Synchronous calls just work: `JS.global[:x].method(args)` invokes the JS function and returns a `JS::Object`; any JS function that returns a value (not a Promise) is usable from plain Ruby on the main fiber. https://github.com/ruby/ruby.wasm/blob/main/docs/cheat_sheet.md
- `JS::Object#await` implementation: it grabs `Fiber.current`, calls `promise.then(resolve_proc, reject_proc)` where both procs `transfer` back into that fiber, then `transfer`s to the scheduler's root fiber, which returns control to the JS event loop. https://github.com/ruby/ruby.wasm/blob/main/packages/gems/js/lib/js.rb
- It does **not** work from the main fiber: "JS::Object#await can be called only from RubyVM#evalAsync or RbValue#callAsync JS API". `evalAsync`/`callAsync` wrap the Ruby code in `Fiber.new { ... }.transfer` and return a JS Promise. https://github.com/ruby/ruby.wasm/blob/main/packages/gems/js/lib/js.rb
- Requirement: Ruby Fibers, which on wasm are implemented with Asyncify (section 2). All official builds are Asyncify builds, so `await` works on any engine with no JSPI. https://github.com/ruby/ruby/blob/master/wasm/fiber.c
- Hard restriction: no fiber switch (therefore no `await`) while a JS frame is sandwiched between Ruby frames. A Ruby block called back from JS that itself tries to `await` is fatal. https://github.com/ruby/ruby.wasm/blob/main/packages/npm-packages/ruby-wasm-wasi/src/vm.ts
- So synchronous-looking ActiveRecord code can block on an async JS API as long as (a) the whole request was entered through `callAsync`/`evalAsync`, and (b) the `await` is reached through Ruby/C frames only. wasmify-rails' PGlite adapter does exactly this. https://github.com/palkan/wasmify-rails/blob/main/lib/active_record/connection_adapters/pglite_adapter.rb
- While a request is parked in `await`, the VM is mid-request on a suspended fiber; a second request must not enter. wasmify-rails serialises with a queue; Hibana and my-ruby-worker use a lock. https://github.com/palkan/wasmify-rails/blob/main/src/rack.js , https://github.com/hiroeorz/my-ruby-worker/blob/main/src/index.ts
- Proven on Cloudflare Workers: Hibana drives every request with `dispatcher.callAsync(...)` and reaches D1 and Workers AI from Ruby. https://github.com/hiroeorz/hibana/blob/main/packages/runtime/src/ruby-runtime.ts
- Asyncify unwinds copy the wasm stack into fixed buffers (6144 bytes per fiber by default); deep stacks at the `await` point (a Rails request inside many middleware frames) may need `RUBY_FIBER_MACHINE_STACK_SIZE` raised. The ruby.wasm docs show setting it via env. UNCONFIRMED whether a Rails-depth stack fits the defaults. https://github.com/ruby/ruby.wasm/blob/main/docs/cheat_sheet.md

---

## 6. Minimum viable Rails

### What can be dropped

- `rails/all` loads ten railties: `active_record/railtie, active_storage/engine, action_controller/railtie, action_view/railtie, action_mailer/railtie, active_job/railtie, action_cable/engine, action_mailbox/engine, action_text/engine, rails/test_unit/railtie`. An app can instead `require "rails"` plus only the railties it wants (for example `action_controller/railtie` and `active_record/railtie`). https://github.com/rails/rails/blob/8-1-stable/railties/lib/rails/all.rb
- `rails new --minimal` implies: `skip_action_cable, skip_action_mailbox, skip_action_mailer, skip_action_text, skip_active_job, skip_active_storage, skip_bootsnap, skip_brakeman, skip_bundler_audit, skip_ci, skip_dev_gems, skip_docker, skip_hotwire, skip_javascript, skip_jbuilder, skip_kamal, skip_rubocop, skip_solid, skip_system_test, skip_thruster`. https://github.com/rails/rails/blob/8-1-stable/railties/lib/rails/generators/rails/app/app_generator.rb
- `--api` implies `skip_asset_pipeline, skip_javascript` (and more; list truncated in what was read). Same file.

### Gem closure (resolved against rubygems.org today, latest versions, runtime deps only)

Rails is 8.1.4.1 (2026-11-04). https://rubygems.org/gems/rails

- `actionpack` alone: 29 gems, 5 with native extensions.
- `railties` + `activerecord` (the minimal DB-backed app): **47 gems**:
  actionpack, actionview, activemodel, activerecord, activesupport, base64, bigdecimal, builder, concurrent-ruby, connection_pool, crass, drb, erb, erubi, i18n, io-console, irb, json, logger, loofah, mini_portile2, minitest, nokogiri, pp, prettyprint, prism, racc, rack, rack-session, rack-test, rackup, rails-dom-testing, rails-html-sanitizer, railties, rake, rbs, rdoc, reline, securerandom, thor, timeout, tsort, tzinfo, uri, useragent, zeitwerk (plus `jar-dependencies`, JRuby-only).
- Of those, C extensions (from each gem's `metadata.gz` `extensions:` field): **bigdecimal, erb (`erb/escape`, has a Ruby fallback), io-console, json, nokogiri, prism, racc (`cparse`, has a Ruby fallback), rbs**.
  - nokogiri arrives via `rails-html-sanitizer -> loofah` (needed by actionview/actionpack). It is the one hard problem: libxml2/libgumbo. wasmify-rails stubs it.
  - irb, rdoc, reline, rbs, prism, io-console arrive via `railties -> irb`; they are dev tooling and need not be loaded or even packed at runtime.
- Full `rails` meta-gem: 68 gems, 12 native; adds **date, nio4r, websocket-driver** (via mail and actioncable) among others.
- Plus a DB driver (sqlite3/pg/mysql2: all C, all replaced by a JS bridge here) and a server (puma: C; not needed, there is no socket).
- Method: recursive walk of https://rubygems.org/api/v2/rubygems/NAME/versions/VERSION.json and https://rubygems.org/downloads/NAME-VERSION.gem

### Memory

- Native: no primary-source figure for a minimal Rails 8.x process was found in this session. Search surfaced only old secondary numbers (for example about 60 MB RSS for a DB-less app in a 2014 post). UNCONFIRMED. https://schneems.com/2014/11/07/i-ram-what-i-ram.html
- Under wasm, no published figure exists; the only numbers are this session's measurements:
  - Bare Ruby 3.4 with stdlib after init: 69.5 MiB linear memory, of which 34.3 MiB is the module's initial image (stdlib VFS) and 16 MiB the C stack.
  - Bare Ruby 3.4 without stdlib: 53.5 MiB.
  - Ruby 4.0 with stdlib, memory capped: 63.8 MiB.
  - Booted Writebook (full Rails 7.2 app): 268.3 MiB, of which 100.7 MiB is the initial image.
- Fastly Compute data point: "Heap" 78-79 MB for bare Rack/Roda apps, 88 MB for Sinatra, on a 35-38 MB module (Sawada, slide 52). https://speakerdeck.com/remore/turning-cdn-edge-into-a-rack-web-server-with-ruby-dot-wasm
- Wasm linear memory never shrinks, and wasi-vfs content is counted in it, so module size (minus code and debug sections) is a floor on memory before Ruby allocates anything.

---

## 7. Prior attempts to run CRuby wasm on edge runtimes

### Cloudflare Workers

- **Hibana** (hiroeorz): a Hono/Sinatra-style Ruby framework on Workers using CRuby `@ruby/3.4-wasm-wasi` 2.7.2 `ruby+stdlib.wasm`; D1, KV, Workers AI, Durable Objects, cron, queues bridged from JS; requests via `callAsync`; hobby project, "not meant for production" per the author's Qiita post. Not Rails. Last push 2026-01-28. https://github.com/hiroeorz/hibana , https://github.com/hiroeorz/hibana/blob/main/packages/runtime/package.json , https://qiita.com/hiroeorz@github/items/a2aad2f3e9939a9c257b
- **my-ruby-worker** (same author): minimal sample. README: needs the paid plan "because bundling `ruby+stdlib.wasm` exceeds 3 MiB", paid allows "up to 10 MiB"; VM is created on first request and reused; calls serialised with a lock. https://github.com/hiroeorz/my-ruby-worker
  - MEASURED consistency check: 3.4 `ruby+stdlib.wasm` is 8.95 MB gzip -9, so it fits a 10 MB compressed cap with about 1 MB to spare; the 4.0 one (10.08 MB) and 3.3 one (10.97 MB) do not.
- **sandbox-workers** (syumai): code sandbox running CRuby 4.0.0 from ruby.wasm 2.10.1 in a Worker; uncompressed Worker size 31.22 MiB; wasm memory capped at 96 MiB with Binaryen; every call boots a fresh instance; Ruby's JS bridge disabled; "interpreter startup can exceed the Free plan's CPU budget"; "production CPU time and concurrent workloads have not been measured". It also states a "64 MiB limit ... applies to the uncompressed bundle and replaces the previous gzip limits", citing a Cloudflare changelog entry dated 2026-09-04 (UNCONFIRMED here; for the Cloudflare-side research to verify). https://github.com/syumai/sandbox-workers/blob/main/docs/languages.md
  - Same doc, relevant negative result: a PHP build needing 128 MiB of initial linear memory was rejected because "the Workers isolate also needs memory for the JavaScript host and other overhead".
- **cartridge** (drupflare): runs blocking wasm interpreters, including "CRuby 3.4 (ruby.wasm, over WASI)", inside a Durable Object with a reentrancy gate and heap snapshot/restore; its measured numbers are for PHP (cold start 3,754 ms cpuTime, 3,066 ms of it filesystem mount). https://github.com/drupflare/cartridge
- **wasm-rails** (emerson-argueta, gem `wasm_rails` 0.1.1, May 2026): Rails in a browser Service Worker with static files on Cloudflare Pages; not Rails in a Worker. Notes `ruby+stdlib.wasm` about 34 MB and `app_bundle.json` about 39 MB exceed Pages' 25 MB per-file limit. https://github.com/emerson-argueta/wasm-rails , https://www.ruby-toolbox.com/projects/wasm_rails
- **No project was found that boots Rails inside a Cloudflare Worker isolate.** GitHub repository search for ruby.wasm + Rails + Workers returned nothing.

### Fastly Compute

- **ruby-compute-runtime** (kateinoigakukun; fork by remore): "Ruby runtime for Fastly Compute@Edge". `ruby-compute-runtime demo.rb -o sample.wasm`, run under Viceroy. https://github.com/kateinoigakukun/ruby-compute-runtime
- RubyKaigi 2024, Kay Sawada, "Turning CDN edge into a Rack web server with ruby.wasm": Ruby 3.3; Rack demo, Roda and a Sinatra blog ran after adding missing host calls (request headers/body, response status/headers); module 35-38 MB against a "<100MB wasm package size limit"; heap 78-88 MB; average response 250-1100 ms; "Gem with C Extension doesn't work"; tDiary failed (needs mkdir, sockets); **Rails did not build** (bigdecimal install failure cited). https://speakerdeck.com/remore/turning-cdn-edge-into-a-rack-web-server-with-ruby-dot-wasm , https://rubykaigi.org/2024/presentations/remore.html

### Spin / wasmCloud / Deno Deploy / Vercel Edge

- Spin has no Ruby SDK. Fermyon's Ruby page documents running stock ruby.wasm through the Wagi executor with the Ruby `lib`/gems directories mounted as files, and warns "The size of the interpreter is large, and can take a moment to start". https://developer.fermyon.com/wasm-languages/ruby
- wasmCloud, Deno Deploy, Vercel Edge: no CRuby attempt found. UNCONFIRMED (absence of evidence from two searches).

### mruby / Opal projects on Workers (contrast, one line each)

- **homura** (kazuph): Sinatra on Workers by compiling Ruby to JS with Opal; no Ruby VM in the isolate. https://github.com/kazuph/homura
- **hinoko** (kazuph): Ruby DSL web framework on Workers using mruby + WASI. https://github.com/kazuph/hinoko
- **Uzumibi** (udzura): Sinatra-style framework on mruby/edge (a Rust mruby VM); a realistic Workers app is "around 1.2 MiB, and compresses to under 400 KiB". https://github.com/uzumibirb/uzumibi , https://dev.to/udzura/rubykaigi-teaser-ruby-on-the-edge-o7a
- **Hibana**: listed above; it is CRuby (ruby.wasm), not mruby or Opal.

---

## 8. Alternative Ruby implementations

None can run Rails today in a wasm build.

- **mruby / mruby/edge / PicoRuby**: different, smaller language subset and stdlib; no Rails. PicoRuby describes itself as "the smallest Ruby implementation for one-chip microcontrollers". https://github.com/picoruby/picoruby
- **Artichoke**: Rust, built on an mruby core, can target `wasm32-unknown`; never ran Rails. A July 2026 post titled "Winding Down Artichoke Ruby" surfaced in search (UNCONFIRMED by direct read; the repo still shows pushes on 2026-12-18). https://github.com/artichoke/artichoke
- **Natalie**: "a work-in-progress Ruby compiler"; AOT to C++; no Rails support claimed. UNCONFIRMED for wasm output. https://github.com/natalie-lang/natalie
- **monoruby**: "Ruby implementation with yet another JIT compiler"; x86-64 JIT, no wasm target, no Rails. UNCONFIRMED beyond the repo description. https://github.com/sisshiki1969/monoruby
- **Ruvy**: not an alternative implementation; it is CRuby (ruby.wasm) pre-initialised with Wizer, without `require` or gems. https://github.com/Shopify/ruvy
- **Opal**: Ruby-to-JS compiler; does not run Rails (it runs Sinatra-class code, see homura). https://github.com/kazuph/homura
- **TruffleRuby, JRuby**: run Rails natively but have no wasm build. UNCONFIRMED (general knowledge).
- **Garnet**: no Ruby implementation by that name that targets wasm or Rails was found. UNCONFIRMED.

---

## Reproduction notes

Scratch scripts and downloads live under `/tmp/claude-1001/-srv-agents-work-random/3e9e2bce-7378-4b6e-8e86-eb8cf37ce7a9/scratchpad` (session-scoped, may be cleaned):

- `scripts/boot.mjs`: bare VM boot timing and memory.
- `scripts/railsboot.mjs`: wasmify-rails style boot of an `app.wasm`.
- `scripts/sections.py`: wasm section sizes and declared memory.
- `scripts/capmem.py`: rewrites the memory section to add a maximum.
- `scripts/railsdeps.py`: gem closure and native-extension detection from rubygems.org.
