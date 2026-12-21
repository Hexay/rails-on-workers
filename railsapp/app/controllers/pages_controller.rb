class PagesController < ApplicationController
  allow_unauthenticated_access

  def home
    @facts = {
      "Rails" => Rails.version,
      "Ruby" => "#{RUBY_VERSION} (#{RUBY_PLATFORM})",
      "Environment" => Rails.env,
      "Time" => Time.current.to_fs(:long),
      "Request ID" => request.request_id
    }
  end

  def echo
    render json: { method: request.method, path: request.fullpath, params: params.except(:controller, :action), ua: request.user_agent }
  end
end
