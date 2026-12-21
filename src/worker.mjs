import { DurableObject } from "cloudflare:workers";
import snapshot from "../build/image/snapshot.wasm";
import lazyIndex from "../build/image/snapshot.lazyfs.json";
import lazyBlob from "../build/image/snapshot.lazyfs.bin";
import schema from "../build/image/snapshot.schema.json";
import { applySchema, durableDb } from "./durable_db.mjs";
import { treeFromBlob } from "./lazyfs.mjs";
import { restoreRuby } from "./restore.mjs";

// Global scope: instantiating the snapshot restores an already-booted Rails within the startup CPU
// allowance. No Ruby runs here.
const ruby = restoreRuby(snapshot, { files: treeFromBlob(lazyIndex, lazyBlob) });
let configured = false;
let requests = 0;

function configureOnce(env) {
  if (configured) return;
  if (!env.SECRET_KEY_BASE) throw new Error("SECRET_KEY_BASE is not set; see README");
  ruby.configure({ secretKeyBase: env.SECRET_KEY_BASE });
  configured = true;
}

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Rails runs inside a Durable Object because its SQLite API is the only synchronous database on Workers.
export class RailsApp extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = durableDb(ctx.storage);
    applySchema(this.db, schema);
  }

  async fetch(request) {
    const body = toBase64(new Uint8Array(await request.arrayBuffer()));
    let res;
    try {
      configureOnce(this.env);
      ruby.host.db = this.db;
      res = ruby.call({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body });
    } catch (e) {
      console.error(String(e));
      return new Response("Internal Server Error", { status: 500 });
    }
    const headers = new Headers();
    for (const [k, v] of res.headers) for (const one of [].concat(v)) headers.append(k, one);
    headers.set("x-isolate-request", String(++requests));
    headers.set("x-wasm-mib", (ruby.instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1));
    const bytes = Uint8Array.from(atob(res.body), (c) => c.charCodeAt(0));
    return new Response(bytes.length ? bytes : null, { status: res.status, headers });
  }
}

// Not routed publicly; src/router.mjs is the entry point.
export default {
  fetch: () => new Response("Not found", { status: 404 }),
};
