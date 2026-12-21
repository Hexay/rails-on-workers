import { DurableObject } from "cloudflare:workers";
import snapshot from "../build/image/snapshot.wasm";
import lazyIndex from "../build/image/snapshot.lazyfs.json";
import lazyBlob from "../build/image/snapshot.lazyfs.bin";
import meta from "../build/image/snapshot.meta.json";
import { durableDb, prepareDatabase } from "./durable_db.mjs";
import { treeFromBlob } from "./lazyfs.mjs";
import { restoreRuby } from "./restore.mjs";
import { RailsRuntime } from "./runtime.mjs";

// Global scope: instantiating the snapshot restores an already-booted Rails within the startup CPU
// allowance. No Ruby runs here.
const runtime = new RailsRuntime(() =>
  restoreRuby(snapshot, { files: treeFromBlob(lazyIndex, lazyBlob), bridgeHandle: meta.bridgeHandle }));
let requests = 0;

// Rails runs inside a Durable Object because its SQLite API is the only synchronous database on Workers.
export class RailsApp extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = durableDb(ctx.storage);
    this.needsMigration = prepareDatabase(this.db, meta.schema);
  }

  async fetch(request) {
    const body = new Uint8Array(await request.arrayBuffer());
    let res;
    try {
      res = runtime.run(this.db, this.env.SECRET_KEY_BASE, (ruby) => {
        if (this.needsMigration) {
          ruby.migrate();
          this.needsMigration = false;
        }
        return ruby.call({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body });
      });
    } catch (e) {
      console.error(String(e));
      return new Response("Internal Server Error", { status: 500 });
    }
    const headers = new Headers();
    for (const [k, v] of res.headers) for (const one of [].concat(v)) headers.append(k, one);
    headers.set("x-isolate-request", String(++requests));
    headers.set("x-wasm-mib", runtime.memoryMiB.toFixed(1));
    headers.set("x-vm-restarts", String(runtime.restarts));
    return new Response(res.body.length ? res.body : null, { status: res.status, headers });
  }
}

// Not routed publicly; src/router.mjs is the entry point.
export default {
  fetch: () => new Response("Not found", { status: 404 }),
};
