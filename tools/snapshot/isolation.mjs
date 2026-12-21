// Check that isolates restored from one snapshot share neither random sequences nor the build-time secret.
// usage: node tools/snapshot/isolation.mjs snapshot.wasm
import { readFileSync } from "node:fs";
import { treeFromBlob } from "../../src/lazyfs.mjs";
import { restoreRuby } from "../../src/restore.mjs";

const src = process.argv[2];
const sibling = (ext) => readFileSync(src.replace(/\.wasm$/, `.${ext}`));
const module = new WebAssembly.Module(readFileSync(src));
const RANDOM = {
  "OpenSSL::Random": 'OpenSSL::Random.random_bytes(16).unpack1("H*")',
  "Cipher#random_iv": 'OpenSSL::Cipher.new("aes-256-gcm").encrypt.random_iv.unpack1("H*")',
  SecureRandom: "SecureRandom.hex(16)",
  "Kernel#rand": "rand(2**64).to_s",
};
// Deterministic values derived from the secret, one per place Rails memoizes it.
const DERIVED = {
  "request env secret": 'Rails.application.env_config["action_dispatch.secret_key_base"]',
  "cookie key": 'Rails.application.env_config["action_dispatch.key_generator"].generate_key("authenticated encrypted cookie", 32).unpack1("H*")',
  "message verifier": 'Rails.application.message_verifier("x").generate("v")',
  "signed id verifier": 'ActiveRecord.message_verifiers["active_record/signed_id"].generate("v")',
  "token verifier": 'ActiveRecord::Base.generated_token_verifier.generate("v")',
};

const restore = (secretKeyBase) => {
  const ruby = restoreRuby(module, { files: treeFromBlob(JSON.parse(sibling("lazyfs.json")), sibling("lazyfs.bin")) });
  if (secretKeyBase) ruby.configure({ secretKeyBase });
  return ruby;
};
const evaluate = (ruby, exprs) => Object.values(exprs).map((rb) => ruby.vm.eval(rb).toString());
let failures = 0;
const check = (name, ok) => {
  failures += !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

const [a, a2, b, bare] = [restore("a".repeat(64)), restore("a".repeat(64)), restore("b".repeat(64)), restore()];
const [randomA, randomA2] = [evaluate(a, RANDOM), evaluate(a2, RANDOM)];
Object.keys(RANDOM).forEach((name, i) => check(`${name} differs between isolates`, randomA[i] !== randomA2[i]));

const [keysA, keysA2, keysB, keysBare] = [a, a2, b, bare].map((ruby) => evaluate(ruby, DERIVED));
Object.keys(DERIVED).forEach((name, i) => {
  check(`${name} agrees for the same secret`, keysA[i] === keysA2[i]);
  check(`${name} changes with the secret`, new Set([keysA[i], keysB[i], keysBare[i]]).size === 3);
});

let refused = false;
try {
  bare.call({ method: "GET", url: "http://localhost/up", headers: {}, body: "" });
} catch {
  refused = true;
}
check("unconfigured isolate refuses requests", refused);
process.exit(failures ? 1 : 0);
