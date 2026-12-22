module ApplicationCable
  class Connection < ActionCable::Connection::Base
    # nil for visitors: posts are public, and Turbo's stream names are signed
    identified_by :current_user

    def connect
      self.current_user = Session.find_by(id: cookies.signed[:session_id])&.user
    end
  end
end
