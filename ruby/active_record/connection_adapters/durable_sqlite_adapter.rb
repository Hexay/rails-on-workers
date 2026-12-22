# Stand-ins for the sqlite3 gem's constants, which the stock adapter references at load time.
module SQLite3
  class Exception < ::StandardError; end unless const_defined?(:Exception, false)
  class SQLException < Exception; end unless const_defined?(:SQLException, false)
  class BusyException < Exception; end unless const_defined?(:BusyException, false)

  module ForkSafety
    def self.suppress_warnings! = nil
  end

  module Database
    def self.quote(s) = s.gsub("'", "''")
  end

  module Pragmas; end
end

require "active_record/connection_adapters/sqlite3_adapter"

module ActiveRecord
  module ConnectionAdapters
    class DurableSqliteAdapter < SQLite3Adapter
      ADAPTER_NAME = "DurableSQLite"

      class Client
        # rows changed by the last statement, as in the sqlite3 gem
        attr_reader :changes

        def query(sql, binds, batch) = DurableSqlite::Host.query(sql, binds, batch).tap { |reply| @changes = reply["changes"] }
        def closed? = false
        def close = nil
        def rollback = nil
      end

      # The host only offers transactions as a callback, so every real transaction or savepoint AR
      # opens runs inside one host transaction, and AR's BEGIN/COMMIT/ROLLBACK become bookkeeping.
      module HostTransactions
        def within_new_transaction(**options, &block)
          result = error = nil
          DurableSqlite::Host.transaction do
            @connection.push_rollback_frame
            begin
              result = super(**options, &block)
            rescue ::Exception => e # rubocop:disable Lint/RescueException -- re-raised once the host transaction has closed
              error = e
            end
            !@connection.pop_rollback_frame
          end
          raise error if error
          result
        end
      end

      class << self
        def new_client(_config) = Client.new
        def database_exists?(_config) = true
      end

      def initialize(...)
        AbstractAdapter.instance_method(:initialize).bind_call(self, ...)
        @prepared_statements = false
        @memory_database = false
        @previous_read_uncommitted = nil
        @connection_parameters = @config.merge(database: @config[:database].to_s)
        @use_insert_returning = true
        @rollback_frames = []
      end

      def database_exists? = true
      def get_database_version = SQLite3Adapter::Version.new("3.45.1")

      def reset_transaction(**)
        super
        @transaction_manager.extend(HostTransactions)
      end

      def push_rollback_frame = @rollback_frames.push(false)
      def pop_rollback_frame = @rollback_frames.pop

      def begin_db_transaction = nil
      def begin_deferred_transaction(*) = nil
      def begin_isolated_db_transaction(*) = nil
      def commit_db_transaction = nil
      def create_savepoint(*) = nil
      def release_savepoint(*) = nil
      def exec_rollback_db_transaction = mark_rollback
      def exec_rollback_to_savepoint(*) = mark_rollback
      def exec_restart_db_transaction = mark_rollback

      private
        def mark_rollback
          raise DurableSqlite::HostError, "rollback outside a host transaction" if @rollback_frames.empty?
          @rollback_frames[-1] = true
          nil
        end

        def configure_connection = nil

        # Rails rebuilds a table through a temporary copy, but Durable Objects reject temporary tables.
        def move_table(from, to, options = {}, &block) = super(from, to, options.except(:temporary), &block)

        # Rails 8.2 passes one QueryIntent where 8.1 passes the parts of the query.
        if instance_method(:perform_query).arity == 2
          def perform_query(raw_connection, intent)
            run_on_host(raw_connection, intent.processed_sql, intent.type_casted_binds, intent.batch, intent.notification_payload)
          end
        else
          def perform_query(raw_connection, sql, _binds, type_casted_binds, prepare:, notification_payload:, batch: false)
            run_on_host(raw_connection, sql, type_casted_binds, batch, notification_payload)
          end
        end

        def run_on_host(raw_connection, sql, binds, batch, notification_payload)
          reply = raw_connection.query(sql, binds || [], batch)
          verified!
          affected_rows = reply["changes"]
          result =
            if reply["cols"].empty?
              ActiveRecord::Result.empty(affected_rows: affected_rows)
            else
              ActiveRecord::Result.new(reply["cols"], reply["rows"], affected_rows: affected_rows)
            end
          notification_payload[:affected_rows] = affected_rows
          notification_payload[:row_count] = result.length
          result
        end
    end
  end
end
