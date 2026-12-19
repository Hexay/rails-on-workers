// Copy the wasi-vfs embedded tree out of a packed module to a host dir.
// usage: node tools/extract-vfs.mjs packed.wasm outdir
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WASI } from "node:wasi";
import { RubyVM } from "@ruby/wasm-wasi";

const [src, out] = process.argv.slice(2);
const wasi = new WASI({ version: "preview1", returnOnExit: true });
const module = await WebAssembly.compile(readFileSync(src));
const { vm } = await RubyVM.instantiateModule({ module, wasip1: wasi });
const files = JSON.parse(
  vm.eval(`require "json"; Dir.glob("/{usr,bundle,rails}/**/*", File::FNM_DOTMATCH).select { |f| File.file?(f) }.to_json`).toString(),
);
vm.eval(`def __dump(path) = [File.binread(path)].pack("m0")`);
let bytes = 0;
for (const f of files) {
  const data = Buffer.from(vm.eval(`__dump(${JSON.stringify(f)})`).toString(), "base64");
  mkdirSync(dirname(join(out, f)), { recursive: true });
  writeFileSync(join(out, f), data);
  bytes += data.length;
}
console.log(`${files.length} files, ${(bytes / 2 ** 20).toFixed(1)} MiB`);
