# Runs once at build time; the resulting VM state is what the Worker starts from. see tools/snapshot/build.mjs
ENV["RAILS_ENV"] ||= "wasm"
require "/rails/config/environment"
require "json"
require "base64"

module WorkerBridge
  # request_json: {method, url, headers: {..}, body: base64}; returns JSON {status, headers, body: base64}
  def self.call(request_json)
    reseed unless @reseeded
    req = JSON.parse(request_json)
    opts = { method: req["method"], input: Base64.decode64(req["body"]) }
    req["headers"].each do |k, v|
      key = k.upcase.tr("-", "_")
      key = "HTTP_#{key}" unless %w[CONTENT_TYPE CONTENT_LENGTH].include?(key)
      opts[key] = v
    end
    status, headers, body = Rails.application.call(Rack::MockRequest.env_for(req["url"], opts))
    out = +""
    body.each { |chunk| out << chunk }
    body.close if body.respond_to?(:close)
    JSON.generate(status: status, headers: headers.to_a, body: Base64.strict_encode64(out))
  end

  # The PRNG state is frozen into the snapshot, so every isolate would otherwise produce the same sequence.
  def self.reseed
    Random.srand
    @reseeded = true
  end

  def self.snapshot_ready! = @reseeded = false
end

Rails.application.eager_load!

module SnapshotWarmup
  # Fire every registered `autoload` now; loading can register more, so repeat until none are left.
  FRAMEWORKS = /\A(Rack|Rails|Action[A-Z]\w+|Active[A-Z]\w+|AbstractController|Arel|Mime|I18n|TZInfo|Propshaft)(::|\z)/

  def self.resolve_autoloads
    tried = {}
    loop do
      pending = ObjectSpace.each_object(Module).flat_map do |mod|
        next [] unless mod.name&.match?(FRAMEWORKS)
        mod.constants(false).filter_map { |c| [mod, c] if mod.autoload?(c) && !tried[[mod, c]] }
      rescue StandardError
        []
      end
      break if pending.empty?
      pending.each do |mod, c|
        tried[[mod, c]] = true
        mod.const_get(c)
      rescue Exception # rubocop:disable Lint/RescueException -- optional integrations raise LoadError or even exit
        nil
      end
    end
  end
end
SnapshotWarmup.resolve_autoloads

# The Worker has no gem files on disk, so every lazy `require` on a request path must fire before the snapshot.
%w[/up /__warmup_missing / /echo?a=1].each do |path|
  WorkerBridge.call(JSON.generate(method: "GET", url: "http://localhost#{path}", headers: {}, body: ""))
end
WorkerBridge.snapshot_ready!
GC.start
