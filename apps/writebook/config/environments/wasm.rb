require_relative "production"
require "worker_environment"

Rails.application.configure { WorkerEnvironment.apply(config) }
