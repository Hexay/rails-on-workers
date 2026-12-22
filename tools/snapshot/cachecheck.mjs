// Check Rails.cache on the Durable Object database, including that it outlives the VM.
// usage: node tools/snapshot/cachecheck.mjs snapshot.wasm
import { loadSnapshot } from "./load.mjs";

const { restore, freshDb } = loadSnapshot(process.argv[2]);
const db = freshDb();
const start = () => {
  const ruby = restore();
  ruby.host.db = db;
  ruby.configure({ secretKeyBase: "cachecheck".repeat(7) });
  return ruby;
};
let ruby = start();
const CHECKS = [
  ["round trip", 'Rails.cache.write("a", { "k" => [1, "é", :s] }); Rails.cache.read("a").inspect', '{"k" => [1, "é", :s]}'],
  ["binary value", 'Rails.cache.write("b", "\\xFF\\x00".b); Rails.cache.read("b").bytes.join(",")', "255,0"],
  ["large value", 'Rails.cache.write("l", "x" * 100_000); Rails.cache.read("l").size.to_s', "100000"],
  ["oversized value is refused", 'Rails.cache.write("o", SecureRandom.bytes(1_500_000)).to_s', "false"],
  ["missing", 'Rails.cache.read("none").inspect', "nil"],
  ["fetch computes once", 'n = 0; 2.times { Rails.cache.fetch("f") { n += 1 } }; n.to_s', "1"],
  ["cached nil", 'n = 0; 2.times { Rails.cache.fetch("nil") { n += 1; nil } }; n.to_s', "1"],
  ["expiry", 'Rails.cache.write("e", 1, expires_in: 0.001); sleep 0.01; Rails.cache.read("e").inspect', "nil"],
  ["version mismatch", 'Rails.cache.write("v", 1, version: 1); Rails.cache.read("v", version: 2).inspect', "nil"],
  ["unless_exist", 'Rails.cache.write("u", 1); [Rails.cache.write("u", 2, unless_exist: true), Rails.cache.read("u")].inspect', "[false, 1]"],
  ["delete", '[Rails.cache.delete("u"), Rails.cache.delete("u"), Rails.cache.exist?("u")].inspect', "[true, false, false]"],
  ["counter", '[Rails.cache.increment("n"), Rails.cache.increment("n", 4), Rails.cache.decrement("n"), Rails.cache.read("n")].inspect', "[1, 5, 4, 4]"],
  ["counter keeps its expiry", 'Rails.cache.increment("w", 1, expires_in: 0.05); sleep 0.03; Rails.cache.increment("w", 1, expires_in: 0.05); sleep 0.03; Rails.cache.increment("w", 1, expires_in: 0.05).to_s', "1"],
  ["cleanup drops expired entries", 'Rails.cache.write("x", 1, expires_in: 0.001); sleep 0.01; Rails.cache.cleanup; DurableSqlite::Host.query("SELECT COUNT(*) FROM durable_cache WHERE key = ?", ["x"], false)["rows"][0][0].to_s', "0"],
];

let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}${got === want ? "" : ` (want ${want})`}`);
};
for (const [name, code, want] of CHECKS) check(name, ruby.vm.eval(`begin; ${code}; rescue => e; e.full_message; end`).toString(), want);

// eleven sign-in attempts from one address, with the VM replaced halfway
const attempt = (ip) => {
  const page = ruby.call({ method: "GET", url: "http://localhost/session/new", headers: {} });
  const cookie = page.headers.filter(([k]) => k === "set-cookie").flatMap(([, v]) => v).map((c) => c.split(";")[0]).join("; ");
  const token = Buffer.from(page.body).toString().match(/name="csrf-token" content="([^"]*)"/)[1];
  const body = Buffer.from(new URLSearchParams({ email_address: "a@b.c", password: "x", authenticity_token: token }).toString());
  const headers = { cookie, "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip };
  const response = ruby.call({ method: "POST", url: "http://localhost/session", headers, body });
  const flash = ruby.call({ method: "GET", url: "http://localhost/session/new", headers: {
    cookie: response.headers.filter(([k]) => k === "set-cookie").flatMap(([, v]) => v).map((c) => c.split(";")[0]).join("; ") } });
  return Buffer.from(flash.body).toString().includes("Try again later");
};
const limited = [];
for (let i = 1; i <= 11; i++) {
  if (i === 6) ruby = start();
  limited.push(attempt("203.0.113.7"));
}
check("rate limit survives a new VM", limited.indexOf(true), 10);
check("rate limit is per address", attempt("203.0.113.8"), false);
process.exit(failures ? 1 : 0);
