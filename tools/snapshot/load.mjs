// Load a built snapshot in Node the way src/worker.mjs does.
import { readFileSync } from "node:fs";
import { prepareDatabase, prepareInternalTables } from "../../src/durable_db.mjs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";
import { nodeDb } from "./nodesql.mjs";

// Returns {restore, freshDb}. Each restore() gives an independent VM; Ruby's own output is dropped unless `print` is given.
export function loadSnapshot(src, { print = () => {} } = {}) {
  const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
  const module = new WebAssembly.Module(readFileSync(src));
  const meta = JSON.parse(sibling("meta.json"));
  const memory = { index: meta.memory, blob: sibling("memory.bin") };
  const [lazyIndex, lazyBlob] = [JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin")];
  return {
    restore: () => restoreRuby(module, { memory, files: treeFromBlob(lazyIndex, lazyBlob), bridgeHandle: meta.bridgeHandle, print }),
    freshDb: () => {
      const db = nodeDb();
      prepareDatabase(db, meta.schema);
      prepareInternalTables(db);
      return db;
    },
  };
}
