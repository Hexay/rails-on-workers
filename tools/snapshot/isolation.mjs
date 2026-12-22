// Check that isolates restored from one snapshot share neither random sequences nor the build-time secret.
// usage: node tools/snapshot/isolation.mjs snapshot.wasm
import { loadSnapshot } from "./load.mjs";

const snapshot = loadSnapshot(process.argv[2]);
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
  "signed global id verifier": 'SignedGlobalID.verifier.generate("v")',
  "stored file verifier": 'ActiveStorage.verifier.generate("v")',
  "stored file id verifier": 'ActiveStorage::Blob.signed_id_verifier.generate("v")',
  "turbo stream verifier": 'Turbo.signed_stream_verifier.generate("v")',
};

const restore = (secretKeyBase) => {
  const ruby = snapshot.restore();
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

for (const hash of ["SHA1", "SHA256"]) {
  const args = `"p\\xFFw".b, salt: "s\\x00t".b, iterations: 1000, length: 64, hash: OpenSSL::Digest.new("${hash}")`;
  const [host, openssl] = [`OpenSSL::KDF.pbkdf2_hmac(${args})`, `OpenSSL::KDF.method(:pbkdf2_hmac).super_method.call(${args})`]
    .map((rb) => a.vm.eval(`${rb}.unpack1("H*")`).toString());
  check(`host ${hash} key derivation matches OpenSSL`, host === openssl && host.length === 128);
}

let refused = false;
try {
  bare.call({ method: "GET", url: "http://localhost/up", headers: {} });
} catch {
  refused = true;
}
check("unconfigured isolate refuses requests", refused);
process.exit(failures ? 1 : 0);
