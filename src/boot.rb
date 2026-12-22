# Runs once at build time; the resulting VM state is what the Worker starts from. see tools/snapshot/build.mjs
ENV["RAILS_ENV"] ||= "wasm"
$LOAD_PATH.unshift("/worker_runtime")
require "/rails/config/environment"
require "json"
require "host_kdf"
require "durable_cable"
require "durable_storage"
DurableStorage.install

# the default one waits on a thread
Turbo::ThreadDebouncer.debouncer_class = Turbo::ImmediateDebouncer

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
      message = JSON.generate({ type: "done" }.merge(job.call || {}))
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
    opts["rack.multipart.tempfile_factory"] = DurableStorage::MemoryFile::FACTORY
    Rack::MockRequest.env_for(req["url"], opts)
  end

  # Returns {status, headers}. Bodies travel as raw bytes in host files.
  def self.serve(req)
    input = File.binread("/__host/request_body")
    status, headers, body = Rails.application.call(rack_env(req, input: input))
    size = input.bytesize
    File.open("/__host/response_body", "wb") { |out| body.each { |chunk| size += out.write(chunk) } }
    body.close if body.respond_to?(:close)
    collect_bulk(size)
    { status: status, headers: headers.to_a }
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
  end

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

# The Worker has almost no gem files on disk, so code paths are exercised now and frozen into the snapshot.
module SnapshotWarmup
  FRAMEWORKS = /\A(Rack|Rails|Action[A-Z]\w+|Active[A-Z]\w+|AbstractController|Arel|Mime|I18n|TZInfo|Propshaft)(::|\z)/
  PATHS = %w[/up /__warmup_missing / /echo?a=1 /posts /posts/0 /session/new /registration/new].freeze

  def self.start
    WorkerBridge.start do
      WorkerBridge.migrate
      # before any page renders, so that the asset resolver finds the manifest; see tools/snapshot/publicdir.mjs
      Rails.application.assets.processor.process
      Rails.application.eager_load!
      resolve_autoloads
      exercise_models
      PATHS.each { |path| WorkerBridge.serve("method" => "GET", "url" => "http://localhost#{path}", "headers" => {}) }
      exercise_cable
      exercise_storage
      nil
    end
  end

  def self.exercise_storage
    form = "--x\r\nContent-Disposition: form-data; name=\"f\"; filename=\"a.gif\"\r\nContent-Type: image/gif\r\n\r\nGIF89a\r\n--x--\r\n"
    headers = { "content-type" => "multipart/form-data; boundary=x", "content-length" => form.bytesize.to_s }
    env = WorkerBridge.rack_env({ "method" => "POST", "url" => "http://localhost/", "headers" => headers }, input: form)
    upload = ActionDispatch::Request.new(env).POST.fetch("f")
    blob = ActiveStorage::Blob.create_and_upload!(io: upload.open, filename: upload.original_filename)
    path = Rails.application.routes.url_helpers.rails_storage_proxy_path(blob, only_path: true)
    status = WorkerBridge.serve("method" => "GET", "url" => "http://localhost#{path}", "headers" => {})[:status]
    raise "storage warm-up got #{status}" unless status == 200
    blob.purge
  end

  def self.exercise_cable
    request = { "method" => "GET", "url" => "http://localhost/cable", "headers" => { "origin" => "http://localhost", "host" => "localhost" } }
    identifier = JSON.generate(channel: "Turbo::StreamsChannel", signed_stream_name: Turbo::StreamsChannel.signed_stream_name("warmup"))
    subscribe = JSON.generate(command: "subscribe", identifier: identifier)
    DurableCable.handle("event" => "open", "request" => request, "subscriptions" => {})
    state = DurableCable.handle("event" => "message", "request" => request, "subscriptions" => {}, "data" => subscribe)[:subscriptions]
    raise "cable warm-up did not subscribe" unless state == { identifier => ["warmup"] }
    Turbo::StreamsChannel.broadcast_append_to("warmup", target: "x", html: "x")
    DurableCable.handle("event" => "close", "request" => request, "subscriptions" => state)
  end

  # Fire every registered framework `autoload` now; loading can register more, so repeat until none are left.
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

  # Write paths can't be warmed over HTTP (CSRF), so drive each model through its lifecycle and undo it.
  def self.exercise_models
    ApplicationRecord.descendants.each do |model|
      model.transaction do
        model.new.save
        model.first
        model.count
        raise ActiveRecord::Rollback
      end
    end
  end
end
