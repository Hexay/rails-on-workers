// Check the Active Job queue: rollback, delay, retry limits, and a job that crashes the VM.
// usage: node tools/snapshot/jobcheck.mjs snapshot.wasm
import { MAX_ATTEMPTS, nextRunAt, runDueJobs } from "../../src/jobs.mjs";
import { drive } from "../../src/host.mjs";
import { RailsRuntime } from "../../src/runtime.mjs";
import { loadSnapshot } from "./load.mjs";

const { restore, freshDb } = loadSnapshot(process.argv[2]);
const JOBS = `
  class OkJob < ActiveJob::Base; def perform(n) = $ran = n; end
  class BadJob < ActiveJob::Base; def perform = raise("bad job"); end
  class RetryJob < ActiveJob::Base; retry_on(StandardError, wait: 1.hour, attempts: 2); def perform = raise("again"); end`;
const runtime = new RailsRuntime(() => {
  const ruby = restore();
  ruby.vm.eval(JOBS);
  return ruby;
});
const db = freshDb();
const run = (work) => runtime.run({ db },"jobcheck".repeat(8), work);
// evaluate Ruby the way a request runs: in the bridge's fiber, with transactions driven by the host
const ruby = (code) => run(({ vm, host }) => {
  vm.eval(`WorkerBridge.start { ${code}; nil }`);
  drive(host.db, host.message(), () => { vm.eval("WorkerBridge.resume"); return host.message(); });
});
const queued = () => db.exec("SELECT COUNT(*) FROM durable_jobs").rows[0][0];
const clear = () => db.exec("DELETE FROM durable_jobs");
const work = (now, perform = (job) => run((r) => r.perform(job))) => JSON.stringify(runDueJobs(db, perform, { now }));

let failures = 0;
const check = (name, got, want) => {
  failures += got !== want;
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got}`);
};
const soon = () => Date.now() + 1000;
const HOUR = 3600_000;

ruby("OkJob.perform_later(7)");
check("job is stored", queued(), 1);
check("job runs", work(soon()), '{"done":1,"failed":0}');
check("job got its argument", run((r) => r.vm.eval("$ran").toString()), "7");
check("finished job is removed", queued(), 0);

ruby("ActiveRecord::Base.transaction { OkJob.perform_later(1); raise ActiveRecord::Rollback }");
check("rolled back job is not stored", queued(), 0);

ruby("OkJob.set(wait: 1.hour).perform_later(1)");
check("delayed job waits", work(soon()), '{"done":0,"failed":0}');
check("delayed job runs later", work(Date.now() + 2 * HOUR), '{"done":1,"failed":0}');

ruby("RetryJob.perform_later");
check("retry_on reschedules", work(soon()), '{"done":1,"failed":0}');
check("retry waits as declared", nextRunAt(db) > Date.now() + 0.8 * HOUR, true);
clear();

// `perform` stands in for the crash, whose real cause (a wasm trap) recovery.mjs covers
for (const [name, perform] of [["raising", undefined], ["crashing", () => { throw new WebAssembly.RuntimeError("unreachable"); }]]) {
  ruby("BadJob.perform_later");
  let attempts = 0;
  for (let now = soon(); nextRunAt(db) !== null && attempts < 20; now += HOUR, attempts++) work(now, perform);
  check(`${name} job stops after its attempts`, attempts, MAX_ATTEMPTS);
  check(`${name} job is kept for inspection`, queued(), 1);
  clear();
}
process.exit(failures ? 1 : 0);
