// Show what a freshly restored VM still has to do: code compiled at runtime, and the time of each early step.
// usage: node tools/snapshot/firstrequest.mjs snapshot.wasm [path]
import { loadSnapshot } from "./load.mjs";

const [src, path = "/posts"] = process.argv.slice(2);
const { restore, freshDb } = loadSnapshot(src);
const start = () => {
  const ruby = restore();
  ruby.host.db = freshDb();
  return ruby;
};
const steps = (ruby) => [
  ["configure", () => ruby.configure({ secretKeyBase: "first".repeat(16) })],
  ...[1, 2, 3].map((n) => [`request ${n}`, () => ruby.call({ method: "GET", url: `http://localhost${path}`, headers: {} })]),
];

const timed = start();
for (const [name, run] of steps(timed)) {
  const t = performance.now();
  run();
  console.log(`${name}: ${(performance.now() - t).toFixed(1)} ms`);
}

// a second VM, because tracing slows everything down
const traced = start();
traced.vm.eval(`$compiled = []
  $trace = TracePoint.new(:script_compiled) { |tp| $compiled << [tp.instruction_sequence.path, tp.instruction_sequence.first_lineno, caller(1, 40).find { |l| l.include?("/bundle/") || l.include?("/rails/") }].join(" | ") }
  $kdf = 0
  OpenSSL::PKCS5.singleton_class.prepend(Module.new { def pbkdf2_hmac(*a, **k) = ($kdf += 1; super) })
  $trace.enable`);
for (const [name, run] of steps(traced)) {
  run();
  console.log(`== ${name}: key derivations ${traced.vm.eval("$kdf")}, compiled:\n${traced.vm.eval("$compiled.uniq.first(25).join(10.chr)")}`);
  traced.vm.eval("$kdf = 0; $compiled.clear");
}
