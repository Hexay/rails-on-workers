// Restore a snapshot in Node with the same host code the Worker uses and serve requests.
// usage: node tools/snapshot/verify.mjs snapshot.wasm [path ...]
import { readFileSync } from "node:fs";
import { restoreRuby } from "../../src/restore.mjs";

const [src, ...paths] = process.argv.slice(2);
const module = new WebAssembly.Module(readFileSync(src));
let t = performance.now();
const { instance, call } = restoreRuby(module);
console.log(`restore ${(performance.now() - t).toFixed(1)} ms, memory ${(instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1)} MiB`);
for (const path of paths.length ? paths : ["/up", "/up"]) {
  t = performance.now();
  const res = call({ method: "GET", url: `http://localhost${path}`, headers: {}, body: "" });
  console.log(`${path} -> ${res.status} in ${(performance.now() - t).toFixed(1)} ms: ${Buffer.from(res.body, "base64").toString().slice(0, 120)}`);
}
