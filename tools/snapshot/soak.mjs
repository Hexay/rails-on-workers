// Serve many requests from one restored snapshot and report memory growth and latency.
// usage: node tools/snapshot/soak.mjs snapshot.wasm [requests] [path]
import { readFileSync } from "node:fs";
import { prepareDatabase } from "../../src/durable_db.mjs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";
import { heapChunks } from "./dlmalloc.mjs";
import { nodeDb } from "./nodesql.mjs";

const [src, count = "600", path = "/posts"] = process.argv.slice(2);
const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
const files = treeFromBlob(JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin"));
const { vm, instance, host, configure, call } = restoreRuby(new WebAssembly.Module(readFileSync(src)), { files, print: () => {} });
configure({ secretKeyBase: "soak".repeat(16) });
host.db = nodeDb();
prepareDatabase(host.db, JSON.parse(sibling("schema.json")));

const mib = () => (instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1);
// C heap still in use after a full GC: growth here is a leak, growth in memory alone is slack
const heapInUse = () => {
  vm.eval("3.times { GC.start }");
  const memory = new Uint8Array(instance.exports.memory.buffer.slice(0));
  return heapChunks(memory, 2 ** 22).reduce((n, c) => n + (c.used ? c.size : 0), 0);
};
const total = Number(count);
const every = Math.ceil(total / 6);
let times = [];
let baseline;
console.log(`start: ${mib()} MiB`);
for (let i = 1; i <= total; i++) {
  const t = performance.now();
  const { status } = call({ method: "GET", url: `http://localhost${path}`, headers: {} });
  times.push(performance.now() - t);
  // Ruby handles are released by JS finalizers, which only run between event loop turns
  await new Promise(setImmediate);
  if (status !== 200) throw new Error(`request ${i} returned ${status}`);
  if (i % every === 0) {
    times.sort((a, b) => a - b);
    const gc = vm.eval("GC.stat.values_at(:minor_gc_count, :major_gc_count, :heap_live_slots).join('/')").toString();
    console.log(`${i}: ${mib()} MiB, median ${times[times.length >> 1].toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms, gc minor/major/live ${gc}`);
    times = [];
  }
  if (i === every) baseline = heapInUse();
}
console.log(`leak: ${((heapInUse() - baseline) / (total - every)).toFixed(0)} bytes/request after a full GC`);
