# ActiveRecord on Durable Object SQLite. Design notes: see docs/database.md
require "json"
require "base64"

module DurableSqlite
  class HostError < StandardError; end

  # Synchronous calls into the JS host. The request is written to one virtual file and the reply is
  # produced when the op's file is opened (src/host.mjs), so no JS-object handles live in the Ruby heap
  # and the VM stays snapshot-safe.
  module Host
    DIR = "/__host"

    def self.call(op, payload)
      File.binwrite("#{DIR}/in", payload)
      File.binread("#{DIR}/#{op}")
    end

    def self.query(sql, binds, batch)
      reply = JSON.parse(call("sql", JSON.generate(sql: sql, binds: binds, batch: batch)))
      raise SQLite3::SQLException, reply["error"] if reply["error"]
      reply["rows"].each do |row|
        row.map! { |v| v.is_a?(Hash) ? Base64.decode64(v.fetch("$blob")) : v }
      end
      reply
    end

    # Runs the block inside a host transaction; the block returns true to commit.
    # Must be called from the fiber the host is driving (src/host.mjs `drive`).
    def self.transaction
      Fiber.yield('{"type":"txn_begin"}')
      commit = false
      begin
        commit = yield
      ensure
        Fiber.yield(%({"type":"txn_end","commit":#{commit ? true : false}}))
      end
    end
  end
end

require "durable_sqlite/files"

# Not in an on_load hook: the railtie's own hook establishes the connection first and needs the adapter known.
ActiveRecord::ConnectionAdapters.register(
  "durable_sqlite",
  "ActiveRecord::ConnectionAdapters::DurableSqliteAdapter",
  "active_record/connection_adapters/durable_sqlite_adapter"
)
