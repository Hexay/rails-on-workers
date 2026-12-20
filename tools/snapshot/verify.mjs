// Restore a snapshot in Node with the same host code the Worker uses and serve requests.
// usage: node tools/snapshot/verify.mjs snapshot.wasm [path ...]
import { readFileSync } from "node:fs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";

const [src, ...paths] = process.argv.slice(2);
const module = new WebAssembly.Module(readFileSync(src));
let t = performance.now();
const lazy = (ext) => readFileSync(src.replace(/\.wasm$/, `.lazyfs.${ext}`));
const files = treeFromBlob(JSON.parse(lazy("json")), lazy("bin"));
const { instance, call } = restoreRuby(module, { files });
console.log(`restore ${(performance.now() - t).toFixed(1)} ms, memory ${(instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1)} MiB`);
// each arg is a path, or METHOD:path:form-body
for (const spec of paths.length ? paths : ["/up", "/up"]) {
  const [method, path, form] = spec.includes(":") ? spec.split(":") : ["GET", spec, ""];
  const headers = form ? { "content-type": "application/x-www-form-urlencoded" } : {};
  t = performance.now();
  const res = call({ method, url: `http://localhost${path}`, headers, body: Buffer.from(form ?? "").toString("base64") });
  console.log(`${path} -> ${res.status} in ${(performance.now() - t).toFixed(1)} ms: ${Buffer.from(res.body, "base64").toString().slice(0, 120)}`);
}
