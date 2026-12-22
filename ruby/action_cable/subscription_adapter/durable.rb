require "durable_sqlite"

module ActionCable
  module SubscriptionAdapter
    # Hands broadcasts to the JS host, which knows every socket and its streams. See docs/cable.md
    class Durable < Base
      def broadcast(channel, payload)
        DurableSqlite::Host.call("broadcast", JSON.generate(stream: channel, message: payload))
      end

      def subscribe(_channel, _message_callback, success_callback = nil) = success_callback&.call
      def unsubscribe(_channel, _message_callback) = nil
      def shutdown = nil
    end
  end
end
