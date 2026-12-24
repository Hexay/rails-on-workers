require "fileutils"
require "securerandom"

# Makes uploads and file responses work without a disk or threads. See docs/storage.md
module DurableStorage
  # Stands in for the Tempfile that Rack stores an uploaded file in. Files in /tmp are in JavaScript's memory, which
  # shrinks again when they are gone; Ruby's never does.
  class UploadFile < File
    DIR = "/tmp/uploads"
    FACTORY = ->(_filename, _content_type) { create }
    @open = []

    def self.create(data = "")
      FileUtils.mkdir_p(DIR)
      new("#{DIR}/#{SecureRandom.hex(8)}", "w+b").tap do |file|
        @open << file
        file.write(data)
        file.rewind
      end
    end

    # After each request; its files would otherwise stay until Ruby happens to collect them.
    def self.remove_all
      return if @open.empty?
      @open.each(&:close).clear
      FileUtils.rm_rf(DIR)
    end

    def open = tap(&:rewind)
    def close(_unlink = false) = super()
    def close!(*) = close
    alias unlink close!
  end

  class RequestBody < File
    # Ruby allocates all of `length` first, and Rack asks for as much as it would accept.
    def read(length = nil, *buffer) = super(length && length.clamp(0, [size - pos, 1].max), *buffer)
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
    # 1 MiB pieces, each copied a few times, leave holes in Ruby's memory
    Rack::Multipart::Parser.send(:remove_const, :BUFSIZE)
    Rack::Multipart::Parser.const_set(:BUFSIZE, 2**16)
    return unless defined?(ActiveStorage::Engine)
    ActiveStorage::DirectUploadsController.prepend(NoDirectUploads)
    ActiveStorage::DiskController.prepend(FileServer)
  end
end
