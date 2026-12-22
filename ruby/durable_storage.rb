require "stringio"

# Makes uploads and file responses work without a disk or threads. See docs/storage.md
module DurableStorage
  # Stands in for the Tempfile that Rack stores an uploaded file in.
  class MemoryFile < StringIO
    FACTORY = ->(_filename, _content_type) { new("".b) }

    def open = tap(&:rewind)
    def path = nil
    def close!(*) = truncate(0)
  end

  # Same as what Rails does for controller tests: stream into an unbounded queue on the current thread.
  module ThreadlessLive
    private
      def new_controller_thread = yield
      def clean_up_thread_locals(*) = nil
  end

  # Anyone may call this endpoint in Rails, and each call stores a row.
  module NoDirectUploads
    def create = head(:not_found)
  end

  # Answers DiskController's requests from the storage service instead of a path. Like Rack::Files, but a request
  # for several ranges gets the whole file.
  module FileServer
    private
      def serve_file(key, content_type:, disposition:)
        data = ActiveStorage::Blob.service.download(key)
        ranges = Rack::Utils.get_byte_ranges(request.get_header("HTTP_RANGE"), data.bytesize)
        response.headers["Accept-Ranges"] = "bytes"
        response.headers["Content-Type"] = content_type || ActiveStorage.binary_content_type
        response.headers["Content-Disposition"] = disposition || "attachment"
        return send_range(data, ranges.first) if ranges&.one?
        return refuse_range(data) if ranges&.empty?
        self.response_body = data
      rescue ActiveStorage::FileNotFoundError
        head :not_found
      end

      def send_range(data, range)
        self.status = 206
        response.headers["Content-Range"] = "bytes #{range.begin}-#{range.end}/#{data.bytesize}"
        self.response_body = data.byteslice(range)
      end

      def refuse_range(data)
        response.headers["Content-Range"] = "bytes */#{data.bytesize}"
        head :range_not_satisfiable
      end
  end

  def self.install
    ActionController::Live.prepend(ThreadlessLive)
    ActionController::Live::Buffer.queue_size = nil
    return unless defined?(ActiveStorage::Engine)
    ActiveStorage::DirectUploadsController.prepend(NoDirectUploads)
    ActiveStorage::DiskController.prepend(FileServer)
  end
end
