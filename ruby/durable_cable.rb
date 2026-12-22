require "action_cable"

# Action Cable without its server: every socket event rebuilds the connection from saved state, runs Rails' own
# connection and channel code, and returns what to send and the new state. See docs/cable.md
module DurableCable
  # Collects what Rails sends; the JS host owns the real socket.
  class Socket
    attr_reader :sent, :env

    delegate :logger, to: "ActionCable.server"

    def initialize(env)
      @env = env
      @sent = []
    end

    def request = @request ||= ActionDispatch::Request.new(Rails.application.env_config.merge(env))
    def perform_work(receiver, method, *args) = receiver.send(method, *args)
    def transmit(message) = @sent << (message.is_a?(String) ? message : ActiveSupport::JSON.encode(message))
    def close(*, **) = @closed = true
    def closed? = !!@closed
    def alive? = !closed?
    def possible? = true
    def protocol = "actioncable-v1-json"
  end

  # Stands in for ActionCable::Server::Base, whose event loop and worker pool are threads.
  module Server
    class << self
      delegate :config, :logger, :pubsub, to: "ActionCable.server"

      def event_loop = self
      def worker_pool = self
      def add_connection(_connection) = nil
      def remove_connection(_connection) = nil
      def post(task = nil, &block) = (task || block).call
      def timer(*) = raise(NotImplementedError, "`periodically` is not supported in a Durable Object")
      def async_invoke(receiver, method, *args, connection: nil, &block) = receiver.send(method, *args, &block)
    end
  end

  # Streams are plain names here, matched by the host, so there is nowhere to run a per-message callback.
  module NamedStreams
    def stream_from(broadcasting, callback = nil, coder: nil, &block)
      raise NotImplementedError, "stream_from with a block or coder is not supported" if callback || block || (coder && coder != ActiveSupport::JSON)
      streams[String(broadcasting)] = true unless unsubscribed?
    end
  end
  ActionCable::Channel::Base.prepend(NamedStreams)

  # event: {event: "open" | "message" | "close", request:, subscriptions: {identifier => [stream]}, data:}
  # Returns {transmit: [text], closed:, internal:, subscriptions:}
  def self.handle(event)
    socket = Socket.new(WorkerBridge.rack_env(event["request"]))
    connection = connection_for(socket)
    Rails.application.executor.wrap { dispatch(connection, socket, event) }
    { transmit: socket.sent, closed: socket.closed?, internal: internal_stream(connection), subscriptions: dump(connection) }
  end

  # Rails 8.2 moved what belongs to the socket out of the connection.
  SEPARATE_SOCKET = ActionCable::Server.const_defined?(:Socket, false)

  def self.connection_for(socket)
    connection_class = ActionCable.server.config.connection_class.call
    return connection_class.new(Server, socket) if SEPARATE_SOCKET
    connection_class.new(Server, socket.env).tap { |connection| connection.instance_variable_set(:@websocket, socket) }
  end

  def self.allowed_origin?(connection, socket)
    SEPARATE_SOCKET ? ActionCable.server.allow_request_origin?(socket.env) : connection.send(:allow_request_origin?)
  end

  # Where ActionCable.server.remote_connections sends a disconnect; nil for a connection without an identity.
  def self.internal_stream(connection)
    connection.send(:internal_channel) if connection.connection_identifier.present?
  end

  def self.dispatch(connection, socket, event)
    if event["event"] == "open"
      return allowed_origin?(connection, socket) ? connection.send(:handle_open) : socket.close
    end
    # runs `connect` again, so a session that has ended since is refused
    connection.connect if connection.respond_to?(:connect)
    restore(connection, event["subscriptions"])
    if event["event"] == "close"
      connection.send(:handle_close)
    else
      run_command(connection, event["data"])
    end
  rescue ActionCable::Connection::Authorization::UnauthorizedError
    connection.close(reason: ActionCable::INTERNAL[:disconnect_reasons][:unauthorized], reconnect: false)
  end

  # A command Rails refuses must not cost the client its socket.
  def self.run_command(connection, data)
    connection.handle_channel_command(ActiveSupport::JSON.decode(data))
  rescue StandardError => e
    raise if e.is_a?(ActionCable::Connection::Authorization::UnauthorizedError)
    connection.logger.error "Could not handle a cable command: #{e.class}"
  end

  def self.restore(connection, saved)
    subscriptions = connection.subscriptions.send(:subscriptions)
    saved.each do |identifier, streams|
      params = ActiveSupport::JSON.decode(identifier).with_indifferent_access
      channel = params[:channel].constantize.new(connection, identifier, params)
      channel.instance_variable_set(:@subscription_confirmation_sent, true)
      streams.each { |name| channel.send(:streams)[name] = true }
      subscriptions[identifier] = channel
    end
  end

  def self.dump(connection)
    connection.subscriptions.send(:subscriptions).transform_values { |channel| channel.send(:streams).keys }
  end
end
