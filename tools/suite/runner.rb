# Runs an app's own Minitest suite inside the wasm Ruby, one test per WorkerBridge unit of work. See tools/suite/run.mjs
$LOAD_PATH.unshift("/suite_gems/mocha/lib", "/suite_gems/ruby2_keywords/lib", "/rails/test")
ENV["PARALLEL_WORKERS"] = "1"

module SuiteRunner
  singleton_class.attr_reader :tests

  # What config/environments/test.rb would have set, as far as tests depend on it.
  def self.apply_test_settings
    ActionController::Base.allow_forgery_protection = false
    Rails.application.env_config["action_dispatch.show_exceptions"] = :rescuable
    Rails.logger.level = :fatal
    ActiveRecord::Migration.verbose = false
  end

  def self.load_tests(files)
    WorkerBridge.install_secret("suite" * 20)
    apply_test_settings
    files.each { |file| require "/rails/#{file}" }
    # the adapter only has block transactions; without them Rails reloads the fixtures for each test
    ActiveSupport::TestCase.use_transactional_tests = false
    @tests = Minitest::Runnable.runnables.flat_map do |suite|
      suite.runnable_methods.sort.map { |name| [suite, name] }
    end
    @tests.size
  end

  def self.start_test(index)
    suite, name = @tests.fetch(index)
    WorkerBridge.start do
      empty_tables
      ActiveRecord::FixtureSet.reset_cache
      Rails.cache.clear
      report suite, name, suite.new(name).run
    end
  end

  # Includes tables without fixtures, which would otherwise carry over to the next test.
  def self.empty_tables
    connection = ActiveRecord::Base.lease_connection
    connection.disable_referential_integrity do
      (connection.tables - %w[schema_migrations ar_internal_metadata]).each { |table| connection.execute("DELETE FROM #{connection.quote_table_name(table)}") }
      connection.virtual_tables.each_key { |table| connection.execute("DELETE FROM #{connection.quote_table_name(table)}") }
    end
  end

  def self.report(suite, name, result)
    status = result.skipped? ? "skip" : result.passed? ? "pass" : "fail"
    { suite: suite.name, name: name, status: status, assertions: result.assertions,
      message: result.failures.map { |f| "#{f.class}: #{f.message}\n#{Array(f.backtrace).grep(%r{/rails/|worker_runtime}).first(4).join("\n")}" }.join("\n") }
  end
end
