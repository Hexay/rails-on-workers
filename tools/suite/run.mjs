// Run an app's own test files inside the wasm Ruby, with our database adapter and storage.
// usage: node tools/suite/run.mjs bare-ruby.wasm fs-root app-dir-with-tests gems-dir unsupported.json test-file...
// A suite.rb next to unsupported.json is loaded before the tests. unsupported.json maps "Suite#test_name" to why it cannot pass here; such a test is still run, and must fail.
// It can also name a test file, which is then left out.
// Prints one line per failure and a JSON summary as the last line.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Directory } from "@bjorn3/browser_wasi_shim";
import { bootVm } from "../snapshot/boot_vm.mjs";
import { loadTree } from "../snapshot/hostfs.mjs";

const [wasm, fsRoot, appDir, gems, unsupportedFile, ...given] = process.argv.slice(2);
const unsupported = JSON.parse(readFileSync(unsupportedFile, "utf8"));
const files = given.filter((file) => !unsupported[file]);
const module = await WebAssembly.compile(readFileSync(wasm));
const bootFile = resolve(import.meta.dirname, "../../src/boot.rb");
const mounts = { suite_gems: new Directory(loadTree(resolve(gems))) };
const { vm, work, instance } = await bootVm(module, { fsRoot, appDir, bootFile, mounts, print: () => {} });
work("WorkerBridge.start_migrate");
vm.eval(readFileSync(resolve(import.meta.dirname, "runner.rb"), "utf8"));
vm.eval("SuiteRunner.apply_test_settings");
const setup = resolve(unsupportedFile, "../suite.rb");
if (existsSync(setup)) vm.eval(readFileSync(setup, "utf8"));
const total = Number(vm.eval(`SuiteRunner.load_tests(${JSON.stringify(files)})`).toString());

const summary = { pass: 0, fail: 0, skip: 0, unsupported: 0, assertions: 0 };
for (let i = 0; i < total; i++) {
  const name = vm.eval(`SuiteRunner.tests[${i}].join("#")`).toString();
  let result;
  try {
    result = work(`SuiteRunner.start_test(${i})`);
  } catch (e) {
    result = { status: "fail", assertions: 0, message: String(e).slice(0, 600) };
  }
  if (unsupported[name]) {
    if (result.status === "fail") { summary.unsupported++; continue; }
    result = { ...result, status: "fail", message: "listed as unsupported, but it passes" };
  }
  summary[result.status]++;
  summary.assertions += result.assertions;
  if (result.status === "fail") console.log(`FAIL ${name}\n  ${result.message.replaceAll("\n", "\n  ").slice(0, 900)}`);
}
console.log(JSON.stringify({ ...summary, mib: Math.round(instance.exports.memory.buffer.byteLength / 2 ** 20) }));
