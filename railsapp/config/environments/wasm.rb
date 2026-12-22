# frozen_string_literal: true

require_relative "production"
require "worker_environment"

Rails.application.configure do
  WorkerEnvironment.apply(config)

  if ENV["DEBUG"] == "1"
    config.consider_all_requests_local = true
    config.action_dispatch.show_exceptions = :none
    config.log_level = :debug
    config.logger = Logger.new($stdout)
  end

  # one stable, cacheable URL per file instead of redirects to an expiring one
  config.active_storage.resolve_model_to_route = :rails_storage_proxy
  # Use a different session cookie name to avoid conflicts
  config.session_store :cookie_store, key: "_local_session"
end
