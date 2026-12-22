// Boot an app's Rails in a fresh Ruby VM, on an empty in-memory database.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi";
import { prepareInternalTables } from "../../src/durable_db.mjs";
import { createHost, drive } from "../../src/host.mjs";
import { loadTree } from "./hostfs.mjs";
import { nodeDb } from "./nodesql.mjs";

// `publicDir`: a Directory to use as the app's public/ instead of the one on disk. `mounts`: more Directories, by name.
// Returns {vm, instance, host, publicDir, work}; work(expression) runs one that starts a WorkerBridge unit of work.
export async function bootVm(module, { fsRoot, appDir, bootFile, publicDir, mounts = {}, print = (data) => process.stderr.write(data) }) {
  const stdio = new OpenFile(new File([]));
  stdio.fd_write = (data) => { print(data); return { ret: 0, nwritten: data.byteLength }; };
  const host = createHost();
  host.db = nodeDb();
  prepareInternalTables(host.db);
  const app = loadTree(resolve(appDir));
  if (publicDir) app.set("public", publicDir);
  const tree = loadTree(resolve(fsRoot));
  tree.set("rails", new Directory(app));
  tree.set("worker_runtime", new Directory(loadTree(resolve(import.meta.dirname, "../../ruby"))));
  for (const [name, directory] of Object.entries(mounts)) tree.set(name, directory);
  tree.set("__host", host.directory);
  tree.set("tmp", new Directory(new Map()));
  // fd layout must match src/restore.mjs
  const wasi = new WASI([], ["RAILS_ENV=wasm"], [new OpenFile(new File([])), stdio, stdio, new PreopenDirectory("/", tree)], { debug: false });
  const { vm, instance } = await RubyVM.instantiateModule({ module, wasip1: wasi });
  vm.eval(readFileSync(bootFile, "utf8"));
  const message = (rb) => { vm.eval(rb); return host.message(); };
  const work = (start) => drive(host.db, message(start), () => message("WorkerBridge.resume"));
  return { vm, instance, host, publicDir: app.get("public"), work };
}
