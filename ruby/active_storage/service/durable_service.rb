require "active_storage/service/disk_service"
require "durable_sqlite"

module ActiveStorage
  # Files as rows of the Durable Object's database, so nothing else has to be enabled. See docs/storage.md
  # A disk service because that gives it signed URLs to ActiveStorage::DiskController, where apps put their access checks;
  # DurableStorage::FileServer answers them.
  class Service::DurableService < Service::DiskService
    FILES = DurableSqlite::Files

    def initialize(public: false, **) = super(root: "/", public: public)

    def upload(key, io, checksum: nil, **)
      instrument :upload, key: key, checksum: checksum do
        FILES.write(key, io) do |copy|
          raise IntegrityError if checksum && OpenSSL::Digest::MD5.file(copy).base64digest != checksum
        end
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
      instrument(:delete, key: key) { FILES.delete(key) }
    end

    def delete_prefixed(prefix)
      instrument(:delete_prefixed, prefix: prefix) { FILES.delete_prefixed(prefix) }
    end

    def exist?(key)
      instrument(:exist, key: key) { |payload| payload[:exist] = FILES.exist?(key) }
    end

    # There are no paths; DiskController passes this on to DurableStorage::FileServer#serve_file.
    def path_for(key) = key

    private
      def read(key) = FILES.read(key) || raise(FileNotFoundError)
  end
end
