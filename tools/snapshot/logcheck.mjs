// Check that a request's log lines come out with that request, tagged with its own ID only, and that none are left
// from the build.
// usage: node tools/snapshot/logcheck.mjs snapshot.wasm
import { loadSnapshot } from "./load.mjs";

let printed = [];
const { restore, freshDb } = loadSnapshot(process.argv[2], { print: (text) => printed.push(...text.split("\n")) });
const { host, configure, call } = restore();
configure({ secretKeyBase: "log".repeat(32) });
host.db = freshDb();

let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}${got === want ? "" : ` (want ${want})`}`);
};
for (const [id, path] of [["first", "/posts"], ["second", "/missing"], ["third", "/posts"]]) {
  printed = [];
  call({ method: "GET", url: `http://localhost${path}`, headers: { "x-request-id": id }, body: Buffer.alloc(0) });
  const lines = printed.filter((line) => line.trim());
  check(`${id}: requests logged`, lines.filter((line) => line.includes("Started GET")).join(" ").match(/"[^"]*"/g)?.join(" "), `"${path}"`);
  // some formatters start a message with its severity and time, and only its further lines with the tags
  const tags = lines.map((line) => line.match(/^(\[[^\]]*\] ?)*/)[0].trim()).filter(Boolean);
  check(`${id}: tags`, [...new Set(tags)].join(" "), `[${id}]`);
}
process.exit(failures ? 1 : 0);
