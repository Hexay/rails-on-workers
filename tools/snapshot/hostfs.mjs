// Load a host directory into @bjorn3/browser_wasi_shim's in-memory tree (node:wasi segfaults on this module).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Directory, File } from "@bjorn3/browser_wasi_shim";

export function loadTree(dir) {
  const entries = new Map();
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) entries.set(e.name, new Directory(loadTree(path)));
    else if (e.isFile()) entries.set(e.name, new File(readFileSync(path)));
  }
  return entries;
}
