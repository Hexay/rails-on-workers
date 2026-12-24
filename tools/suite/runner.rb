# Runs an app's own Minitest suite inside the wasm Ruby, one test per WorkerBridge unit of work. See tools/suite/run.mjs
$LOAD_PATH.unshift(*Dir.glob("/suite_gems/*/lib"), "/rails/test")
ENV["PARALLEL_WORKERS"] = "1"

module SuiteRunner
  singleton_class.attr_reader :tests

  # What config/environments/test.rb would have set, as far as tests depend on it.
  def self.apply_test_settings
    ActionController::Base.allow_forgery_protection = false
    Rails.application.env_config["action_dispatch.show_exceptions"] = :rescuable
    Rails.logger.level = :fatal
    ActiveRecord::Migration.verbose = false
    ActionMailer::Base.delivery_method = :test if defined?(ActionMailer::Base)
    # nil lets ActiveJob::TestHelper install its own
    ActiveJob::Base._queue_adapter = nil
    # as good as the usual null_store, for rate limits that hold on to this object
    Rails.cache.define_singleton_method(:read_entry) { |*, **| nil }
    apply_test_storage if defined?(ActiveStorage::Engine)
    # lazily, as the system test helper needs a browser driver
    Dir.glob("/rails/test/test_helpers/*.rb") { |path| Object.autoload(File.basename(path, ".rb").camelize, path) }
  end

  # Fixtures name the usual "test" service.
  def self.apply_test_storage
    configurations = Rails.configuration.active_storage.service_configurations
    ActiveStorage::Blob.services = ActiveStorage::Service::Registry.new(configurations.merge("test" => configurations["durable"]))
  end

  def self.load_tests(files)
    WorkerBridge.install_secret("suite" * 20)
    Dir.chdir("/rails")
    files.each { |file| require "/rails/#{file}" }
    # the adapter only has block transactions; without them Rails reloads the fixtures for each test
    ActiveSupport::TestCase.use_transactional_tests = false
    Minitest.seed = 1
    # it would run the diff program
    Minitest::Assertions.diff = nil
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
    virtual = connection.virtual_tables.map(&:first)
    # emptying a search index's own shadow tables would corrupt it
    ordinary = connection.tables.reject { |table| virtual.any? { |name| table == name || table.start_with?("#{name}_") } }
    versions = connection.pool.schema_migration.versions
    @app_versions ||= versions
    (versions - @app_versions).each { |version| connection.pool.schema_migration.delete_version(version) }
    connection.disable_referential_integrity do
      (virtual + ordinary - %w[schema_migrations ar_internal_metadata]).each do |table|
        connection.execute("DELETE FROM #{connection.quote_table_name(table)}")
      end
    end
  end

  def self.report(suite, name, result)
    status = result.skipped? ? "skip" : result.passed? ? "pass" : "fail"
    { suite: suite.name, name: name, status: status, assertions: result.assertions, message: result.failures.map { |f| describe(f) }.join("\n") }
  end

  # As valid UTF-8, because it becomes JSON.
  def self.describe(failure)
    places = Array(failure.backtrace).grep(%r{/rails/|worker_runtime}).first(4)
    ["#{failure.class}: #{failure.message}", *places].map { |line| line.dup.force_encoding("UTF-8").scrub }.join("\n")
  end
end
