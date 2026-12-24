# What every app needs to run in a Worker; call it from config/environments/wasm.rb.
module WorkerEnvironment
  # Replaced by the Worker's SECRET_KEY_BASE before the first request, see WorkerBridge.install_secret.
  PLACEHOLDER_SECRET = "snapshot-placeholder"

  def self.apply(config)
    config.enable_reloading = false
    config.eager_load = true
    # it would parse every time zone into the snapshot; they ship as files and load on first use
    config.before_eager_load { |app| app.config.eager_load_namespaces.delete(TZInfo) }
    # Cloudflare terminates TLS, and the request URL already has the right scheme
    config.assume_ssl = false
    config.force_ssl = false
    config.secret_key_base = PLACEHOLDER_SECRET
    config.cache_store = :durable_cache_store
    # error reports include it, and Rails 8.2 would run git to find it
    config.revision = nil if config.respond_to?(:revision=) && !File.exist?("/rails/REVISION")

    apply_jobs(config) if config.respond_to?(:active_job)
    apply_cable(config) if config.respond_to?(:action_cable)
    apply_mail(config) if config.respond_to?(:action_mailer)
    apply_storage(config) if config.respond_to?(:active_storage)
  end

  # Nothing can be sent, so nothing is written either: that would load the mail gem's large parsers.
  def self.apply_mail(config)
    config.action_mailer.delivery_method = :null
    config.before_eager_load { |app| app.config.eager_load_namespaces.delete(ActionMailer) }
    config.after_initialize { ActionMailer::MessageDelivery.prepend(UnsentMail) }
  end

  module UnsentMail
    %i[deliver_now deliver_now! deliver_later deliver_later!].each do |name|
      define_method(name) { |*args| super(*args) unless @mailer_class.delivery_method == :null }
    end
  end

  def self.apply_jobs(config)
    require "durable_alarm_adapter"
    config.active_job.queue_adapter = :durable_alarm
  end

  # sockets are accepted in src/cable.mjs; Rails' own endpoint would start threads
  def self.apply_cable(config)
    config.action_cable.cable = { "adapter" => "durable" }
    config.action_cable.mount_path = nil
    config.assets.paths << "/worker_runtime/javascript" if config.respond_to?(:assets)
    config.after_initialize { |app| apply_cable_client(app.importmap) if app.respond_to?(:importmap) }
  end

  # Loads the app's own entry point, then changes how its cable client pings.
  def self.apply_cable_client(importmap)
    entry = importmap.packages["application"]
    return unless entry && importmap.packages.key?("@hotwired/turbo-rails")
    importmap.pin "durable_cable/application", to: entry.path
    importmap.pin "application", to: "durable_cable.js"
  end

  def self.apply_storage(config)
    config.active_storage.service = :durable
    config.active_storage.service_configurations = { "durable" => { "service" => "Durable", "public" => true } }
    # these run native programs, so images are served as uploaded
    config.active_storage.variant_processor = :disabled
    config.active_storage.variable_content_types = []
    config.active_storage.analyzers = []
    config.active_storage.previewers = []
  end
end
