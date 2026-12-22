import { Buffer } from "node:buffer";
import { pbkdf2Sync } from "node:crypto";
import { Directory, File } from "@bjorn3/browser_wasi_shim";
import { enqueueJob } from "./jobs.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ROLLBACK = Symbol("rollback");

// A virtual file whose content is computed, from the bytes last written to `input`, each time it is opened.
// gotcha: Ruby opens files without its VM lock, so a handler must never call back into the VM.
class HostCall extends File {
  constructor(input, handler) {
    super([]);
    this.input = input;
    this.handler = handler;
  }
  path_open(oflags, rights, fdflags) {
    this.data = encoder.encode(this.handler(decoder.decode(this.input.data)));
    return super.path_open(oflags, rights, fdflags);
  }
}

const asBytes = (v) => {
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : null;
};
const encodeValue = (v) => {
  const bytes = asBytes(v);
  if (bytes) return { $blob: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64") };
  return typeof v === "bigint" ? Number(v) : v;
};

// The Ruby side is ruby/durable_sqlite.rb. `host.db` must be set to a {exec(sql, binds, batch), transaction(fn)}
// database before Ruby runs a query. `host.broadcast(stream, message)` delivers to WebSockets.
export function createHost() {
  const host = { db: null, broadcast: () => {}, directory: null };
  const sql = (payload) => {
    const { sql, binds, batch } = JSON.parse(payload);
    try {
      const { cols, rows, changes } = host.db.exec(sql, binds, batch);
      return JSON.stringify({ cols, rows: rows.map((row) => row.map(encodeValue)), changes });
    } catch (e) {
      return JSON.stringify({ error: String(e.message ?? e) });
    }
  };
  // Whole files travel through `blob` as raw bytes, since base64 in JSON would cost several more copies in Ruby.
  // The Ruby side is ruby/active_storage/service/durable_service.rb.
  const storeFile = (key) => {
    try {
      host.db.exec("INSERT OR REPLACE INTO durable_files (key, data) VALUES (?, ?)", [key, blob.data]);
      return JSON.stringify({});
    } catch (e) {
      return JSON.stringify({ error: String(e.message ?? e) });
    } finally {
      blob.data = new Uint8Array();
    }
  };
  const loadFile = (key) => {
    const row = host.db.exec("SELECT data FROM durable_files WHERE key = ?", [key]).rows[0];
    blob.data = row ? asBytes(row[0]) : new Uint8Array();
    return JSON.stringify({ found: !!row });
  };
  // the Ruby side is ruby/host_kdf.rb
  const pbkdf2 = (payload) => {
    const { pass, salt, iterations, length, hash } = JSON.parse(payload);
    return pbkdf2Sync(Buffer.from(pass, "base64"), Buffer.from(salt, "base64"), iterations, length, hash.toLowerCase()).toString("hex");
  };
  // the Ruby side is ruby/durable_alarm_adapter.rb
  const enqueue = (payload) => {
    const { run_at, job } = JSON.parse(payload);
    return String(enqueueJob(host.db, run_at, job));
  };
  // the Ruby side is ruby/action_cable/subscription_adapter/durable.rb
  const broadcast = (payload) => {
    const { stream, message } = JSON.parse(payload);
    host.broadcast(stream, message);
    return "";
  };
  const [input, blob] = [new File([]), new File([])];
  const [request, requestBody, responseBody, message] = [new File([]), new File([]), new File([]), new File([])];
  host.directory = new Directory(new Map([
    ["in", input], ["sql", new HostCall(input, sql)], ["pbkdf2", new HostCall(input, pbkdf2)],
    ["enqueue", new HostCall(input, enqueue)], ["broadcast", new HostCall(input, broadcast)],
    ["blob", blob], ["store_file", new HostCall(input, storeFile)], ["load_file", new HostCall(input, loadFile)],
    ["request", request],["request_body", requestBody], ["response_body", responseBody], ["message", message],
  ]));
  // gotcha: never pass per-request data as vm.eval source; ruby.wasm does not free it
  host.setRequest = (value, body = new Uint8Array()) => {
    request.data = encoder.encode(JSON.stringify(value));
    requestBody.data = body;
  };
  host.responseBody = () => responseBody.data;
  host.message = () => JSON.parse(decoder.decode(message.data));
  return host;
}

// Run one unit of Ruby work to completion. Ruby runs in a fiber and yields {type: "txn_begin"} /
// {type: "txn_end", commit} around each transaction (see docs/database.md); everything between the two
// runs inside db.transaction. `first` is the message from starting the fiber, `resume` continues it.
// Returns the final {type: "done", ...} message.
export function drive(db, first, resume) {
  const runTransaction = () => {
    try {
      db.transaction(() => {
        let message = resume();
        while (message.type !== "txn_end") message = step(message);
        if (!message.commit) throw ROLLBACK;
      });
    } catch (e) {
      if (e !== ROLLBACK) throw e;
    }
    return resume();
  };
  const step = (message) => {
    if (message.type === "txn_begin") return runTransaction();
    throw new Error(`unexpected message from Ruby: ${JSON.stringify(message)}`);
  };
  let message = first;
  while (message.type !== "done") message = step(message);
  return message;
}
