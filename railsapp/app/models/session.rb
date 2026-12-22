class Session < ApplicationRecord
  belongs_to :user

  # open pages reconnect as visitors
  after_destroy_commit { ActionCable.server.remote_connections.where(current_session: self).disconnect }
end
