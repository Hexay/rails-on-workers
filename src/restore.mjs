import { Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RbAbiValue } from "@ruby/wasm-wasi/dist/bindgen/legacy/rb-abi-guest";
import { RbValue, RubyVM } from "@ruby/wasm-wasi/dist/vm";
import { createHost, drive } from "./host.mjs";
import { unpackMemory } from "./memory_image.mjs";

// Attach a host to a snapshotted Ruby module. Nothing is initialized: _initialize and ruby_init already
// ran at build time and their effects are in `memory` ({index, blob}, see memory_image.mjs) and the module's globals.
// Synchronous so it can run in a Worker's global scope. Returns {vm, instance, host, configure, migrate, call, perform, cable};
// `configure` must run once, outside global scope, before `call`.
export function restoreRuby(module, { memory, bridgeHandle, files, print = console.log }) {
  const decoder = new TextDecoder();
  const stdio = () => {
    const file = new OpenFile(new File([]));
    file.fd_write = (data) => { print(decoder.decode(data).replace(/\n$/, "")); return { ret: 0, nwritten: data.byteLength }; };
    return file;
  };
  const host = createHost();
  files.set("__host", host.directory);
  files.set("tmp", new Directory(new Map()));
  // fd numbering must match the build-time host: 0-2 stdio, 3 the "/" preopen
  const wasi = new WASI([], [], [new OpenFile(new File([])), stdio(), stdio(), new PreopenDirectory("/", files)], { debug: false });
  const vm = new RubyVM();
  const imports = { wasi_snapshot_preview1: wasi.wasiImport };
  vm.addToImports(imports);
  const instance = new WebAssembly.Instance(module, imports);
  unpackMemory(memory, instance.exports.memory);
  wasi.inst = instance;
  vm.instance = instance;
  vm.guest.instance = instance;
  vm.guest._exports = instance.exports;
  vm.guest._registry0 = new FinalizationRegistry(instance.exports["canonical_abi_drop_rb-abi-value"]);

  // the handle was made at build time; looking WorkerBridge up with vm.eval would first compile the whole Ruby parser
  const bridge = new RbValue(new RbAbiValue(bridgeHandle, vm.guest), vm, vm.privateObject());
  const message = (method) => { bridge.call(method); return host.message(); };
  const configure = ({ secretKeyBase }) => {
    host.setRequest({ secret_key_base: secretKeyBase });
    bridge.call("configure");
  };
  // request: {method, url, headers, body: Uint8Array}; returns {status, headers: [[name, value]], body: Uint8Array}
  const call = ({ body, ...request }) => {
    host.setRequest(request, body);
    const { response } = drive(host.db, message("start_request"), () => message("resume"));
    return { ...response, body: host.responseBody() };
  };
  // run the app's pending migrations against host.db
  const migrate = () => {
    drive(host.db, message("start_migrate"), () => message("resume"));
  };
  // run one serialized Active Job; throws if it fails
  const perform = (job) => {
    host.setRequest(job);
    drive(host.db, message("start_job"), () => message("resume"));
  };
  // run one WebSocket event, see DurableCable.handle in ruby/durable_cable.rb
  const cable = (event) => {
    host.setRequest(event);
    return drive(host.db, message("start_cable"), () => message("resume")).cable;
  };
  return { vm, instance, host, configure, migrate, call, perform, cable };
}
