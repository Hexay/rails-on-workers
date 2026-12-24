# The Worker has almost no gem files on disk, so code paths are exercised now and frozen into the snapshot.
module SnapshotWarmup
  FRAMEWORKS = /\A(Rack|Rails|Action[A-Z]\w+|Active[A-Z]\w+|AbstractController|Arel|Mime|I18n|TZInfo|Propshaft)(::|\z)/
  PATHS = %w[/up /__warmup_missing].freeze

  # Both are for an app's config/worker.rb to set: its own pages to visit, and files of gems to ship besides Ruby code.
  singleton_class.attr_accessor :paths, :gem_files
  self.paths = []
  self.gem_files = []

  # Runs in a VM of its own, see tools/snapshot/build.mjs. The next one finds the manifest in public/.
  def self.start_asset_compilation
    WorkerBridge.start { Rails.application.assets.processor.process && nil }
  end

  def self.start
    WorkerBridge.start do
      Rails.application.eager_load!
      resolve_autoloads
      exercise_models
      (PATHS + paths).each { |path| visit(path) }
      exercise_cable if defined?(Turbo) && defined?(ActionCable::Engine)
      exercise_storage if defined?(ActiveStorage::Engine)
      nil
    end
  end

  def self.start_secret_check
    WorkerBridge.start do
      PlaceholderKeys.assert_none_survive { WorkerBridge.install_secret("replaced to find leftovers") }
    end
  end

  # A page that fails would otherwise only show up as a slow or broken first request in production.
  def self.visit(path)
    status = WorkerBridge.serve("method" => "GET", "url" => "http://localhost#{path}", "headers" => {})[:status]
    raise "warm-up of #{path} got #{status}" if status >= 500
  end

  def self.exercise_storage
    form = "--x\r\nContent-Disposition: form-data; name=\"f\"; filename=\"a.gif\"\r\nContent-Type: image/gif\r\n\r\nGIF89a\r\n--x--\r\n"
    headers = { "content-type" => "multipart/form-data; boundary=x", "content-length" => form.bytesize.to_s }
    env = WorkerBridge.rack_env({ "method" => "POST", "url" => "http://localhost/", "headers" => headers }, input: form)
    upload = ActionDispatch::Request.new(env).POST.fetch("f")
    blob = ActiveStorage::Blob.create_and_upload!(io: upload.open, filename: upload.original_filename)
    # an app may refuse these; that they answer properly is checked in tools/snapshot/storagecheck.mjs
    visit(Rails.application.routes.url_helpers.rails_storage_proxy_path(blob, only_path: true))
    visit(ActiveStorage::Current.set(url_options: { only_path: true }) { blob.url })
    blob.purge
  end

  def self.exercise_cable
    cable = ActionCable.server.config
    # the app's own connection may turn away visitors who are not signed in
    app_connection, cable.connection_class = cable.connection_class, -> { ActionCable::Connection::Base }
    request = { "method" => "GET", "url" => "http://localhost/cable", "headers" => { "origin" => "http://localhost", "host" => "localhost" } }
    identifier = JSON.generate(channel: "Turbo::StreamsChannel", signed_stream_name: Turbo::StreamsChannel.signed_stream_name("warmup"))
    subscribe = JSON.generate(command: "subscribe", identifier: identifier)
    DurableCable.handle("event" => "open", "request" => request, "subscriptions" => {})
    state = DurableCable.handle("event" => "message", "request" => request, "subscriptions" => {}, "data" => subscribe)[:subscriptions]
    raise "cable warm-up did not subscribe" unless state == { identifier => ["warmup"] }
    Turbo::StreamsChannel.broadcast_append_to("warmup", target: "x", html: "x")
    DurableCable.handle("event" => "close", "request" => request, "subscriptions" => state)
  ensure
    cable.connection_class = app_connection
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

  # A model's callbacks may assume attributes that a blank record lacks.
  def self.try_blank_save(model)
    model.new.save
  rescue StandardError
    nil
  end

  # Write paths can't be warmed over HTTP (CSRF), so drive each model through its lifecycle and undo it.
  def self.exercise_models
    ApplicationRecord.descendants.each do |model|
      model.transaction do
        try_blank_save(model)
        model.first
        model.count
        raise ActiveRecord::Rollback
      end
    end
  end
end
