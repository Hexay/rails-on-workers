module DurableSqlite
  # Files as rows of `durable_files`, which `prepareInternalTables` in src/durable_db.mjs creates. See docs/storage.md
  module Files
    BLOB = "#{Host::DIR}/blob"

    class << self
      def write(key, data)
        # Rails only opens a transaction at its first query, and this write is not one
        ActiveRecord::Base.lease_connection.materialize_transactions
        File.binwrite(BLOB, data)
        error = call("store_file", key)["error"]
        raise HostError, error if error
        # one request may store many files, such as an app's sample content
        WorkerBridge.collect_bulk(data.bytesize)
      end

      # Returns nil if there is no such file.
      def read(key)
        File.binread(BLOB) if call("load_file", key)["found"]
      end

      def delete(key) = execute("DELETE FROM durable_files WHERE key = ?", key)

      def delete_prefixed(prefix)
        execute("DELETE FROM durable_files WHERE key >= ? AND key < ?", prefix, "#{prefix}\u{10FFFF}")
      end

      def exist?(key) = execute("SELECT 1 FROM durable_files WHERE key = ?", key)["rows"].any?

      private
        def execute(sql, *binds) = Host.query(sql, binds, false)
        def call(op, key) = JSON.parse(Host.call(op, key))
    end
  end
end
