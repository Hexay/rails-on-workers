# Living with a restored VM

## Shared state

Every isolate starts from the same bytes, so anything secret or random must be replaced before the first
request. `WorkerBridge.configure` in `src/boot.rb` reseeds Ruby's and OpenSSL's generators and swaps in
`SECRET_KEY_BASE`, dropping each value Rails memoized from the placeholder. Requests are refused until it
has run. `tools/snapshot/isolation.mjs` checks all of this by restoring several isolates side by side.

`ruby/placeholder_keys.rb` guards the keys that this runtime does not know about. It records every key derived while
the snapshot is built, swaps the secret, and then searches everything reachable in the VM for those keys. The build
stops if one is left. It searches strings, so it cannot see a key that a gem keeps in another form, such as inside
native memory. An app clears its own keys with `WorkerBridge.on_secret`, see [apps.md](apps.md).

## Memory

An isolate gets 128 MB and wasm memory never shrinks, so reserved bytes matter as much as used ones.
Native Ruby reserves large sparse areas because untouched pages are free there; on wasm they are not.

- `tools/image/patches/` lowers the fiber pool's initial size and the object-shape cache.
- `tools/image/build-in-container.sh` lowers the C stack from 16 MiB. The stack sits at the bottom of
  memory, so an overflow traps instead of corrupting data.
- `tools/snapshot/dlmalloc.mjs` zeroes freed heap blocks before baking, because `free` leaves their old
  contents behind and they would ship in the module.
- Assets are compiled in a VM of their own (`tools/snapshot/build.mjs`), so their size does not end up in the snapshot.
- Time zone definitions load on first use instead of being parsed into the heap.
- The Ruby parser Prism loads on first use (`ruby/lazy_prism.rb`). Rails requires it, but only its error pages call it.
- Migrations run in a VM that is thrown away. The snapshot gets the finished schema.
- `SMALL_HEAP` in `tools/snapshot/boot_vm.mjs` makes Ruby collect garbage earlier and grow in smaller steps.
- Uploaded files stay in JavaScript's memory, see [storage.md](storage.md).

A large app can load more on demand. `apps/redmine/config/load_on_demand.rb` does so for languages, syntax highlighting
and QR codes. Code that most visitors reach belongs in the snapshot: loaded later, it costs more memory.

## CPU

Measured on the Free plan on 2026-12-21 with a busy loop: a plain Worker was stopped at about 2 s of CPU per
request, while a Durable Object completed 28 s. Rails runs in the Durable Object, so slow work such as bcrypt fits.
This is observed enforcement, not a documented promise.

The first request in an isolate costs more, probably because V8 compiles wasm functions on first use. Two things reduce it:
PBKDF2 key derivation runs in the host (`ruby/host_kdf.rb`), and the handle to `WorkerBridge` is made at
build time, because looking it up with `vm.eval` would compile the Ruby parser. Measure with
`tools/snapshot/firstrequest.mjs`.

## Startup

The first request restores Ruby, not the Worker's global scope. Global scope has a CPU limit that is checked at each
deployment, and unpacking the memory takes most of it: on 2026-12-24 Cloudflare accepted Redmine at 418 and 642 ms and
refused the same files in between. Without the unpacking, startup took 55 to 158 ms for all three apps, and the demo's first
request, 0.47 to 0.51 s, was no slower than before. `tools/cold-start.sh` measures both.

## Bundle size

The cap is 64 MiB uncompressed, so the memory image ships as a zstd file (`src/memory_image.mjs`). On 2026-12-22 that
took the bundle from 58 to 26 MiB.

Dropping Bundler or framework test classes after boot was tried and saves nothing measurable.

## Crashes

A Ruby exception leaves the VM usable. Anything else, such as a wasm trap, may have corrupted it, so
`src/runtime.mjs` drops the VM and restores a new one for the next request.

## Crossing between JavaScript and Ruby

Requests, replies and bodies travel through virtual files in `/__host` (`src/host.mjs`). The obvious
alternatives leak in ruby.wasm:

- `vm.eval` never frees its source, so per-request data must not be passed that way.
- A Ruby value returned to JavaScript stays alive until V8 collects its handle, which it has little
  reason to do. Bridge methods return `nil`.
- Each new fiber holds a 24 KiB buffer until the next GC, so one fiber is reused for all work.
