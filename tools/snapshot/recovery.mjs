// Check that a crashed VM is replaced, and that an ordinary Ruby exception does not cause a restart.
// usage: node tools/snapshot/recovery.mjs snapshot.wasm
import { readFileSync } from "node:fs";
import { prepareDatabase } from "../../src/durable_db.mjs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";
import { RailsRuntime } from "../../src/runtime.mjs";
import { nodeDb } from "./nodesql.mjs";

const src = process.argv[2];
const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
const module = new WebAssembly.Module(readFileSync(src));
const files = () => treeFromBlob(JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin"));
const runtime = new RailsRuntime(() => restoreRuby(module, { files: files(), print: () => {} }));
const db = nodeDb();
prepareDatabase(db, JSON.parse(sibling("schema.json")));

const run = (work) => {
  try { return work && runtime.run(db, "recovery".repeat(8), work); } catch (e) { return e; }
};
const get = () => run((ruby) => ruby.call({ method: "GET", url: "http://localhost/posts", headers: {} })).status;
// recursion through C on the main stack overruns it and traps; requests run in a fiber, which has a guard
const crash = (ruby) => ruby.vm.eval("def crash = [1].each { crash }; crash");

let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}`);
};
check("serves", get(), 200);
check("Ruby exception is raised", run((ruby) => ruby.vm.eval("raise 'boom'")) instanceof Error, true);
check("still serves", get(), 200);
check("no restart for a Ruby exception", runtime.restarts, 0);
const consoleError = console.error;
console.error = () => {}; // the VM prints a long crash report
for (const n of [1, 2]) {
  check(`crash ${n} is raised`, run(crash) instanceof Error, true);
  check("serves after the crash", get(), 200);
  check("restarts", runtime.restarts, n);
}
console.error = consoleError;
process.exit(failures ? 1 : 0);
