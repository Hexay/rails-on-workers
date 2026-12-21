import { File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi/dist/vm";
import { createHost, drive } from "./host.mjs";

// Attach a host to a snapshotted Ruby module. Nothing is initialized: _initialize and ruby_init already
// ran at build time and their effects are baked into the module's memory and globals.
// Synchronous so it can run in a Worker's global scope. Returns {vm, instance, host, configure, migrate, call};
// `configure` must run once, outside global scope, before `call`.
export function restoreRuby(module, { print = console.log, files = new Map() } = {}) {
  const decoder = new TextDecoder();
  const stdio = () => {
    const file = new OpenFile(new File([]));
    file.fd_write = (data) => { print(decoder.decode(data).replace(/\n$/, "")); return { ret: 0, nwritten: data.byteLength }; };
    return file;
  };
  const host = createHost();
  files.set("__host", host.directory);
  // fd numbering must match the build-time host: 0-2 stdio, 3 the "/" preopen
  const wasi = new WASI([], [], [new OpenFile(new File([])), stdio(), stdio(), new PreopenDirectory("/", files)], { debug: false });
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
  const message = (method) => { bridge.call(method); return host.message(); };
  const configure = ({ secretKeyBase }) => {
    bridge ??= vm.eval("WorkerBridge");
    host.setRequest({ secret_key_base: secretKeyBase });
    bridge.call("configure");
  };
  // request: {method, url, headers, body: Uint8Array}; returns {status, headers: [[name, value]], body: Uint8Array}
  const call = ({ body, ...request }) => {
    bridge ??= vm.eval("WorkerBridge");
    host.setRequest(request, body);
    const { response } = drive(host.db, message("start_request"), () => message("resume"));
    return { ...response, body: host.responseBody() };
  };
  // run the app's pending migrations against host.db
  const migrate = () => {
    bridge ??= vm.eval("WorkerBridge");
    drive(host.db, message("start_migrate"), () => message("resume"));
  };
  return { vm, instance, host, configure, migrate, call };
}
