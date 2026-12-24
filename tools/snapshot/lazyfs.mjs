// Pack the files the Worker may still need at runtime: the app itself, and the gem and standard library
// Ruby files the snapshot did not load (in-method `require`s that no warm-up request reached).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

const SKIP_GEMS = /^(rdoc|rbs|irb|reline|net-imap|net-pop|net-smtp|thor|rake|minitest|test-unit|power_assert|debug|wasmify-rails|js)-\d/;
const STDLIB = "usr/local/lib/ruby/3.4.0";
const SKIP_STDLIB = /^\/(bundler|bundled_gems|rubygems|rdoc|irb|reline|syntax_suggest|ruby_vm|mkmf|un|debug)(\/|\.rb$)/;

function walk(dir, visit, rel = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) walk(path, visit, `${rel}/${e.name}`);
    else if (e.isFile()) visit(`${rel}/${e.name}`, path);
  }
}

// `gemFiles`: paths of more files to ship. Returns {index, blob, bytes}: the format is described in src/lazyfs.mjs,
// `bytes` is the unpacked size.
export function packLazyFiles(fsRoot, appDir, loadedFeatures, gemFiles) {
  const loaded = new Set(loadedFeatures);
  const index = {};
  const chunks = [];
  let offset = 0, bytes = 0;
  const add = (vpath, hostPath) => {
    const data = readFileSync(hostPath);
    const packed = deflateRawSync(data, { level: 9 });
    index[vpath] = [offset, packed.length, data.length];
    chunks.push(packed);
    offset += packed.length;
    bytes += data.length;
  };
  const addUnloaded = (dir, skip) => walk(join(fsRoot, dir), (rel, path) => {
    const vpath = `/${dir}${rel}`;
    if (rel.endsWith(".rb") && !loaded.has(vpath) && !skip?.test(rel)) add(vpath, path);
  });

  walk(appDir, (rel, path) => { if (!rel.startsWith("/public/assets/")) add(`/rails${rel}`, path); });
  for (const gem of readdirSync(join(fsRoot, "bundle/gems"))) {
    if (SKIP_GEMS.test(gem)) continue;
    try {
      addUnloaded(`bundle/gems/${gem}/lib`);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  addUnloaded(STDLIB, SKIP_STDLIB);
  for (const path of gemFiles) add(path, join(fsRoot, path));
  return { index, blob: Buffer.concat(chunks), bytes };
}
