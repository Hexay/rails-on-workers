// Boot Rails once in Node, then bake the VM's globals into a new module and save its memory as a compressed image.
// usage: node tools/snapshot/build.mjs bare-ruby.wasm fs-root rails-app-dir boot.rb out.wasm
// Also writes out.memory.bin (the image), out.lazyfs.{bin,json} (files the Worker may still read),
// out.meta.json (schema, bridge handle, image index), and the static files for the router Worker in ../public.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bootVm } from "./boot_vm.mjs";
import { packLazyFiles } from "./lazyfs.mjs";
import { packMemory } from "./memory_image.mjs";
import { writePublicDir } from "./publicdir.mjs";
import { clearFreeChunks } from "./dlmalloc.mjs";
import { bakeSnapshot, exportMutableGlobals, globalExportName, initialMemoryBytes, listGlobals, parseSections } from "./wasm.mjs";

const [src, fsRoot, appDir, bootFile, out] = process.argv.slice(2);
const sibling = (ext) => out.replace(/\.wasm$/, `.${ext}`);
const original = readFileSync(src);
const mib = (n) => (n / 2 ** 20).toFixed(1);
const module = await WebAssembly.compile(exportMutableGlobals(original));

let t = performance.now();
const lap = () => { const ms = performance.now() - t; t = performance.now(); return `${(ms / 1000).toFixed(1)} s`; };
// in a VM of their own: the memory that compiling assets and migrating take would stay in the snapshot
const preparer = await bootVm(module, { fsRoot, appDir, bootFile });
preparer.work("SnapshotWarmup.start_asset_compilation");
preparer.work("WorkerBridge.start_migrate");
const schema = preparer.host.db.dumpSchema();
console.log(`assets compiled and database migrated in ${lap()}`);

const { vm, instance, publicDir, work } = await bootVm(module, { fsRoot, appDir, bootFile, schema, publicDir: preparer.publicDir });
work("SnapshotWarmup.start");
const bridge = vm.eval("WorkerBridge"); // its handle outlives the build, see src/restore.mjs
const loadedJson = vm.eval(`require "json"; $LOADED_FEATURES.to_json`).toString();
const gemFiles = JSON.parse(vm.eval("SnapshotWarmup.gem_files.to_json").toString());
vm.eval("GC.start");
const globals = new Map();
for (const g of listGlobals(parseSections(original)).filter((g) => g.mutable)) {
  globals.set(g.index, instance.exports[globalExportName(g.index)].value);
}
const memory = Buffer.from(new Uint8Array(instance.exports.memory.buffer)); // a copy: Ruby goes on below
console.log(`booted and warmed up in ${lap()}`);
work("SnapshotWarmup.start_secret_check");
console.log(`no keys left from the build-time secret, checked in ${lap()}`);

writeFileSync(`${out}.loaded.json`, loadedJson);
const lazy = packLazyFiles(resolve(fsRoot), resolve(appDir), JSON.parse(loadedJson), gemFiles);
writeFileSync(sibling("lazyfs.bin"), lazy.blob);
writeFileSync(sibling("lazyfs.json"), JSON.stringify(lazy.index));
const published = writePublicDir(publicDir, resolve(out, "../../public"));
console.log(`public: ${published.length} files, ${published.filter((p) => p.startsWith("assets/")).length} compiled assets`);
console.log(`lazy fs: ${Object.keys(lazy.index).length} files, ${mib(lazy.bytes)} MiB packed to ${mib(lazy.blob.length)}; schema: ${schema.statements.length} statements`);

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
