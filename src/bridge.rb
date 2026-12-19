require "/bundle/setup"
# gotcha: js.rb defines JS::Undefined/Null via JS.eval at load, which workerd forbids outside global scope
require "js.so"
module JS
  class << self
    alias_method :__js_eval, :eval
    def eval(code) = global[code.include?("undefined") ? :undefined : :__rubyNull]
  end
end
require "js"
JS.singleton_class.alias_method :eval, :__js_eval
ENV["RAILS_ENV"] ||= "wasm"
require "/rails/config/environment"
require "json"
require "base64"

module WorkerBridge
  # req: JS object {method, url, headers: {..}, body: base64 string}
  # returns JSON {status, headers, body: base64}
  def self.call(req)
    headers = JSON.parse(req[:headers].to_s)
    opts = { method: req[:method].to_s, input: Base64.decode64(req[:body].to_s) }
    headers.each do |k, v|
      key = k.upcase.tr("-", "_")
      key = "HTTP_#{key}" unless %w[CONTENT_TYPE CONTENT_LENGTH].include?(key)
      opts[key] = v
    end
    status, resp_headers, body = Rails.application.call(Rack::MockRequest.env_for(req[:url].to_s, opts))
    out = +""
    body.each { |chunk| out << chunk }
    body.close if body.respond_to?(:close)
    JSON.generate(status: status, headers: resp_headers.to_a, body: Base64.strict_encode64(out))
  end
end
