// Check that code left out of the snapshot still loads from the lazy file pack after a restore.
// usage: node tools/snapshot/lazycheck.mjs snapshot.wasm
import { readFileSync } from "node:fs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";

const src = process.argv[2];
const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
const files = treeFromBlob(JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin"));
const { vm } = restoreRuby(new WebAssembly.Module(readFileSync(src)), { files });

const CHECKS = [
  ["winter offset", 'Time.utc(2026, 1, 15, 12).in_time_zone("America/New_York").iso8601', "2026-01-15T07:00:00-05:00"],
  ["summer offset", 'Time.utc(2026, 7, 15, 12).in_time_zone("America/New_York").iso8601', "2026-07-15T08:00:00-04:00"],
  ["Rails zone name", 'Time.utc(2026, 7, 15, 12).in_time_zone("Tokyo").iso8601', "2026-07-15T21:00:00+09:00"],
  ["standard library", 'require("weakref"); require("find"); require("open3"); WeakRef.new("x").weakref_alive?.to_s', "true"],
  ["missing library", 'begin; require("no_such_library"); rescue LoadError => e; e.message; end', "cannot load such file -- no_such_library"],
  ["unused framework gem", 'require("active_job"); ActiveJob::Base.name', "ActiveJob::Base"],
  ["every Rails zone loads", "ActiveSupport::TimeZone.all.count { |z| z.now.nil? }.to_s", "0"],
];
let failures = 0;
for (const [name, rb, want] of CHECKS) {
  let got;
  try { got = vm.eval(rb).toString(); } catch (e) { got = String(e).slice(0, 200); }
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}`);
}
process.exit(failures ? 1 : 0);
