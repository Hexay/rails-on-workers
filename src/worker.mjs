import snapshot from "../build/image/snapshot.wasm";
import lazyIndex from "../build/image/snapshot.lazyfs.json";
import lazyBlob from "../build/image/snapshot.lazyfs.bin";
import { treeFromBlob } from "./lazyfs.mjs";
import { restoreRuby } from "./restore.mjs";

// Global scope: instantiating the snapshot restores an already-booted Rails. No Ruby runs here.
const ruby = restoreRuby(snapshot, { files: treeFromBlob(lazyIndex, lazyBlob) });
let requests = 0;

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export default {
  async fetch(request) {
    const t0 = performance.now();
    let res;
    try {
      res = ruby.call({
        method: request.method,
        url: request.url,
        headers: Object.fromEntries(request.headers),
        body: toBase64(new Uint8Array(await request.arrayBuffer())),
      });
    } catch (e) {
      console.error(String(e));
      return new Response("Internal Server Error", { status: 500 });
    }
    const headers = new Headers();
    for (const [k, v] of res.headers) for (const one of [].concat(v)) headers.append(k, one);
    headers.set("x-isolate-request", String(++requests));
    headers.set("x-request-ms", (performance.now() - t0).toFixed(1));
    headers.set("x-wasm-mib", (ruby.instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1));
    const body = Uint8Array.from(atob(res.body), (c) => c.charCodeAt(0));
    return new Response(body.length ? body : null, { status: res.status, headers });
  },
};
