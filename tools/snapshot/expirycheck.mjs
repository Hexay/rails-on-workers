// Check that the demo deletes accounts and posts after a day, and nothing younger.
// usage: node tools/snapshot/expirycheck.mjs snapshot.wasm
import { nextRunAt, runDueJobs } from "../../src/jobs.mjs";
import { loadSnapshot, rubyIn } from "./load.mjs";

const { restore, freshDb } = loadSnapshot(process.argv[2]);
const vm = restore();
const db = vm.host.db = freshDb();
vm.configure({ secretKeyBase: "expiry".repeat(12) });
const ruby = rubyIn(vm);
const HOUR = 3600_000;
let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}${got === want ? "" : ` (want ${want})`}`);
};
const value = (sql) => db.exec(sql).rows[0][0];
const pending = () => value("SELECT COUNT(*) FROM durable_jobs");
// how many alarms it takes until nothing is due at `now`
const alarms = (now) => {
  let runs = 0;
  for (; (nextRunAt(db) ?? Infinity) <= now; runs++) if (runDueJobs(db, vm.perform, { now }).failed) throw new Error(value("SELECT last_error FROM durable_jobs WHERE last_error IS NOT NULL"));
  return runs;
};

ruby(`$user = ->(name) { User.create!(email_address: name + "@example.com", password: "password1") }
  $file = -> { ActionDispatch::Http::UploadedFile.new(filename: "a.gif", type: "image/gif", tempfile: DurableStorage::UploadFile.create("GIF89a".b)) }
  old, young, gone = %w[old young gone].map(&$user)
  old.sessions.create!
  old.posts.create!(title: "by old", image: $file.call)
  gone.posts.create!(title: "author gone")
  young.posts.create!(title: "by young", image: $file.call).comments.create!(user: old, body: "from old")
  Post.find_by!(title: "by old").comments.create!(user: young, body: "from young")
  gone.destroy!`);
alarms(Date.now() + 1000);
check("nothing is deleted early", ruby('[User.count, Post.count, Comment.count, ActiveStorage::Blob.count].join(" ")'), "2 3 2 2");
check("cleanup waits a day", Math.round((nextRunAt(db) - Date.now()) / HOUR), 24);

// The clock cannot be moved, so the records are. A post of an expired account goes with it, however young.
ruby(`User.find_by!(email_address: "old@example.com").update_columns(created_at: 25.hours.ago)
  Post.find_by!(title: "author gone").update_columns(created_at: 25.hours.ago)`);
alarms(Date.now() + 25 * HOUR);
check("only the young account is left", ruby('User.pluck(:email_address).join(" ")'), "young@example.com");
check("only its post is left", ruby('Post.pluck(:title).join(" ")'), "by young");
check("comments of the old account are gone", ruby('[Comment.count, Post.first.comments_count].join(" ")'), "0 0");
check("sessions of the old account are gone", ruby("Session.count"), "0");
check("only the young post's file is left", `${value("SELECT COUNT(*) FROM durable_files")} ${value("SELECT COUNT(*) FROM active_storage_blobs")}`, "1 1");
check("no job is left", pending(), 0);

ruby(`Post.insert_all!(120.times.map { |i| { title: "spam #{i}", created_at: 2.days.ago, updated_at: 2.days.ago } })
  RemoveExpiredJob.perform_later`);
check("many posts take several alarms", alarms(Date.now() + 1000), 3);
check("all of them are gone", ruby("Post.count"), "1");
process.exit(failures ? 1 : 0);
