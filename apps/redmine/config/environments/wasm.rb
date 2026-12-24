ENV["RAILS_LOG_TO_STDOUT"] = "1"
require_relative "production"
require "worker_environment"
require_relative "../load_on_demand"

Rails.application.configure do
  WorkerEnvironment.apply(config)
  # the snapshot build compiles them
  config.assets.redmine_detect_update = false
  LoadOnDemand.apply(config, Rails.autoloaders.main)
end
