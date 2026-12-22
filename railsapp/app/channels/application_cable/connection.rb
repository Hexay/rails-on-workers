module ApplicationCable
  class Connection < ActionCable::Connection::Base
    # nil for visitors: posts are public, and Turbo's stream names are signed
    identified_by :current_session

    def connect
      self.current_session = Session.find_by(id: cookies.signed[:session_id])
    end
  end
end
