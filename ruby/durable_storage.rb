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

  def self.install
    ActionController::Live.prepend(ThreadlessLive)
    ActionController::Live::Buffer.queue_size = nil
    ActiveStorage::DirectUploadsController.prepend(NoDirectUploads) if defined?(ActiveStorage::Engine)
  end
end
