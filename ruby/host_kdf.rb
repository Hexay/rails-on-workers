require "openssl"
require "base64"
require "json"
require "durable_sqlite"

# Rails derives its cookie and token keys with PBKDF2 on the first request, thousands of hash rounds that
# are slow in wasm. The host's native implementation (src/host.mjs) returns the same bytes.
module HostKdf
  # Workers refuses more than this
  MAX_ITERATIONS = 100_000

  def pbkdf2_hmac(pass, salt:, iterations:, length:, hash:)
    return super if iterations > MAX_ITERATIONS
    payload = {
      pass: Base64.strict_encode64(pass), salt: Base64.strict_encode64(salt),
      iterations: iterations, length: length, hash: hash.is_a?(String) ? hash : hash.name
    }
    [DurableSqlite::Host.call("pbkdf2", JSON.generate(payload))].pack("H*")
  end
end

OpenSSL::KDF.singleton_class.prepend(HostKdf)
