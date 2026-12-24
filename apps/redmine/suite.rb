# Loaded before Redmine's own tests, see tools/suite/run.mjs.

# their helper requires this gem, which the Gemfile leaves out
$LOADED_FEATURES.push("net/ldap.rb")

# from its config/environments/test.rb
Rails.application.config.redmine_verify_sessions = false
Rails.application.env_config["action_dispatch.show_exceptions"] = :all
ActiveJob::Base.queue_adapter = :inline
ActionMailer::Base.perform_deliveries = true
