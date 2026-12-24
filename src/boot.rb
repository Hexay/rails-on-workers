# Runs once at build time; the resulting VM state is what the Worker starts from. see tools/snapshot/build.mjs
ENV["RAILS_ENV"] ||= "wasm"
# the scheme names the adapter, so apps need no database.yml entry
ENV["DATABASE_URL"] ||= "durable-sqlite:/main"
require "/bundle/setup"
$LOAD_PATH.unshift("/worker_runtime")
require "wasmify/rails/shim"
require "no_network"
require "stdlib_gaps"
require "rails"
require "lazy_prism"
LazyPrism.install
require "active_record"
require "durable_sqlite"
require "placeholder_keys"
PlaceholderKeys.record
require "/rails/config/environment"
require "json"
require "host_kdf"
require "durable_cable"
require "durable_storage"
require "snapshot_warmup"
DurableStorage.install

# it waits on a thread; Turbo::ImmediateDebouncer does the same as this but only exists in newer versions
if defined?(Turbo)
  Turbo::Debouncer.class_eval do
    def debounce = yield
    def wait = nil
  end
end

# RubyGems' `require` activates default gems from their spec files, which the Worker does not have.
# Without this table it searches $LOAD_PATH, which already contains every gem.
Gem.instance_variable_get(:@path_to_default_spec_map).clear

# Entry points the JS host drives (src/host.mjs `drive`): start a unit of work in a fiber, then resume it
# until it reports {"type":"done"}. Each call leaves one JSON message in /__host/message.
module WorkerBridge
  def self.start_request
    raise "WorkerBridge.configure has not run in this isolate" unless @configured
    start { { response: serve(JSON.parse(File.binread("/__host/request"))) } }
  end

  def self.start_migrate = start { migrate }

  def self.start_job
    start do
      ActiveJob::Base.execute(JSON.parse(File.binread("/__host/request")))
      nil
    end
  end

  def self.start_cable
    start { { cable: DurableCable.handle(JSON.parse(File.binread("/__host/request"))) } }
  end

  # The default migrations path is relative to the working directory, which is "/" here.
  def self.migrate
    ActiveRecord::MigrationContext.new(Rails.root.join("db/migrate").to_s).migrate
    # migrations may use the app's models, which then remember columns that later ones change; no restart follows here
    ActiveRecord::Base.schema_cache.clear!
    ActiveRecord::Base.descendants.reject(&:abstract_class?).each(&:reset_column_information)
    nil
  end

  # One fiber is reused for all work: each new one costs a 24 KiB buffer until the next GC.
  # A unit of work that never finished leaves its fiber suspended mid-call, so that fiber is abandoned.
  def self.start(&work)
    @fiber = Fiber.new { |job| run_jobs(job) } if @busy || !@fiber&.alive?
    @busy = true
    reply @fiber.resume(work)
  end

  def self.run_jobs(job)
    loop do
      message = begin
        JSON.generate({ type: "done" }.merge(job.call || {}))
      ensure
        $stdout.flush # Ruby buffers the log, and the buffer would become part of the snapshot
      end
      @busy = false
      job = Fiber.yield(message)
    end
  end

  def self.resume = reply(@fiber.resume)

  # gotcha: a value returned to JavaScript stays alive until V8 collects its handle, so return only nil.
  def self.reply(message)
    File.binwrite("/__host/message", message)
    nil
  end

  # req: {method, url, headers: {..}}
  def self.rack_env(req, input: "")
    opts = { method: req["method"], input: input }
    req["headers"].each do |k, v|
      key = k.upcase.tr("-", "_")
      key = "HTTP_#{key}" unless %w[CONTENT_TYPE CONTENT_LENGTH].include?(key)
      opts[key] = v
    end
    # Cloudflare always sets this header itself, so a client cannot forge it
    opts["REMOTE_ADDR"] = req["headers"]["cf-connecting-ip"] || "127.0.0.1"
    opts["rack.multipart.tempfile_factory"] = DurableStorage::UploadFile::FACTORY
    Rack::MockRequest.env_for(req["url"], opts)
  end

  # Returns {status, headers}. Bodies travel as raw bytes in host files.
  def self.serve(req)
    DurableStorage::RequestBody.open("/__host/request_body", "rb") do |input|
      status, headers, body = Rails.application.call(rack_env(req, input: input))
      size = input.size
      File.open("/__host/response_body", "wb") { |out| body.each { |chunk| size += out.write(chunk) } }
      body.close if body.respond_to?(:close)
      collect_bulk(size)
      { status: status, headers: headers.to_a }
    end
  ensure
    DurableStorage::UploadFile.remove_all
  end

  BULK_BYTES = 2**20

  # Ruby counts objects more than bytes, so a few large files would grow the memory, which never shrinks, before a GC.
  def self.collect_bulk(size)
    @bulk = @bulk.to_i + size if size > BULK_BYTES / 8
    return if @bulk.to_i < BULK_BYTES
    GC.start(full_mark: false)
    @bulk = 0
  end

  # Replace the state every isolate would otherwise share: random generators and the application secret.
  def self.configure
    secret = JSON.parse(File.binread("/__host/request")).fetch("secret_key_base")
    raise ArgumentError, "secret_key_base must be at least 64 characters" if secret.length < 64
    Random.srand
    OpenSSL::Random.seed(Random.urandom(64))
    install_secret(secret)
    @configured = true
  end

  # gotcha: Rails memoizes values derived from the secret during boot; each one must be dropped here.
  def self.install_secret(secret)
    app = Rails.application
    app.config.secret_key_base = secret
    app.instance_variable_set(:@app_env_config, nil)
    app.instance_variable_get(:@key_generators).clear
    app.message_verifiers.instance_variable_get(:@codecs).clear
    ActiveRecord::Base.generated_token_verifier = app.message_verifier("active_record/token_for")
    install_gem_secrets(app)
    @secret_hooks.each(&:call)
  end

  @secret_hooks = []
  # For an app that keeps a key derived from the secret; the block has to drop it.
  def self.on_secret(&hook) = @secret_hooks << hook

  def self.install_gem_secrets(app)
    global_ids = GlobalID::Verifier.new(app.key_generator.generate_key("signed_global_ids"))
    SignedGlobalID.verifier = app.config.global_id.verifier = global_ids
    if defined?(ActiveStorage::Engine)
      ActiveStorage.verifier = app.message_verifier("ActiveStorage")
      ActiveStorage::Blob.instance_variable_set(:@signed_id_verifier, nil)
    end
    return unless defined?(Turbo)
    Turbo.instance_variable_set(:@signed_stream_verifier, nil)
    Turbo.signed_stream_verifier_key = app.key_generator.generate_key("turbo/signed_stream_verifier_key")
  end
end

app_settings = Rails.root.join("config/worker.rb")
load app_settings.to_s if app_settings.exist?
