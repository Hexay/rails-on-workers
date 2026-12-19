import { DefaultRubyVM } from "@ruby/wasm-wasi/dist/browser";
import rubyModule from "../build/image/app.stripped.wasm";
import bridgeSource from "./bridge.rb";

let railsPromise;
const stats = {};

async function bootRails() {
  let t = Date.now();
  const { vm, instance } = await DefaultRubyVM(rubyModule, { consolePrint: true });
  stats.vmMs = Date.now() - t;
  stats.vmMib = (instance.exports.memory.buffer.byteLength / 2 ** 20).toFixed(1);
  t = Date.now();
  globalThis.__rubyNull = null;
  vm.eval(bridgeSource);
  stats.railsMs = Date.now() - t;
  return { vm, memory: instance.exports.memory, bridge: vm.eval("WorkerBridge") };
}

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function debugHeaders(headers, memory, cold, ms) {
  headers.set("x-cold", String(cold));
  headers.set("x-vm-ms", String(stats.vmMs));
  headers.set("x-rails-boot-ms", String(stats.railsMs));
  headers.set("x-request-ms", String(ms));
  headers.set("x-wasm-mib-after-vm-init", stats.vmMib);
  headers.set("x-wasm-mib", (memory.buffer.byteLength / 2 ** 20).toFixed(1));
  return headers;
}

export default {
  async fetch(request, env) {
    const cold = !railsPromise;
    railsPromise ??= bootRails();
    const { vm, memory, bridge } = await railsPromise;
    const url = new URL(request.url);
    const t0 = Date.now();

    if (url.pathname === "/__eval" && env.ALLOW_EVAL === "1") {
      let body;
      try {
        body = vm.eval(url.searchParams.get("e") ?? "RUBY_DESCRIPTION").toString();
      } catch (e) {
        return new Response(String(e), { status: 500 });
      }
      return new Response(body + "\n", { headers: debugHeaders(new Headers(), memory, cold, Date.now() - t0) });
    }

    const req = {
      method: request.method,
      url: request.url,
      headers: JSON.stringify(Object.fromEntries(request.headers)),
      body: toBase64(new Uint8Array(await request.arrayBuffer())),
    };
    let res;
    try {
      res = JSON.parse(bridge.call("call", vm.wrap(req)).toString());
    } catch (e) {
      return new Response(String(e), { status: 500 });
    }
    const headers = new Headers();
    for (const [k, v] of res.headers) for (const one of [].concat(v)) headers.append(k, one);
    const body = Uint8Array.from(atob(res.body), (c) => c.charCodeAt(0));
    return new Response(body.length ? body : null, { status: res.status, headers: debugHeaders(headers, memory, cold, Date.now() - t0) });
  },
};
