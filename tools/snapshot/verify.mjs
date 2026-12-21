// Restore a snapshot in Node with the same host code the Worker uses and serve requests.
// usage: node tools/snapshot/verify.mjs snapshot.wasm [path | METHOD:path:form-body ...]
import { readFileSync } from "node:fs";
import { prepareDatabase } from "../../src/durable_db.mjs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";
import { nodeDb } from "./nodesql.mjs";

const [src, ...specs] = process.argv.slice(2);
const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
const module = new WebAssembly.Module(readFileSync(src));
let t = performance.now();
const { instance, host, configure, call } = restoreRuby(module, { files: treeFromBlob(JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin")) });
console.log(`restore ${(performance.now() - t).toFixed(1)} ms, memory ${(instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1)} MiB`);
t = performance.now();
configure({ secretKeyBase: "verify".repeat(16) });
console.log(`configure ${(performance.now() - t).toFixed(1)} ms`);
host.db = nodeDb();
prepareDatabase(host.db, JSON.parse(sibling("schema.json")));

for (const spec of specs.length ? specs : ["/up", "/up"]) {
  const [method, path, form] = spec.includes(":") ? spec.split(":") : ["GET", spec, ""];
  const headers = form ? { "content-type": "application/x-www-form-urlencoded" } : {};
  t = performance.now();
  const res = call({ method, url: `http://localhost${path}`, headers, body: Buffer.from(form ?? "") });
  if (res.status >= 500) process.exitCode = 1;
  const body = Buffer.from(res.body).toString().replace(/\s+/g, " ");
  console.log(`${method} ${path} -> ${res.status} in ${(performance.now() - t).toFixed(1)} ms: ${body.slice(0, Number(process.env.BODY_CHARS ?? 160))}`);
}
