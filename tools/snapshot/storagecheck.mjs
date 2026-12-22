// Check Active Storage below the HTTP limits: quotas, rollback, account deletion, byte ranges, and memory over many uploads.
// usage: node tools/snapshot/storagecheck.mjs snapshot.wasm
import { randomBytes } from "node:crypto";
import { drive } from "../../src/host.mjs";
import { nextRunAt, runDueJobs } from "../../src/jobs.mjs";
import { loadSnapshot } from "./load.mjs";

const { restore, freshDb } = loadSnapshot(process.argv[2]);
const vm = restore();
const db = vm.host.db = freshDb();
vm.configure({ secretKeyBase: "storage".repeat(10) });
let failures = 0;
const check = (name, got, want) => {
  const ok = want instanceof RegExp ? want.test(got) : got === want;
  failures += !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got}${ok ? "" : ` (want ${want})`}`);
};
// evaluate Ruby the way a request runs, returning its value as a string
const ruby = (code) => {
  vm.vm.eval(`WorkerBridge.start { $result = Rails.application.executor.wrap { ${code} }.to_s; nil }`);
  drive(db, vm.host.message(), () => { vm.vm.eval("WorkerBridge.resume"); return vm.host.message(); });
  return vm.vm.eval("$result").toString();
};
const count = (table) => db.exec(`SELECT COUNT(*) FROM ${table}`).rows[0][0];
const runJobs = () => { while (nextRunAt(db) !== null) if (runDueJobs(db, vm.perform, { now: Date.now() + 1000 }).failed) throw new Error("job failed"); };
const mib = () => vm.instance.exports.memory.buffer.byteLength / 2 ** 20;

const gif = Buffer.concat([Buffer.from("GIF89a"), randomBytes(2 * 2 ** 20 - 6)]);
vm.host.directory.contents.get("request_body").data = new Uint8Array(gif);
ruby(`$user = User.create!(email_address: "a@example.com", password: "password1")
  $file = ->(data = File.binread("/__host/request_body")) { ActionDispatch::Http::UploadedFile.new(filename: "a.gif", type: "image/gif", tempfile: DurableStorage::MemoryFile.new(data)) }
  $post = ->(title, file) { $user.posts.create(title: title, image: file).errors.full_messages.join }`);

for (let i = 1; i <= 10; i++) ruby(`$post.("p${i}", $file.call)`);
check("ten 2 MB images are accepted", count("posts"), 10);
check("the eleventh is over the user's limit", ruby(`$post.("p11", $file.call)`), /20 MB of images/);
check("rejected image is not stored", count("durable_files"), 10);
check("bytes survive", Buffer.compare(Buffer.from(db.exec("SELECT data FROM durable_files LIMIT 1").rows[0][0]), gif), 0);
check("rolled back post stores nothing", ruby(`User.create!(email_address: "b@example.com", password: "password1").then { |u| Post.transaction { u.posts.create!(title: "r", image: $file.("GIF89a".b)); raise ActiveRecord::Rollback } }; ActiveStorage::Blob.count`), "10");
check("rolled back file", count("durable_files"), 10);

db.exec("UPDATE active_storage_blobs SET byte_size = 52428800");
check("the site's limit", ruby(`User.find_by!(email_address: "b@example.com").posts.create(title: "s", image: $file.("GIF89a".b)).errors.full_messages.join`), /site is full/);
db.exec("UPDATE active_storage_blobs SET byte_size = 2097152");

const path = ruby("Rails.application.routes.url_helpers.rails_storage_proxy_path(Post.first.image, only_path: true)");
const get = (headers = {}) => vm.call({ method: "GET", url: `http://localhost${path}`, headers });
check("file is served whole", Buffer.compare(Buffer.from(get().body), gif), 0);
const part = get({ range: "bytes=0-5" });
check("byte range", `${part.status} ${Buffer.from(part.body)}`, "206 GIF89a");

// Whole requests in a second VM. An isolate may use 128 MB, and the JavaScript side needs some of it.
const fresh = restore();
fresh.host.db = freshDb();
fresh.configure({ secretKeyBase: "storage".repeat(10) });
const start = fresh.instance.exports.memory.buffer.byteLength / 2 ** 20;
fresh.vm.eval("ActionController::Base.allow_forgery_protection = false; nil");
let cookie = "";
const post = async (path, fields) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const headers = { cookie, "content-type": encoded.headers.get("content-type"), "content-length": String(body.length) };
  return fresh.call({ method: "POST", url: `http://localhost${path}`, headers, body });
};
const signedUp = await post("/registration", { "user[email_address]": "c@example.com", "user[password]": "password1", "user[password_confirmation]": "password1" });
cookie = signedUp.headers.filter(([name]) => name.toLowerCase() === "set-cookie").flatMap(([, value]) => value).map((line) => line.split(";")[0]).join("; ");
const sizes = [], statuses = new Set();
for (let i = 1; i <= 40; i++) {
  statuses.add((await post("/posts", { "post[title]": `p${i}`, "post[image]": new File([gif], "a.gif", { type: "image/gif" }) })).status);
  statuses.add((await post(`/posts/${i}`, { _method: "delete" })).status);
  runDueJobs(fresh.host.db, fresh.perform, { now: Date.now() + 1000 });
  sizes.push(fresh.instance.exports.memory.buffer.byteLength / 2 ** 20);
}
check("uploads and deletes succeed", [...statuses].join(), "302,303");
console.log(`     40 uploads: ${[start, sizes[0], sizes[9], sizes[39]].map((n) => n.toFixed(1)).join(" -> ")} MiB`);
check("memory stays bounded over uploads", sizes[39] < 90 && sizes[39] - sizes[19] < 3, true);
const beforeReads = mib();
for (let i = 0; i < 40; i++) get();
console.log(`     40 downloads: ${beforeReads.toFixed(1)} -> ${mib().toFixed(1)} MiB`);
check("memory stays bounded over downloads", mib() - beforeReads < 10, true);

ruby("$user.reload.destroy!");
runJobs();
check("deleting the account deletes its files", `${count("durable_files")} ${count("active_storage_blobs")} ${count("active_storage_attachments")}`, "0 0 0");
check("its posts stay", ruby("Post.count"), "10");
check("deleted file is gone", get().status, 404);
process.exit(failures ? 1 : 0);
