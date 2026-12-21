// Write the app's public directory, including assets compiled in the build VM, for Workers static assets.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Directory } from "@bjorn3/browser_wasi_shim";

// Compiled asset names contain a content hash, so they can be cached forever.
const HEADERS = "/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n";

// `directory` is a @bjorn3/browser_wasi_shim Directory. `out` is replaced. Returns the paths written.
export function writePublicDir(directory, out) {
  const written = [];
  const visit = (dir, rel) => {
    mkdirSync(join(out, rel), { recursive: true });
    for (const [name, entry] of dir.contents) {
      if (name.startsWith(".")) continue;
      const path = join(rel, name);
      if (entry instanceof Directory) { visit(entry, path); continue; }
      writeFileSync(join(out, path), entry.data);
      written.push(path);
    }
  };
  rmSync(out, { recursive: true, force: true });
  visit(directory, "");
  writeFileSync(join(out, "_headers"), HEADERS);
  return written;
}
