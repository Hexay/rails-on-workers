# frozen_string_literal: true

require_relative "production"

Rails.application.configure do
  config.enable_reloading = false

  config.assume_ssl = false
  config.force_ssl  = false

  # FIXME: Tags are not being reset right now
  config.log_tags = []

  if ENV["DEBUG"] == "1"
    config.consider_all_requests_local = true
    config.action_dispatch.show_exceptions = :none
    config.log_level = :debug
    config.logger = Logger.new($stdout)
  end

  config.cache_store = :durable_cache_store

  if config.respond_to?(:active_job)
    require "durable_alarm_adapter"
    config.active_job.queue_adapter = :durable_alarm
  end

  if config.respond_to?(:action_cable)
    config.action_cable.cable = { "adapter" => "durable" }
    # sockets are accepted in src/cable.mjs; Rails' own endpoint would start threads
    config.action_cable.mount_path = nil
  end

  if config.respond_to?(:action_mailer)
    config.action_mailer.delivery_method = :null
  end

  if config.respond_to?(:active_storage)
    config.active_storage.service = :durable
    # one stable, cacheable URL per file instead of redirects to an expiring one
    config.active_storage.resolve_model_to_route = :rails_storage_proxy
    # these run native programs
    config.active_storage.variant_processor = :disabled
    config.active_storage.analyzers = []
    config.active_storage.previewers = []
  end

  # Build-time placeholder; the Worker's SECRET_KEY_BASE replaces it before the first request.
  config.secret_key_base = "snapshot-placeholder"
  # Use a different session cookie name to avoid conflicts
  config.session_store :cookie_store, key: "_local_session"
end
