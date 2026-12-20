// Pack the files the Worker may still need at runtime: the app itself and framework Ruby files the
// snapshot did not load (in-method `require`s that no warm-up request reached).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SKIP_GEMS = /^(mail|rdoc|rbs|irb|reline|net-imap|net-pop|net-smtp|thor|rake|minitest|test-unit|power_assert|debug|wasmify-rails|tzinfo-data|js)-\d/;

function walk(dir, visit, rel = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) walk(path, visit, `${rel}/${e.name}`);
    else if (e.isFile()) visit(`${rel}/${e.name}`, path);
  }
}

export function packLazyFiles(fsRoot, appDir, loadedFeatures) {
  const loaded = new Set(loadedFeatures);
  const index = {};
  const chunks = [];
  let offset = 0;
  const add = (vpath, hostPath) => {
    const data = readFileSync(hostPath);
    index[vpath] = [offset, data.length];
    chunks.push(data);
    offset += data.length;
  };
  walk(appDir, (rel, path) => { if (!rel.startsWith("/public/assets/")) add(`/rails${rel}`, path); });
  for (const gem of readdirSync(join(fsRoot, "bundle/gems"))) {
    if (SKIP_GEMS.test(gem)) continue;
    const lib = join(fsRoot, "bundle/gems", gem, "lib");
    try {
      walk(lib, (rel, path) => {
        const vpath = `/bundle/gems/${gem}/lib${rel}`;
        if (rel.endsWith(".rb") && !loaded.has(vpath)) add(vpath, path);
      });
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  return { index, blob: Buffer.concat(chunks) };
}
