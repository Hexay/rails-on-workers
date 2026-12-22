require "active_storage/service/disk_service"
require "durable_sqlite"

module ActiveStorage
  # Files as rows of the Durable Object's database, so nothing else has to be enabled. See docs/storage.md
  # The table is made by `prepareInternalTables` in src/durable_db.mjs. A disk service because that gives it signed
  # URLs to ActiveStorage::DiskController, where apps put their access checks; DurableStorage::FileServer answers them.
  class Service::DurableService < Service::DiskService
    BLOB = "#{DurableSqlite::Host::DIR}/blob"

    def initialize(public: false, **) = super(root: "/", public: public)

    def upload(key, io, checksum: nil, **)
      instrument :upload, key: key, checksum: checksum do
        data = io.read
        raise IntegrityError if checksum && OpenSSL::Digest::MD5.base64digest(data) != checksum
        # Rails only opens a transaction at its first query, and this write is not one
        ActiveRecord::Base.lease_connection.materialize_transactions
        File.binwrite(BLOB, data)
        error = host_file("store_file", key)["error"]
        raise DurableSqlite::HostError, error if error
        # one request may store many files, such as an app's sample content
        WorkerBridge.collect_bulk(data.bytesize)
      end
    end

    # The whole file is one chunk: it has to fit in memory anyway.
    def download(key)
      data = instrument(:download, key: key) { read(key) }
      block_given? ? yield(data) : data
    end

    def download_chunk(key, range)
      instrument(:download_chunk, key: key, range: range) { read(key).byteslice(range) }
    end

    def compose(source_keys, destination_key, **)
      upload(destination_key, StringIO.new(source_keys.map { |key| read(key) }.join))
    end

    def delete(key)
      instrument(:delete, key: key) { execute("DELETE FROM durable_files WHERE key = ?", key) }
    end

    def delete_prefixed(prefix)
      instrument :delete_prefixed, prefix: prefix do
        execute("DELETE FROM durable_files WHERE key >= ? AND key < ?", prefix, "#{prefix}\u{10FFFF}")
      end
    end

    def exist?(key)
      instrument :exist, key: key do |payload|
        payload[:exist] = execute("SELECT 1 FROM durable_files WHERE key = ?", key)["rows"].any?
      end
    end

    # There are no paths; DiskController passes this on to DurableStorage::FileServer#serve_file.
    def path_for(key) = key

    private
      def execute(sql, *binds) = DurableSqlite::Host.query(sql, binds, false)

      def host_file(op, key) = JSON.parse(DurableSqlite::Host.call(op, key))

      def read(key)
        raise FileNotFoundError unless host_file("load_file", key)["found"]
        File.binread(BLOB)
      end
  end
end
