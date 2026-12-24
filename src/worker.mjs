import { DurableObject } from "cloudflare:workers";
import { Backup } from "./backup.mjs";
import { readBody } from "./body.mjs";
import { Cable } from "./cable.mjs";
import { durableDb, prepareDatabase, prepareInternalTables } from "./durable_db.mjs";
import { nextRunAt, runDueJobs } from "./jobs.mjs";
import { treeFromBlob } from "./lazyfs.mjs";
import { restoreRuby } from "./restore.mjs";
import { RailsRuntime } from "./runtime.mjs";

// Returns the Durable Object class of the app whose snapshot files these are, see src/demo.mjs. The first request in an
// isolate restores the already-booted Rails.
// Rails runs inside a Durable Object because its SQLite API is the only synchronous database on Workers.
export function railsApp({ snapshot, memoryBlob, lazyIndex, lazyBlob, meta }) {
  const runtime = new RailsRuntime(() =>
    restoreRuby(snapshot, {
      memory: { index: meta.memory, blob: memoryBlob },
      files: treeFromBlob(lazyIndex, lazyBlob),
      bridgeHandle: meta.bridgeHandle,
    }));
  let requests = 0;

  return class RailsApp extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      this.db = durableDb(ctx.storage);
      this.backups = new Backup(ctx, () => runtime.reset());
      if (!this.backups.loading) {
        this.needsMigration = prepareDatabase(this.db, meta.schema);
        prepareInternalTables(this.db);
      }
      this.cable = new Cable(ctx, (event) => this.run((ruby) => ruby.cable(event)));
      this.services = { db: this.db, broadcast: (stream, message) => this.cable.broadcast(stream, message) };
    }

    // For other Workers of the account, through a binding. See src/backup.mjs
    async backup(method, args) {
      if (!Backup.METHODS.includes(method)) throw new Error(`no such method: ${method}`);
      return this.backups[method](...args);
    }

    // Run `work(ruby)` on an up-to-date database.
    run(work) {
      if (this.backups.loading) throw new Error("the database is being replaced");
      return runtime.run(this.services, this.env.SECRET_KEY_BASE, (ruby) => {
        if (this.needsMigration) {
          ruby.migrate();
          this.needsMigration = false;
        }
        return work(ruby);
      });
    }

    async scheduleJobs() {
      if (this.backups.loading) return;
      const next = nextRunAt(this.db);
      if (next === null) return;
      const current = await this.ctx.storage.getAlarm();
      if (current === null || next < current) await this.ctx.storage.setAlarm(next);
    }

    async alarm() {
      if (this.backups.loading) return; // the first request after the load schedules it again
      const result = runDueJobs(this.db, (job) => this.run((ruby) => ruby.perform(job)));
      console.log("jobs", JSON.stringify(result));
      await this.scheduleJobs();
    }

    // `work` is one cable event. Its failure must not reach the runtime, which would reset the object.
    async cableEvent(work) {
      try {
        return work();
      } catch (e) {
        console.error("cable", String(e));
        return new Response("Internal Server Error", { status: 500 });
      } finally {
        await this.scheduleJobs();
      }
    }

    async webSocketMessage(ws, data) { await this.cableEvent(() => this.cable.message(ws, data)); }

    async webSocketClose(ws) {
      await this.cableEvent(() => this.cable.close(ws));
      ws.close();
    }

    async fetch(request) {
      if (this.backups.loading) return new Response("A backup is being loaded. Try again soon.", { status: 503, headers: { "retry-after": "30" } });
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket" && new URL(request.url).pathname === "/cable") {
        return this.cableEvent(() => this.cable.open(request));
      }
      const body = await readBody(request);
      if (!body) return new Response("The upload is too large.", { status: 413 });
      let res;
      try {
        res = this.run((ruby) =>
          ruby.call({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body }));
      } catch (e) {
        console.error(String(e));
        return new Response("Internal Server Error", { status: 500 });
      } finally {
        // always, since a failed request may have committed a job, and an earlier one may have died before this line
        await this.scheduleJobs();
      }
      const headers = new Headers();
      for (const [k, v] of res.headers) for (const one of [].concat(v)) headers.append(k, one);
      headers.set("x-isolate-request", String(++requests));
      headers.set("x-wasm-mib", runtime.memoryMiB.toFixed(1));
      headers.set("x-vm-restarts", String(runtime.restarts));
      return new Response(res.body.length ? res.body : null, { status: res.status, headers });
    }
  };
}

// The app script's own entry point. Not routed publicly; src/router.mjs is.
export const unrouted = {
  fetch: () => new Response("Not found", { status: 404 }),
};
