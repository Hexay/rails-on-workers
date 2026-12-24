import { RbError, RbFatalError } from "@ruby/wasm-wasi/dist/vm";

// A Ruby exception that escaped Rails leaves the VM usable; any other failure may have corrupted it.
const vmSurvives = (e) =>
  e instanceof RbError && !(e instanceof RbFatalError) && !e.message.startsWith("Something went wrong in Ruby VM");

// Owns the isolate's restored Ruby and replaces it if it crashes.
// `restore` returns a fresh VM, see restoreRuby in restore.mjs. The first run calls it: see "Startup" in docs/snapshot.md.
export class RailsRuntime {
  #restore;
  #ruby = null;
  #configured = false;
  restarts = 0; // because of crashes, not of reset()

  constructor(restore) {
    this.#restore = restore;
  }

  get memoryMiB() { return this.#ruby ? this.#ruby.instance.exports.memory.buffer.byteLength / 2 ** 20 : 0; }

  // Run `work(ruby)` with `services`, the {db, broadcast} described at createHost in host.mjs.
  // A failure is rethrown; the request is not retried since it may have had effects.
  run(services, secretKeyBase, work) {
    if (!secretKeyBase) throw new Error("SECRET_KEY_BASE is not set; see README");
    this.#ruby ??= this.#restore();
    try {
      Object.assign(this.#ruby.host, services);
      if (!this.#configured) {
        this.#ruby.configure({ secretKeyBase });
        this.#configured = true;
      }
      return work(this.#ruby);
    } catch (e) {
      if (!vmSurvives(e)) {
        this.reset();
        this.restarts++;
      }
      throw e;
    }
  }

  // The next run restores a new VM, so that this one's memory can be reclaimed first.
  reset() {
    this.#ruby = null;
    this.#configured = false;
  }
}
