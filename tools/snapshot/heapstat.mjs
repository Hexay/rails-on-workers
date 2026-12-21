// Report what a snapshot's linear memory is spent on.
// usage: node tools/snapshot/heapstat.mjs snapshot.wasm
import { readFileSync } from "node:fs";
import { restoreRuby } from "../../src/restore.mjs";
import { heapChunks } from "./dlmalloc.mjs";

const STACK_END = 2 ** 22; // WASM_STACK_SIZE in tools/image/build-in-container.sh
const { vm, instance } = restoreRuby(new WebAssembly.Module(readFileSync(process.argv[2])));
const memory = new Uint8Array(instance.exports.memory.buffer.slice(0));
const words = new Uint32Array(memory.buffer);
const mib = (n) => (n / 2 ** 20).toFixed(2).padStart(7);
const nonZero = (from, to) => { let n = 0; for (let a = from; a < to; a += 4) if (words[a >> 2]) n += 4; return n; };

const chunks = heapChunks(memory, STACK_END);
const sum = (list, f) => list.reduce((n, c) => n + f(c), 0);
const live = (c) => nonZero(c.at + 8, c.at + c.size);
const [used, free] = [chunks.filter((c) => c.used), chunks.filter((c) => !c.used)];
const start = chunks[0].at;
const row = (name, size, dirty, extra = "") => console.log(`${name.padEnd(22)} ${mib(size)} MiB, ${mib(dirty)} non-zero ${extra}`);
row("total", memory.length, nonZero(0, memory.length));
row("C stack", STACK_END, nonZero(0, STACK_END));
row("static data", start - STACK_END, nonZero(STACK_END, start));
row("heap in use", sum(used, (c) => c.size), sum(used, live), `(${used.length} chunks)`);
row("heap free", sum(free, (c) => c.size), sum(free, live), `(${free.length} chunks)`);

const classes = new Map();
for (const c of used) {
  const limit = 2 ** Math.ceil(Math.log2(c.size));
  const entry = classes.get(limit) ?? { n: 0, size: 0, dirty: 0 };
  entry.n++; entry.size += c.size; entry.dirty += live(c);
  classes.set(limit, entry);
}
for (const [limit, e] of [...classes].sort((a, b) => a[0] - b[0])) row(`  <= ${limit}`, e.size, e.dirty, `(${e.n})`);
for (const c of chunks.filter((c) => c.size > 2 ** 19)) row(`  ${c.used ? "used" : "free"} @${c.at}`, c.size, live(c));
console.log(vm.eval("GC.stat.slice(:heap_allocated_pages, :heap_live_slots, :heap_free_slots).inspect").toString());
