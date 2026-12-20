import { File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi/dist/vm";

// Attach a host to a snapshotted Ruby module. Nothing is initialized: _initialize and ruby_init already
// ran at build time and their effects are baked into the module's memory and globals.
// Synchronous so it can run in a Worker's global scope. Returns {vm, instance, call}.
export function restoreRuby(module, { print = console.log, files = new Map() } = {}) {
  const decoder = new TextDecoder();
  const stdio = (fd) => {
    const file = new OpenFile(new File([]));
    file.fd_write = (data) => { print(decoder.decode(data).replace(/\n$/, "")); return { ret: 0, nwritten: data.byteLength }; };
    return file;
  };
  // fd numbering must match the build-time host: 0-2 stdio, 3 the "/" preopen
  const wasi = new WASI([], [], [new OpenFile(new File([])), stdio(1), stdio(2), new PreopenDirectory("/", files)], { debug: false });
  const vm = new RubyVM();
  const imports = { wasi_snapshot_preview1: wasi.wasiImport };
  vm.addToImports(imports);
  const instance = new WebAssembly.Instance(module, imports);
  wasi.inst = instance;
  vm.instance = instance;
  vm.guest.instance = instance;
  vm.guest._exports = instance.exports;
  vm.guest._registry0 = new FinalizationRegistry(instance.exports["canonical_abi_drop_rb-abi-value"]);

  let bridge;
  const call = (request) => {
    bridge ??= vm.eval("WorkerBridge");
    // a JSON string is a valid Ruby double-quoted literal once "#" can't start an interpolation
    const literal = JSON.stringify(JSON.stringify(request)).replaceAll("#", "\\u0023");
    return JSON.parse(bridge.call("call", vm.eval(literal)).toString());
  };
  return { vm, instance, call };
}
