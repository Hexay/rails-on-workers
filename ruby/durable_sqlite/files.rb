module DurableSqlite
  # Files as rows of `durable_files`, which `prepareInternalTables` in src/durable_db.mjs creates. See docs/storage.md
  module Files
    BLOB = "#{Host::DIR}/blob"

    class << self
      # `source` is an IO or a path. It is copied piece by piece, so Ruby never holds the whole file.
      def write(key, source)
        # Rails only opens a transaction at its first query, and this write is not one
        ActiveRecord::Base.lease_connection.materialize_transactions
        IO.copy_stream(source, BLOB)
        yield BLOB if block_given? # to check what is about to be stored
        error = call("store_file", key)["error"]
        raise HostError, error if error
      end

      # Returns nil if there is no such file.
      def read(key)
        File.binread(BLOB) if call("load_file", key)["found"]
      end

      # Returns whether there is such a file.
      def copy_to(path, key)
        call("load_file", key)["found"].tap { |found| IO.copy_stream(BLOB, path) if found }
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
