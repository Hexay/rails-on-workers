# Finds keys derived from the build-time placeholder secret that would survive in the snapshot. Every deployed app
# would then share them and anyone could compute them.
module PlaceholderKeys
  class Leak < StandardError; end

  @derived = {}
  singleton_class.attr_reader :derived

  module Recorder
    def generate_key(salt, *)
      super.tap { |key| PlaceholderKeys.derived[key.hash] = salt.to_s if PlaceholderKeys.derived }
    end
  end

  def self.record = ActiveSupport::KeyGenerator.prepend(Recorder)

  # The block replaces the secret: whatever still holds an old key afterwards would do so in the Worker too.
  # Uses a lot of memory, so it has to run after the snapshot is taken.
  def self.assert_none_survive
    recorded, @derived = @derived, nil
    yield
    found = []
    each_reachable_string { |string, path| found << "  #{recorded[string.hash]}: #{path.call}" if recorded.key?(string.hash) }
    return if found.empty?
    raise Leak, "still derived from the build-time secret:\n#{found.uniq.join("\n")}\n" \
      "Drop them in config/worker.rb with WorkerBridge.on_secret { ... }"
  end

  # What only these refer to is left over from finished work and never used again.
  def self.finished
    [Fiber, Thread, ActionDispatch::Request, ActionDispatch::Cookies::CookieJar, ActionDispatch::Cookies::AbstractCookieJar]
  end

  # Yields the strings reachable from anything else, and a way to get the path.
  def self.each_reachable_string
    require "objspace"
    skipped = finished
    parents = {}.compare_by_identity
    internal = {}
    queue = ObjectSpace.reachable_objects_from_root.except("machine_context").values.flatten(1)
    queue.each { |root| parents[root] = nil }
    while (object = queue.shift)
      next if skipped.any? { |type| type === object } || parents.equal?(object) || queue.equal?(object)
      yield object, -> { path_to(object, parents) } if String === object
      ObjectSpace.reachable_objects_from(object)&.each do |child|
        if ObjectSpace::InternalObjectWrapper === child
          next if internal[child.internal_object_id]
          internal[child.internal_object_id] = true
        elsif parents.key?(child)
          next
        end
        parents[child] = object
        queue << child
      end
    end
  end

  def self.path_to(object, parents)
    names = []
    while (object = parents[object]) && names.size < 8
      next if ObjectSpace::InternalObjectWrapper === object
      names << (Module === object ? object.name : Kernel.instance_method(:class).bind_call(object).name)
    end
    names.join(" < ")
  end
end
