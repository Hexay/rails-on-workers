require "active_support/cache"
require "durable_sqlite"

module ActiveSupport
  module Cache
    # Rails.cache in the Durable Object's database, so entries and rate limits outlive the isolate.
    # The table is made by `prepareInternalTables` in src/durable_db.mjs. See docs/database.md
    class DurableCacheStore < Store
      MAX_ENTRIES = 5_000
      PRUNE_EVERY = 200
      # a Durable Object row may hold 2 MB, and base64 adds a third
      MAX_PAYLOAD_BYTES = 1_400_000

      def self.supports_cache_versioning? = true

      def increment(name, amount = 1, **options) = modify_value(name, amount, options)
      def decrement(name, amount = 1, **options) = modify_value(name, -amount, options)

      def clear(_options = nil)
        execute("DELETE FROM durable_cache")
        true
      end

      # Drops expired entries, then the oldest ones above MAX_ENTRIES.
      def cleanup(_options = nil)
        execute("DELETE FROM durable_cache WHERE expires_at <= ?", Time.now.to_f)
        execute("DELETE FROM durable_cache WHERE id <= (SELECT id FROM durable_cache ORDER BY id DESC LIMIT 1 OFFSET ?)", MAX_ENTRIES)
      end

      private
        def execute(sql, *binds) = DurableSqlite::Host.query(sql, binds, false)

        def read_entry(key, **)
          encoded = execute("SELECT value FROM durable_cache WHERE key = ?", key)["rows"].dig(0, 0)
          deserialize_entry(encoded.unpack1("m0")) if encoded
        end

        def write_entry(key, entry, unless_exist: false, **options)
          return false if unless_exist && (existing = read_entry(key)) && !existing.expired?
          payload = serialize_entry(entry, **options)
          return false if payload.bytesize > MAX_PAYLOAD_BYTES
          execute(<<~SQL, key, [payload].pack("m0"), entry.expires_at)
            INSERT INTO durable_cache (key, value, expires_at) VALUES (?, ?, ?)
            ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
          SQL
          prune_occasionally
          true
        end

        def delete_entry(key, **)
          execute("DELETE FROM durable_cache WHERE key = ?", key)["changes"] > 0
        end

        # Not a race: nothing else can run in the Durable Object between the read and the write.
        def modify_value(name, amount, options)
          options = merged_options(options)
          key = normalize_key(name, options)
          instrument(:increment, key, amount: amount) do
            entry = read_entry(key)
            entry = nil if entry&.expired? || entry&.mismatched?(normalize_version(name, options))
            next (write(name, amount, options) && amount) unless entry
            total = entry.value.to_i + amount
            # keeps the original expiry, so that a rate limit window ends
            write_entry(key, Entry.new(total, expires_at: entry.expires_at, version: entry.version), **options)
            total
          end
        end

        def prune_occasionally
          @writes = @writes.to_i + 1
          cleanup if (@writes % PRUNE_EVERY).zero?
        end
    end
  end
end
