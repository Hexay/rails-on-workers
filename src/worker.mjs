import { DefaultRubyVM } from "@ruby/wasm-wasi/dist/browser";
import rubyModule from "@ruby/3.4-wasm-wasi/dist/ruby+stdlib.wasm";

let vmPromise;
let bootMs;
let memory;

async function bootVM() {
  const t0 = Date.now();
  const { vm, instance } = await DefaultRubyVM(rubyModule, { consolePrint: true });
  bootMs = Date.now() - t0;
  memory = instance.exports.memory;
  return vm;
}

export default {
  async fetch(request) {
    const cold = !vmPromise;
    vmPromise ??= bootVM();
    const vm = await vmPromise;
    const code = new URL(request.url).searchParams.get("e") ?? "RUBY_DESCRIPTION";
    const t0 = Date.now();
    let body;
    try {
      body = vm.eval(code).toString();
    } catch (e) {
      return new Response(String(e), { status: 500 });
    }
    return new Response(body + "\n", {
      headers: { "x-cold": String(cold), "x-boot-ms": String(bootMs), "x-eval-ms": String(Date.now() - t0), "x-wasm-mib": (memory.buffer.byteLength / 2 ** 20).toFixed(1) },
    });
  },
};
