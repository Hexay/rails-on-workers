require "timeout"
require "tmpdir"

# Parts of the standard library that assume threads or a Unix file system.
module Timeout
  # Nothing can interrupt the block; the Worker's own CPU limit still applies.
  def self.timeout(seconds, *) = yield(seconds)

  private
    def timeout(seconds, *) = yield(seconds)
end

class Dir
  # In memory, and gone with the VM. WASI has no permission bits, which the original checks.
  def self.tmpdir = "/tmp"
end
