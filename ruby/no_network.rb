require "socket"

# Ruby cannot open connections in a Worker. wasmify-rails' stub of `socket` lacks constants that libraries refer to and
# raises NotImplementedError, which `rescue => error` does not catch. This makes it behave like a machine without network.
class SocketError < StandardError; end unless defined?(SocketError)

module NoNetwork
  MESSAGE = "Outgoing connections are not available in the Worker"

  def self.refuse(*) = raise(SocketError, MESSAGE)

  module Refusing
    %i[open new getaddress getaddrinfo gethostbyname tcp udp].each do |name|
      define_method(name) { |*, **| NoNetwork.refuse }
    end
  end
end

class Socket
  { AF_INET6: 10, PF_UNSPEC: 0, PF_INET: 2, PF_INET6: 10, SOCK_STREAM: 1, SOCK_DGRAM: 2, AI_NUMERICHOST: 4, AI_PASSIVE: 1,
    IPPROTO_TCP: 6, TCP_NODELAY: 1, SOL_SOCKET: 1, SO_KEEPALIVE: 9, SO_REUSEADDR: 2 }.each do |name, value|
    const_set(name, value) unless const_defined?(name, false)
  end
  ResolutionError = Class.new(SocketError) unless const_defined?(:ResolutionError, false)
end

# it makes up its own AF_INET6 if there is none yet
require "stdlib_ipaddr"
require "openssl"

# Ruby's openssl is built without TLS when there are no sockets
module OpenSSL::SSL
  VERIFY_NONE = 0
  VERIFY_PEER = 1
  class SSLError < OpenSSL::OpenSSLError; end
  class SSLContext
    singleton_class.prepend(NoNetwork::Refusing)
  end
  class SSLSocket
    singleton_class.prepend(NoNetwork::Refusing)
  end
end unless OpenSSL.const_defined?(:SSL)

%i[UDPSocket UNIXSocket TCPServer UNIXServer].each do |name|
  Object.const_set(name, Class.new(BasicSocket)) unless Object.const_defined?(name)
end
BasicSocket.singleton_class.prepend(NoNetwork::Refusing)
[Socket, IPSocket, TCPSocket].each { |klass| klass.singleton_class.prepend(NoNetwork::Refusing) }
