// Boot Rails once in Node, then bake the VM's globals into a new module and save its memory as a compressed image.
// usage: node tools/snapshot/build.mjs bare-ruby.wasm fs-root rails-app-dir boot.rb out.wasm
// Also writes out.memory.bin (the image), out.lazyfs.{bin,json} (files the Worker may still read),
// out.meta.json (schema, bridge handle, image index), and the static files for the router Worker in ../public.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi";
import { prepareInternalTables } from "../../src/durable_db.mjs";
import { createHost, drive } from "../../src/host.mjs";
import { loadTree } from "./hostfs.mjs";
import { packLazyFiles } from "./lazyfs.mjs";
import { packMemory } from "./memory_image.mjs";
import { nodeDb } from "./nodesql.mjs";
import { writePublicDir } from "./publicdir.mjs";
import { clearFreeChunks } from "./dlmalloc.mjs";
import { bakeSnapshot, exportMutableGlobals, globalExportName, initialMemoryBytes, listGlobals, parseSections } from "./wasm.mjs";

const [src, fsRoot, appDir, bootFile, out] = process.argv.slice(2);
const sibling = (ext) => out.replace(/\.wasm$/, `.${ext}`);
const original = readFileSync(src);
const mib = (n) => (n / 2 ** 20).toFixed(1);

const stdio = new OpenFile(new File([]));
stdio.fd_write = (data) => { process.stderr.write(data); return { ret: 0, nwritten: data.byteLength }; };
const host = createHost();
host.db = nodeDb();
prepareInternalTables(host.db);
const tree = loadTree(resolve(fsRoot));
tree.set("rails", new Directory(loadTree(resolve(appDir))));
tree.set("worker_runtime", new Directory(loadTree(resolve(import.meta.dirname, "../../ruby"))));
tree.set("__host", host.directory);
// fd layout must match src/restore.mjs
const wasi = new WASI([], ["RAILS_ENV=wasm"], [new OpenFile(new File([])), stdio, stdio, new PreopenDirectory("/", tree)], { debug: false });

const module = await WebAssembly.compile(exportMutableGlobals(original));
let t = performance.now();
const { vm, instance } = await RubyVM.instantiateModule({ module, wasip1: wasi });
const initMs = performance.now() - t;
t = performance.now();
vm.eval(readFileSync(bootFile, "utf8"));
const message = (rb) => { vm.eval(rb); return host.message(); };
drive(host.db, message("SnapshotWarmup.start"), () => message("WorkerBridge.resume"));
const bridge = vm.eval("WorkerBridge"); // its handle outlives the build, see src/restore.mjs
vm.eval("GC.start");
console.log(`ruby init ${initMs.toFixed(0)} ms, boot ${(performance.now() - t).toFixed(0)} ms`);

const loadedJson = vm.eval(`require "json"; $LOADED_FEATURES.to_json`).toString();
writeFileSync(`${out}.loaded.json`, loadedJson);
const lazy = packLazyFiles(resolve(fsRoot), resolve(appDir), JSON.parse(loadedJson));
writeFileSync(sibling("lazyfs.bin"), lazy.blob);
writeFileSync(sibling("lazyfs.json"), JSON.stringify(lazy.index));
const published = writePublicDir(tree.get("rails").contents.get("public"), resolve(out, "../../public"));
console.log(`public: ${published.length} files, ${published.filter((p) => p.startsWith("assets/")).length} compiled assets`);
const schema = host.db.dumpSchema();
console.log(`lazy fs: ${Object.keys(lazy.index).length} files, ${mib(lazy.bytes)} MiB packed to ${mib(lazy.blob.length)}; schema: ${schema.statements.length} statements`);

const globals = new Map();
for (const g of listGlobals(parseSections(original)).filter((g) => g.mutable)) {
  globals.set(g.index, instance.exports[globalExportName(g.index)].value);
}
const memory = Buffer.from(instance.exports.memory.buffer);
const cleared = clearFreeChunks(memory, initialMemoryBytes(parseSections(original)));
console.log(`cleared ${mib(cleared)} MiB of free heap`);
const wasm = bakeSnapshot(original, memory, globals);
const image = packMemory(memory);
writeFileSync(out, wasm);
writeFileSync(sibling("memory.bin"), image.blob);
writeFileSync(sibling("meta.json"), JSON.stringify({ bridgeHandle: bridge.inner._wasm_val, schema, memory: image.index }));
console.log(
  `memory ${mib(memory.length)} MiB packed to ${mib(image.blob.length)} in ${image.index.length} windows, ` +
    `${globals.size} globals, module ${mib(original.length)} -> ${mib(wasm.length)} MiB`,
);
