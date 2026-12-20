// Boot Rails once in Node, then bake the VM's memory and globals into a new module.
// usage: node tools/snapshot/build.mjs bare-ruby.wasm fs-root rails-app-dir boot.rb out.wasm
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";
import { RubyVM } from "@ruby/wasm-wasi";
import { loadTree } from "./hostfs.mjs";
import { packLazyFiles } from "./lazyfs.mjs";
import { bakeSnapshot, exportMutableGlobals, globalExportName, listGlobals, parseSections } from "./wasm.mjs";

const [src, fsRoot, appDir, bootFile, out] = process.argv.slice(2);
const original = readFileSync(src);
const mib = (n) => (n / 2 ** 20).toFixed(1);

const out1 = new OpenFile(new File([]));
out1.fd_write = (data) => { process.stderr.write(data); return { ret: 0, nwritten: data.byteLength }; };
// fd layout must match src/restore.mjs
const tree = loadTree(resolve(fsRoot));
tree.set("rails", new Directory(loadTree(resolve(appDir))));
const wasi = new WASI([], ["RAILS_ENV=wasm"], [new OpenFile(new File([])), out1, out1, new PreopenDirectory("/", tree)], { debug: false });
const module = await WebAssembly.compile(exportMutableGlobals(original));
let t = performance.now();
const { vm, instance } = await RubyVM.instantiateModule({ module, wasip1: wasi });
const initMs = performance.now() - t;
t = performance.now();
vm.eval(readFileSync(bootFile, "utf8"));
console.log(`ruby init ${initMs.toFixed(0)} ms, boot ${(performance.now() - t).toFixed(0)} ms`);

const loadedJson = vm.eval(`require "json"; $LOADED_FEATURES.to_json`).toString();
writeFileSync(`${out}.loaded.json`, loadedJson);
const lazy = packLazyFiles(resolve(fsRoot), resolve(appDir), JSON.parse(loadedJson));
writeFileSync(out.replace(/\.wasm$/, ".lazyfs.bin"), lazy.blob);
writeFileSync(out.replace(/\.wasm$/, ".lazyfs.json"), JSON.stringify(lazy.index));
console.log(`lazy fs: ${Object.keys(lazy.index).length} files, ${mib(lazy.blob.length)} MiB`);

const globals = new Map();
for (const g of listGlobals(parseSections(original)).filter((g) => g.mutable)) {
  globals.set(g.index, instance.exports[globalExportName(g.index)].value);
}
const memory = Buffer.from(instance.exports.memory.buffer);
const baked = bakeSnapshot(original, memory, globals);
writeFileSync(out, baked.wasm);
console.log(
  `memory ${mib(memory.length)} MiB, non-zero ${mib(baked.dataBytes)} MiB in ${baked.segments} segments, ` +
    `${globals.size} globals, module ${mib(original.length)} -> ${mib(baked.wasm.length)} MiB`,
);
